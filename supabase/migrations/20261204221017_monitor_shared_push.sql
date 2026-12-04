-- STAGING ONLY. Explicit, separate consent for the public shared listing feed.
-- Reuses the existing collector and transport; no device is opted in here.
do $$ begin
 if not exists(select 1 from pg_trigger where tgrelid='auth.users'::regclass
  and tgname='retrade_staging_seed_user' and not tgisinternal) then
  raise exception 'Staging seed trigger missing: do not apply this migration to production';
 end if;
end $$;

create table monitor_private.shared_push_devices (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 endpoint text not null unique,
 subscription jsonb not null,
 subscribed_at timestamptz not null default clock_timestamp() check(isfinite(subscribed_at)),
 last_scanned_at timestamptz,
 last_test_at timestamptz
);
create index shared_push_devices_owner on monitor_private.shared_push_devices(user_id);
create index shared_push_devices_scan on monitor_private.shared_push_devices(last_scanned_at nulls first,id);

-- ID-only memory includes classifier rejections and overflow. Neither a second
-- category nor a later classifier run can repeatedly queue the same listing.
create table monitor_private.shared_push_seen (
 device_id uuid not null references monitor_private.shared_push_devices(id) on delete cascade,
 listing_id text not null check(listing_id ~ '^[1-9][0-9]{0,19}$'),
 expires_at timestamptz not null check(isfinite(expires_at)),
 primary key(device_id,listing_id)
);
create index shared_push_seen_expiry on monitor_private.shared_push_seen(expires_at);
create table monitor_private.shared_push_outbox (
 id uuid primary key default gen_random_uuid(),
 device_id uuid not null references monitor_private.shared_push_devices(id) on delete cascade,
 kind text not null check(kind in ('listing','test')),
 listing_id text check(listing_id ~ '^[1-9][0-9]{0,19}$'),
 observed_at timestamptz,
 expires_at timestamptz not null check(isfinite(expires_at)),
 state text not null default 'pending' check(state in ('pending','sending','sent','failed')),
 attempts integer not null default 0 check(attempts between 0 and 5),
 next_attempt_at timestamptz not null default clock_timestamp(),
 created_at timestamptz not null default clock_timestamp(),
 sent_at timestamptz,
 error text,
 receipt_token uuid not null default gen_random_uuid(),
 device_received_at timestamptz,
 device_displayed_at timestamptz,
 device_failed_at timestamptz,
 unique(device_id,listing_id),
 check((kind='listing' and listing_id is not null and observed_at is not null and isfinite(observed_at)
   and expires_at<=observed_at+interval '7 days')
  or (kind='test' and listing_id is null and observed_at is null))
);
create index shared_push_outbox_due on monitor_private.shared_push_outbox(next_attempt_at,id) where state in ('pending','sending');
create index shared_push_outbox_expiry on monitor_private.shared_push_outbox(expires_at);
create index shared_push_outbox_device on monitor_private.shared_push_outbox(device_id,created_at desc,id);
alter table monitor_private.shared_push_devices enable row level security;
alter table monitor_private.shared_push_seen enable row level security;
alter table monitor_private.shared_push_outbox enable row level security;
revoke all on monitor_private.shared_push_devices,monitor_private.shared_push_seen,monitor_private.shared_push_outbox
 from public,anon,authenticated,service_role;

