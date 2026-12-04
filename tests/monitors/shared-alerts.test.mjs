import test from 'node:test';
import assert from 'node:assert/strict';
import { sharedPushInput, sharedPushStatus, sharedListingPayload, sharedTestPayload,
  prepareSharedAlerts, deliverSharedAlerts, drainPushQueues } from '../../worker/monitors/src/shared-alerts.mjs';

const now = Date.parse('2026-12-04T18:30:00Z');
const subscription = {endpoint: 'https://fcm.googleapis.com/fcm/send/fixture', keys: {p256dh: 'A'.repeat(87), auth: 'B'.repeat(22)}};
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
function row(title = 'Canon EOS 6D digital camera') {
  const observed = new Date(now - 60000).toISOString();
  return {listing_id: '12345', observed_at: observed, expires_at: new Date(Date.parse(observed) + 7 * 86400000).toISOString(),
    listing: {id: '12345', title, currency: 'GBP', itemPricePence: 18000, imageUrls: [], brand: 'Canon'}};
}

test('shared alert inputs are device-only and discard subscription extras', () => {
  assert.deepEqual(sharedPushInput({op: 'sharedPushConfig'}), {});
  for (const op of ['sharedPushStatus', 'sharedPushUnsubscribe', 'sharedPushTest']) {
    assert.deepEqual(sharedPushInput({op, endpoint: subscription.endpoint}), {endpoint: subscription.endpoint});
    for (const extra of [{userId: 'foreign'}, {source: 'foreign'}, {monitorId: 'foreign'}, {all: true}])
      assert.throws(() => sharedPushInput({op, endpoint: subscription.endpoint, ...extra}), /Invalid shared alert request/);
  }
  assert.deepEqual(sharedPushInput({op: 'sharedPushSubscribe', subscription: {...subscription, userId: 'foreign'}}), {subscription});
  assert.throws(() => sharedPushInput({op: 'sharedPushConfig', endpoint: subscription.endpoint}), /Invalid shared alert request/);
  assert.throws(() => sharedPushInput({op: 'sharedPushSubscribe', subscription, enabled: true}), /Invalid shared alert request/);
  assert.throws(() => sharedPushInput({op: 'subscribe', subscription}), /Invalid shared alert request/);
});

test('shared device lookup and disable reject unsafe provider destinations', () => {
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.attacker.test/x',
    'https://127.0.0.1/x', 'https://secret@web.push.apple.com/x', 'https://web.push.apple.com:8443/x',
    'https://web.push.apple.com/x#fragment', '', null, 'not-a-url']) {
    assert.throws(() => sharedPushInput({op: 'sharedPushStatus', endpoint}));
  }
  for (const endpoint of ['https://web.push.apple.com/fixture', 'https://updates.push.services.mozilla.com/fixture'])
    assert.equal(sharedPushInput({op: 'sharedPushStatus', endpoint}).endpoint, endpoint);
});

test('shared status projects only own-device public delivery diagnostics', () => {
  const timestamp = new Date(now).toISOString();
  const status = sharedPushStatus({enabled: true, subscribedAt: timestamp, endpoint: 'PRIVATE_ENDPOINT', user_id: 'PRIVATE_OWNER',
    subscription: {secret: 'PRIVATE_KEY'}, delivery: {state: 'failed', sentAt: timestamp, receivedAt: 'invalid',
      failedAt: timestamp, error: 'PRIVATE_PROVIDER_ERROR', payload: {private: 'PRIVATE_PAYLOAD'}, receipt_token: 'PRIVATE_RECEIPT'}});
  assert.deepEqual(status, {enabled: true, subscribedAt: timestamp, delivery: {
    state: 'failed', sentAt: timestamp, receivedAt: null, displayedAt: null, failedAt: timestamp,
    error: 'Shared alert delivery failed. Reconnect this device and try a test.',
  }});
  assert(!JSON.stringify(status).includes('PRIVATE'));
  assert.deepEqual(sharedPushStatus({enabled: false, subscribedAt: timestamp}), {enabled: false, subscribedAt: null, delivery: null});
  assert.deepEqual(sharedPushStatus({enabled: false, delivery: {state: 'sent', sentAt: timestamp}}),
    {enabled: false, subscribedAt: null, delivery: null}, 'A disabled device has no visible delivery history');
  assert.throws(() => sharedPushStatus({enabled: 'true'}), /unavailable/);
});

