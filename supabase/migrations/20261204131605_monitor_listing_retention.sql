-- Seven-day monitor payloads. Stock, purchases, accounting and recipe settings
-- are outside this cleanup. Saved monitor bookmarks expire with their listing.
-- Compact retired identities prevent cleanup from turning an old listing into
-- another alert: no title, image, description, price, result or user identifier.
create table monitor_private.retired_listing_ids (
 monitor_id uuid not null references public.monitor_recipes(id) on delete cascade,
 listing_id text not null check(listing_id ~ '^[1-9][0-9]{0,19}$'),
 expires_at timestamptz not null check(isfinite(expires_at)),
 primary key(monitor_id,listing_id)
);
create index retired_listing_ids_expiry on monitor_private.retired_listing_ids(monitor_id,expires_at desc);
alter table monitor_private.retired_listing_ids enable row level security;
revoke all on monitor_private.retired_listing_ids from public,anon,authenticated,service_role;

-- Payload expiry follows the earliest observation across rule revisions while
-- keeping each revision's original observation timestamps intact for comparison.
alter table public.monitor_matches add column expires_at timestamptz;
update public.monitor_matches m set expires_at=first_seen.at+interval '7 days'
from (select monitor_id,listing_id,min(least(observed_at,persisted_at)) as at
 from public.monitor_matches group by monitor_id,listing_id) first_seen
where first_seen.monitor_id=m.monitor_id and first_seen.listing_id=m.listing_id;
alter table public.monitor_matches alter column expires_at set not null,
 alter column expires_at set default (clock_timestamp()+interval '7 days'),
 add constraint monitor_matches_expiry_finite check(isfinite(expires_at));
create index monitor_matches_identity_age on public.monitor_matches(monitor_id,listing_id,expires_at);
create index monitor_matches_expiry on public.monitor_matches(monitor_id,expires_at);
alter table public.monitor_outbox add column created_at timestamptz not null default clock_timestamp();
update public.monitor_outbox o set created_at=coalesce(
 (select min(least(m.observed_at,m.persisted_at)) from public.monitor_matches m
  where m.monitor_id=o.monitor_id and m.revision=o.revision and m.listing_id=o.listing_id),
 o.sent_at,o.next_attempt_at,clock_timestamp());
create index monitor_outbox_created_at on public.monitor_outbox(created_at);

create function monitor_private.guard_listing_retention()
returns trigger language plpgsql security definer set search_path='' as $$
declare first_expiry timestamptz; expiry timestamptz; checked_at timestamptz:=statement_timestamp();
begin
 -- The normal commit and session paths already lock this parent. Taking the
 -- same lock here also protects other service inserts against cleanup races.
 perform 1 from public.monitor_recipes where id=new.monitor_id for update;
 if not isfinite(new.observed_at) or new.observed_at>checked_at+interval '1 minute' then
  raise exception 'Invalid monitor observation time' using errcode='22023';
 end if;
 select min(expires_at) into first_expiry from public.monitor_matches
 where monitor_id=new.monitor_id and listing_id=new.listing_id;
 new.expires_at:=least(new.observed_at,new.persisted_at,checked_at)+interval '7 days';
 new.expires_at:=least(new.expires_at,first_expiry);
 select expires_at into expiry from monitor_private.retired_listing_ids
 where monitor_id=new.monitor_id and listing_id=new.listing_id;
 if new.expires_at<checked_at or expiry>checked_at then
  -- Refresh at most daily for repeatedly observed retired items. This avoids
  -- a write on every scan while maintaining a rolling 30-day identity memory.
  insert into monitor_private.retired_listing_ids(monitor_id,listing_id,expires_at)
  values(new.monitor_id,new.listing_id,checked_at+interval '30 days')
  on conflict(monitor_id,listing_id) do update set expires_at=excluded.expires_at
   where monitor_private.retired_listing_ids.expires_at<checked_at+interval '29 days';
  if expiry is null or expiry<=checked_at then
   delete from monitor_private.retired_listing_ids where monitor_id=new.monitor_id and listing_id in(
    select listing_id from monitor_private.retired_listing_ids where monitor_id=new.monitor_id
    order by expires_at desc,listing_id desc offset 5000);
  end if;
  return null;
 end if;
 return new;
