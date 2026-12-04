-- STAGING ONLY. Read the existing collector through an explicit private
-- allowlist. No listing copies, additional scans, marks, alerts or scheduler.
do $$ begin
 if not exists(select 1 from pg_trigger where tgrelid='auth.users'::regclass
  and tgname='retrade_staging_seed_user' and not tgisinternal) then
  raise exception 'Staging seed trigger missing: do not apply this migration to production';
 end if;
end $$;

create table monitor_private.demo_feed_sources (
 monitor_id uuid primary key references public.monitor_recipes(id) on delete cascade
);
alter table monitor_private.demo_feed_sources enable row level security;
revoke all on monitor_private.demo_feed_sources from public,anon,authenticated,service_role;
grant usage on schema monitor_private to service_role;
grant select,insert,delete on monitor_private.demo_feed_sources to service_role;

-- Internal shared eligibility only. The service cannot execute this helper or
-- receive its raw payload; the public history RPC builds an exact projection.
create function monitor_private.demo_feed_candidates()
returns table(listing_id text,listing jsonb,observed_at timestamptz,expires_at timestamptz)
language sql stable security invoker set search_path='' as $$
 with first_seen as (
  select m.listing_id,
   min(least(m.observed_at,m.persisted_at,m.expires_at-interval '7 days')) as observed_at,
   min(least(m.expires_at,least(m.observed_at,m.persisted_at)+interval '7 days')) as expires_at
  from public.monitor_matches m join monitor_private.demo_feed_sources s on s.monitor_id=m.monitor_id
  group by m.listing_id
 ), candidates as (
  select distinct on (m.listing_id) m.listing_id,m.listing,f.observed_at,f.expires_at
  from public.monitor_matches m
  join monitor_private.demo_feed_sources s on s.monitor_id=m.monitor_id
  join public.monitor_recipes r on r.id=m.monitor_id and r.revision=m.revision and not r.archived
  join first_seen f on f.listing_id=m.listing_id
  where m.result->>'status'='match' and f.expires_at>statement_timestamp()
   and not exists(
    select 1 from monitor_private.retired_listing_ids d
    join monitor_private.demo_feed_sources ds on ds.monitor_id=d.monitor_id
    where d.listing_id=m.listing_id and d.expires_at>statement_timestamp()
   )
  order by m.listing_id,m.persisted_at desc,m.observed_at desc,m.monitor_id
 ) select listing_id,listing,observed_at,expires_at from candidates;
$$;
revoke all on function monitor_private.demo_feed_candidates() from public,anon,authenticated,service_role;