create function monitor_private.shared_push_endpoint_valid(p_endpoint text)
returns boolean language sql immutable security invoker set search_path='' as $$
 select p_endpoint is not null and length(p_endpoint) between 1 and 2048
  and p_endpoint ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)/[^[:space:]#]*$'
  and strpos(p_endpoint,chr(92))=0;
$$;
create function monitor_private.shared_push_subscription_valid(p_subscription jsonb)
returns boolean language sql immutable security invoker set search_path='' as $$
 select jsonb_typeof(p_subscription)='object' and (p_subscription-'endpoint'-'keys')='{}'::jsonb
  and jsonb_typeof(p_subscription->'endpoint')='string'
  and monitor_private.shared_push_endpoint_valid(p_subscription->>'endpoint')
  and jsonb_typeof(p_subscription->'keys')='object' and ((p_subscription->'keys')-'p256dh'-'auth')='{}'::jsonb
  and jsonb_typeof(p_subscription->'keys'->'p256dh')='string'
  and p_subscription->'keys'->>'p256dh' ~ '^[A-Za-z0-9_-]{87}=?$'
  and jsonb_typeof(p_subscription->'keys'->'auth')='string'
  and p_subscription->'keys'->>'auth' ~ '^[A-Za-z0-9_-]{22}={0,2}$';
$$;

-- History may remain visible while a source is paused. Notifications have the
-- stricter active, current-revision, non-baseline and non-benchmark boundary.
-- Public neutral alerts do not depend on or change the collector owner's private
-- notification preferences, profitability settings or personal subscriptions.
create function monitor_private.shared_push_rows()
returns table(listing_id text,observed_at timestamptz,expires_at timestamptz,projected jsonb)
language sql stable security invoker set search_path='' as $$
 with eligible as (
  select c.* from monitor_private.demo_feed_candidates() c
  where c.observed_at<=statement_timestamp() and exists(
   select 1 from public.monitor_matches m
   join monitor_private.demo_feed_sources s on s.monitor_id=m.monitor_id
   join public.monitor_recipes r on r.id=m.monitor_id and r.revision=m.revision
   join monitor_private.connections connection on connection.user_id=r.user_id
   where m.listing_id=c.listing_id and m.result->>'status'='match' and not m.baseline
    and r.enabled and not r.archived and r.recipe->'benchmark' is distinct from 'true'::jsonb
    and r.baseline_at is not null and c.observed_at>r.baseline_at
    and connection.auto_enabled and (connection.trial_ends_at is null or connection.trial_ends_at>statement_timestamp())
  )
 ), projected as (
  select c.listing_id,c.observed_at,c.expires_at,jsonb_build_object(
   'id',c.listing_id,'url','https://www.vinted.co.uk/items/'||c.listing_id,
   'title',case when jsonb_typeof(c.listing->'title')='string' then left(c.listing->>'title',500) end,
   'brand',case when jsonb_typeof(c.listing->'brand')='string' then left(c.listing->>'brand',200) end,
   'currency',case when jsonb_typeof(c.listing->'currency')='string' and c.listing->>'currency' ~ '^[A-Z]{3}$' then c.listing->>'currency' end,
   'itemPricePence',case when jsonb_typeof(c.listing->'itemPricePence')='number' then
    case when (c.listing->>'itemPricePence')::numeric between 0 and 100000000
     and trunc((c.listing->>'itemPricePence')::numeric)=(c.listing->>'itemPricePence')::numeric
     then c.listing->'itemPricePence' end end,
   'condition',case when jsonb_typeof(c.listing->'condition')='string'
    and c.listing->>'condition' in ('new','very_good','good','satisfactory') then c.listing->>'condition' end,
   'imageUrls',coalesce((select jsonb_agg(image_url order by first_position) from (
    select image_url,min(ordinality) as first_position from (
     select value#>>'{}' as image_url,ordinality
     from jsonb_array_elements(case when jsonb_typeof(c.listing->'imageUrls')='array'
      then c.listing->'imageUrls' else '[]'::jsonb end) with ordinality
     where jsonb_typeof(value)='string' and length(value#>>'{}')<=2048
    ) images where image_url ~ '^https://([a-z0-9-]+\.)*vinted\.net/[^[:space:]]+$' and strpos(image_url,chr(92))=0
    group by image_url order by min(ordinality) limit 8
   ) bounded_images),'[]'::jsonb),'observedAt',c.observed_at
  ) as listing from eligible c
 ) select p.listing_id,p.observed_at,p.expires_at,jsonb_build_object('listing_id',p.listing_id,
  'listing',p.listing,'observed_at',p.observed_at,'expires_at',p.expires_at) from projected p;
$$;

create function public.monitor_shared_push_status(p_user uuid,p_endpoint text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare device monitor_private.shared_push_devices; delivery jsonb;
begin
 if p_user is null or not monitor_private.shared_push_endpoint_valid(p_endpoint) then
  raise exception 'Invalid shared alert device' using errcode='22023';
 end if;
 select * into device from monitor_private.shared_push_devices where user_id=p_user and endpoint=p_endpoint;
 if not found then return jsonb_build_object('enabled',false,'subscribedAt',null,'delivery',null); end if;
 select jsonb_build_object('state',o.state,'sentAt',o.sent_at,'receivedAt',o.device_received_at,
  'displayedAt',o.device_displayed_at,'failedAt',o.device_failed_at,'error',o.error)
 into delivery from monitor_private.shared_push_outbox o where o.device_id=device.id and o.expires_at>statement_timestamp()
 order by o.created_at desc,o.id desc limit 1;
 return jsonb_build_object('enabled',true,'subscribedAt',device.subscribed_at,'delivery',delivery);
end $$;

create function public.monitor_shared_push_subscribe(p_user uuid,p_subscription jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare endpoint_value text:=p_subscription->>'endpoint'; existing monitor_private.shared_push_devices;
begin
 if p_user is null or monitor_private.shared_push_subscription_valid(p_subscription) is not true then
  raise exception 'Invalid push subscription' using errcode='22023';
 end if;
 -- One browser endpoint can belong to only one account across both audiences.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(endpoint_value,44));
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text,43));
 if (select count(*) from (
  select endpoint from public.monitor_push_subscriptions where user_id=p_user and endpoint<>endpoint_value
  union select endpoint from monitor_private.shared_push_devices where user_id=p_user and endpoint<>endpoint_value
 ) endpoints)>=5 then raise exception 'Monitor push device limit reached (5)'; end if;
 delete from public.monitor_push_subscriptions where endpoint=endpoint_value and user_id<>p_user;
 select * into existing from monitor_private.shared_push_devices where endpoint=endpoint_value for update;
 if found and existing.user_id=p_user and existing.subscription=p_subscription then
  return public.monitor_shared_push_status(p_user,endpoint_value);
 end if;
 -- A new ID is the consent generation. Revoking/rebinding cascades every old
 -- job and seen ID, so an old in-flight result cannot mutate the new device.
 delete from monitor_private.shared_push_devices where endpoint=endpoint_value;
 insert into monitor_private.shared_push_devices(user_id,endpoint,subscription)
 values(p_user,endpoint_value,p_subscription);
 return public.monitor_shared_push_status(p_user,endpoint_value);
end $$;

-- Preserve existing personal semantics while fencing a different account's
-- shared registration. Same-account shared consent and work remain untouched.
create or replace function public.monitor_subscribe(p_user uuid,p_subscription jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare endpoint_value text:=p_subscription->>'endpoint';
begin
 if p_user is null or monitor_private.shared_push_subscription_valid(p_subscription) is not true then
  raise exception 'Invalid push subscription' using errcode='22023';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(endpoint_value,44));
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text,43));
 if (select count(*) from (
  select endpoint from public.monitor_push_subscriptions where user_id=p_user and endpoint<>endpoint_value
  union select endpoint from monitor_private.shared_push_devices where user_id=p_user and endpoint<>endpoint_value
 ) endpoints)>=5 then raise exception 'Monitor push device limit reached (5)'; end if;
 delete from monitor_private.shared_push_devices where endpoint=endpoint_value and user_id<>p_user;
 delete from public.monitor_push_subscriptions where endpoint=endpoint_value;
 insert into public.monitor_push_subscriptions(user_id,endpoint,subscription) values(p_user,endpoint_value,p_subscription);
