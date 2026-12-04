-- Bounded operational evidence only. No credentials, listing payloads, owner
-- identifiers or lease capabilities are accepted by these service-only RPCs.
create schema if not exists monitor_private;
revoke all on schema monitor_private from public, anon, authenticated;
grant usage on schema monitor_private to service_role;

create function monitor_private.tick_counter_valid(p_value jsonb, p_min integer, p_max integer, p_nullable boolean default true)
returns boolean language sql immutable security invoker set search_path='' as $$
 select case
  when p_value is null then false
  when p_value = 'null'::jsonb then p_nullable
  when jsonb_typeof(p_value) <> 'number' then false
  else (p_value::text)::numeric between p_min and p_max
   and trunc((p_value::text)::numeric) = (p_value::text)::numeric
 end;
$$;

create function monitor_private.tick_metrics_valid(p_value jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
begin
 if jsonb_typeof(p_value) is distinct from 'object' or octet_length(p_value::text) > 256 then return false; end if;
 if not p_value ?& array['requests','committed','renewals','limited'] or exists(
  select 1 from jsonb_object_keys(p_value) k where k not in ('requests','committed','renewals','limited')
 ) then return false; end if;
 return monitor_private.tick_counter_valid(p_value->'requests',0,6)
  and monitor_private.tick_counter_valid(p_value->'committed',0,5)
  and monitor_private.tick_counter_valid(p_value->'renewals',0,5)
  and monitor_private.tick_counter_valid(p_value->'limited',0,5)
  and ((p_value->'requests' = 'null'::jsonb and p_value->'committed' = 'null'::jsonb
    and p_value->'renewals' = 'null'::jsonb and p_value->'limited' = 'null'::jsonb)
   or (p_value->'requests' <> 'null'::jsonb and p_value->'committed' <> 'null'::jsonb
    and p_value->'renewals' <> 'null'::jsonb and p_value->'limited' <> 'null'::jsonb));
end $$;

create function monitor_private.tick_diagnostics_valid(p_value jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare d jsonb; seen text[] := '{}'; monitor_id text;
begin
 if jsonb_typeof(p_value) is distinct from 'array' or octet_length(p_value::text) > 8192 then return false; end if;
 if jsonb_array_length(p_value) > 5 then return false; end if;
 for d in select value from jsonb_array_elements(p_value) loop
  if jsonb_typeof(d) is distinct from 'object' then return false; end if;
  if not d ?& array['monitorId','priceMode','candidates','matched','providerRequests','coverageComplete','limited','committed']
   or exists(select 1 from jsonb_object_keys(d) k where k not in (
    'monitorId','priceMode','candidates','matched','providerRequests','coverageComplete','limited','committed','stage','httpStatus'
   )) then return false; end if;
  monitor_id := lower(d->>'monitorId');
  if jsonb_typeof(d->'monitorId') is distinct from 'string'
   or monitor_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or monitor_id = any(seen) then return false; end if;
  seen := array_append(seen,monitor_id);
  if (d->>'priceMode' = any(array['shared','isolated','unknown'])) is not true then return false; end if;
  if not monitor_private.tick_counter_valid(d->'candidates',0,500)
   or not monitor_private.tick_counter_valid(d->'matched',0,500)
   or not monitor_private.tick_counter_valid(d->'providerRequests',0,6) then return false; end if;
  if (d->>'matched')::numeric > (d->>'candidates')::numeric then return false; end if;
  if jsonb_typeof(d->'coverageComplete') not in ('boolean','null')
   or jsonb_typeof(d->'committed') not in ('boolean','null')
   or jsonb_typeof(d->'limited') is distinct from 'boolean' then return false; end if;
  if d->'coverageComplete' = 'false'::jsonb and d->'limited' <> 'true'::jsonb then return false; end if;
  if d ? 'stage' and (d->>'stage' = any(array['configuration','renewal','scan','budget'])) is not true then return false; end if;
  if d ? 'httpStatus' and not monitor_private.tick_counter_valid(d->'httpStatus',100,599,false) then return false; end if;
 end loop;
 return true;
end $$;

create function monitor_private.tick_failures_valid(p_value text[])
returns boolean language sql immutable security invoker set search_path='' as $$
 select p_value is not null and coalesce(array_ndims(p_value),1) = 1 and cardinality(p_value) <= 7
  and not exists(select 1 from unnest(p_value) s where s is null or s not in (
   'lease','scan','push','release_claims','release_tick','telemetry_start','telemetry_finish'
  )) and cardinality(p_value) = (select count(distinct s) from unnest(p_value) s);
$$;

create table monitor_private.tick_runs (
 id uuid primary key,
 started_at timestamptz not null default clock_timestamp(),
 finished_at timestamptz,
 outcome text not null default 'running' check(outcome in ('running','succeeded','busy','failed')),
 stage text check(stage in ('lease','scan','push','release_claims','release_tick','telemetry_start','telemetry_finish')),
 failures text[] not null default '{}' check(monitor_private.tick_failures_valid(failures)),
 requests integer check(requests between 0 and 6),
 committed integer check(committed between 0 and 5),
 renewals integer check(renewals between 0 and 5),
 limited integer check(limited between 0 and 5),
 diagnostics jsonb not null default '[]' check(monitor_private.tick_diagnostics_valid(diagnostics)),
 check(isfinite(started_at) and (finished_at is null or (isfinite(finished_at) and finished_at >= started_at))),
 check((requests is null and committed is null and renewals is null and limited is null)
  or (requests is not null and committed is not null and renewals is not null and limited is not null)),
 check(
  (outcome='running' and finished_at is null and stage is null and cardinality(failures)=0
   and requests is null and diagnostics='[]'::jsonb)
  or (outcome='succeeded' and finished_at is not null and stage is null and cardinality(failures)=0 and requests is not null)
  or (outcome='busy' and finished_at is not null and stage is null and cardinality(failures)=0
   and requests is not null and requests=0 and committed=0 and renewals=0 and limited=0 and diagnostics='[]'::jsonb)
  or (outcome='failed' and finished_at is not null and stage is not null and stage=any(failures) and cardinality(failures)>0)
 )
);
create index tick_runs_started_at_idx on monitor_private.tick_runs(started_at);
alter table monitor_private.tick_runs enable row level security;
revoke all on table monitor_private.tick_runs from public, anon, authenticated, service_role;

create function monitor_private.prune_tick_runs()
returns integer language plpgsql security definer set search_path='' as $$
declare removed integer;
begin
 delete from monitor_private.tick_runs where started_at < clock_timestamp()-interval '7 days';
 get diagnostics removed = row_count;
 return removed;
end $$;

create function monitor_private.record_tick_start(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_id is null then raise exception 'Invalid tick telemetry' using errcode='22023'; end if;
 perform monitor_private.prune_tick_runs();
 insert into monitor_private.tick_runs(id) values(p_id) on conflict(id) do nothing;
 return found;
end $$;

create function monitor_private.record_tick_finish(p_id uuid, p_started_at timestamptz, p_outcome text, p_stage text,
 p_metrics jsonb, p_diagnostics jsonb, p_failures text[])
returns boolean language plpgsql security definer set search_path='' as $$
declare t monitor_private.tick_runs; finished timestamptz := clock_timestamp();
 request_count integer; commit_count integer; renewal_count integer; limited_count integer;
begin
 if p_id is null or p_started_at is null or not isfinite(p_started_at)
  or p_started_at < finished-interval '1 hour' or p_started_at > finished+interval '1 minute'
  or (p_outcome = any(array['succeeded','busy','failed'])) is not true
  or not monitor_private.tick_metrics_valid(p_metrics)
  or not monitor_private.tick_diagnostics_valid(p_diagnostics)
  or not monitor_private.tick_failures_valid(p_failures) then
  raise exception 'Invalid tick telemetry' using errcode='22023';
 end if;
 request_count := (p_metrics->>'requests')::numeric::integer;
 commit_count := (p_metrics->>'committed')::numeric::integer;
 renewal_count := (p_metrics->>'renewals')::numeric::integer;
 limited_count := (p_metrics->>'limited')::numeric::integer;
 if (p_outcome='failed' and (p_stage is null or (p_stage=any(p_failures)) is not true or cardinality(p_failures)=0))
  or (p_outcome<>'failed' and (p_stage is not null or cardinality(p_failures)<>0 or request_count is null))
  or (p_outcome='busy' and (request_count<>0 or commit_count<>0 or renewal_count<>0 or limited_count<>0 or p_diagnostics<>'[]'::jsonb))
  or (limited_count is not null and limited_count<>(select count(*) from jsonb_array_elements(p_diagnostics) d where d->'limited'='true'::jsonb))
  or (request_count is null and p_diagnostics<>'[]'::jsonb) then
  raise exception 'Invalid tick telemetry' using errcode='22023';
 end if;

 -- A failed/uncertain start write can be recovered on completion. Server time
 -- wins for existing starts; only missing starts use the bounded worker time.
 insert into monitor_private.tick_runs(id,started_at) values(p_id,least(p_started_at,finished)) on conflict(id) do nothing;
 select * into t from monitor_private.tick_runs where id=p_id for update;
 if t.outcome<>'running' then
  return t.outcome=p_outcome and t.stage is not distinct from p_stage and t.failures=p_failures
   and t.requests is not distinct from request_count and t.committed is not distinct from commit_count
   and t.renewals is not distinct from renewal_count and t.limited is not distinct from limited_count
   and t.diagnostics=p_diagnostics;
 end if;
 update monitor_private.tick_runs set finished_at=greatest(finished,t.started_at),outcome=p_outcome,stage=p_stage,failures=p_failures,
  requests=request_count,committed=commit_count,renewals=renewal_count,limited=limited_count,diagnostics=p_diagnostics
 where id=p_id;
 return true;
end $$;

-- Exposed RPC wrappers remain invokers. Only their private implementations
-- elevate privileges, and both boundaries permit service_role explicitly.
create function public.monitor_tick_record_start(p_id uuid)
returns boolean language sql security invoker set search_path='' as $$
 select monitor_private.record_tick_start(p_id);
$$;
create function public.monitor_tick_record_finish(p_id uuid, p_started_at timestamptz, p_outcome text, p_stage text,
 p_metrics jsonb, p_diagnostics jsonb, p_failures text[])
returns boolean language sql security invoker set search_path='' as $$
 select monitor_private.record_tick_finish(p_id,p_started_at,p_outcome,p_stage,p_metrics,p_diagnostics,p_failures);
$$;

revoke all on function monitor_private.tick_counter_valid(jsonb,integer,integer,boolean),
 monitor_private.tick_metrics_valid(jsonb),monitor_private.tick_diagnostics_valid(jsonb),monitor_private.tick_failures_valid(text[])
 from public, anon, authenticated, service_role;
revoke all on function monitor_private.prune_tick_runs(),monitor_private.record_tick_start(uuid),
 monitor_private.record_tick_finish(uuid,timestamptz,text,text,jsonb,jsonb,text[]),public.monitor_tick_record_start(uuid),
 public.monitor_tick_record_finish(uuid,timestamptz,text,text,jsonb,jsonb,text[]) from public, anon, authenticated;
grant execute on function monitor_private.prune_tick_runs(),monitor_private.record_tick_start(uuid),
 monitor_private.record_tick_finish(uuid,timestamptz,text,text,jsonb,jsonb,text[]),public.monitor_tick_record_start(uuid),
 public.monitor_tick_record_finish(uuid,timestamptz,text,text,jsonb,jsonb,text[]) to service_role;

-- Prune at tick start and hourly while idle. This job can delete only the new
-- operational table; it never touches monitor history, trials or notifications.
do $$ begin
 if to_regprocedure('cron.schedule(text,text,text)') is not null then
  perform cron.schedule('retrade-monitor-telemetry-retention','17 * * * *','select monitor_private.prune_tick_runs();');
 end if;
end $$;