test('listing alerts reuse public classification and contain no private rules or economics', () => {
  const input = row(); input.listing.url = 'https://attacker.test/private'; input.listing.seller = {private: true};
  input.result = {estimatedProfitPence: 999999, owner: 'PRIVATE_OWNER'}; input.recipe = {name: 'PRIVATE_RULE'};
  assert.deepEqual(sharedListingPayload(input, now), {title: 'RETRADE · New camera find', body: '£180.00 · Canon EOS 6D digital camera',
    tag: 'shared-12345', listingId: '12345'});
  assert.equal(sharedListingPayload(row('Leather camera case for Canon EOS 6D'), now), null);
  assert.equal(sharedListingPayload({...row(), expires_at: new Date(now).toISOString()}, now), null);
  assert.equal(sharedListingPayload({...row(), observed_at: new Date(now + 1).toISOString()}, now), null);
  assert.equal(sharedListingPayload({...row(), expires_at: new Date(now + 8 * 86400000).toISOString()}, now), null);
  const badPrice = row(); badPrice.listing.itemPricePence = '18000'; assert.equal(sharedListingPayload(badPrice, now), null);
});

test('test alerts are labelled and never carry a listing, recipient or arbitrary URL', () => {
  assert.deepEqual(sharedTestPayload('11111111-1111-4111-8111-111111111111'), {
    title: 'RETRADE · Test notification', body: 'Your device received a RETRADE test. Tap to open staging.',
    tag: 'shared-test-11111111-1111-4111-8111-111111111111', listingId: null,
  });
  assert.throws(() => sharedTestPayload('https://attacker.test/'), /Invalid shared test/);
});

function numberedRow(id, title) {
  const value = row(title);
  value.listing_id = String(id); value.listing.id = String(id);
  return value;
}

test('shared preparation memoizes one public classification across five devices and caps distinct work', async t => {
  for (const repeated of [true, false]) {
    const devices = Array.from({length: 5}, (_, d) => ({id: uuid(d + 1),
      rows: Array.from({length: 50}, (_, i) => numberedRow(1000 + i + (repeated ? 0 : d * 50)))}));
    const enqueued = [];
    const start = performance.now();
    const result = await prepareSharedAlerts({now: () => now, rpc: async (name, args) => {
      if (name === 'monitor_shared_push_candidates') return {devices};
      assert.equal(name, 'monitor_shared_push_enqueue');
      enqueued.push(args);
      return {examined: args.p_examined.length, queued: args.p_accepted.length};
    }});
    assert.equal(result.classifications, 50);
    assert.equal(result.examined, repeated ? 250 : 50);
    assert.equal(result.queued, repeated ? 250 : 50);
    assert.equal(enqueued.length, 5, 'Every selected device gets progress, including distinct backlogs');
    assert(enqueued.every(call => call.p_examined.length === (repeated ? 50 : 10) && call.p_accepted.length === (repeated ? 50 : 10)));
    if (!repeated) assert(enqueued.every(call => !call.p_examined.includes('1010')),
      'Unclassified overflow is not marked seen and can be examined on a later tick');
    t.diagnostic(`${repeated ? '5 x 50 repeated rows' : '250 distinct rows'}: 50 classifications in ${(performance.now() - start).toFixed(2)}ms (synthetic local run)`);
  }
});

test('rejected public rows are marked examined once while current cameras alone are accepted', async () => {
  const good = numberedRow(1), rejected = numberedRow(2, 'Leather camera case for Canon EOS 6D');
  const expired = {...numberedRow(3), expires_at: new Date(now - 1).toISOString()};
  const result = await prepareSharedAlerts({now: () => now, rpc: async (name, args) => {
    if (name === 'monitor_shared_push_candidates') return {devices: [{id: uuid(1), rows: [good, good, rejected, expired]}]};
    assert.deepEqual(args, {p_device: uuid(1), p_examined: ['1', '2', '3'], p_accepted: ['1']});
    return {examined: 3, queued: 0}; // The durable queue may already be full.
  }});
  assert.deepEqual(result, {devices: 1, examined: 3, queued: 0, classifications: 3});
});

