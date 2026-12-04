import test from 'node:test';
import assert from 'node:assert/strict';
import {boundedTickDiagnostics, runMonitorTick} from '../../worker/monitors/src/tick.mjs';

const runId = '11111111-1111-4111-8111-111111111111';
const leaseToken = '22222222-2222-4222-8222-222222222222';
const monitor = '33333333-3333-4333-8333-333333333333';
const clock = 1796335200000;
const successfulScan = () => ({requests: 2, committed: 3, renewals: 1, diagnostics: [
  {monitorId: monitor, priceMode: 'isolated', candidates: 20, matched: 2, providerRequests: 2, coverageComplete: false, limited: true, committed: true},
]});
function fixture(overrides = {}) {
  const calls = [], logs = [];
  const rpc = async (name, args) => {
    calls.push({name, args});
    if (Object.hasOwn(overrides, name)) {
      if (overrides[name] instanceof Error) throw overrides[name];
      return overrides[name];
    }
    if (['monitor_tick_record_start', 'monitor_tick_record_finish', 'monitor_tick_lease'].includes(name)) return true;
    if (['monitor_release_claims', 'monitor_tick_release'].includes(name)) return null;
    throw new Error('Unexpected RPC ' + name);
  };
  const scan = async token => {calls.push({name: 'scan', token}); if (overrides.scan instanceof Error) throw overrides.scan; return overrides.scan || successfulScan();};
  const push = async () => {calls.push({name: 'push'}); if (overrides.push instanceof Error) throw overrides.push;};
  return {
    calls, logs,
    run: () => runMonitorTick({rpc, scan, push, token: leaseToken, runId, now: () => clock, log: event => {logs.push(event); if (overrides.log) throw overrides.log;}}),
    finish: () => calls.find(call => call.name === 'monitor_tick_record_finish')?.args,
  };
}

test('authorised tick records start and bounded outcome around the existing work/cleanup order', async () => {
  const f = fixture(), result = await f.run();
  assert.equal(result.status, 200); assert.equal(result.body.ok, true);
  assert.deepEqual(f.calls.map(x => x.name), ['monitor_tick_record_start', 'monitor_tick_lease', 'scan', 'push', 'monitor_release_claims', 'monitor_tick_release', 'monitor_tick_record_finish']);
  assert.equal(f.finish().p_outcome, 'succeeded'); assert.equal(f.finish().p_stage, null);
  assert.deepEqual(f.finish().p_metrics, {requests: 2, committed: 3, renewals: 1, limited: 1});
  assert.equal(f.finish().p_diagnostics[0].priceMode, 'isolated');
  assert.equal(f.finish().p_diagnostics[0].committed, true);
  assert.equal(f.finish().p_started_at, new Date(clock).toISOString());
  assert.equal(JSON.stringify([f.finish(), f.logs, result.body]).includes(leaseToken), false, 'lease token never becomes telemetry');
});

test('a scan exception returns503 with unknown counters and still drains pushes and both leases', async () => {
  const f = fixture({scan: new Error('SECRET_COOKIE https://private.invalid')});
  const result = await f.run();
  assert.equal(result.status, 503); assert.equal(result.body.ok, false); assert.equal(result.body.stage, 'scan');
  assert.deepEqual(f.finish().p_metrics, {requests: null, committed: null, renewals: null, limited: null});
  assert.deepEqual(f.finish().p_failures, ['scan']);
  assert.deepEqual(f.calls.slice(-4).map(x => x.name), ['push', 'monitor_release_claims', 'monitor_tick_release', 'monitor_tick_record_finish']);
  assert.equal(JSON.stringify([f.finish(), f.logs, result]).includes('SECRET_COOKIE'), false);
});

for (const stage of ['push', 'release_claims', 'release_tick']) {
  test(stage + ' failure preserves completed scan metrics and records503', async () => {
    const key = stage === 'push' ? 'push' : stage === 'release_claims' ? 'monitor_release_claims' : 'monitor_tick_release';
    const f = fixture({[key]: new Error('private failure detail')}), result = await f.run();
    assert.equal(result.status, 503); assert.equal(result.body.stage, stage);
    assert.equal(f.finish().p_metrics.committed, 3); assert.equal(f.finish().p_outcome, 'failed');
    assert.ok(f.calls.some(x => x.name === 'monitor_release_claims'));
    assert.ok(f.calls.some(x => x.name === 'monitor_tick_release'));
    assert.equal(JSON.stringify([result, f.logs, f.finish()]).includes('private failure detail'), false);
  });
}

test('multiple failures retain the first operational stage and attempt every cleanup', async () => {
  const f = fixture({scan: new Error('scan'), push: new Error('push'), monitor_release_claims: new Error('claims'), monitor_tick_release: new Error('lease')}), result = await f.run();
  assert.equal(result.body.stage, 'scan');
  assert.deepEqual(f.finish().p_failures, ['scan', 'push', 'release_claims', 'release_tick']);
  assert.equal(f.finish().p_outcome, 'failed');
});

