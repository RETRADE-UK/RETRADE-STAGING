-- Preserve saved finds and the current scan baseline on pricing-only edits.
-- Based on 20261201204453_monitor_restart_baseline. The existing owner and
-- revision checks, read permissions and restart behaviour stay in force.
create or replace function public.monitor_save(p_user uuid,p_id uuid,p_revision integer,p_data jsonb,p_preset text default null)
returns public.monitor_recipes language plpgsql security definer set search_path='' as $$
declare m public.monitor_recipes; changed boolean; stale_resume boolean; pricing_only boolean;
 display_fields text[] := array['learnFromSales'];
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
  -- Product targets are display preferences. Legacy camera scoring still
  -- depends on the threshold, so it retains the original baseline rule.
  if m.recipe ? 'productType' and not (m.recipe ? 'cameraMode') then
   display_fields := array_append(display_fields,'minProfitPence');
  end if;
  changed:=(m.recipe - display_fields) <> ((p_data->'recipe') - display_fields);
  pricing_only:=not changed and m.recipe <> (p_data->'recipe')
   and m.name = p_data->>'name' and m.enabled = (p_data->>'enabled')::boolean
   and m.notifications = (p_data->>'notifications')::boolean
   and m.archived = (p_data->>'archived')::boolean;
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
  if pricing_only then
   update public.monitor_outbox set revision=m.revision
    where monitor_id=p_id and revision=p_revision and state in ('pending','sending');
  else
   delete from public.monitor_outbox where monitor_id=p_id and state in ('pending','sending');
  end if;
  if not changed then
   update public.monitor_matches set revision=m.revision where monitor_id=p_id and revision=p_revision;
   update public.monitor_comparisons set revision=m.revision where monitor_id=p_id and revision=p_revision;
  end if;
 end if;
 return m;
end $$;

revoke all on function public.monitor_save(uuid,uuid,integer,jsonb,text) from public,anon,authenticated;
grant execute on function public.monitor_save(uuid,uuid,integer,jsonb,text) to service_role;
