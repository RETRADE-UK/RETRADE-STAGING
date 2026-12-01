-- A long pause must not turn the current catalogue into a burst of "new" alerts.
-- Existing history and notification preferences are retained. New scans rebuild
-- their silent baseline; feed-only monitoring does not require push consent.
create or replace function public.monitor_trial_start(p_user uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.monitor_recipes where user_id=p_user and enabled and not archived
  and coalesce((recipe->>'setupRequired')::boolean,false)=false) then
  raise exception 'Enable a completed monitor before starting the trial';
 end if;
 update monitor_private.connections set auto_enabled=true,trial_started_at=clock_timestamp(),
  trial_ends_at=clock_timestamp()+interval '12 hours',scan_status='waiting',
  scan_message='Starting 12-hour trial. New or stale searches build a silent baseline.',
  scan_checks=0,scan_errors=0,scan_failures=0,scan_retry_at=null
 where user_id=p_user and source_mode='public' and state='verified' and search_status='ready'
  and search_checked_at>now()-interval '5 minutes' and expires_at>now()+interval '30 seconds';
 if not found then raise exception 'Check catalogue access successfully before starting the trial'; end if;
 delete from public.monitor_outbox o using public.monitor_recipes m
 where o.monitor_id=m.id and m.user_id=p_user and m.enabled and not m.archived
  and (m.last_success_at is null or m.last_success_at<now()-interval '15 minutes')
  and o.state in ('pending','sending');
 update public.monitor_recipes set baseline_at=null,catalog_seen_ids='{}'::text[],catalog_revision=revision,
  status='waiting',message='Restarting after a pause. Existing listings form a silent baseline.',
  next_run_at=now(),lease_token=null,lease_until=null
 where user_id=p_user and enabled and not archived
  and (last_success_at is null or last_success_at<now()-interval '15 minutes');
 return public.monitor_connection_status(p_user);
end $$;

-- The same restart rule applies when one paused monitor is enabled during an
-- already running trial. Metadata-only edits preserve current overlap IDs.
create or replace function public.monitor_save(p_user uuid,p_id uuid,p_revision integer,p_data jsonb,p_preset text default null)
returns public.monitor_recipes language plpgsql security definer set search_path='' as $$
declare m public.monitor_recipes; changed boolean; stale_resume boolean;
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text,42));
 if p_preset is not null then
  select * into m from public.monitor_recipes where user_id=p_user and preset_key=p_preset;
  if found then return m; end if;
 end if;
 if p_id is null then
  if (select count(*) from public.monitor_recipes where user_id=p_user)>=30 then raise exception 'Monitor limit reached (30)'; end if;
  insert into public.monitor_recipes(user_id,name,recipe,enabled,notifications,archived,preset_key)
  values(p_user,p_data->>'name',p_data->'recipe',(p_data->>'enabled')::boolean,(p_data->>'notifications')::boolean,(p_data->>'archived')::boolean,p_preset) returning * into m;
 else
  select * into m from public.monitor_recipes where id=p_id and user_id=p_user for update;
  if not found then raise exception 'Monitor not found'; end if;
  if m.revision<>p_revision then raise exception 'Monitor changed elsewhere. Refresh before saving.'; end if;
  changed:=m.recipe<>p_data->'recipe';
  stale_resume:=(p_data->>'enabled')::boolean and not (p_data->>'archived')::boolean
   and (not m.enabled or m.archived) and (m.last_success_at is null or m.last_success_at<now()-interval '15 minutes');
  update public.monitor_recipes set name=p_data->>'name',recipe=p_data->'recipe',
   enabled=(p_data->>'enabled')::boolean,notifications=(p_data->>'notifications')::boolean,archived=(p_data->>'archived')::boolean,
   revision=revision+1,baseline_at=case when changed or stale_resume then null else baseline_at end,
   catalog_seen_ids=case when changed or stale_resume then '{}'::text[] else catalog_seen_ids end,
   catalog_revision=case when changed or stale_resume or catalog_revision=revision then revision+1 else catalog_revision end,
   status=case when changed or stale_resume then 'waiting' else status end,
   message=case when stale_resume then 'Restarting after a pause. Existing listings form a silent baseline.' when changed then null else message end,
   next_run_at=now(),lease_token=null,lease_until=null,updated_at=now()
   where id=p_id returning * into m;
  delete from public.monitor_outbox where monitor_id=p_id and state in ('pending','sending');
  if not changed then
   update public.monitor_matches set revision=m.revision where monitor_id=p_id and revision=p_revision;
   update public.monitor_comparisons set revision=m.revision where monitor_id=p_id and revision=p_revision;
  end if;
 end if;
 return m;
end $$;

-- Read-only deployment verification:
-- select pg_get_functiondef('public.monitor_trial_start(uuid)'::regprocedure);
-- select pg_get_functiondef('public.monitor_save(uuid,uuid,integer,jsonb,text)'::regprocedure);