test('definitely busy records an outcome without scanning or releasing another tick lease', async () => {
  const f = fixture({monitor_tick_lease: false}), result = await f.run();
  assert.equal(result.status, 200); assert.equal(result.body.busy, true);
  assert.deepEqual(f.calls.map(x => x.name), ['monitor_tick_record_start', 'monitor_tick_lease', 'monitor_tick_record_finish']);
  assert.equal(f.finish().p_outcome, 'busy');
  assert.deepEqual(f.finish().p_metrics, {requests: 0, committed: 0, renewals: 0, limited: 0});
});

test('indeterminate lease acquisition records failure and performs token-fenced cleanup', async () => {
  const f = fixture({monitor_tick_lease: new Error('database unavailable')}), result = await f.run();
  assert.equal(result.status, 503); assert.equal(result.body.stage, 'lease');
  assert.deepEqual(f.calls.map(x => x.name), ['monitor_tick_record_start', 'monitor_tick_lease', 'monitor_release_claims', 'monitor_tick_release', 'monitor_tick_record_finish']);
  assert.equal(f.finish().p_outcome, 'failed');
});

test('failed start telemetry does not prevent work; finish records the missing-start failure', async () => {
  const f = fixture({monitor_tick_record_start: new Error('database unavailable')}), result = await f.run();
  assert.equal(result.status, 503); assert.equal(result.body.stage, 'telemetry_start');
  assert.equal(result.body.telemetryRecorded, true); assert.equal(f.finish().p_outcome, 'failed');
  assert.equal(f.finish().p_metrics.committed, 3); assert.deepEqual(f.finish().p_failures, ['telemetry_start']);
});

for (const rejectedFinish of [false, new Error('database unavailable')]) {
  test('unacknowledged finish telemetry is reported without claiming the database logged itself: ' + String(rejectedFinish), async () => {
    const f = fixture({monitor_tick_record_finish: rejectedFinish}), result = await f.run();
    assert.equal(result.status, 503); assert.equal(result.body.stage, 'telemetry_finish');
    assert.equal(result.body.telemetryRecorded, false);
    assert.deepEqual(f.logs.at(-1), {event: 'monitor_tick_failure', runId, stage: 'telemetry_finish'});
    assert.equal(f.calls.filter(x => x.name === 'monitor_tick_record_finish').length, 1, 'do not blindly overwrite an uncertain completed audit');
  });
}

test('fallback logger failure cannot prevent release or finish attempts', async () => {
  const f = fixture({scan: new Error('scan'), log: new Error('logger')}), result = await f.run();
  assert.equal(result.status, 503);
  assert.ok(f.calls.some(x => x.name === 'monitor_tick_release')); assert.ok(f.finish());
});

test('handled source refusal remains a normal orchestration outcome and never invokes policy mutations here', async () => {
  const f = fixture({scan: {requests: 1, committed: 0, renewals: 0, diagnostics: [{monitorId: monitor, stage: 'scan', httpStatus: 403, priceMode: 'shared', coverageComplete: false, committed: false, failure: {rawCookie: 'SECRET'}}]}});
  const result = await f.run();
  assert.equal(result.status, 200); assert.equal(result.body.ok, true);
  assert.equal(result.body.diagnostics[0].httpStatus, 403); assert.equal(result.body.diagnostics[0].committed, false);
  assert.equal(f.finish().p_metrics.limited, 1);
  assert.ok(!f.calls.some(x => /public_failure|connection|trial|auto_claim/.test(x.name)));
  assert.equal(JSON.stringify(result).includes('SECRET'), false);
});

test('invalid scan outcomes and invalid counters cannot masquerade as successful ticks', async () => {
  for (const scan of [{error: 'scan_unavailable'}, {requests: 7, committed: 5, renewals: 0}, {requests: 1, committed: -1, renewals: 0}, {requests: 1, committed: 1, renewals: Infinity}]) {
    const f = fixture({scan}), result = await f.run();
    assert.equal(result.status, 503); assert.equal(result.body.ok, false); assert.equal(result.body.stage, 'scan');
  }
});

test('diagnostics collapse repeated monitor IDs, retain explicit zero/false and discard arbitrary payloads', () => {
  const rows = boundedTickDiagnostics([
    {monitorId: monitor, stage: 'renewal', httpStatus: 200, cookie: 'SECRET'},
    {monitorId: monitor, priceMode: 'shared', candidates: 50, matched: 0, providerRequests: 0, coverageComplete: true, committed: false, title: 'PRIVATE_LISTING'},
    ...Array.from({length: 8}, (_, i) => ({monitorId: `40000000-0000-4000-8000-${String(i).padStart(12, '0')}`, candidates: 1, priceMode: 'isolated'})),
    {monitorId: 'invalid', candidates: 100},
  ]);
  assert.equal(rows.length, 5); assert.equal(rows[0].stage, 'scan');
  assert.equal(rows[0].providerRequests, 0); assert.equal(rows[0].matched, 0); assert.equal(rows[0].committed, false);
  assert.equal(rows[0].coverageComplete, true); assert.equal(rows[0].limited, false);
  assert.equal(JSON.stringify(rows).includes('SECRET'), false); assert.equal(JSON.stringify(rows).includes('PRIVATE_LISTING'), false);
});