end $$;
revoke all on function monitor_private.guard_listing_retention() from public,anon,authenticated,service_role;
create trigger monitor_match_retention_guard before insert or update of listing,result,observed_at,persisted_at,expires_at
 on public.monitor_matches for each row execute function monitor_private.guard_listing_retention();

-- Public table readers receive the same age boundary as the service RPCs.
alter policy monitor_match_owner_read on public.monitor_matches using (
 expires_at>=statement_timestamp()
 and exists(select 1 from public.monitor_recipes m where m.id=monitor_id and m.user_id=(select auth.uid()))
);
alter policy monitor_comparison_owner_read on public.monitor_comparisons using (
 least(discord_at,recorded_at)>=statement_timestamp()-interval '7 days'
 and exists(select 1 from public.monitor_recipes m where m.id=monitor_id and m.user_id=(select auth.uid()))
);

create function monitor_private.prune_listing_history()
returns jsonb language plpgsql security definer set search_path='' as $$
declare m record; expired_ids text[]; cutoff timestamptz:=statement_timestamp()-interval '7 days';
 checked_at timestamptz:=statement_timestamp(); n integer;
 removed_matches integer:=0; removed_outbox integer:=0; removed_comparisons integer:=0;
 removed_state integer:=0; removed_ids integer:=0; removed_cron integer:=0;
begin
 -- Work is bounded and skips a currently locked monitor. Read paths hide
 -- expired payloads immediately, even while an old backlog is being drained.
 for m in select r.id from public.monitor_recipes r where
  exists(select 1 from public.monitor_matches x where x.monitor_id=r.id and x.expires_at<checked_at)
  or exists(select 1 from public.monitor_comparisons x where x.monitor_id=r.id and least(x.discord_at,x.recorded_at)<cutoff)
  or exists(select 1 from public.monitor_item_state s where s.monitor_id=r.id and not exists(
   select 1 from public.monitor_matches x where x.monitor_id=s.monitor_id and x.listing_id=s.listing_id and x.expires_at>=checked_at))
  or exists(select 1 from monitor_private.retired_listing_ids d where d.monitor_id=r.id and d.expires_at<=checked_at)
  or exists(select 1 from monitor_private.retired_listing_ids d where d.monitor_id=r.id offset 5000 limit 1)
  order by r.id limit 30 for update of r skip locked
 loop
  select coalesce(array_agg(listing_id),'{}'::text[]) into expired_ids from (
   select listing_id from public.monitor_matches where monitor_id=m.id
    and expires_at<checked_at
   group by listing_id order by min(observed_at),listing_id limit 1000
  ) expired;
  insert into monitor_private.retired_listing_ids(monitor_id,listing_id,expires_at)
   select m.id,id,checked_at+interval '30 days' from unnest(expired_ids) id
   on conflict(monitor_id,listing_id) do update set expires_at=greatest(monitor_private.retired_listing_ids.expires_at,excluded.expires_at);
  delete from public.monitor_outbox where monitor_id=m.id and listing_id=any(expired_ids);
  get diagnostics n=row_count; removed_outbox:=removed_outbox+n;
  delete from public.monitor_comparisons where monitor_id=m.id
   and (listing_id=any(expired_ids) or least(discord_at,recorded_at)<cutoff);
  get diagnostics n=row_count; removed_comparisons:=removed_comparisons+n;
  -- All revisions of one expired identity leave together, so an edit cannot
  -- extend the same listing's payload lifetime or leave a saved bookmark behind.
  delete from public.monitor_matches where monitor_id=m.id and listing_id=any(expired_ids);
  get diagnostics n=row_count; removed_matches:=removed_matches+n;
  delete from public.monitor_item_state s where s.monitor_id=m.id and not exists(
   select 1 from public.monitor_matches x where x.monitor_id=s.monitor_id and x.listing_id=s.listing_id
    and x.expires_at>=checked_at);
  get diagnostics n=row_count; removed_state:=removed_state+n;
  delete from monitor_private.retired_listing_ids where monitor_id=m.id and expires_at<=checked_at;
  get diagnostics n=row_count; removed_ids:=removed_ids+n;
  delete from monitor_private.retired_listing_ids where monitor_id=m.id and listing_id in(
   select listing_id from monitor_private.retired_listing_ids where monitor_id=m.id
   order by expires_at desc,listing_id desc offset 5000);
  get diagnostics n=row_count; removed_ids:=removed_ids+n;
 end loop;
 -- Includes completed system/status notifications without a listing identity.
 delete from public.monitor_outbox where id in(
  select id from public.monitor_outbox where created_at<cutoff order by created_at,id limit 10000 for update skip locked);
 get diagnostics n=row_count; removed_outbox:=removed_outbox+n;
 -- Scheduler response logs caused most observed staging growth. Only completed
 -- runs of these monitor jobs are eligible; unrelated and orphan jobs remain.
 if to_regclass('cron.job_run_details') is not null and to_regclass('cron.job') is not null then
  delete from cron.job_run_details where runid in(
   select d.runid from cron.job_run_details d join cron.job j on j.jobid=d.jobid
   where j.jobname in ('retrade-monitor-minute','retrade-monitor-telemetry-retention','retrade-monitor-listing-retention')
    and d.end_time<cutoff and d.status in ('succeeded','failed')
   order by d.end_time,d.runid limit 10000 for update of d skip locked);
  get diagnostics removed_cron=row_count;
 end if;
 return jsonb_build_object('matches',removed_matches,'outbox',removed_outbox,'comparisons',removed_comparisons,
  'itemState',removed_state,'dedupIds',removed_ids,'cronRuns',removed_cron);