end $$;

create function public.monitor_shared_push_unsubscribe(p_user uuid,p_endpoint text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_user is null or not monitor_private.shared_push_endpoint_valid(p_endpoint) then
  raise exception 'Invalid shared alert device' using errcode='22023';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_endpoint,44));
 delete from monitor_private.shared_push_devices where user_id=p_user and endpoint=p_endpoint;
 return jsonb_build_object('enabled',false,'subscribedAt',null,'delivery',null);
end $$;

create function public.monitor_shared_push_test(p_user uuid,p_endpoint text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare device monitor_private.shared_push_devices; job uuid; checked timestamptz:=clock_timestamp();
begin
 if p_user is null or not monitor_private.shared_push_endpoint_valid(p_endpoint) then
  raise exception 'Invalid shared alert device' using errcode='22023';
 end if;
 select * into device from monitor_private.shared_push_devices where user_id=p_user and endpoint=p_endpoint for update;
 if not found then return jsonb_build_object('jobId',null); end if;
 if device.last_test_at>checked-interval '1 minute' then
  return jsonb_build_object('jobId',null,'rateLimited',true,'retryAt',device.last_test_at+interval '1 minute');
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('shared-push-queue',45));
 if (select count(*) from monitor_private.shared_push_outbox where device_id=device.id and state in ('pending','sending') and expires_at>checked)>=50
  or (select count(*) from monitor_private.shared_push_outbox where state in ('pending','sending') and expires_at>checked)>=1000 then
  return jsonb_build_object('jobId',null,'rateLimited',true,'retryAt',checked+interval '1 minute');
 end if;
 insert into monitor_private.shared_push_outbox(device_id,kind,expires_at)
 values(device.id,'test',checked+interval '10 minutes') returning id into job;
 update monitor_private.shared_push_devices set last_test_at=checked where id=device.id;
 return jsonb_build_object('jobId',job);
