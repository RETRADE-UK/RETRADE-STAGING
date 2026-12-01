-- A successful public-session check can return the same short-lived cookie.
-- Bound only our own five-minute begin cooldown to that usable expiry, with a
-- one-minute floor. Explicit provider retry times and unsuccessful states keep
-- their existing cooldowns, ownership, generation and active-attempt guards.
create or replace function public.monitor_connection_finish(p_user uuid,p_attempt uuid,p_generation uuid,p_state text,
 p_ciphertext jsonb default null,p_expires timestamptz default null,p_retry timestamptz default null) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 if p_state not in ('verified','reconnect','blocked','rate_limited','unavailable') then raise exception 'Monitor connection state invalid'; end if;
 if p_state='verified' and (p_ciphertext is null or p_expires<=now() or p_expires is null) then raise exception 'Monitor connection response invalid'; end if;
 update monitor_private.connections set ciphertext=coalesce(p_ciphertext,ciphertext),state=p_state,
 checked_at=now(),expires_at=p_expires,attempt=null,lease_until=null,
 retry_at=case when source_mode='public' and p_state='verified'
  then greatest(p_retry,least(retry_at,greatest(now()+interval '1 minute',p_expires)))
  else greatest(retry_at,p_retry) end
 where user_id=p_user and attempt=p_attempt and generation=p_generation and state='testing' and lease_until>now();
 return found;
end $$;

-- Project the automatic worker's unusable-session window honestly. This is a
-- read-only display state: no authorization, failures, retry schedule or stored
-- provider response changes. The 30-second window matches the worker fallback.
create or replace function public.monitor_connection_status(p_user uuid) returns jsonb
language sql security invoker set search_path='' as $$
 with current_connection as (
  select c.*,auto_enabled and (trial_ends_at is null or trial_ends_at>clock_timestamp()) as automatic_active
  from monitor_private.connections c where user_id=p_user and source_mode='public'
 ), display_connection as (
  select c.*,automatic_active and state='verified'
   and (expires_at is null or expires_at<=now()+interval '30 seconds') as awaiting_renewal
  from current_connection c
 )
 select coalesce((select jsonb_build_object('mode',source_mode,
 'state',case when state='testing' and lease_until<=now() then 'unavailable' else state end,
 'checkedAt',checked_at,'retryAt',retry_at,'expiresAt',expires_at,'stored',ciphertext is not null,
 'checkRetryAt',(select next_attempt_at from monitor_private.session_checks where user_id=p_user),
 'searchStatus',search_status,'searchCheckedAt',search_checked_at,'searchHttpStatus',search_http_status,
 'canStart',state='verified' and search_status='ready' and search_checked_at>now()-interval '5 minutes' and expires_at>now()+interval '30 seconds',
 'trialStartedAt',trial_started_at,'trialEndsAt',trial_ends_at,'scanChecks',scan_checks,'scanErrors',scan_errors,'automatic',automatic_active,
 'scanStatus',case when awaiting_renewal then 'degraded' else scan_status end,
 'scanMessage',case when awaiting_renewal then
  case when greatest(retry_at,scan_retry_at)>now()
   then 'Catalogue session is expiring or expired. Waiting for the scheduled renewal retry.'
   else 'Catalogue session needs renewal. Waiting for the next automatic check.' end
  else scan_message end,
 'scanCheckedAt',scan_checked_at,
 'scanRetryAt',case when awaiting_renewal then
  case when greatest(retry_at,scan_retry_at)>now() then greatest(retry_at,scan_retry_at) end
  else scan_retry_at end,'scanRequests',scan_requests)
 from display_connection),jsonb_build_object('mode','public','state','disconnected','stored',false,'automatic',false));
$$;

revoke all on function public.monitor_connection_finish(uuid,uuid,uuid,text,jsonb,timestamptz,timestamptz),
 public.monitor_connection_status(uuid) from public,anon,authenticated;
grant execute on function public.monitor_connection_finish(uuid,uuid,uuid,text,jsonb,timestamptz,timestamptz),
 public.monitor_connection_status(uuid) to service_role;

-- Read-only deployment verification:
-- select pg_get_functiondef('public.monitor_connection_finish(uuid,uuid,uuid,text,jsonb,timestamptz,timestamptz)'::regprocedure);
-- select pg_get_functiondef('public.monitor_connection_status(uuid)'::regprocedure);