test('shared dispatch uses fresh public projection, current receipt channel and no private payload', async () => {
  const calls = [], sent = [], job = {id: uuid(11), attempts: 2};
  const listing = row(); listing.recipe = {name: 'PRIVATE_RECIPE'};
  listing.result = {estimatedProfitPence: 999999, owner: 'PRIVATE_OWNER'};
  const rpc = async (name, args) => {
    calls.push({name, args});
    if (name === 'monitor_shared_push_dispatch') return {kind: 'listing', subscription,
      listing, attempts: 2, receipt: {id: job.id, token: uuid(12)}, payload: {userId: 'PRIVATE_OWNER'}};
    return true;
  };
  await deliverSharedAlerts({rpc, jobs: [job], now: () => now, send: async request => {sent.push(request); return false;}});
  assert.deepEqual(sent, [{subscription, id: job.id, ttl: 300, payload: {
    title: 'RETRADE · New camera find', body: '£180.00 · Canon EOS 6D digital camera', tag: 'shared-12345',
    listingId: '12345', receipt: {id: job.id, token: uuid(12), channel: 'shared'},
  }}]);
  assert(!JSON.stringify(sent).includes('PRIVATE'));
  assert.deepEqual(calls, [
    {name: 'monitor_shared_push_dispatch', args: {p_job: job.id, p_attempt: 2}},
    {name: 'monitor_shared_push_finish', args: {p_job: job.id, p_attempt: 2, p_state: 'sent', p_retry: null, p_expire_device: false}},
  ]);
});

test('revoked or expired jobs and newly rejected public listings are discarded without a provider request', async () => {
  const job = {id: uuid(21), attempts: 1};
  const base = {kind: 'listing', subscription, attempts: 1, receipt: {id: job.id, token: uuid(22)}};
  for (const dispatch of [null, {...base, listing: row('Leather camera case for Canon EOS 6D')},
    {...base, listing: {...row(), expires_at: new Date(now).toISOString()}}]) {
    const finishes = [];
    await deliverSharedAlerts({jobs: [job], now: () => now,
      send: async () => assert.fail('Ineligible or revoked listing reached the provider'),
      rpc: async (name, args) => {
        if (name === 'monitor_shared_push_dispatch') return dispatch;
        finishes.push(args); return true;
      }});
    assert.deepEqual(finishes, [{p_job: job.id, p_attempt: 1, p_state: 'discarded', p_retry: null, p_expire_device: false}]);
  }
});

test('provider TTL cannot extend a listing notification beyond its original expiry', async () => {
  const job = {id: uuid(23), attempts: 1};
  const listing = {...row(), expires_at: new Date(now + 2500).toISOString()};
  let sent = 0;
  await deliverSharedAlerts({jobs: [job], now: () => now, rpc: async name => name === 'monitor_shared_push_dispatch'
    ? {kind: 'listing', subscription, listing, attempts: 1, receipt: {id: job.id, token: uuid(24)}} : true,
    send: async request => {sent++; assert.equal(request.ttl, 2); return false;}});
  assert.equal(sent, 1);
});

test('shared tests are constant, expired subscriptions remove only their own shared device, and retries are fenced', async () => {
  const job = {id: uuid(31), attempts: 3};
  for (const mode of ['accepted', 'expired', 'retry']) {
    const calls = [];
    await deliverSharedAlerts({jobs: [job], now: () => now, rpc: async (name, args) => {
      calls.push({name, args});
      if (name === 'monitor_shared_push_dispatch') return {kind: 'test', listing: row('PRIVATE_IGNORED'), subscription,
        attempts: job.attempts, receipt: {id: job.id, token: uuid(32)}};
      return true;
    }, send: async ({payload}) => {
      assert.deepEqual(payload, {...sharedTestPayload(job.id), receipt: {id: job.id, token: uuid(32), channel: 'shared'}});
      if (mode === 'retry') throw Object.assign(new Error('PRIVATE_PROVIDER_DIAGNOSTIC'), {retryAt: now + 7200000});
      return mode === 'expired';
    }});
    assert.deepEqual(calls.at(-1), {name: 'monitor_shared_push_finish', args: {p_job: job.id, p_attempt: 3,
      p_state: mode === 'retry' ? 'retry' : mode === 'expired' ? 'discarded' : 'sent',
      p_retry: mode === 'retry' ? new Date(now + 7200000).toISOString() : null,
      p_expire_device: mode === 'expired'}});
    assert(!JSON.stringify(calls).includes('PRIVATE_PROVIDER_DIAGNOSTIC'));
    assert(calls.every(call => call.name.startsWith('monitor_shared_push_')));
  }
});