end $$;

create function public.monitor_shared_push_candidates()
returns jsonb language plpgsql security definer set search_path='' as $$
declare devices jsonb;
begin
 -- A bounded fair turn for five devices. Materialize the projection once, not
 -- once per recipient. Empty scans advance fairness without storing listings.
 with selected as (
  select id from monitor_private.shared_push_devices order by last_scanned_at nulls first,id limit 5 for update skip locked
 ), scanned as (
  update monitor_private.shared_push_devices d set last_scanned_at=clock_timestamp()
  where d.id in(select id from selected) returning d.id,d.subscribed_at
 ), eligible as materialized (select * from monitor_private.shared_push_rows())
 select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'rows',coalesce(page.rows,'[]'::jsonb)) order by d.id),'[]'::jsonb)
 into devices from scanned d cross join lateral (
  select jsonb_agg(projected order by observed_at,listing_id) as rows from (
   select e.* from eligible e where e.observed_at>d.subscribed_at
    and not exists(select 1 from monitor_private.shared_push_seen seen where seen.device_id=d.id and seen.listing_id=e.listing_id)
   order by e.observed_at,e.listing_id limit 50
  ) bounded
 ) page;
 return jsonb_build_object('devices',devices);
end $$;

create function public.monitor_shared_push_enqueue(p_device uuid,p_examined text[],p_accepted text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare device monitor_private.shared_push_devices; examined integer:=0; queued integer:=0; capacity integer;
begin
 if p_device is null or p_examined is null or p_accepted is null
  or coalesce(array_ndims(p_examined),1)<>1 or coalesce(array_ndims(p_accepted),1)<>1
  or cardinality(p_examined)>50 or cardinality(p_accepted)>50
  or exists(select 1 from unnest(p_examined) id where id is null or id !~ '^[1-9][0-9]{0,19}$')
  or exists(select 1 from unnest(p_accepted) id where id is null or id !~ '^[1-9][0-9]{0,19}$' or not(id=any(p_examined)))
  or cardinality(p_examined)<>(select count(distinct id) from unnest(p_examined) id)
  or cardinality(p_accepted)<>(select count(distinct id) from unnest(p_accepted) id) then
  raise exception 'Invalid shared alert candidates' using errcode='22023';
 end if;
 select * into device from monitor_private.shared_push_devices where id=p_device for update;
 if not found then return jsonb_build_object('examined',0,'queued',0); end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('shared-push-queue',45));
 capacity:=greatest(0,least(50-(select count(*) from monitor_private.shared_push_outbox
   where device_id=device.id and state in ('pending','sending') and expires_at>statement_timestamp()),
  1000-(select count(*) from monitor_private.shared_push_outbox where state in ('pending','sending') and expires_at>statement_timestamp())));
 with eligible as materialized (
  select * from monitor_private.shared_push_rows() where listing_id=any(p_examined) and observed_at>device.subscribed_at
 ), remembered as (
  insert into monitor_private.shared_push_seen(device_id,listing_id,expires_at)
  select device.id,listing_id,expires_at from eligible
  on conflict(device_id,listing_id) do nothing returning listing_id
 ), inserted as (
  insert into monitor_private.shared_push_outbox(device_id,kind,listing_id,observed_at,expires_at)
  select device.id,'listing',e.listing_id,e.observed_at,e.expires_at from eligible e
  join remembered r on r.listing_id=e.listing_id where e.listing_id=any(p_accepted)
  order by e.observed_at,e.listing_id limit capacity
  on conflict(device_id,listing_id) do nothing returning id
 ) select (select count(*)::integer from remembered),(select count(*)::integer from inserted) into examined,queued;
 return jsonb_build_object('examined',examined,'queued',queued);