end $$;
revoke all on function monitor_private.prune_listing_history() from public,anon,authenticated;
grant usage on schema monitor_private to service_role;
grant execute on function monitor_private.prune_listing_history() to service_role;

-- A queued listing must not become an alert after its seven-day expiry, even
-- before the next cleanup run. Existing retry limits and claim size are kept.
create or replace function public.monitor_push_claim() returns setof public.monitor_outbox
language plpgsql security definer set search_path='' as $$
begin
 delete from public.monitor_outbox o where o.created_at<statement_timestamp()-interval '7 days'
  or exists(select 1 from public.monitor_matches m where m.monitor_id=o.monitor_id and m.listing_id=o.listing_id
   and m.expires_at<statement_timestamp())
  or exists(select 1 from monitor_private.retired_listing_ids d where d.monitor_id=o.monitor_id and d.listing_id=o.listing_id and d.expires_at>statement_timestamp());
 update public.monitor_outbox set state='failed',error='Delivery outcome unknown after final attempt'
 where state in ('pending','sending') and attempts>=5 and next_attempt_at<=now();
 return query update public.monitor_outbox set state='sending',attempts=attempts+1,next_attempt_at=now()+interval '2 minutes'
 where id in(select id from public.monitor_outbox where state in ('pending','sending') and next_attempt_at<=now() and attempts<5
 order by next_attempt_at limit 5 for update skip locked) returning *;
end $$;
revoke all on function public.monitor_push_claim() from public,anon,authenticated;
grant execute on function public.monitor_push_claim() to service_role;

do $$ begin
 if to_regprocedure('cron.schedule(text,text,text)') is not null then
  perform cron.schedule('retrade-monitor-listing-retention','*/5 * * * *','select monitor_private.prune_listing_history();');
 end if;
end $$;

-- After deployment, call prune_listing_history() until the eligible old backlog
-- is drained; a return of 10000 cronRuns means another batch may remain. Normal
-- VACUUM permits space reuse without the exclusive locks of VACUUM FULL.
-- select monitor_private.prune_listing_history();
-- select count(*) from public.monitor_matches where expires_at<now();
-- select jobname,schedule from cron.job where jobname='retrade-monitor-listing-retention';

