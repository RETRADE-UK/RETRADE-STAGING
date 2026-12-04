/* Separate shared-feed consent and delivery: real SQL, synthetic data only. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {PGlite} = require('@electric-sql/pglite');

(async () => {
  const db = new PGlite();
  let cases = 0;
  const ownerA = '11111111-1111-4111-8111-111111111111', ownerB = '22222222-2222-4222-8222-222222222222';
  const viewer = '33333333-3333-4333-8333-333333333333', other = '88888888-8888-4888-8888-888888888888';
  const sourceA = '44444444-4444-4444-8444-444444444444', sourceB = '55555555-5555-4555-8555-555555555555';
  const foreign = '66666666-6666-4666-8666-666666666666', benchmark = '77777777-7777-4777-8777-777777777777';
  const privateValue = 'PRIVATE_COLLECTOR_CANARY', disabled = {enabled: false, subscribedAt: null, delivery: null};
  const subscription = (name = 'viewer', key = 'A') => ({endpoint: 'https://fcm.googleapis.com/fcm/send/' + name,
    keys: {p256dh: key.repeat(87), auth: 'B'.repeat(22)}});
  const asRole = async (role, fn) => {
    await db.exec('set role ' + role);
    try {return await fn();} finally {await db.exec('reset role').catch(() => {});}
  };
  const rpc = async (name, args = []) => asRole('service_role', async () =>
    (await db.query('select public.' + name + '(' + args.map((_, i) => '$' + (i + 1)).join(',') + ') as value', args)).rows[0].value);
  const count = async table => (await db.query('select count(*)::int as n from ' + table)).rows[0].n;
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  const device = async (user = viewer, name = 'viewer', ago = '1 hour') => {
    const status = await rpc('monitor_shared_push_subscribe', [user, subscription(name)]);
    assert.equal(status.enabled, true);
    const found = (await rows('select id from monitor_private.shared_push_devices where user_id=$1 and endpoint=$2', [user, subscription(name).endpoint]))[0];
    if (ago) await db.query('update monitor_private.shared_push_devices set subscribed_at=now()-$2::interval where id=$1', [found.id, ago]);
    return found.id;
  };
  const insert = async (id, {source = sourceA, revision = source === sourceA ? 2 : 1, ago = '1 minute', baseline = false,
    listing = {}, result = 'match'} = {}) => db.query(
    `insert into public.monitor_matches(monitor_id,revision,listing_id,listing,result,baseline,observed_at)
     values($1,$2,$3,$4,$5,$6,now()-$7::interval)`, [source, revision, id,
      {id, url: 'https://www.vinted.co.uk/items/' + id, title: 'Canon EOS 600D camera ' + id, brand: 'Canon',
        currency: 'GBP', itemPricePence: 9000, condition: 'good', imageUrls: [], ...listing},
      {status: result, privatePolicy: privateValue, opportunity: {minProfitPence: 50000, privateNote: privateValue}}, baseline, ago]);
  const enqueue = (id, examined, accepted = examined) => rpc('monitor_shared_push_enqueue', [id, examined, accepted]);
  const claim = (limit = 5, only = null) => rpc('monitor_shared_push_claim', [limit, only]);
  const dispatch = job => rpc('monitor_shared_push_dispatch', [job.id, job.attempts]);
  const finish = (job, state, retry = null, expire = false) => rpc('monitor_shared_push_finish', [job.id, job.attempts, state, retry, expire]);
  const check = async (name, fn) => {
    await db.exec('begin');
    try {await fn(); await db.exec('rollback'); cases++;}
    catch (error) {await db.exec('rollback'); error.message = name + ': ' + error.message; throw error;}
  };
  const savepointReject = async (fn, pattern) => {
    await db.exec('savepoint expected_failure');
    try {await assert.rejects(fn(), pattern);} finally {await db.exec('rollback to savepoint expected_failure');}
  };

  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create role default_observer;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated;
    insert into auth.users values('${ownerA}'),('${ownerB}'),('${viewer}'),('${other}');`);
  for (const name of ['20260924092111_monitor_mvp.sql', '20260928230920_monitor_recovery_audit.sql',
    '20261005205508_monitor_history_inbox.sql', '20261006073348_monitor_session_check.sql',
    '20261006202339_monitor_connection.sql', '20261006211333_monitor_automatic.sql',
    '20261007015143_monitor_matching_only.sql', '20261007102423_monitor_bounded_trial.sql',
    '20261007112431_monitor_connection_health.sql', '20261007212645_monitor_public_catalogue.sql',
    '20261007214530_monitor_catalogue_overlap.sql', '20261008060431_monitor_session_continuity.sql',
    '20261201204453_monitor_restart_baseline.sql', '20261201215131_monitor_session_renewal.sql',
    '20261204131605_monitor_listing_retention.sql']) {
    await db.exec(fs.readFileSync('supabase/migrations/' + name, 'utf8'));
  }
  await db.exec(`create function public.staging_test_seed_marker() returns trigger language plpgsql as $$ begin return new; end $$;
    create trigger retrade_staging_seed_user after insert on auth.users for each row execute function public.staging_test_seed_marker();`);
  await db.exec(fs.readFileSync('supabase/migrations/20261204165650_monitor_demo_feed.sql', 'utf8'));
  await db.exec(`insert into public.monitor_recipes(id,user_id,name,recipe,enabled,notifications,revision,status,last_success_at,archived)
    values('${sourceA}','${ownerA}','${privateValue}','{"benchmark":false,"rules":"${privateValue}"}',true,true,2,'ready',now(),false),
      ('${sourceB}','${ownerB}','${privateValue}','{"benchmark":false,"rules":"${privateValue}"}',true,false,1,'ready',now(),false),
      ('${foreign}','${ownerB}','${privateValue}','{"benchmark":false}',true,false,1,'ready',now(),false),
      ('${benchmark}','${ownerA}','${privateValue}','{"benchmark":true}',true,false,1,'ready',now(),false);
    update public.monitor_recipes set baseline_at=now()-interval '8 days';
    insert into monitor_private.demo_feed_sources values('${sourceA}'),('${sourceB}'),('${benchmark}');
    insert into monitor_private.connections(user_id,ciphertext,state,auto_enabled,trial_ends_at,scan_status,scan_checked_at)
    values('${ownerA}','{"ciphertext":"${privateValue}"}','verified',true,now()+interval '1 hour','ready',now()),
      ('${ownerB}','{"ciphertext":"${privateValue}"}','verified',true,now()+interval '1 hour','ready',now());
    create table public.stock_records(id integer primary key,payload jsonb);
    insert into public.stock_records values(1,'{"accounting":"keep"}');`);
  await rpc('monitor_subscribe', [ownerA, subscription('owner-personal')]);
  await db.exec(`alter default privileges grant execute on functions to default_observer;
    alter default privileges grant select on tables to default_observer;
    drop trigger retrade_staging_seed_user on auth.users;`);
  const migration = fs.readFileSync('supabase/migrations/20261204221017_monitor_shared_push.sql', 'utf8');
  await assert.rejects(db.exec(migration), /Staging seed trigger missing/);
  assert.equal((await rows("select to_regclass('monitor_private.shared_push_devices') as value"))[0].value, null);
  await db.exec('create trigger retrade_staging_seed_user after insert on auth.users for each row execute function public.staging_test_seed_marker()');
  // Local pg_cron/net substitutes capture and execute the installed wakeup SQL;
  // they never contact a provider, hosted function or real scheduler.
  await db.exec(`create schema cron;
    create table cron.job(jobid bigint generated always as identity primary key,jobname text unique,schedule text,command text);
    insert into cron.job(jobname,schedule,command) values('retrade-monitor-minute','* * * * *','select 1'),
      ('retrade-monitor-listing-retention','*/5 * * * *','select monitor_private.prune_listing_history()'),
      ('retrade-monitor-telemetry-retention','17 * * * *','select 1');
    create function cron.schedule(job_name text,job_schedule text,job_command text) returns bigint language plpgsql as $$
      declare result bigint; begin insert into cron.job(jobname,schedule,command) values(job_name,job_schedule,job_command)
      on conflict(jobname) do update set schedule=excluded.schedule,command=excluded.command returning jobid into result; return result; end $$;
    create function cron.alter_job(job_id bigint,schedule text default null,command text default null) returns void language sql as $$
      update cron.job j set schedule=coalesce(alter_job.schedule,j.schedule),command=coalesce(alter_job.command,j.command) where j.jobid=job_id $$;
    create schema net;
    create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer) returns bigint language sql as $$ select 1::bigint $$;`);
  await db.exec(migration);
  cases++;

  await check('migration starts default-off and preserves personal subscriptions and source preferences', async () => {
    for (const table of ['shared_push_devices', 'shared_push_seen', 'shared_push_outbox']) assert.equal(await count('monitor_private.' + table), 0);
    assert.equal(await count('public.monitor_push_subscriptions'), 1);
    assert.equal(await count('public.monitor_outbox'), 0);
    assert.deepEqual(await rpc('monitor_shared_push_status', [viewer, subscription().endpoint]), disabled);
    assert.deepEqual(await rows('select id,notifications from public.monitor_recipes order by id'), [
      {id: sourceA, notifications: true}, {id: sourceB, notifications: false}, {id: foreign, notifications: false}, {id: benchmark, notifications: false}]);
  });
  await check('all privileged RPCs have fixed search paths, service-only grants and private tables remain inaccessible', async () => {
    const routines = await rows(`select p.oid::regprocedure::text as signature,p.proconfig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where (n.nspname='public' and (p.proname like 'monitor_shared_push_%' or p.proname in ('monitor_subscribe','monitor_push_claim','monitor_push_claim_bounded')))
      or (n.nspname='monitor_private' and (p.proname like 'shared_push_%' or p.proname='prune_shared_push'))`);
    assert.equal(routines.length, 17);
    for (const routine of routines) {
      assert(routine.proconfig.includes('search_path=""'));
      for (const role of ['anon', 'authenticated', 'default_observer']) {
        assert.equal((await rows('select has_function_privilege($1,$2,\'EXECUTE\') as allowed', [role, routine.signature]))[0].allowed, false, role + ' ' + routine.signature);
      }
      const service = (await rows('select has_function_privilege(\'service_role\',$1,\'EXECUTE\') as allowed', [routine.signature]))[0].allowed;
      assert.equal(service, !routine.signature.startsWith('monitor_private.shared_push_'));
    }
    for (const table of ['shared_push_devices', 'shared_push_seen', 'shared_push_outbox']) {
      assert.equal((await rows('select relrowsecurity from pg_class where oid=$1::regclass', ['monitor_private.' + table]))[0].relrowsecurity, true);
      for (const role of ['anon', 'authenticated', 'default_observer', 'service_role']) {
        assert.equal((await rows('select has_table_privilege($1,$2,\'SELECT,INSERT,UPDATE,DELETE\') as allowed', [role, 'monitor_private.' + table]))[0].allowed, false);
      }
    }
    await savepointReject(() => asRole('authenticated', () => db.query('select public.monitor_shared_push_status($1,$2)', [viewer, subscription().endpoint])), /permission denied/);
    await savepointReject(() => asRole('service_role', () => db.query('select * from monitor_private.shared_push_rows()')), /permission denied/);
  });
  await check('explicit consent is idempotent and keys/re-enable create a new generation with a future-only timestamp', async () => {
    const id = await device(viewer, 'viewer', null);
    const before = await rpc('monitor_shared_push_status', [viewer, subscription().endpoint]);
    const again = await rpc('monitor_shared_push_subscribe', [viewer, subscription()]);
    assert.deepEqual(again, before);
    assert.equal((await rows('select id from monitor_private.shared_push_devices'))[0].id, id);
    await rpc('monitor_shared_push_subscribe', [viewer, subscription('viewer', 'C')]);
    const replacement = (await rows('select id,subscribed_at from monitor_private.shared_push_devices'))[0];
    assert.notEqual(replacement.id, id);
    assert(new Date(replacement.subscribed_at) >= new Date(before.subscribedAt));
    await insert('100');
    assert.deepEqual((await rpc('monitor_shared_push_candidates')).devices[0].rows, [], 'retained pre-consent matches never become a backlog');
    await rpc('monitor_shared_push_unsubscribe', [viewer, subscription().endpoint]);
    assert.deepEqual(await rpc('monitor_shared_push_status', [viewer, subscription().endpoint]), disabled);
    await device(viewer, 'viewer', null);
    assert.deepEqual((await rpc('monitor_shared_push_candidates')).devices[0].rows, []);
    for (const invalid of [null, {}, {...subscription(), owner: viewer}, subscription('viewer', 'x'.repeat(2)),
      {...subscription(), endpoint: 'https://evil.test/push'}, {...subscription(), endpoint: 'https://fcm.googleapis.com/x#fragment'}]) {
      await savepointReject(() => rpc('monitor_shared_push_subscribe', [viewer, invalid]), /Invalid push subscription/);
    }
  });
  await check('combined five-device limit counts distinct endpoints and preserves same-account audiences', async () => {
    const id = await device();
    await rpc('monitor_subscribe', [viewer, subscription()]);
    assert.equal((await rows('select id from monitor_private.shared_push_devices'))[0].id, id);
    for (let i = 1; i <= 4; i++) await rpc(i % 2 ? 'monitor_subscribe' : 'monitor_shared_push_subscribe', [viewer, subscription('extra-' + i)]);
    await savepointReject(() => rpc('monitor_shared_push_subscribe', [viewer, subscription('sixth')]), /device limit reached/);
    await savepointReject(() => rpc('monitor_subscribe', [viewer, subscription('sixth')]), /device limit reached/);
    await rpc('monitor_shared_push_subscribe', [viewer, subscription()]);
    await rpc('monitor_shared_push_unsubscribe', [viewer, subscription().endpoint]);
    assert.equal((await rows('select count(*)::int as n from public.monitor_push_subscriptions where user_id=$1 and endpoint=$2', [viewer, subscription().endpoint]))[0].n, 1);
  });
  await check('endpoint rebinding fences both stores without touching unrelated endpoints or same-user personal alerts', async () => {
    const old = await device(ownerA, 'rebind');
    await rpc('monitor_subscribe', [ownerA, subscription('rebind')]);
    const test = await rpc('monitor_shared_push_test', [ownerA, subscription('rebind').endpoint]);
    const [inflight] = await claim(1, test.jobId);
    await rpc('monitor_shared_push_subscribe', [viewer, subscription('rebind')]);
    assert.equal((await rows('select count(*)::int as n from public.monitor_push_subscriptions where endpoint=$1', [subscription('rebind').endpoint]))[0].n, 0);
    assert.equal(await dispatch(inflight), null);
    assert.equal(await finish(inflight, 'discarded', null, true), false, 'old expiry response cannot remove newly rebound device');
    assert.equal((await rpc('monitor_shared_push_status', [viewer, subscription('rebind').endpoint])).enabled, true);
    assert.equal((await rows('select count(*)::int as n from monitor_private.shared_push_devices where id=$1', [old]))[0].n, 0);
    await rpc('monitor_subscribe', [viewer, subscription('rebind')]);
    const sameOwnerDevice = (await rows('select id from monitor_private.shared_push_devices'))[0].id;
    assert(sameOwnerDevice);
    await rpc('monitor_subscribe', [other, subscription('rebind')]);
    assert.equal(await count('monitor_private.shared_push_devices'), 0, 'personal rebind revokes foreign shared consent');
    assert.equal((await rows('select count(*)::int as n from public.monitor_push_subscriptions where endpoint=$1', [subscription('owner-personal').endpoint]))[0].n, 1);
  });
  await check('own-device status, disable and explicitly requested test never affect a foreign device', async () => {
    await device();
    assert.deepEqual(await rpc('monitor_shared_push_status', [other, subscription().endpoint]), disabled);
    assert.deepEqual(await rpc('monitor_shared_push_unsubscribe', [other, subscription().endpoint]), disabled);
    assert.deepEqual(await rpc('monitor_shared_push_test', [other, subscription().endpoint]), {jobId: null});
    const test = await rpc('monitor_shared_push_test', [viewer, subscription().endpoint]);
    assert(test.jobId);
    const limited = await rpc('monitor_shared_push_test', [viewer, subscription().endpoint]);
    assert.equal(limited.rateLimited, true); assert.equal(limited.jobId, null); assert(limited.retryAt);
    const [job] = await claim(1, test.jobId);
    const output = await dispatch(job);
    assert.equal(output.kind, 'test'); assert.equal(output.listing, null);
    assert.deepEqual(output.subscription, subscription());
    assert.equal(await count('public.monitor_outbox'), 0);
    assert.equal(await count('monitor_private.shared_push_seen'), 0);
  });
  await check('only new active non-baseline non-benchmark current approved matches can enter the shared queue', async () => {
    const id = await device();
    await insert('200');
    await insert('200', {source: sourceB, ago: '30 seconds'});
    await insert('201', {ago: '2 hours'});
    await insert('202', {baseline: true});
    await insert('203', {revision: 1});
    await insert('204', {source: foreign});
    await insert('205', {source: benchmark});
    await insert('206', {result: 'rejected'});
    await insert('207', {source: sourceB});
    await db.query('update public.monitor_recipes set enabled=false where id=$1', [sourceB]);
    const candidate = await rpc('monitor_shared_push_candidates');
    assert.deepEqual(candidate.devices[0].rows.map(row => row.listing_id), ['200']);
    assert.deepEqual(await enqueue(id, ['200', '201', '202', '203', '204', '205', '206', '207']), {examined: 1, queued: 1});
    assert.deepEqual(await enqueue(id, ['200']), {examined: 0, queued: 0});
    assert.equal(await count('monitor_private.shared_push_outbox'), 1);
    assert.equal(await count('public.monitor_outbox'), 0);
  });
  await check('classifier rejections are remembered, accepted IDs must be examined, and enqueue is atomic and bounded', async () => {
    const id = await device();
    await insert('300'); await insert('301');
    assert.deepEqual(await enqueue(id, ['300', '301'], ['301']), {examined: 2, queued: 1});
    assert.deepEqual((await rpc('monitor_shared_push_candidates')).devices[0].rows, []);
    assert.deepEqual(await enqueue(id, ['300'], ['300']), {examined: 0, queued: 0});
    for (const args of [[id, ['300'], ['302']], [id, ['300', '300'], []], [id, ['bad'], []], [id, [null], []],
      [id, Array.from({length: 51}, (_, i) => String(1000 + i)), []], [id, [['300']], []], [id, null, []]]) {
      await savepointReject(() => rpc('monitor_shared_push_enqueue', args), /Invalid shared alert candidates/);
    }
    assert.equal(await count('monitor_private.shared_push_seen'), 2);
    assert.equal(await count('monitor_private.shared_push_outbox'), 1);
  });
  await check('candidates and dispatch expose the exact public projection without private owner/rule/result data', async () => {
    const id = await device();
    await insert('400', {listing: {title: 'C'.repeat(700), brand: 'B'.repeat(300), description: privateValue,
      seller: {id: ownerA, username: privateValue}, result: privateValue, url: 'https://evil.test/' + privateValue,
      imageUrls: ['https://images1.vinted.net/t/photo.jpeg?s=public#fragment', 'https://vinted.net.evil.test/private.jpg',
        'https://user:password@images1.vinted.net/private.jpeg', 'https://images1.vinted.net/a\\b.jpeg',
        ...Array.from({length: 12}, (_, i) => 'https://images1.vinted.net/' + i + '.jpeg')]}});
    const candidate = (await rpc('monitor_shared_push_candidates')).devices[0].rows[0];
    assert.deepEqual(Object.keys(candidate).sort(), ['expires_at', 'listing', 'listing_id', 'observed_at']);
    assert.deepEqual(Object.keys(candidate.listing).sort(), ['brand', 'condition', 'currency', 'id', 'imageUrls', 'itemPricePence', 'observedAt', 'title', 'url']);
    assert.equal(candidate.listing.title.length, 500); assert.equal(candidate.listing.brand.length, 200);
    assert.equal(candidate.listing.imageUrls.length, 8);
    assert.equal(candidate.listing.imageUrls[0], 'https://images1.vinted.net/t/photo.jpeg?s=public#fragment');
    assert.equal(candidate.listing.url, 'https://www.vinted.co.uk/items/400');
    await enqueue(id, ['400']);
    const [job] = await claim();
    const output = await dispatch(job);
    assert.deepEqual(output.listing, candidate);
    for (const secret of [privateValue, ownerA, ownerB, sourceA, sourceB]) assert(!JSON.stringify(output).includes(secret));
    assert.deepEqual((await rows(`select table_name,column_name from information_schema.columns where table_schema='monitor_private'
      and table_name in ('shared_push_seen','shared_push_outbox') and data_type='jsonb'`)), []);
    assert(!JSON.stringify(await rpc('monitor_shared_push_status', [viewer, subscription().endpoint])).includes(subscription().endpoint));
  });
  await check('candidate fairness is five devices by fifty rows and queue capacity suppresses overflow permanently', async () => {
    const id = await device();
    for (let i = 1; i < 5; i++) await device(viewer, 'fair-' + i);
    const sixth = await device(other, 'fair-sixth');
    await db.query(`insert into public.monitor_matches(monitor_id,revision,listing_id,listing,result,baseline,observed_at)
      select $1,2,g::text,jsonb_build_object('id',g::text,'title','Canon EOS 600D camera','currency','GBP','itemPricePence',9000),
      '{"status":"match"}',false,now()-interval '1 minute' from generate_series(5000,5060) g`, [sourceA]);
    const first = await rpc('monitor_shared_push_candidates');
    assert.equal(first.devices.length, 5); assert(first.devices.every(d => d.rows.length === 50));
    const second = await rpc('monitor_shared_push_candidates');
    assert.equal(new Set([...first.devices, ...second.devices].map(d => d.id)).size, 6);
    assert([...first.devices, ...second.devices].some(d => d.id === sixth));
    assert.deepEqual(await enqueue(id, Array.from({length: 50}, (_, i) => String(5000 + i))), {examined: 50, queued: 50});
    assert.deepEqual(await enqueue(id, ['5050']), {examined: 1, queued: 0});
    await db.query("delete from monitor_private.shared_push_outbox where device_id=$1", [id]);
    assert.deepEqual(await enqueue(id, ['5050']), {examined: 0, queued: 0}, 'queue recovery must not replay capacity overflow');
  });
  await check('global queue capacity is shared across devices and drops excess without replay after capacity returns', async () => {
    const id = await device(); await insert('550'); await insert('551');
    await db.exec(`with fixture_users as (insert into auth.users(id) select gen_random_uuid() from generate_series(1,20) returning id)
      insert into monitor_private.shared_push_devices(user_id,endpoint,subscription)
      select id,'https://fcm.googleapis.com/fcm/send/'||id,jsonb_build_object('endpoint','https://fcm.googleapis.com/fcm/send/'||id,
       'keys',jsonb_build_object('p256dh',repeat('A',87),'auth',repeat('B',22))) from fixture_users`);
    await db.query(`insert into monitor_private.shared_push_outbox(device_id,kind,expires_at,next_attempt_at)
      select d.id,'test',now()+interval '10 minutes',now()-interval '1 second'
      from monitor_private.shared_push_devices d cross join generate_series(1,50) where d.id<>$1`, [id]);
    assert.equal(await count('monitor_private.shared_push_outbox'), 1000);
    assert.deepEqual(await enqueue(id, ['550']), {examined: 1, queued: 0});
    assert.equal((await rpc('monitor_shared_push_test', [viewer, subscription().endpoint])).rateLimited, true);
    const claimed = await claim(); assert.equal(claimed.length, 5);
    for (const job of claimed) await finish(job, 'sent');
    assert.deepEqual(await enqueue(id, ['550']), {examined: 0, queued: 0});
    assert.deepEqual(await enqueue(id, ['551']), {examined: 1, queued: 1});
    assert.equal((await rows("select count(*)::int as n from monitor_private.shared_push_outbox where state in ('pending','sending')"))[0].n, 996);
  });
  await check('dispatch immediately fences source removal, pause, benchmark switch, archive, trial expiry and revision changes', async () => {
    const id = await device(); await insert('600'); await enqueue(id, ['600']);
    const [job] = await claim();
    assert(await dispatch(job));
    for (const sql of [
      `delete from monitor_private.demo_feed_sources where monitor_id='${sourceA}'`,
      `update public.monitor_recipes set enabled=false where id='${sourceA}'`,
      `update public.monitor_recipes set archived=true where id='${sourceA}'`,
      `update public.monitor_recipes set recipe='{"benchmark":true}' where id='${sourceA}'`,
      `update public.monitor_recipes set revision=3 where id='${sourceA}'`,
      `update public.monitor_recipes set baseline_at=null where id='${sourceA}'`,
      `update public.monitor_recipes set baseline_at=now() where id='${sourceA}'`,
      `update monitor_private.connections set auto_enabled=false where user_id='${ownerA}'`,
      `update monitor_private.connections set trial_ends_at=now()-interval '1 second' where user_id='${ownerA}'`,
      `update public.monitor_matches set baseline=true where monitor_id='${sourceA}' and listing_id='600'`,
    ]) {
      await db.exec('savepoint revoke'); await db.exec(sql);
      assert.equal(await dispatch(job), null, sql);
      await db.exec('rollback to savepoint revoke');
    }
    assert.equal(await rpc('monitor_shared_push_dispatch', [job.id, job.attempts + 1]), null);
    await rpc('monitor_shared_push_unsubscribe', [viewer, subscription().endpoint]);
    assert.equal(await dispatch(job), null);
    assert.equal(await finish(job, 'sent'), false);
  });
  await check('global first observation and original seven-day expiry survive later category copies and final dispatch', async () => {
    const id = await device(viewer, 'viewer', '6 days 23 hours 59 minutes');
    await insert('700', {ago: '6 days 23 hours 58 minutes'});
    await insert('700', {source: sourceB, ago: '1 minute'});
    await enqueue(id, ['700']);
    const stored = (await rows('select observed_at,expires_at from monitor_private.shared_push_outbox'))[0];
    assert.equal(new Date(stored.expires_at) - new Date(stored.observed_at), 7 * 24 * 3600 * 1000);
    const [job] = await claim();
    await db.query("update monitor_private.shared_push_outbox set expires_at=now()-interval '1 second' where id=$1", [job.id]);
    assert.equal(await dispatch(job), null, 'stored original expiry cannot be extended by later source copies');
    assert.equal(await finish(job, 'sent'), true);
    assert.equal(await count('monitor_private.shared_push_outbox'), 0);
    await db.query(`insert into monitor_private.retired_listing_ids(monitor_id,listing_id,expires_at)
      values($1,'700',now()+interval '30 days')`, [sourceA]);
    assert.equal((await rpc('monitor_shared_push_candidates')).devices[0].rows.length, 0, 'retired category identity suppresses resurrection');
  });
  await check('attempt fences, five retries and provider expiry affect only the matching shared device', async () => {
    await device();
    await rpc('monitor_subscribe', [viewer, subscription()]);
    const test = await rpc('monitor_shared_push_test', [viewer, subscription().endpoint]);
    let [job] = await claim(1, test.jobId);
    for (let attempt = 1; attempt <= 5; attempt++) {
      assert.equal(job.attempts, attempt);
      assert.equal(await rpc('monitor_shared_push_finish', [job.id, attempt + 1, 'sent', null, false]), false);
      const requestedRetry = new Date(Date.now() + 7200000).toISOString();
      assert.equal(await finish(job, 'retry', requestedRetry), true);
      const current = (await rows('select state,next_attempt_at,device_failed_at from monitor_private.shared_push_outbox where id=$1', [job.id]))[0];
      assert.equal(current.state, attempt === 5 ? 'failed' : 'pending');
      assert.equal(current.device_failed_at, null, 'provider failure is not a service-worker display failure');
      assert(new Date(current.next_attempt_at) >= new Date(requestedRetry), 'provider Retry-After above one hour must be respected');
      await db.query("update monitor_private.shared_push_outbox set next_attempt_at=now()-interval '1 second' where id=$1", [job.id]);
      if (attempt < 5) [job] = await claim(1, test.jobId);
    }
    assert.deepEqual(await claim(1, test.jobId), []);
    await db.exec("update monitor_private.shared_push_devices set last_test_at=now()-interval '2 minutes'");
    const test2 = await rpc('monitor_shared_push_test', [viewer, subscription().endpoint]);
    const [expired] = await claim(1, test2.jobId);
    assert.equal(await finish(expired, 'discarded', null, true), true);
    assert.equal(await count('monitor_private.shared_push_devices'), 0);
    assert.equal((await rows('select count(*)::int as n from public.monitor_push_subscriptions where user_id=$1', [viewer]))[0].n, 1);
    for (const limit of [-1, 6, null]) await savepointReject(() => claim(limit), /Invalid push claim limit/);
  });
  await check('capability receipts are scoped, safe status distinguishes delivery stages and final attempts recover visibly', async () => {
    await device();
    const test = await rpc('monitor_shared_push_test', [viewer, subscription().endpoint]);
    const pending = (await rows('select id,receipt_token from monitor_private.shared_push_outbox'))[0];
    await rpc('monitor_shared_push_receipt', [pending.id, pending.receipt_token, 'displayed']);
    assert.equal((await rpc('monitor_shared_push_status', [viewer, subscription().endpoint])).delivery.displayedAt, null);
    const [job] = await claim(1, test.jobId);
    const output = await dispatch(job);
    await rpc('monitor_shared_push_receipt', [job.id, ownerA, 'displayed']);
    assert.equal((await rpc('monitor_shared_push_status', [viewer, subscription().endpoint])).delivery.displayedAt, null);
    await rpc('monitor_shared_push_receipt', [job.id, output.receipt.token, 'received']);
    let status = await rpc('monitor_shared_push_status', [viewer, subscription().endpoint]);
    assert(status.delivery.receivedAt); assert.equal(status.delivery.displayedAt, null); assert.equal(status.delivery.sentAt, null);
    await finish(job, 'sent');
    await rpc('monitor_shared_push_receipt', [job.id, output.receipt.token, 'displayed']);
    status = await rpc('monitor_shared_push_status', [viewer, subscription().endpoint]);
    assert(status.delivery.sentAt && status.delivery.displayedAt); assert.equal(status.delivery.failedAt, null);
    assert.deepEqual(Object.keys(status.delivery).sort(), ['displayedAt', 'error', 'failedAt', 'receivedAt', 'sentAt', 'state']);
    await rpc('monitor_shared_push_receipt', [job.id, output.receipt.token, 'failed']);
    assert((await rpc('monitor_shared_push_status', [viewer, subscription().endpoint])).delivery.failedAt);
    await db.query("update monitor_private.shared_push_outbox set attempts=5,state='sending',next_attempt_at=now()-interval '1 second' where id=$1", [job.id]);
    assert.deepEqual(await claim(1, job.id), []);
    assert.equal((await rpc('monitor_shared_push_status', [viewer, subscription().endpoint])).delivery.state, 'failed');
  });
  await check('bounded cleanup deletes only expired shared IDs/jobs and legacy personal bounded claim stays compatible', async () => {
    const id = await device(); await insert('800'); await enqueue(id, ['800']);
    await db.query("update monitor_private.shared_push_seen set expires_at=now()-interval '1 second' where device_id=$1", [id]);
    await db.query("update monitor_private.shared_push_outbox set expires_at=now()-interval '1 second' where device_id=$1", [id]);
    const pruned = await asRole('service_role', async () => (await db.query('select monitor_private.prune_shared_push() as value')).rows[0].value);
    assert.deepEqual(pruned, {sharedJobs: 1, sharedIds: 1});
    assert.equal(await count('public.monitor_matches'), 1); assert.equal(await count('public.stock_records'), 1);
    assert.equal(await count('monitor_private.shared_push_devices'), 1);
    await db.exec(`insert into public.monitor_outbox(subscription_id,payload)
      select s.id,'{"title":"Personal"}'::jsonb from public.monitor_push_subscriptions s cross join generate_series(1,8)`);
    assert.equal((await asRole('service_role', () => db.query('select * from public.monitor_push_claim_bounded(0)'))).rows.length, 0);
    assert.equal((await asRole('service_role', () => db.query('select * from public.monitor_push_claim_bounded(3)'))).rows.length, 3);
    assert.equal((await asRole('service_role', () => db.query('select * from public.monitor_push_claim()'))).rows.length, 5);
    await savepointReject(() => asRole('service_role', () => db.query('select * from public.monitor_push_claim_bounded(6)')), /Invalid push claim limit/);
    assert.equal(await count('monitor_private.shared_push_outbox'), 0);
  });
  await check('existing cron jobs clean shared expiry and wake pending shared retries while source collection is idle', async () => {
    assert.equal(await count('cron.job'), 3, 'no additional scheduler job');
    const cleanup = (await rows("select schedule,command from cron.job where jobname='retrade-monitor-listing-retention'"))[0];
    assert.equal(cleanup.schedule, '*/5 * * * *');
    const id = await device(); await insert('900'); await enqueue(id, ['900']);
    await db.query("update monitor_private.shared_push_seen set expires_at=now()-interval '1 second' where device_id=$1", [id]);
    await db.query("update monitor_private.shared_push_outbox set expires_at=now()-interval '1 second' where device_id=$1", [id]);
    await db.exec(cleanup.command);
    assert.equal(await count('monitor_private.shared_push_seen'), 0); assert.equal(await count('monitor_private.shared_push_outbox'), 0);
    const minute = (await rows("select schedule,command from cron.job where jobname='retrade-monitor-minute'"))[0];
    assert.equal(minute.schedule, '* * * * *');
    await db.exec('update public.monitor_recipes set enabled=false; update monitor_private.connections set auto_enabled=false');
    assert.equal((await rows(minute.command)).length, 0);
    await rpc('monitor_shared_push_test', [viewer, subscription().endpoint]);
    await db.exec("update monitor_private.shared_push_outbox set next_attempt_at=now()-interval '1 second'");
    assert.equal((await rows(minute.command)).length, 1, 'a due shared job wakes the existing delivery loop');
    await rpc('monitor_shared_push_unsubscribe', [viewer, subscription().endpoint]);
    assert.equal((await rows(minute.command)).length, 0);
    await db.exec(`insert into public.monitor_outbox(subscription_id,payload,next_attempt_at)
      select id,'{"title":"Personal"}'::jsonb,now()-interval '1 second' from public.monitor_push_subscriptions`);
    assert.equal((await rows(minute.command)).length, 1, 'legacy personal delivery still wakes the same loop');
  });

  await db.close();
  console.log(`Monitor shared push database: ${cases} cases passed (explicit consent, ownership, future-only dedup, bounded queues, dispatch fencing, receipts and cleanup).`);
})().catch(error => {console.error(error); process.exit(1);});