test('shared delivery rejects invalid claims and never dispatches a mismatched attempt', async () => {
  for (const jobs of [Array.from({length: 6}, (_, i) => ({id: uuid(i), attempts: 1})), [{id: uuid(1), attempts: 0}], [{id: 'foreign', attempts: 1}]])
    await assert.rejects(deliverSharedAlerts({jobs, rpc: async () => assert.fail('Invalid claim reached RPC'), send: async () => assert.fail()}), /claims/);
  const finished = [];
  await deliverSharedAlerts({jobs: [{id: uuid(1), attempts: 2}], now: () => now,
    send: async () => assert.fail('Old attempt reached the provider'), rpc: async (name, args) => {
      if (name === 'monitor_shared_push_dispatch') return {kind: 'test', attempts: 1, subscription, receipt: {id: uuid(1), token: uuid(2)}};
      finished.push(args); return false;
    }});
  assert.equal(finished[0].p_attempt, 2); assert.equal(finished[0].p_state, 'retry');
});

test('one five-send budget reserves both audiences and borrows capacity only from idle queues', async () => {
  for (const [personalAvailable, sharedAvailable, expectedPersonal, expectedShared] of [
    [8, 8, 3, 2], [0, 8, 0, 5], [8, 0, 5, 0], [8, 1, 4, 1], [2, 8, 2, 3], [2, 0, 2, 0], [0, 0, 0, 0],
  ]) {
    let remainingPersonal = personalAvailable, deliveredPersonal = 0, deliveredShared = 0, prepared = 0;
    const result = await drainPushQueues({prepare: async () => {prepared++;},
      personal: async jobs => {deliveredPersonal += jobs.length;}, shared: async jobs => {deliveredShared += jobs.length;},
      rpc: async (name, args) => {
        assert(args.p_limit >= 0 && args.p_limit <= 5);
        if (name === 'monitor_push_claim_bounded') {
          const length = Math.min(remainingPersonal, args.p_limit); remainingPersonal -= length;
          return Array.from({length}, (_, i) => ({id: 'personal-' + i}));
        }
        assert.equal(name, 'monitor_shared_push_claim'); assert.equal(args.p_only, null);
        return Array.from({length: Math.min(sharedAvailable, args.p_limit)}, (_, i) => ({id: 'shared-' + i}));
      }});
    assert.equal(prepared, 1);
    assert.deepEqual(result, {personal: expectedPersonal, shared: expectedShared});
    assert.equal(deliveredPersonal, expectedPersonal); assert.equal(deliveredShared, expectedShared);
    assert(deliveredPersonal + deliveredShared <= 5);
  }
});

test('a shared preparation failure preserves the existing personal delivery opportunity and reports failure', async () => {
  const claims = [], delivered = [];
  await assert.rejects(drainPushQueues({
    rpc: async (name, args) => {
      assert.equal(name, 'monitor_push_claim_bounded'); claims.push(args.p_limit);
      return Array.from({length: args.p_limit}, (_, i) => ({id: 'personal-' + i}));
    }, personal: async jobs => {delivered.push(...jobs);},
    shared: async () => assert.fail('Shared queue should not be claimed after preparation failed'),
    prepare: async () => {throw new Error('Shared preparation failed');},
  }), /Shared preparation failed/);
  assert.deepEqual(claims, [3, 2]); assert.equal(delivered.length, 5);
});