-- Age filtering is enforced server-side, not merely hidden in the browser.
create or replace function public.monitor_history(p_user uuid,p_monitor uuid,p_filter text default 'all',p_query text default '',p_cursor jsonb default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare page_rows jsonb; page jsonb; last_row jsonb;
begin
 if not exists(select 1 from public.monitor_recipes where id=p_monitor and user_id=p_user) then raise exception 'Monitor not found'; end if;
 if p_filter not in ('all','new','saved') or length(p_query)>100 then raise exception 'Monitor history filter invalid'; end if;
 -- Current rules and the last seven days, before pagination or saved filtering.
 with evidence as (
  select distinct on (listing_id) listing_id,listing,result,revision,confirmed_at,
   min(observed_at) over(partition by listing_id) as observed_at,
   bool_and(baseline) over(partition by listing_id) as baseline
  from public.monitor_matches where monitor_id=p_monitor and revision=(select revision from public.monitor_recipes where id=p_monitor) and result->>'status'='match'
   and expires_at>=statement_timestamp()
  order by listing_id,revision desc
 ), filtered as (
  select e.*,coalesce(s.saved,false) as saved,s.read_at
  from evidence e left join public.monitor_item_state s on s.monitor_id=p_monitor and s.listing_id=e.listing_id
  where (p_filter='all' or (p_filter='saved' and s.saved) or (p_filter='new' and s.read_at is null and not e.baseline and e.result->>'status'='match'))
  and (p_query='' or strpos(lower(coalesce(e.listing->>'title','')||' '||e.listing_id),lower(p_query))>0)
  and (p_cursor is null or (e.observed_at,e.listing_id)<((p_cursor->>'at')::timestamptz,p_cursor->>'id'))
  order by e.observed_at desc,e.listing_id desc limit 51
 ) select coalesce(jsonb_agg(to_jsonb(filtered) order by observed_at desc,listing_id desc),'[]') into page_rows from filtered;
 select coalesce(jsonb_agg(value order by ordinality),'[]') into page from jsonb_array_elements(page_rows) with ordinality where ordinality<=50;
 last_row:=page->49;
 return jsonb_build_object('rows',page,'nextCursor',case when jsonb_array_length(page_rows)>50 then jsonb_build_object('at',last_row->>'observed_at','id',last_row->>'listing_id') else null end);
end $$;

create or replace function public.monitor_feed_snapshot(p_user uuid,p_monitor uuid,p_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m public.monitor_recipes; feed jsonb; comparator jsonb; evidence jsonb; clipped boolean;
begin
 select * into m from public.monitor_recipes where id=p_monitor and user_id=p_user and revision=p_revision;
 if not found then raise exception 'Monitor changed or is unavailable. Refresh and retry.'; end if;
 select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into feed from (
  select * from public.monitor_matches where monitor_id=m.id and revision=m.revision
   and result->>'status' in ('match','pending')
   and expires_at>=statement_timestamp() order by observed_at desc,listing_id limit 201
 ) x;
 select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into comparator from (
  select * from public.monitor_comparisons where monitor_id=m.id and revision=m.revision
   and least(discord_at,recorded_at)>=statement_timestamp()-interval '7 days'
   order by discord_at desc,listing_id limit 501
 ) x;
 clipped:=jsonb_array_length(feed)>200 or jsonb_array_length(comparator)>500;
 if jsonb_array_length(feed)>200 then feed:=feed-200; end if;
 if jsonb_array_length(comparator)>500 then comparator:=comparator-500; end if;
 select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into evidence
 from public.monitor_matches x where x.monitor_id=m.id and x.revision=m.revision
 and x.expires_at>=statement_timestamp()
 and x.listing_id in (select v->>'listing_id' from jsonb_array_elements(comparator) v);
 return jsonb_build_object('matches',feed,'discord',comparator,'comparisonMatches',evidence,
  'truncated',clipped,'baselineAt',m.baseline_at);
end $$;

create or replace function public.monitor_set_item_state(p_user uuid,p_monitor uuid,p_listing text,p_saved boolean default null,p_read boolean default null)
returns void language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.monitor_recipes where id=p_monitor and user_id=p_user) then raise exception 'Monitor not found'; end if;
 if not exists(select 1 from public.monitor_matches where monitor_id=p_monitor and listing_id=p_listing and result->>'status' in ('match','pending') and expires_at>=statement_timestamp()) then raise exception 'Monitor listing not found'; end if;
 insert into public.monitor_item_state(monitor_id,listing_id,saved,read_at)
 values(p_monitor,p_listing,coalesce(p_saved,false),case when p_read then now() else null end)
 on conflict(monitor_id,listing_id) do update set
 saved=coalesce(p_saved,monitor_item_state.saved),
 read_at=case when p_read is null then monitor_item_state.read_at when p_read then coalesce(monitor_item_state.read_at,now()) else null end;
end $$;