end $$;

create function public.monitor_shared_push_claim(p_limit integer,p_only uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare jobs jsonb;
begin
 if p_limit is null or p_limit not between 0 and 5 then raise exception 'Invalid push claim limit' using errcode='22023'; end if;
 delete from monitor_private.shared_push_outbox where id in (
  select id from monitor_private.shared_push_outbox where expires_at<=statement_timestamp()
   and (p_only is null or id=p_only) order by expires_at,id limit 1000 for update skip locked);
 update monitor_private.shared_push_outbox set state='failed',error='Delivery outcome unknown after final attempt'
 where state in ('pending','sending') and attempts>=5 and next_attempt_at<=clock_timestamp() and (p_only is null or id=p_only);
 with claimed as (
  update monitor_private.shared_push_outbox set state='sending',attempts=attempts+1,next_attempt_at=clock_timestamp()+interval '2 minutes'
  where id in(select id from monitor_private.shared_push_outbox where state in ('pending','sending') and attempts<5
   and expires_at>statement_timestamp() and next_attempt_at<=clock_timestamp() and (p_only is null or id=p_only)
   order by next_attempt_at,id limit p_limit for update skip locked)
  returning id,attempts
 ) select coalesce(jsonb_agg(jsonb_build_object('id',id,'attempts',attempts) order by id),'[]'::jsonb) into jobs from claimed;
 return jobs;
end $$;

create function public.monitor_shared_push_dispatch(p_job uuid,p_attempt integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare job monitor_private.shared_push_outbox; device monitor_private.shared_push_devices; projected_row jsonb;
begin
 select * into job from monitor_private.shared_push_outbox where id=p_job and attempts=p_attempt and state='sending'
  and next_attempt_at>statement_timestamp() and expires_at>statement_timestamp();
 if not found then return null; end if;
 select * into device from monitor_private.shared_push_devices where id=job.device_id;
 if not found or exists(select 1 from public.monitor_push_subscriptions p where p.endpoint=device.endpoint and p.user_id<>device.user_id) then return null; end if;
 if job.kind='listing' then
  select jsonb_set(c.projected,'{expires_at}',to_jsonb(least(job.expires_at,c.expires_at))) into projected_row
  from monitor_private.shared_push_rows() c where c.listing_id=job.listing_id and c.observed_at>device.subscribed_at
   and job.observed_at>device.subscribed_at and least(job.expires_at,c.expires_at)>statement_timestamp();
  if projected_row is null then return null; end if;
 end if;
 return jsonb_build_object('subscription',device.subscription,'kind',job.kind,'listing',projected_row,
  'receipt',jsonb_build_object('id',job.id,'token',job.receipt_token),'attempts',job.attempts);
end $$;

create function public.monitor_shared_push_finish(p_job uuid,p_attempt integer,p_state text,p_retry timestamptz default null,p_expire_device boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare job monitor_private.shared_push_outbox; device_value uuid;
begin
 if p_state is null or p_state not in ('sent','retry','discarded') or p_expire_device is null
  or (p_retry is not null and not isfinite(p_retry)) then raise exception 'Invalid shared alert outcome' using errcode='22023'; end if;
 -- Match the device-before-job lock order used by revoke/cascade. A provider
 -- response must not deadlock with a simultaneous account/device opt-out.
 select device_id into device_value from monitor_private.shared_push_outbox where id=p_job;
 if not found then return false; end if;
 perform 1 from monitor_private.shared_push_devices where id=device_value for update;
 if not found then return false; end if;
 select * into job from monitor_private.shared_push_outbox where id=p_job and attempts=p_attempt and state='sending' for update;
 if not found then return false; end if;
 if p_expire_device then
  delete from monitor_private.shared_push_devices where id=job.device_id;
  return true;
 end if;
 if p_state='discarded' or job.expires_at<=clock_timestamp() then
  delete from monitor_private.shared_push_outbox where id=job.id; return true;
 end if;
 if p_state='sent' then
  update monitor_private.shared_push_outbox set state='sent',sent_at=clock_timestamp(),error=null where id=job.id;
 else
  update monitor_private.shared_push_outbox set state=case when job.attempts>=5 then 'failed' else 'pending' end,
   next_attempt_at=greatest(clock_timestamp()+interval '1 minute',coalesce(p_retry,clock_timestamp()+interval '1 minute')),
   error=case when job.attempts>=5 then 'Shared alert delivery failed after five attempts' else 'Shared alert delivery will retry' end
  where id=job.id;
 end if;
 return true;
end $$;

create function public.monitor_shared_push_receipt(p_id uuid,p_token uuid,p_status text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if p_status is null or p_status not in ('received','displayed','failed') then return; end if;
 update monitor_private.shared_push_outbox set device_received_at=coalesce(device_received_at,clock_timestamp()),
  device_displayed_at=case when p_status='displayed' then coalesce(device_displayed_at,clock_timestamp()) else device_displayed_at end,
  device_failed_at=case when p_status='failed' then coalesce(device_failed_at,clock_timestamp()) else device_failed_at end
 where id=p_id and receipt_token=p_token and attempts>0 and expires_at>statement_timestamp()
  and next_attempt_at>statement_timestamp()-interval '1 day';
end $$;

-- One total transport budget can now be split fairly between two audiences.
-- The old no-argument claim remains compatible with its original five jobs.
create function public.monitor_push_claim_bounded(p_limit integer)
returns setof public.monitor_outbox language plpgsql security definer set search_path='' as $$
begin
 if p_limit is null or p_limit not between 0 and 5 then raise exception 'Invalid push claim limit' using errcode='22023'; end if;
 delete from public.monitor_outbox o where o.created_at<statement_timestamp()-interval '7 days'
  or exists(select 1 from public.monitor_matches m where m.monitor_id=o.monitor_id and m.listing_id=o.listing_id and m.expires_at<statement_timestamp())
  or exists(select 1 from monitor_private.retired_listing_ids d where d.monitor_id=o.monitor_id and d.listing_id=o.listing_id and d.expires_at>statement_timestamp());
 update public.monitor_outbox set state='failed',error='Delivery outcome unknown after final attempt'
 where state in ('pending','sending') and attempts>=5 and next_attempt_at<=now();
 return query update public.monitor_outbox set state='sending',attempts=attempts+1,next_attempt_at=now()+interval '2 minutes'
 where id in(select id from public.monitor_outbox where state in ('pending','sending') and next_attempt_at<=now() and attempts<5
 order by next_attempt_at limit p_limit for update skip locked) returning *;
end $$;
create or replace function public.monitor_push_claim() returns setof public.monitor_outbox
language sql security definer set search_path='' as $$ select * from public.monitor_push_claim_bounded(5); $$;

create function monitor_private.prune_shared_push()
returns jsonb language plpgsql security definer set search_path='' as $$
declare jobs integer; ids integer;
begin
 delete from monitor_private.shared_push_outbox where id in(
  select id from monitor_private.shared_push_outbox where expires_at<=statement_timestamp()
  order by expires_at,id limit 10000 for update skip locked);
 get diagnostics jobs=row_count;
 delete from monitor_private.shared_push_seen where (device_id,listing_id) in(
  select device_id,listing_id from monitor_private.shared_push_seen where expires_at<=statement_timestamp()
  order by expires_at,device_id,listing_id limit 10000 for update skip locked);
 get diagnostics ids=row_count;
 return jsonb_build_object('sharedJobs',jobs,'sharedIds',ids);
end $$;

-- Remove inherited grants as well as ordinary browser roles. Only RPCs and
-- bounded maintenance elevate; raw devices/keys and private helpers stay closed.
do $$ declare target record; begin
 for target in select p.oid::regprocedure as signature,n.nspname,p.proname from pg_proc p
  join pg_namespace n on n.oid=p.pronamespace where
   (n.nspname='public' and (p.proname like 'monitor_shared_push_%' or p.proname in ('monitor_subscribe','monitor_push_claim','monitor_push_claim_bounded')))
   or (n.nspname='monitor_private' and (p.proname like 'shared_push_%' or p.proname='prune_shared_push'))
 loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',target.signature);
  if target.nspname='public' or target.proname='prune_shared_push' then
   execute format('grant execute on function %s to service_role',target.signature);
  end if;
 end loop;
 for target in select distinct p.oid::regprocedure as signature,r.rolname
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a join pg_roles r on r.oid=a.grantee
  where a.grantee<>p.proowner and r.rolname<>'service_role' and (
   (n.nspname='public' and (p.proname like 'monitor_shared_push_%' or p.proname in ('monitor_subscribe','monitor_push_claim','monitor_push_claim_bounded')))
   or (n.nspname='monitor_private' and (p.proname like 'shared_push_%' or p.proname='prune_shared_push')))
 loop execute format('revoke all on function %s from %I',target.signature,target.rolname); end loop;
 for target in select distinct t.oid::regclass as table_name,r.rolname from pg_class t
  cross join lateral aclexplode(coalesce(t.relacl,acldefault('r',t.relowner))) a join pg_roles r on r.oid=a.grantee
  where t.oid in ('monitor_private.shared_push_devices'::regclass,'monitor_private.shared_push_seen'::regclass,'monitor_private.shared_push_outbox'::regclass)
   and a.grantee<>t.relowner
 loop execute format('revoke all on table %s from %I',target.table_name,target.rolname); end loop;
end $$;

-- Keep the existing five-minute cleanup and minute wakeup; no new scheduler or
-- source requests. Pending shared deliveries can retry while collection is idle.
do $$ begin
 if to_regprocedure('cron.schedule(text,text,text)') is not null then
  perform cron.schedule('retrade-monitor-listing-retention','*/5 * * * *',
   'select monitor_private.prune_listing_history(); select monitor_private.prune_shared_push();');
 end if;
 if to_regclass('cron.job') is not null then
  perform cron.alter_job(job_id:=(select jobid from cron.job where jobname='retrade-monitor-minute'),schedule:='* * * * *',command:=$job$
   select net.http_post(url:='https://dvnrxmdejxfuazmpnudj.supabase.co/functions/v1/monitor-service',
    headers:=jsonb_build_object('Content-Type','application/json','x-monitor-token',c.token),
    body:='{"op":"tick"}'::jsonb,timeout_milliseconds:=120000)
   from monitor_private.config c where c.id and (c.lease_until is null or c.lease_until<now()) and (
    exists(select 1 from public.monitor_recipes m where m.enabled and not m.archived and m.next_run_at<=now()
     and (m.lease_until is null or m.lease_until<now()) and public.monitor_public_due(m.user_id))
    or exists(select 1 from monitor_private.connections v where v.auto_enabled and v.trial_ends_at<=clock_timestamp())
    or exists(select 1 from public.monitor_outbox where state in ('pending','sending') and attempts<5 and next_attempt_at<=now())
    or exists(select 1 from monitor_private.shared_push_outbox where state in ('pending','sending') and attempts<5
     and expires_at>now() and next_attempt_at<=now()));
  $job$);
 end if;
end $$;

-- Read-only verification after staging release (counts only, no push secrets):
-- select count(*) as opted_in_devices from monitor_private.shared_push_devices;
-- select state,count(*) from monitor_private.shared_push_outbox group by state;
-- select count(*) from monitor_private.shared_push_outbox where expires_at<=now();
