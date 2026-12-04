/* Shared staging preview: real SQL, synthetic owners, no hosted/source calls. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {PGlite} = require('@electric-sql/pglite');

(async () => {
  const db = new PGlite();
  let cases = 0;
  const check = async (name, fn) => {try {await fn(); cases++;} catch (error) {error.message = name + ': ' + error.message; throw error;}};
  const ownerA = '11111111-1111-4111-8111-111111111111', ownerB = '22222222-2222-4222-8222-222222222222';
  const viewer = '33333333-3333-4333-8333-333333333333';
  const sourceA = '44444444-4444-4444-8444-444444444444', sourceB = '55555555-5555-4555-8555-555555555555';
  const foreign = '66666666-6666-4666-8666-666666666666', archived = '77777777-7777-4777-8777-777777777777';
  const secret = 'PRIVATE_SOURCE_CANARY';
  const rpc = async (name, args = []) => (await db.query('select public.' + name + '(' + args.map((_, i) => '$' + (i + 1)).join(',') + ') as value', args)).rows[0].value;
  const asRole = async (role, fn) => {await db.exec('set role ' + role); try {return await fn();} finally {await db.exec('reset role');}};
  const history = (query = '', cursor = null) => asRole('service_role', () => rpc('monitor_demo_history', [query, cursor === null ? null : JSON.stringify(cursor)]));
  const status = () => asRole('service_role', () => rpc('monitor_demo_feed_status'));
  const count = async table => (await db.query('select count(*)::int as n from ' + table)).rows[0].n;
  const insert = async (monitor, revision, id, ago, extra = {}, result = 'match') => db.query(
    `insert into public.monitor_matches(monitor_id,revision,listing_id,listing,result,baseline,observed_at)
     values($1,$2,$3,$4,$5,false,now()-$6::interval)`,
    [monitor, revision, id, {id, url: 'https://www.vinted.co.uk/items/' + id, title: 'Public Canon 600D ' + id,
      brand: 'Canon', currency: 'GBP', itemPricePence: 9500, condition: 'good', imageUrls: [], ...extra},
    {status: result, privatePolicy: secret, opportunity: {minProfitPence: 12345, privateNote: secret}}, ago]);

  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create role default_observer;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated;
    insert into auth.users values('${ownerA}'),('${ownerB}'),('${viewer}');`);
  for (const name of ['20260924092111_monitor_mvp.sql', '20260928230920_monitor_recovery_audit.sql',
    '20261005205508_monitor_history_inbox.sql', '20261006073348_monitor_session_check.sql',
    '20261006202339_monitor_connection.sql', '20261006211333_monitor_automatic.sql',
    '20261007015143_monitor_matching_only.sql', '20261007102423_monitor_bounded_trial.sql',
    '20261007112431_monitor_connection_health.sql', '20261007212645_monitor_public_catalogue.sql',
    '20261007214530_monitor_catalogue_overlap.sql', '20261008060431_monitor_session_continuity.sql',
    '20261201204453_monitor_restart_baseline.sql', '20261201215131_monitor_session_renewal.sql']) {
    await db.exec(fs.readFileSync('supabase/migrations/' + name, 'utf8'));
  }
  await db.exec(`insert into public.monitor_recipes(id,user_id,name,recipe,enabled,notifications,revision,status,last_success_at,archived)
    values('${sourceA}','${ownerA}','${secret}','{"rules":"${secret}"}',true,true,2,'ready',now()-interval '1 minute',false),
      ('${sourceB}','${ownerB}','${secret}','{"rules":"${secret}"}',true,true,1,'ready',now()-interval '2 minutes',false),
      ('${foreign}','${ownerB}','${secret}','{"rules":"${secret}"}',true,true,1,'ready',now(),false),
      ('${archived}','${ownerA}','${secret}','{"rules":"${secret}"}',false,false,1,'paused',now(),true);
    insert into monitor_private.connections(user_id,ciphertext,state,auto_enabled,trial_ends_at,scan_status,scan_checked_at,scan_message)
    values('${ownerA}','{"ciphertext":"${secret}"}','verified',true,now()+interval '1 hour','ready',now(),'${secret}'),
      ('${ownerB}','{"ciphertext":"${secret}"}','verified',true,now()+interval '1 hour','ready',now(),'${secret}');
    create table public.stock_records(id integer primary key,payload jsonb);
    insert into public.stock_records values(1,'{"accounting":"keep"}');`);
  await insert(sourceA, 1, '300', '6 days');
  await insert(sourceA, 2, '300', '2 days');
  await insert(sourceB, 1, '300', '1 day', {title: 'Latest public Canon 600D'});
  await insert(sourceA, 2, '301', '8 days');
  await insert(sourceB, 1, '301', '1 day');
  await insert(sourceA, 1, '302', '1 day');
  await insert(sourceA, 2, '302', '1 day', {}, 'pending');
  await insert(sourceA, 1, '303', '1 day');
  await insert(archived, 1, '304', '1 day');
  await insert(foreign, 1, '305', '1 day');
  await insert(sourceA, 2, '306', '1 hour', {url: 'https://evil.test/' + secret,
    title: 'Public camera ' + 'x'.repeat(700), brand: 'C'.repeat(250), description: secret,
    seller: {id: ownerA, username: secret}, credentials: secret,
    imageUrls: ['https://images1.vinted.net/t/photo.jpeg?s=public-signature#public-fragment',
      'https://images1.vinted.net/t/photo.jpeg?s=public-signature#public-fragment',
      'https://user:password@images1.vinted.net/private.jpeg', 'https://vinted.net.evil.test/secret.jpeg',
      'http://images1.vinted.net/a.jpeg', 'https://images1.vinted.net:443/a.jpeg',
      'https://images1.vinted.net/a b.jpeg', 'https://images1.vinted.net/a\\b.jpeg', {private: secret},
      ...Array.from({length: 12}, (_, i) => 'https://images1.vinted.net/t/public-' + i + '.jpeg')],
    observedAt: secret, result: secret});
  await insert(sourceA, 2, '307', '2 hours', {title: {private: secret}, brand: {private: secret},
    itemPricePence: {private: secret}, currency: {private: secret}, condition: secret, imageUrls: {private: secret}});
  await db.exec(fs.readFileSync('supabase/migrations/20261204131605_monitor_listing_retention.sql', 'utf8'));
  const migration = fs.readFileSync('supabase/migrations/20261204165650_monitor_demo_feed.sql', 'utf8');

  await check('migration refuses a database without the staging-only marker', async () => {
    await assert.rejects(db.exec(migration), /Staging seed trigger missing/);
    assert.equal((await db.query("select to_regclass('monitor_private.demo_feed_sources') as value")).rows[0].value, null);
    await db.exec(`create function public.staging_test_seed_marker() returns trigger language plpgsql as $$ begin return new; end $$;
      create trigger retrade_staging_seed_user after insert on auth.users for each row execute function public.staging_test_seed_marker();
      alter default privileges grant execute on functions to default_observer;
      alter default privileges grant select on tables to default_observer;`);
    await db.exec(migration);
  });
  await check('only service can call public preview RPCs or configure the private allowlist', async () => {
    for (const role of ['anon', 'authenticated', 'default_observer']) {
      await assert.rejects(asRole(role, () => rpc('monitor_demo_history', ['', null])), /permission denied/);
      await assert.rejects(asRole(role, () => rpc('monitor_demo_feed_status')), /permission denied/);
      await assert.rejects(asRole(role, () => db.query('select * from monitor_private.demo_feed_sources')), /permission denied/);
      await assert.rejects(asRole(role, () => db.query('insert into monitor_private.demo_feed_sources values($1)', [foreign])), /permission denied/);
      assert.equal((await db.query("select has_table_privilege($1,'monitor_private.demo_feed_sources','SELECT') as allowed", [role])).rows[0].allowed, false);
    }
    await assert.rejects(asRole('service_role', () => db.query('select * from monitor_private.demo_feed_candidates()')), /permission denied/);
    assert.equal((await db.query("select relrowsecurity from pg_class where oid='monitor_private.demo_feed_sources'::regclass")).rows[0].relrowsecurity, true);
    const routines = (await db.query(`select p.proname,r.rolname from pg_proc p
      cross join lateral aclexplode(p.proacl) acl join pg_roles r on r.oid=acl.grantee
      where p.oid in ('public.monitor_demo_history(text,jsonb)'::regprocedure,'public.monitor_demo_feed_status()'::regprocedure)
      and acl.grantee<>p.proowner order by p.proname,r.rolname`)).rows;
    assert.deepEqual(routines, [{proname: 'monitor_demo_feed_status', rolname: 'service_role'}, {proname: 'monitor_demo_history', rolname: 'service_role'}]);
  });
  await check('an empty allowlist exposes no rows or collector details', async () => {
    assert.deepEqual(await history(), {rows: [], nextCursor: null});
    assert.deepEqual(await status(), {status: 'blocked', message: 'The shared live preview is not configured yet.', checkedAt: null, retryAt: null, lastFoundAt: null});
    await asRole('service_role', () => db.query('insert into monitor_private.demo_feed_sources values($1),($2),($3)', [sourceA, sourceB, archived]));
  });
  await check('eligible current matches deduplicate before paging with earliest original observation and expiry', async () => {
    const page = await history();
    assert.deepEqual(page.rows.map(r => r.listing_id), ['306', '307', '300']);
    const row = page.rows.find(r => r.listing_id === '300');
    const original = (await db.query("select observed_at,expires_at from public.monitor_matches where monitor_id=$1 and revision=1 and listing_id='300'", [sourceA])).rows[0];
    assert.equal(new Date(row.observed_at).getTime(), new Date(original.observed_at).getTime());
    assert.equal(new Date(row.expires_at).getTime(), new Date(original.expires_at).getTime());
    assert.equal(row.listing.title, 'Latest public Canon 600D');
    assert.equal(Date.parse(row.expires_at) - Date.parse(row.observed_at), 7 * 24 * 3600 * 1000);
    assert.equal(page.nextCursor, null);
  });
  await check('projection has exact public fields, bounded text/photos and preserves public image signatures', async () => {
    const page = await history();
    for (const row of page.rows) {
      assert.deepEqual(Object.keys(row).sort(), ['expires_at', 'listing', 'listing_id', 'observed_at']);
      assert.deepEqual(Object.keys(row.listing).sort(), ['brand', 'condition', 'currency', 'id', 'imageUrls', 'itemPricePence', 'observedAt', 'title', 'url']);
      assert.equal(row.listing.url, 'https://www.vinted.co.uk/items/' + row.listing_id);
      assert.equal(row.listing.observedAt, row.observed_at);
    }
    const row = page.rows.find(r => r.listing_id === '306');
    assert.equal(row.listing.title.length, 500); assert.equal(row.listing.brand.length, 200);
    assert.equal(row.listing.imageUrls.length, 8);
    assert.equal(row.listing.imageUrls[0], 'https://images1.vinted.net/t/photo.jpeg?s=public-signature#public-fragment');
    assert.equal(new Set(row.listing.imageUrls).size, 8);
    const malformed = page.rows.find(r => r.listing_id === '307').listing;
    assert.equal(malformed.title, null); assert.equal(malformed.brand, null); assert.equal(malformed.itemPricePence, null);
    assert.equal(malformed.currency, null); assert.equal(malformed.condition, null); assert.deepEqual(malformed.imageUrls, []);
    const output = JSON.stringify([page, await status()]);
    for (const privateValue of [secret, sourceA, sourceB, foreign, archived, ownerA, ownerB]) assert(!output.includes(privateValue), 'No private source/owner/payload value: ' + privateValue);
    assert.deepEqual((await history(secret)).rows, [], 'query cannot search an omitted private field');
  });
  await check('expiry survives physical pruning of the earliest duplicate source copy', async () => {
    assert(!(await history()).rows.some(r => r.listing_id === '301'));
    await asRole('service_role', () => db.query('select monitor_private.prune_listing_history()'));
    assert.equal((await db.query("select count(*)::int as n from public.monitor_matches where listing_id='301'")).rows[0].n, 1, 'newer copy remains in its source monitor');
    assert(!(await history()).rows.some(r => r.listing_id === '301'), 'retired source identity prevents preview resurrection');
  });
  await check('direct browser reads remain restricted to their own monitor data', async () => {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [viewer]);
    assert.equal((await asRole('authenticated', () => db.query('select * from public.monitor_matches'))).rows.length, 0);
    assert.equal((await asRole('authenticated', () => db.query('select * from public.monitor_recipes'))).rows.length, 0);
  });
  await check('query and cursor are validated, literal and limited', async () => {
    assert.deepEqual((await history('lAtEsT')).rows.map(r => r.listing_id), ['300']);
    assert.deepEqual((await history('306')).rows.map(r => r.listing_id), ['306']);
    assert.deepEqual((await history("' OR true; --")).rows, []);
    await assert.rejects(history('x'.repeat(101)), /Invalid preview history query/);
    await assert.rejects(history(null), /Invalid preview history query/);
    for (const cursor of ['bad', {}, {at: 'not a timestamp', id: '300'}, {at: '2026-99-99T00:00:00Z', id: '300'},
      {at: 'infinity', id: '300'}, {at: null, id: '300'}, {at: new Date().toISOString(), id: sourceA},
      {at: new Date().toISOString(), id: '300', monitor_id: foreign}]) {
      await assert.rejects(history('', cursor), /Invalid preview history cursor/);
    }
  });
  await check('pagination is deterministic, deduplicated and capped at fifty public rows', async () => {
    await db.query(`insert into public.monitor_matches(monitor_id,revision,listing_id,listing,result,baseline,observed_at)
      select $1,2,g::text,jsonb_build_object('id',g::text,'title','Page camera '||g,'currency','GBP','itemPricePence',8000),
      '{"status":"match"}',true,date_trunc('second',now())-interval '10 minutes' from generate_series(1000,1124) g`, [sourceA]);
    await db.query(`insert into public.monitor_matches(monitor_id,revision,listing_id,listing,result,baseline,observed_at)
      select $1,1,g::text,jsonb_build_object('id',g::text,'title','Page camera '||g,'currency','GBP','itemPricePence',8000),
      '{"status":"match"}',true,date_trunc('second',now())-interval '5 minutes' from generate_series(1000,1124) g`, [sourceB]);
    const first = await history('Page camera'), second = await history('Page camera', first.nextCursor), third = await history('Page camera', second.nextCursor);
    assert.equal(first.rows.length, 50); assert.equal(second.rows.length, 50); assert.equal(third.rows.length, 25);
    assert(first.nextCursor && second.nextCursor); assert.equal(third.nextCursor, null);
    const ids = [...first.rows, ...second.rows, ...third.rows].map(r => r.listing_id);
    assert.equal(new Set(ids).size, 125);
    assert.deepEqual(ids, Array.from({length: 125}, (_, i) => String(1124 - i)));
    assert.deepEqual(await history('Page camera'), first);
  });
  await check('status reports recent successful collection, partial coverage, staleness and pauses honestly', async () => {
    const ready = await status(); assert.equal(ready.status, 'ready');
    const expectedChecked = (await db.query('select last_success_at from public.monitor_recipes where id=$1', [sourceA])).rows[0].last_success_at;
    assert.equal(new Date(ready.checkedAt).getTime(), new Date(expectedChecked).getTime());
    assert.equal(ready.retryAt, null); assert(ready.lastFoundAt);
    await db.query("update public.monitor_recipes set status='limited' where id=$1", [sourceB]);
    await db.query("update monitor_private.connections set scan_status='limited' where user_id=$1", [ownerB]);
    assert.equal((await status()).status, 'ready'); assert((await status()).message.includes('partial coverage'));
    await db.query("update public.monitor_recipes set last_success_at=now()-interval '10 minutes' where id=$1", [sourceB]);
    assert.equal((await status()).status, 'degraded');
    await db.exec('update monitor_private.connections set auto_enabled=false');
    assert.equal((await status()).status, 'paused');
    assert.equal((await history('Page camera')).rows.length, 50, 'pausing does not remove retained history');
    await db.exec("update monitor_private.connections set auto_enabled=true,trial_ends_at=now()-interval '1 second'");
    assert.equal((await status()).status, 'paused', 'expired trials are not live collection');
  });
  await check('preview reads never mutate source settings, payloads, marks, delivery or business records', async () => {
    const tables = ['public.monitor_recipes', 'public.monitor_matches', 'public.monitor_item_state', 'public.monitor_comparisons',
      'public.monitor_outbox', 'public.monitor_push_subscriptions', 'monitor_private.connections', 'monitor_private.retired_listing_ids',
      'monitor_private.demo_feed_sources', 'public.stock_records'];
    const snapshot = async () => Promise.all(tables.map(async table => (await db.query("select md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb)::text) as value from " + table + ' t')).rows[0].value));
    const before = await snapshot();
    await history(); await history('camera'); await status();
    assert.deepEqual(await snapshot(), before);
    assert.equal(await count('public.monitor_outbox'), 0);
  });
  await check('source removal immediately revokes preview access without deleting the collector', async () => {
    await asRole('service_role', () => db.exec('delete from monitor_private.demo_feed_sources'));
    assert.deepEqual(await history(), {rows: [], nextCursor: null});
    assert.equal((await status()).status, 'blocked');
    assert(await count('public.monitor_matches') > 200);
    assert.equal(await count('public.monitor_recipes'), 4);
  });
  await db.close();
  console.log(`Monitor demo feed database: ${cases} cases passed (private allowlist, projection, expiry, dedup, pagination and read-only ownership).`);
})().catch(error => {console.error(error); process.exit(1);});
