const assert = require('node:assert/strict');
const fs = require('node:fs');
const {PGlite} = require('@electric-sql/pglite');

(async () => {
  const db = new PGlite();
  let cases = 0, sequence = 10;
  const check = async (label, fn) => {try {await fn(); cases++;} catch (error) {error.message = label + ': ' + error.message; throw error;}};
  const id = value => `60000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
  const nextId = () => id(sequence++);
  const metrics = {requests: 2, committed: 1, renewals: 0, limited: 0};
  const zeros = {requests: 0, committed: 0, renewals: 0, limited: 0};
  const unknown = {requests: null, committed: null, renewals: null, limited: null};
  const diagnostic = (n = 1) => ({monitorId: id(n), priceMode: 'shared', candidates: 20, matched: 3,
    providerRequests: 2, coverageComplete: true, limited: false, committed: true, stage: 'scan', httpStatus: 200});
  const asRole = async (role, fn) => {await db.exec('set role ' + role); try {return await fn();} finally {await db.exec('reset role');}};
  const rpc = async (name, args = []) => (await db.query('select public.' + name + '(' + args.map((_, i) => '$' + (i + 1)).join(',') + ') as result', args)).rows[0].result;
  const start = value => asRole('service_role', () => rpc('monitor_tick_record_start', [value]));
  const finishArgs = overrides => ({run: nextId(), started: new Date(Date.now() - 500).toISOString(), outcome: 'succeeded', stage: null,
    metrics, diagnostics: [diagnostic()], failures: [], ...overrides});
  const finish = fields => asRole('service_role', () => rpc('monitor_tick_record_finish', [fields.run, fields.started, fields.outcome,
    fields.stage, fields.metrics, fields.diagnostics, fields.failures]));
  const row = async value => (await db.query('select * from monitor_private.tick_runs where id=$1', [value])).rows[0];
  const count = async () => Number((await db.query('select count(*) as n from monitor_private.tick_runs')).rows[0].n);

  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create role tick_observer;
    create schema monitor_private;
    create table monitor_private.unrelated_history(id integer primary key, created_at timestamptz);
    insert into monitor_private.unrelated_history values(1,now()-interval '30 days');
    create schema cron;
    create table cron.job(jobid bigserial primary key,jobname text unique,schedule text,command text);
    create function cron.schedule(p_name text,p_schedule text,p_command text) returns bigint language plpgsql as $$
    declare result bigint;
    begin
      insert into cron.job(jobname,schedule,command) values(p_name,p_schedule,p_command)
      on conflict(jobname) do update set schedule=excluded.schedule,command=excluded.command returning jobid into result;
      return result;
    end $$;
    select cron.schedule('retrade-monitor-minute','* * * * *','select 1;');`);
  await db.exec(fs.readFileSync('supabase/migrations/20261203224005_monitor_tick_observability.sql', 'utf8'));

  await check('private table and service-only RPC permissions', async () => {
    const flags = (await db.query(`select relrowsecurity from pg_class where oid='monitor_private.tick_runs'::regclass`)).rows[0];
    assert.equal(flags.relrowsecurity, true);
    assert.equal((await db.query("select to_regclass('public.tick_runs') as value")).rows[0].value, null);
    for (const role of ['anon', 'authenticated', 'tick_observer']) {
      assert.equal((await db.query("select has_schema_privilege($1,'monitor_private','USAGE') as value", [role])).rows[0].value, false);
      for (const signature of ['public.monitor_tick_record_start(uuid)', 'public.monitor_tick_record_finish(uuid,timestamptz,text,text,jsonb,jsonb,text[])',
        'monitor_private.record_tick_start(uuid)', 'monitor_private.record_tick_finish(uuid,timestamptz,text,text,jsonb,jsonb,text[])', 'monitor_private.prune_tick_runs()']) {
        assert.equal((await db.query("select has_function_privilege($1,$2,'EXECUTE') as value", [role, signature])).rows[0].value, false);
      }
      await assert.rejects(asRole(role, () => rpc('monitor_tick_record_start', [nextId()])), /permission denied/);
      await assert.rejects(asRole(role, () => db.query('select * from monitor_private.tick_runs')), /permission denied/);
    }
    assert.equal((await db.query("select has_table_privilege('service_role','monitor_private.tick_runs','SELECT,INSERT,UPDATE,DELETE') as value")).rows[0].value, false);
    await assert.rejects(asRole('service_role', () => db.query('select * from monitor_private.tick_runs')), /permission denied/);
    await assert.rejects(asRole('service_role', () => db.query('insert into monitor_private.tick_runs(id) values($1)', [nextId()])), /permission denied/);
    assert.equal(await count(), 0, 'rejected callers create no bogus starts');
  });

  await check('only private implementations elevate with a fixed search path', async () => {
    const functions = (await db.query(`select n.nspname as schema,p.proname,p.prosecdef,p.proconfig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where p.proname in ('monitor_tick_record_start','monitor_tick_record_finish','record_tick_start','record_tick_finish','prune_tick_runs')`)).rows;
    assert.equal(functions.length, 5);
    for (const fn of functions) {
      assert.equal(fn.prosecdef, fn.schema === 'monitor_private');
      assert.ok(fn.proconfig.includes('search_path=""'));
    }
  });

  await check('start is durable and duplicate starts cannot reset its timestamp', async () => {
    const run = nextId();
    assert.equal(await start(run), true);
    const original = await row(run);
    assert.equal(original.outcome, 'running'); assert.equal(original.finished_at, null);
    assert.equal(original.requests, null); assert.deepEqual(original.diagnostics, []);
    assert.equal(await start(run), false);
    assert.deepEqual((await row(run)).started_at, original.started_at);
  });

  await check('finish preserves server start, bounded metrics, diagnostics and terminal evidence', async () => {
    const fields = finishArgs();
    await start(fields.run);
    const started = (await row(fields.run)).started_at;
    assert.equal(await finish(fields), true);
    const saved = await row(fields.run);
    assert.equal(saved.outcome, 'succeeded'); assert.equal(saved.stage, null); assert.deepEqual(saved.failures, []);
    assert.deepEqual(saved.started_at, started); assert.ok(saved.finished_at >= saved.started_at);
    assert.deepEqual(saved.diagnostics, fields.diagnostics); assert.equal(saved.requests, 2); assert.equal(saved.committed, 1);
    assert.equal(await finish(fields), true, 'an identical completion is idempotent');
    assert.equal(await finish({...fields, metrics: {...metrics, requests: 3}}), false, 'a conflicting completion cannot replace evidence');
    assert.deepEqual(await row(fields.run), saved);
  });

  await check('failed start is recoverable; unknown scan counters remain null', async () => {
    const fields = finishArgs({outcome: 'failed', stage: 'scan', metrics: unknown, diagnostics: [], failures: ['telemetry_start', 'scan']});
    assert.equal(await finish(fields), true);
    const saved = await row(fields.run);
    assert.equal(saved.outcome, 'failed'); assert.equal(saved.stage, 'scan'); assert.equal(saved.requests, null);
    assert.equal(new Date(saved.started_at).getTime(), Date.parse(fields.started));
    assert.deepEqual(saved.failures, ['telemetry_start', 'scan']);
  });

  await check('busy outcome is recorded with no work counters or diagnostics', async () => {
    const fields = finishArgs({outcome: 'busy', metrics: zeros, diagnostics: []});
    assert.equal(await finish(fields), true);
    assert.equal((await row(fields.run)).outcome, 'busy');
  });

  await check('bounded partial and deferred observations preserve real coverage and commit flags', async () => {
    const partial = {...diagnostic(), priceMode: 'isolated', coverageComplete: false, limited: true};
    const deferred = {...diagnostic(2), candidates: 0, matched: 0, providerRequests: 0, coverageComplete: false, limited: true, committed: false, stage: 'budget'};
    const fields = finishArgs({metrics: {...metrics, limited: 2}, diagnostics: [partial, deferred]});
    assert.equal(await finish(fields), true);
    assert.deepEqual((await row(fields.run)).diagnostics, [partial, deferred]);
    const maximum = finishArgs({metrics: {requests: 6, committed: 5, renewals: 5, limited: 0}, diagnostics: Array.from({length: 5}, (_, i) => diagnostic(i + 1))});
    assert.equal(await finish(maximum), true);
  });

  const invalid = [
    ['null ID', {run: null}], ['missing start', {started: null}], ['infinite start', {started: 'infinity'}],
    ['stale fallback start', {started: new Date(Date.now() - 7200000).toISOString()}],
    ['future fallback start', {started: new Date(Date.now() + 120000).toISOString()}],
    ['nonterminal outcome', {outcome: 'running'}], ['unknown outcome', {outcome: 'SECRET'}],
    ['missing metrics', {metrics: null}], ['unexpected metric', {metrics: {...metrics, session: 'SECRET'}}],
    ['missing counter', {metrics: {requests: 2, committed: 1, renewals: 0}}],
    ['excess requests', {metrics: {...metrics, requests: 7}}], ['fractional counter', {metrics: {...metrics, committed: 1.1}}],
    ['negative counter', {metrics: {...metrics, renewals: -1}}], ['string counter', {metrics: {...metrics, requests: '2'}}],
    ['mixed known and unknown counters', {metrics: {...metrics, requests: null}}],
    ['successful unknown counters', {metrics: unknown, diagnostics: []}],
    ['busy with work', {outcome: 'busy'}],
    ['success with failures', {stage: 'scan', failures: ['scan']}],
    ['failure without stage', {outcome: 'failed', failures: ['scan']}],
    ['failure without failures', {outcome: 'failed', stage: 'scan'}],
    ['primary stage absent from failures', {outcome: 'failed', stage: 'push', failures: ['scan']}],
    ['unrecognised failure', {outcome: 'failed', stage: 'SECRET', failures: ['SECRET']}],
    ['duplicated failure', {outcome: 'failed', stage: 'scan', failures: ['scan', 'scan']}],
    ['null failure array', {outcome: 'failed', stage: 'scan', failures: null}],
    ['null failure entry', {outcome: 'failed', stage: 'scan', failures: ['scan', null]}],
    ['not a diagnostic array', {diagnostics: {}}],
    ['more than five diagnostics', {diagnostics: Array.from({length: 6}, (_, i) => diagnostic(i + 1))}],
    ['duplicate monitor diagnostics', {diagnostics: [diagnostic(), diagnostic()]}],
    ['raw payload field', {diagnostics: [{...diagnostic(), cookie: 'SECRET'}]}],
    ['oversized payload', {diagnostics: [{...diagnostic(), title: 'x'.repeat(9000)}]}],
    ['invalid monitor identifier', {diagnostics: [{...diagnostic(), monitorId: 'https://invalid.test'}]}],
    ['unknown price mode', {diagnostics: [{...diagnostic(), priceMode: 'SECRET'}]}],
    ['candidate bound', {diagnostics: [{...diagnostic(), candidates: 501}]}],
    ['matches exceed candidates', {diagnostics: [{...diagnostic(), matched: 21}]}],
    ['request bound', {diagnostics: [{...diagnostic(), providerRequests: 7}]}],
    ['invalid coverage type', {diagnostics: [{...diagnostic(), coverageComplete: 'true'}]}],
    ['invalid commit type', {diagnostics: [{...diagnostic(), committed: 1}]}],
    ['null limited flag', {diagnostics: [{...diagnostic(), limited: null}]}],
    ['incomplete marked unlimited', {diagnostics: [{...diagnostic(), coverageComplete: false}]}],
    ['invalid diagnostic stage', {diagnostics: [{...diagnostic(), stage: 'SECRET'}]}],
    ['invalid HTTP status', {diagnostics: [{...diagnostic(), httpStatus: 600}]}],
    ['null optional HTTP status', {diagnostics: [{...diagnostic(), httpStatus: null}]}],
    ['limited count mismatch', {diagnostics: [{...diagnostic(), limited: true}]}],
    ['unknown scan with invented observations', {outcome: 'failed', stage: 'scan', failures: ['scan'], metrics: unknown}],
  ];
  for (const [label, overrides] of invalid) {
    await check('rejects ' + label + ' before persistence', async () => {
      const before = await count();
      await assert.rejects(finish(finishArgs(overrides)), error => error.code === '22023' && error.message === 'Invalid tick telemetry');
      assert.equal(await count(), before);
    });
  }

  await check('real SQL RPCs accept the helper contract for normal, busy and scan-failure paths', async () => {
    const {runMonitorTick} = await import('../../worker/monitors/src/tick.mjs');
    for (const state of ['normal', 'busy', 'scan_failure', 'start_failure']) {
      const runId = nextId();
      const call = async (name, args) => {
        if (name === 'monitor_tick_record_start') {
          if (state === 'start_failure') throw new Error('unavailable');
          return rpc(name, [args.p_id]);
        }
        if (name === 'monitor_tick_record_finish') return rpc(name, [args.p_id, args.p_started_at, args.p_outcome,
          args.p_stage, args.p_metrics, args.p_diagnostics, args.p_failures]);
        if (name === 'monitor_tick_lease') return state !== 'busy';
        if (name === 'monitor_release_claims' || name === 'monitor_tick_release') return null;
        throw new Error('Unexpected RPC');
      };
      const result = await asRole('service_role', () => runMonitorTick({rpc: call, runId, token: nextId(), log: () => {},
        scan: async () => {if (state === 'scan_failure') throw new Error('SECRET'); return {...metrics, diagnostics: [diagnostic()]};},
        push: async () => {}}));
      const saved = await row(runId);
      assert.equal(saved.outcome, state === 'normal' ? 'succeeded' : state === 'busy' ? 'busy' : 'failed');
      assert.equal(result.status, ['scan_failure', 'start_failure'].includes(state) ? 503 : 200);
      assert.equal(JSON.stringify(saved).includes('SECRET'), false);
    }
  });

  await check('seven-day retention runs on start and hourly; only tick telemetry is deleted', async () => {
    const jobs = (await db.query('select jobname,schedule,command from cron.job order by jobname')).rows;
    const retention = jobs.find(job => job.jobname === 'retrade-monitor-telemetry-retention');
    assert.deepEqual(retention, {jobname: 'retrade-monitor-telemetry-retention', schedule: '17 * * * *', command: 'select monitor_private.prune_tick_runs();'});
    assert.deepEqual(jobs.find(job => job.jobname === 'retrade-monitor-minute'), {jobname: 'retrade-monitor-minute', schedule: '* * * * *', command: 'select 1;'});
    const expired = nextId(), retained = nextId();
    await db.query("insert into monitor_private.tick_runs(id,started_at) values($1,now()-interval '7 days 1 minute'),($2,now()-interval '6 days 23 hours')", [expired, retained]);
    await start(nextId());
    assert.equal(await row(expired), undefined); assert.ok(await row(retained));
    const oldWhileIdle = nextId();
    await db.query("insert into monitor_private.tick_runs(id,started_at) values($1,now()-interval '8 days')", [oldWhileIdle]);
    await db.exec(retention.command);
    assert.equal(await row(oldWhileIdle), undefined); assert.ok(await row(retained));
    assert.equal((await db.query('select count(*)::int as n from monitor_private.unrelated_history')).rows[0].n, 1);
  });
  await db.close();
  console.log(`Tick database invariants passed: ${cases} cases (permissions, redaction, outcomes, recovery and isolated retention).`);
})().catch(error => {console.error(error); process.exit(1);});