create function public.monitor_demo_history(p_query text default '',p_cursor jsonb default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare cursor_at timestamptz; cursor_id text; page_rows jsonb; page jsonb; last_row jsonb;
begin
 if p_query is null or length(p_query)>100 then
  raise exception 'Invalid preview history query' using errcode='22023';
 end if;
 if p_cursor is not null then
  if jsonb_typeof(p_cursor) is distinct from 'object'
   or jsonb_typeof(p_cursor->'at') is distinct from 'string'
   or jsonb_typeof(p_cursor->'id') is distinct from 'string'
   or length(p_cursor->>'at')>40 or p_cursor->>'id' !~ '^[1-9][0-9]{0,19}$'
   or (p_cursor-'at'-'id')<>'{}'::jsonb then
   raise exception 'Invalid preview history cursor' using errcode='22023';
  end if;
  begin
   cursor_at:=(p_cursor->>'at')::timestamptz;
  exception when invalid_datetime_format or datetime_field_overflow then
   raise exception 'Invalid preview history cursor' using errcode='22023';
  end;
  if cursor_at is null or not isfinite(cursor_at) then
   raise exception 'Invalid preview history cursor' using errcode='22023';
  end if;
  cursor_id:=p_cursor->>'id';
 end if;

 -- Deduplication and expiry happen before filtering/paging. A later copy in a
 -- second monitor cannot restart the seven-day clock. The existing bounded
 -- retired-ID memory also keeps that boundary after its earliest copy is pruned.
 with chosen as (
  select c.listing_id,c.listing,c.observed_at,c.expires_at,
   case when jsonb_typeof(c.listing->'title')='string' then left(c.listing->>'title',500) end as title
  from monitor_private.demo_feed_candidates() c
 ), limited as (
  select * from chosen
  where (p_query='' or strpos(lower(coalesce(title,'')||' '||listing_id),lower(p_query))>0)
   and (p_cursor is null or (observed_at,listing_id)<(cursor_at,cursor_id))
  order by observed_at desc,listing_id desc limit 51
 ), projected as (
  select listing_id,observed_at,expires_at,jsonb_build_object(
   'id',listing_id,'url','https://www.vinted.co.uk/items/'||listing_id,'title',title,
   'brand',case when jsonb_typeof(listing->'brand')='string' then left(listing->>'brand',200) end,
   'currency',case when jsonb_typeof(listing->'currency')='string' and listing->>'currency' ~ '^[A-Z]{3}$' then listing->>'currency' end,
   'itemPricePence',case when jsonb_typeof(listing->'itemPricePence')='number' then
    case when (listing->>'itemPricePence')::numeric between 0 and 100000000
     and trunc((listing->>'itemPricePence')::numeric)=(listing->>'itemPricePence')::numeric
     then listing->'itemPricePence' end end,
   'condition',case when jsonb_typeof(listing->'condition')='string'
    and listing->>'condition' in ('new','very_good','good','satisfactory') then listing->>'condition' end,
   'imageUrls',coalesce((
    select jsonb_agg(image_url order by first_position) from (
     select image_url,min(ordinality) as first_position from (
      select value#>>'{}' as image_url,ordinality
      from jsonb_array_elements(case when jsonb_typeof(listing->'imageUrls')='array'
       then listing->'imageUrls' else '[]'::jsonb end) with ordinality
      where jsonb_typeof(value)='string' and length(value#>>'{}')<=2048
     ) images
     where image_url ~ '^https://([a-z0-9-]+\.)*vinted\.net/[^[:space:]]+$'
      and strpos(image_url,chr(92))=0
     group by image_url order by min(ordinality) limit 8
    ) bounded_images
   ),'[]'::jsonb),
   'observedAt',observed_at
  ) as listing from limited
 ) select coalesce(jsonb_agg(jsonb_build_object('listing_id',listing_id,'listing',listing,
  'observed_at',observed_at,'expires_at',expires_at) order by observed_at desc,listing_id desc),'[]'::jsonb)
 into page_rows from projected;
 select coalesce(jsonb_agg(value order by ordinality),'[]'::jsonb) into page
 from jsonb_array_elements(page_rows) with ordinality where ordinality<=50;
 last_row:=page->49;
 return jsonb_build_object('rows',page,'nextCursor',case when jsonb_array_length(page_rows)>50
  then jsonb_build_object('at',last_row->>'observed_at','id',last_row->>'listing_id') else null end);
end $$;

create function public.monitor_demo_feed_status()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare sources integer; running integer; healthy integer; limited integer; checked_at timestamptz;
 found_at timestamptz; state text; detail text;
begin
 select count(*)::integer,
  count(*) filter(where r.enabled and c.auto_enabled and (c.trial_ends_at is null or c.trial_ends_at>statement_timestamp()))::integer,
  count(*) filter(where r.enabled and c.auto_enabled and (c.trial_ends_at is null or c.trial_ends_at>statement_timestamp())
   and c.state='verified' and c.scan_status in ('ready','limited') and c.scan_checked_at>=statement_timestamp()-interval '3 minutes'
   and r.status in ('ready','limited') and r.last_success_at>=statement_timestamp()-interval '3 minutes'
   and r.last_success_at<=statement_timestamp())::integer,
  count(*) filter(where r.status='limited' or c.scan_status='limited')::integer,
  max(r.last_success_at) filter(where isfinite(r.last_success_at) and r.last_success_at<=statement_timestamp())
 into sources,running,healthy,limited,checked_at
 from monitor_private.demo_feed_sources s join public.monitor_recipes r on r.id=s.monitor_id and not r.archived
 left join monitor_private.connections c on c.user_id=r.user_id;
 select max(observed_at) into found_at from monitor_private.demo_feed_candidates();
 if sources=0 then
  state:='blocked';detail:='The shared live preview is not configured yet.';
 elsif running=0 then
  state:='paused';detail:='Shared collection is paused. Retained finds expire after seven days.';
 elsif healthy=sources then
  state:='ready';detail:=case when limited>0
   then 'Shared camera searches are collecting with partial coverage. Check availability and the final price on Vinted.'
   else 'Shared camera searches are collecting. Check availability and the final price on Vinted.' end;
 else
  state:='degraded';detail:='Some shared searches are paused or delayed. Available finds may be incomplete.';
 end if;
 return jsonb_build_object('status',state,'message',detail,'checkedAt',checked_at,'retryAt',null,'lastFoundAt',found_at);
end $$;
revoke all on function public.monitor_demo_history(text,jsonb),public.monitor_demo_feed_status() from public,anon,authenticated;
grant execute on function public.monitor_demo_history(text,jsonb),public.monitor_demo_feed_status() to service_role;

-- A project can have additional ALTER DEFAULT PRIVILEGES grants. Narrow only
-- these new objects, rather than assuming that PUBLIC/anon/authenticated cover
-- every inherited recipient or changing defaults for unrelated application code.
do $$ declare target record; begin
 for target in
  select distinct p.oid::regprocedure as signature,r.rolname
  from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  join pg_roles r on r.oid=a.grantee
  where p.oid in ('monitor_private.demo_feed_candidates()'::regprocedure,
   'public.monitor_demo_history(text,jsonb)'::regprocedure,'public.monitor_demo_feed_status()'::regprocedure)
   and a.grantee<>p.proowner and (r.rolname<>'service_role' or p.oid='monitor_private.demo_feed_candidates()'::regprocedure)
 loop
  execute format('revoke all on function %s from %I',target.signature,target.rolname);
 end loop;
 for target in
  select distinct r.rolname from pg_class t cross join lateral aclexplode(coalesce(t.relacl,acldefault('r',t.relowner))) a
  join pg_roles r on r.oid=a.grantee
  where t.oid='monitor_private.demo_feed_sources'::regclass and a.grantee<>t.relowner and r.rolname<>'service_role'
 loop
  execute format('revoke all on monitor_private.demo_feed_sources from %I',target.rolname);
 end loop;
end $$;

-- The operator configures exact authorised source IDs after staging deployment.
-- This migration starts with an empty allowlist and never infers an owner.
-- Verification: select public.monitor_demo_feed_status();
-- select public.monitor_demo_history('',null);
