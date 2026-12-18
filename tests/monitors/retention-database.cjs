/* Real PostgreSQL semantics in isolated WASM; no hosted data or marketplace calls. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {PGlite} = require('@electric-sql/pglite');

(async () => {
  const db = new PGlite();
  let cases = 0;
  const check = async (name, fn) => {try {await fn(); cases++;} catch (error) {error.message = name + ': ' + error.message; throw error;}};
  const a = '11111111-1111-4111-8111-111111111111', b = '22222222-2222-4222-8222-222222222222';
  const monitor = '33333333-3333-4333-8333-333333333333', other = '44444444-4444-4444-8444-444444444444';
  const subscription = '55555555-5555-4555-8555-555555555555', token = '66666666-6666-4666-8666-666666666666';
  const rpc = async (name, args = []) => (await db.query('select public.' + name + '(' + args.map((_, i) => '$' + (i + 1)).join(',') + ') as value', args)).rows[0].value;
  const asRole = async (role, fn) => {await db.exec('set role ' + role); try {return await fn();} finally {await db.exec('reset role');}};
  const prune = async () => (await db.query('select monitor_private.prune_listing_history() as value')).rows[0].value;
  const count = async (table, suffix = '') => (await db.query('select count(*)::int as n from ' + table + ' ' + suffix)).rows[0].n;
  const history = (filter = 'all', user = a) => rpc('monitor_history', [user, monitor, filter, '', null]);
  const observation = id => ({listing: {id, title: 'Canon 600D', observedAt: new Date().toISOString()}, result: {status: 'match', warnings: []}});
  const commit = async (id, revision = 1) => {
    await db.query("update public.monitor_recipes set lease_token=$1,lease_until=now()+interval '1 minute',revision=$2 where id=$3", [token, revision, monitor]);
    return rpc('monitor_commit', [monitor, revision, token, [observation(id)], true, 1]);
  };

  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated;
    insert into auth.users values('${a}'),('${b}');`);
  for (const name of ['20260924092111_monitor_mvp.sql', '20260928230920_monitor_recovery_audit.sql',
    '20261005205508_monitor_history_inbox.sql', '20261006073348_monitor_session_check.sql',
    '20261006202339_monitor_connection.sql', '20261006211333_monitor_automatic.sql',
    '20261007015143_monitor_matching_only.sql', '20261007102423_monitor_bounded_trial.sql',
    '20261007112431_monitor_connection_health.sql', '20261007212645_monitor_public_catalogue.sql',
    '20261007214530_monitor_catalogue_overlap.sql', '20261008060431_monitor_session_continuity.sql',
    '20261201204453_monitor_restart_baseline.sql', '20261201215131_monitor_session_renewal.sql']) {
    await db.exec(fs.readFileSync('supabase/migrations/' + name, 'utf8'));
  }
  await db.exec(`create schema cron;
    create table cron.job(jobid bigint primary key,jobname text unique,schedule text,command text);
    create table cron.job_run_details(runid bigserial primary key,jobid bigint,status text,start_time timestamptz,end_time timestamptz);
    create function cron.schedule(p_name text,p_schedule text,p_command text) returns bigint language plpgsql as $$
    declare result bigint;
    begin
      insert into cron.job(jobid,jobname,schedule,command) values((select coalesce(max(jobid),0)+1 from cron.job),p_name,p_schedule,p_command)
      on conflict(jobname) do update set schedule=excluded.schedule,command=excluded.command returning jobid into result;
      return result;
    end $$;
    insert into cron.job values(1,'retrade-monitor-minute','* * * * *','select 1;'),(2,'unrelated-backup','0 0 * * *','select 2;');
    create table public.stock_records(id integer primary key,payload jsonb,created_at timestamptz);
    insert into public.stock_records values(1,'{"purchase":"keep","accounting":"keep"}',now()-interval '2 years');
    insert into public.monitor_recipes(id,user_id,name,recipe,enabled,notifications,revision,baseline_at,catalog_revision,catalog_seen_ids)
      values('${monitor}','${a}','Retention test','{}',true,true,1,now()-interval '1 day',1,array['100','101']),
       ('${other}','${b}','Other owner','{}',false,false,1,null,1,'{}');
    insert into public.monitor_push_subscriptions(id,user_id,endpoint,subscription) values('${subscription}','${a}','https://web.push.apple.com/synthetic','{}');
    insert into public.monitor_matches(monitor_id,revision,listing_id,listing,result,baseline,observed_at,confirmed_at)
      values('${monitor}',1,'100','{"title":"Expired saved camera"}','{"status":"match"}',false,now()-interval '8 days',now()-interval '8 days'),
       ('${monitor}',2,'100','{"title":"Same old identity after a rule edit"}','{"status":"match"}',true,now()-interval '1 day',now()-interval '1 day'),
       ('${monitor}',1,'101','{"title":"Recent camera"}','{"status":"match"}',false,now()-interval '6 days 23 hours',now()-interval '6 days 23 hours'),
       ('${monitor}',1,'102','{"title":"Expired pending camera"}','{"status":"pending"}',false,now()-interval '8 days',null),
       ('${other}',1,'106','{"title":"Other owner recent camera"}','{"status":"match"}',true,now(),now());
    insert into public.monitor_matches(monitor_id,revision,listing_id,listing,result,baseline,observed_at,persisted_at)
      values('${monitor}',1,'103','{"title":"Legacy future date"}','{"status":"match"}',true,now()+interval '1 day',now()-interval '8 days');
    insert into public.monitor_item_state(monitor_id,listing_id,saved,read_at) values
      ('${monitor}','100',true,now()),('${monitor}','101',true,null),('${monitor}','104',true,now());
    insert into public.monitor_comparisons(monitor_id,revision,listing_id,discord_at) values
      ('${monitor}',1,'100',now()-interval '8 days'),('${monitor}',1,'101',now()-interval '6 days'),('${monitor}',1,'105',now()-interval '8 days');
    insert into public.monitor_outbox(subscription_id,monitor_id,revision,listing_id,payload,state,next_attempt_at) values
      ('${subscription}','${monitor}',1,'100','{"body":"expired"}','pending',now()),
      ('${subscription}','${monitor}',1,'102','{"body":"expired pending"}','sending',now()),
      ('${subscription}','${monitor}',1,'101','{"body":"recent"}','pending',now()),
      ('${subscription}',null,null,null,'{"body":"old status"}','sent',now()-interval '8 days');
    insert into cron.job_run_details(jobid,status,start_time,end_time)
      select 1,'succeeded',now()-interval '8 days',now()-interval '8 days' from generate_series(1,10005);
    insert into cron.job_run_details(jobid,status,start_time,end_time) values
      (1,'failed',now()-interval '8 days',now()-interval '8 days'),
      (1,'succeeded',now()-interval '1 day',now()-interval '1 day'),
      (1,'running',now()-interval '8 days',null),
      (2,'succeeded',now()-interval '8 days',now()-interval '8 days'),
      (999,'succeeded',now()-interval '8 days',now()-interval '8 days');`);
  await db.exec(fs.readFileSync('supabase/migrations/20261203224005_monitor_tick_observability.sql', 'utf8'));
  await db.exec(fs.readFileSync('supabase/migrations/20261204131605_monitor_listing_retention.sql', 'utf8'));
  await db.exec(fs.readFileSync('supabase/migrations/20261218115700_monitor_pricing_preferences.sql', 'utf8'));

  await check('each owner retains finds on pricing edits, with a fresh baseline for new matching rules', async () => {
    const {monitorInput}=await import('../../worker/monitors/src/service-validation.mjs');
    const config=monitorInput({name:'Pocket phones',enabled:true,notifications:true,archived:false,
      recipe:{kind:'custom',productType:'phone',searchTerms:['iPhone 15'],customModels:['iPhone 15'],minProfitPence:5000}});
    const save=async (owner,recipe,rev,id)=>(await db.query('select * from public.monitor_save($1,$2,$3,$4)',
      [owner,id,rev,{...config,recipe}])).rows[0];
    await db.exec('begin');
    await db.exec('set local role service_role');
    const {id}=await save(a,config.recipe,null,null);
    assert.equal((await save(b,config.recipe,null,null)).user_id,b);
    await db.exec('reset role');
    const readAlert=()=>db.query("select revision,state from public.monitor_outbox where monitor_id=$1 and listing_id='101'",[id]);
    const feed=(filter='all')=>rpc('monitor_history',[a,id,filter,'',null]);
    await db.query("update public.monitor_recipes set baseline_at=now(),catalog_revision=1,catalog_seen_ids=array['100','101'] where id=$1",[id]);
    await db.query("insert into public.monitor_matches(monitor_id,revision,listing_id,listing,result,baseline,observed_at,confirmed_at) values($1,1,'101',$2,$3,false,now(),now())",
      [id,{title:'iPhone 15'},{status:'match'}]);
    await db.query("insert into public.monitor_item_state(monitor_id,listing_id,saved) values($1,'101',true)",[id]);
    await db.query("insert into public.monitor_outbox(subscription_id,monitor_id,revision,listing_id,payload) values($1,$2,1,'101','{}')",[subscription,id]);
    const learningOff={...config.recipe,learnFromSales:false};
    const saved=await save(a,learningOff,1,id);
    assert.equal(saved.revision,2);
    assert.equal(saved.recipe.learnFromSales,false);
    assert(saved.baseline_at);
    assert.deepEqual(saved.catalog_seen_ids,['100','101']);
    assert.deepEqual((await feed('saved')).rows.map(r=>r.listing_id),['101']);
    const raised={...learningOff,minProfitPence:8500};
    const next=await save(a,raised,2,id);
    assert.deepEqual(next.baseline_at,saved.baseline_at);
    assert.deepEqual((await readAlert()).rows,[{revision:3,state:'pending'}]);
    assert.equal((await feed()).rows[0].revision,3);
    assert.equal((await rpc('monitor_history',[b,other,'all','',null])).rows[0].listing_id,'106');
    const narrowed=await save(a,{...raised,titleRejectTerms:['case']},3,id);
    assert.equal(narrowed.baseline_at,null);
    assert.deepEqual((await feed()).rows,[]);
    assert.deepEqual((await readAlert()).rows,[]);
    await db.exec('rollback');
    await assert.rejects(save(b,learningOff,1,monitor),/Monitor not found/);
    await assert.rejects(save(a,learningOff,99,monitor),/changed elsewhere/);
    await assert.rejects(asRole('authenticated',()=>save(a,learningOff,1,monitor)),/permission denied/);
    await db.exec('begin');
    const camera={kind:'custom',cameraMode:'review',minProfitPence:5000};
    await db.query('update public.monitor_recipes set recipe=$1 where id=$2',[camera,monitor]);
    assert.equal((await save(a,{...camera,minProfitPence:8500},1,monitor)).baseline_at,null);
    await db.exec('rollback');
  });

  await check('private identity data and cleanup are inaccessible to browser roles', async () => {
    for (const role of ['anon', 'authenticated']) {
      assert.equal((await db.query("select has_function_privilege($1,'monitor_private.prune_listing_history()','EXECUTE') as value", [role])).rows[0].value, false);
      await assert.rejects(asRole(role, prune), /permission denied/);
      await assert.rejects(asRole(role, () => db.query('select * from monitor_private.retired_listing_ids')), /permission denied/);
    }
    await assert.rejects(asRole('service_role', () => db.query('select * from monitor_private.retired_listing_ids')), /permission denied/);
    assert.equal((await db.query("select relrowsecurity from pg_class where oid='monitor_private.retired_listing_ids'::regclass")).rows[0].relrowsecurity, true);
    const columns = (await db.query("select column_name from information_schema.columns where table_schema='monitor_private' and table_name='retired_listing_ids' order by ordinal_position")).rows.map(r => r.column_name);
    assert.deepEqual(columns, ['monitor_id', 'listing_id', 'expires_at']);
  });
  await check('history and saved filters hide expired content before scheduled deletion', async () => {
    assert.deepEqual((await history()).rows.map(r => r.listing_id), ['101']);
    assert.deepEqual((await history('saved')).rows.map(r => r.listing_id), ['101']);
    await assert.rejects(history('all', b), /Monitor not found/);
    await assert.rejects(rpc('monitor_set_item_state', [a, monitor, '100', true, null]), /listing not found/);
    const feed = await rpc('monitor_feed_snapshot', [a, monitor, 1]);
    assert.deepEqual(feed.matches.map(r => r.listing_id), ['101']);
    assert.deepEqual(feed.discord.map(r => r.listing_id), ['101']);
    assert.deepEqual(feed.comparisonMatches.map(r => r.listing_id), ['101']);
  });
  await check('direct owner reads apply the same expiry and owner boundary', async () => {
    await db.exec(`select set_config('request.jwt.claim.sub','${a}',false)`);
    const rows = await asRole('authenticated', () => db.query('select listing_id from public.monitor_matches where revision=1 order by listing_id'));
    assert.deepEqual(rows.rows.map(r => r.listing_id), ['101']);
    const comparisons = await asRole('authenticated', () => db.query('select listing_id from public.monitor_comparisons'));
    assert.deepEqual(comparisons.rows.map(r => r.listing_id), ['101']);
  });
  await check('old queued listing and status notifications cannot be claimed', async () => {
    const claimed = (await asRole('service_role', () => db.query('select * from public.monitor_push_claim()'))).rows;
    assert.deepEqual(claimed.map(r => r.listing_id), ['101']);
    assert.equal(await count('public.monitor_outbox'), 1);
  });
  await check('rediscovery and pending promotion cannot revive an expired payload before cleanup', async () => {
    assert.equal(await commit('100'), true);
    assert.equal(await commit('102'), true);
    assert.equal(await count('public.monitor_outbox'), 1);
    assert.deepEqual((await history()).rows.map(r => r.listing_id), ['101']);
    assert.equal((await db.query("select listing->>'title' as title from public.monitor_matches where monitor_id=$1 and revision=1 and listing_id='100'", [monitor])).rows[0].title, 'Expired saved camera');
  });
  let beforeRecipe, firstCleanup;
  await check('cleanup removes old payloads and saved state, without rewriting active recipes or business data', async () => {
    beforeRecipe = (await db.query('select * from public.monitor_recipes order by id')).rows;
    firstCleanup = await asRole('service_role', prune);
    assert.equal(firstCleanup.matches, 4, 'all revisions of the old identity leave together');
    assert.equal(firstCleanup.comparisons, 2);
    assert.equal(firstCleanup.itemState, 2, 'expired saved and orphan bookmarks leave');
    assert.equal(firstCleanup.cronRuns, 10000, 'scheduler backlog is bounded per call');
    assert.deepEqual((await db.query('select * from public.monitor_recipes order by id')).rows, beforeRecipe);
    assert.equal(await count('public.stock_records'), 1);
    assert.equal(await count('public.monitor_matches'), 2);
    assert.equal(await count('public.monitor_item_state'), 1);
    assert.deepEqual((await history('saved')).rows.map(r => r.listing_id), ['101']);
  });
  await check('completed monitor logs expire; current, running, unrelated and orphan logs remain', async () => {
    const second = await prune();
    assert.equal(second.cronRuns, 6);
    const logs = (await db.query('select jobid,status from cron.job_run_details order by jobid,status')).rows;
    assert.deepEqual(logs, [{jobid: 1, status: 'running'}, {jobid: 1, status: 'succeeded'}, {jobid: 2, status: 'succeeded'}, {jobid: 999, status: 'succeeded'}]);
    const jobs = (await db.query('select jobname,schedule,command from cron.job order by jobid')).rows;
    assert.deepEqual(jobs.find(j => j.jobname === 'retrade-monitor-listing-retention'), {
      jobname: 'retrade-monitor-listing-retention', schedule: '*/5 * * * *', command: 'select monitor_private.prune_listing_history();'});
    assert.equal(jobs.find(j => j.jobname === 'retrade-monitor-minute').command, 'select 1;');
    assert.deepEqual(await prune(), {matches: 0, outbox: 0, comparisons: 0, itemState: 0, dedupIds: 0, cronRuns: 0});
  });
  await check('retired identities suppress payload resurrection and duplicate alerts after cleanup and rule edits', async () => {
    assert.equal(await commit('100'), true);
    assert.equal(await commit('100', 2), true);
    assert.equal(await count('public.monitor_matches', "where listing_id='100'"), 0);
    assert.equal(await count('public.monitor_outbox'), 1);
    await db.query('update public.monitor_recipes set revision=1 where id=$1', [monitor]);
    await db.query("insert into public.monitor_matches(monitor_id,revision,listing_id,listing,result,baseline,observed_at) values($1,2,'101','{}','{\"status\":\"match\"}',true,now())", [monitor]);
    const dates = (await db.query("select expires_at from public.monitor_matches where monitor_id=$1 and listing_id='101' order by revision", [monitor])).rows;
    assert.equal(dates.length, 2); assert.deepEqual(dates[0], dates[1], 'rule revisions do not restart the seven-day clock');
  });
  await check('new listing inserts remain useful and baseline/delivery semantics survive retention', async () => {
    assert.equal(await commit('200'), true);
    assert.equal(await count('public.monitor_outbox', "where listing_id='200'"), 1);
    assert.equal(await commit('200'), true);
    assert.equal(await count('public.monitor_outbox', "where listing_id='200'"), 1);
    await db.query('update public.monitor_recipes set baseline_at=null where id=$1', [monitor]);
    await commit('201');
    assert.equal(await count('public.monitor_outbox', "where listing_id='201'"), 0, 'baseline remains silent');
    await assert.rejects(db.query("insert into public.monitor_matches(monitor_id,revision,listing_id,listing,result,baseline,observed_at) values($1,1,'202','{}','{}',true,'infinity')", [monitor]), /Invalid monitor observation time/);
  });
  await check('real automatic and saved-session RPCs cannot alert or reinsert a retired identity', async () => {
    const generation = '77777777-7777-4777-8777-777777777777';
    await db.query("insert into monitor_private.connections(user_id,source_mode,state,generation,ciphertext,auto_enabled,expires_at,trial_ends_at) values($1,'public','verified',$2,'{}',true,now()+interval '1 hour',now()+interval '1 hour')", [a, generation]);
    await db.query("update public.monitor_recipes set baseline_at=now(),lease_token=$1,lease_until=now()+interval '1 minute',revision=1 where id=$2", [token, monitor]);
    const items = [observation('203'), observation('100'), observation('102'), observation('204')];
    assert.equal(await rpc('monitor_catalog_commit', [a, generation, monitor, 1, token, items, items.map(x => x.listing.id), true, 1]), true);
    assert.equal(await count('public.monitor_outbox', "where listing_id in ('100','102')"), 0);
    assert.equal(await count('public.monitor_matches', "where listing_id in ('100','102')"), 0);
    assert.equal(await count('public.monitor_outbox', "where listing_id in ('203','204')"), 2, 'suppressed rows cannot inherit the preceding fresh result');
    const attempt = await rpc('monitor_session_claim', [a]);
    const sample = observation('100'); sample.listing.captureMode = 'session_check';
    const result = await rpc('monitor_saved_session_finish', [a, generation, attempt.checkId, monitor, 1, 'sample_received', 200, 1, [sample], null]);
    assert.equal(result.saved, 0);
    assert.equal(await count('public.monitor_matches', "where listing_id='100'"), 0);
    assert.equal(await count('public.monitor_outbox', "where listing_id='100'"), 0);
  });
  await check('compact identity memory expires and is capped at 5000 per monitor', async () => {
    await db.query("insert into monitor_private.retired_listing_ids(monitor_id,listing_id,expires_at) values($1,'900',now()-interval '1 second'),($1,'901',now()+interval '1 day')", [monitor]);
    await commit('901');
    assert.equal(await count('public.monitor_matches', "where listing_id='901'"), 0);
    assert.equal((await db.query("select expires_at>now()+interval '29 days' as refreshed from monitor_private.retired_listing_ids where monitor_id=$1 and listing_id='901'", [monitor])).rows[0].refreshed, true);
    assert.equal((await prune()).dedupIds, 1);
    await commit('900');
    assert.equal(await count('public.monitor_matches', "where listing_id='900'"), 1, 'a bounded memory does not block identities forever');
    await db.query("insert into monitor_private.retired_listing_ids(monitor_id,listing_id,expires_at) select $1,g::text,now()+interval '20 days' from generate_series(10000,15100) g", [monitor]);
    await prune();
    assert.equal(await count('monitor_private.retired_listing_ids'), 5000);
  });
  await check('large old listing backlog drains in bounded batches while all old content stays hidden', async () => {
    // Seed pre-existing data without the new guard, as an earlier release could.
    await db.exec('alter table public.monitor_matches disable trigger monitor_match_retention_guard');
    await db.query("insert into public.monitor_matches(monitor_id,revision,listing_id,listing,result,baseline,observed_at,expires_at) select $1,1,g::text,'{}','{\"status\":\"match\"}',true,now()-interval '8 days',now()-interval '1 day' from generate_series(20000,21000) g", [monitor]);
    await db.exec('alter table public.monitor_matches enable trigger monitor_match_retention_guard');
    assert.equal((await prune()).matches, 1000);
    assert.equal(await count('public.monitor_matches', "where observed_at<now()-interval '7 days'"), 1);
    assert.equal((await history()).rows.some(r => Number(r.listing_id) >= 20000), false);
    assert.equal((await prune()).matches, 1);
    assert.equal(await count('monitor_private.retired_listing_ids'), 5000);
  });
  await db.close();
  console.log(`Monitor retention database: ${cases} cases passed (expiry, payload deletion, dedup, delivery, permissions and scheduler logs).`);
})().catch(error => {console.error(error); process.exit(1);});
