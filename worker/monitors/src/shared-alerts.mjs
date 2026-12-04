import { subscriptionInput } from './service-validation.mjs';
import { demoHistoryPage } from './demo-feed.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const stamp = value => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value)) ? value : null;
const states = new Set(['pending', 'sending', 'sent', 'failed']);
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
const listingId = value => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value);
export const sharedPushOperations = new Set([
  'sharedPushConfig', 'sharedPushStatus', 'sharedPushSubscribe', 'sharedPushUnsubscribe', 'sharedPushTest',
]);

function endpoint(value) {
  if (typeof value !== 'string' || !value || value.length > 2048) throw new TypeError('Invalid alert device');
  let url;
  try { url = new URL(value); } catch { throw new TypeError('Invalid alert device'); }
  const host = url.hostname;
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash
      || !(host === 'fcm.googleapis.com' || host === 'updates.push.services.mozilla.com'
        || host === 'web.push.apple.com' || host.endsWith('.push.apple.com') || host.endsWith('.notify.windows.com')))
    throw new TypeError('Unsupported push provider');
  return url.href;
}

// User and source identifiers are never accepted from the browser. Auth supplies
// the recipient identity; the private source allowlist supplies the shared feed.
export function sharedPushInput(input) {
  if (!record(input) || !sharedPushOperations.has(input.op)) throw new TypeError('Invalid shared alert request');
  const expected = input.op === 'sharedPushConfig' ? ['op']
    : input.op === 'sharedPushSubscribe' ? ['op', 'subscription'] : ['op', 'endpoint'];
  if (Object.keys(input).some(key => !expected.includes(key))) throw new TypeError('Invalid shared alert request');
  if (input.op === 'sharedPushConfig') return {};
  if (input.op === 'sharedPushSubscribe') return {subscription: subscriptionInput(input.subscription)};
  return {endpoint: endpoint(input.endpoint)};
}

export function sharedPushStatus(value) {
  if (!record(value) || typeof value.enabled !== 'boolean') throw new Error('Monitor shared alert status is unavailable');
  const incoming = value.enabled && record(value.delivery) ? value.delivery : null;
  const delivery = incoming && states.has(incoming.state) ? {
    state: incoming.state,
    sentAt: stamp(incoming.sentAt), receivedAt: stamp(incoming.receivedAt),
    displayedAt: stamp(incoming.displayedAt), failedAt: stamp(incoming.failedAt),
    error: incoming.error ? 'Shared alert delivery failed. Reconnect this device and try a test.' : null,
  } : null;
  return {enabled: value.enabled, subscribedAt: value.enabled ? stamp(value.subscribedAt) : null, delivery};
}

// Both candidate enqueue and final dispatch pass through the same public feed
// validation/classifier. A private recipe's title, score or economic rule never
// becomes an alert payload, including when stored listing data later changes.
export function sharedListingPayload(row, now = Date.now()) {
  const item = demoHistoryPage({rows: [row], nextCursor: null}, now).rows[0];
  if (!item) return null;
  return {
    title: 'RETRADE · New camera find',
    body: ('£' + (item.listing.itemPricePence / 100).toFixed(2) + ' · ' + item.listing.title).slice(0, 240),
    tag: 'shared-' + item.listing_id,
    listingId: item.listing_id,
  };
}

export function sharedTestPayload(id) {
  if (!uuid(id)) throw new TypeError('Invalid shared test');
  return {
    title: 'RETRADE · Test notification',
    body: 'Your device received a RETRADE test. Tap to open staging.',
    tag: 'shared-test-' + id,
    listingId: null,
  };
}

// The database chooses five devices in last-scanned order; round-robin traversal
// gives each selected device progress under the shared CPU budget. The service
// classifies at most 50 distinct public projections per tick, memoizing shared
// rows across recipients. Deferred rows remain unexamined for a later tick.
export async function prepareSharedAlerts({rpc, now = Date.now}) {
  const candidates = await rpc('monitor_shared_push_candidates');
  if (!record(candidates) || !Array.isArray(candidates.devices) || candidates.devices.length > 5)
    throw new Error('Monitor shared alert candidates are unavailable');
  const devices = candidates.devices.map(device => {
    if (!record(device) || !uuid(device.id) || !Array.isArray(device.rows) || device.rows.length > 50)
      throw new Error('Monitor shared alert candidates are unavailable');
    return {...device, examined: [], accepted: []};
  });
  const cache = new Map();
  for (let position = 0; position < 50; position++) {
    for (const device of devices) {
      if (position >= device.rows.length) continue;
      const row = device.rows[position];
      if (!record(row) || !listingId(row.listing_id)) throw new Error('Monitor shared alert candidates are unavailable');
      const key = JSON.stringify(row);
      if (!cache.has(key)) {
        if (cache.size >= 50) continue;
        cache.set(key, demoHistoryPage({rows: [row], nextCursor: null}, now()).rows.length === 1);
      }
      device.examined.push(row.listing_id);
      if (cache.get(key)) device.accepted.push(row.listing_id);
    }
  }
  let examinedCount = 0, queuedCount = 0, touchedDevices = 0;
  for (const device of devices) {
    const {examined, accepted} = device;
    if (!examined.length) continue;
    const result = await rpc('monitor_shared_push_enqueue', {
      p_device: device.id, p_examined: [...new Set(examined)], p_accepted: [...new Set(accepted)],
    });
    if (!record(result) || !Number.isInteger(result.examined) || result.examined < 0 || result.examined > examined.length
        || !Number.isInteger(result.queued) || result.queued < 0 || result.queued > accepted.length)
      throw new Error('Monitor shared alert queue is unavailable');
    examinedCount += result.examined; queuedCount += result.queued; touchedDevices++;
  }
  return {devices: touchedDevices, examined: examinedCount, queued: queuedCount, classifications: cache.size};
}

export async function deliverSharedAlerts({rpc, send, jobs, now = Date.now}) {
  if (!Array.isArray(jobs) || jobs.length > 5
      || jobs.some(job => !record(job) || !uuid(job.id) || !Number.isInteger(job.attempts) || job.attempts < 1 || job.attempts > 5))
    throw new Error('Monitor shared alert claims are unavailable');
  for (const job of jobs) {
    const finish = (state, extra = {}) => rpc('monitor_shared_push_finish', {
      p_job: job.id, p_attempt: job.attempts, p_state: state, p_retry: null, p_expire_device: false, ...extra,
    });
    try {
      // The database rechecks consent, endpoint ownership, generation/attempt,
      // approved source membership, original expiry and current eligible match.
      const dispatch = await rpc('monitor_shared_push_dispatch', {p_job: job.id, p_attempt: job.attempts});
      if (dispatch === null) { await finish('discarded'); continue; }
      if (!record(dispatch) || !['listing', 'test'].includes(dispatch.kind) || dispatch.attempts !== job.attempts
          || !record(dispatch.receipt) || dispatch.receipt.id !== job.id || !uuid(dispatch.receipt.token))
        throw new Error('Monitor shared alert delivery is unavailable');
      const subscription = subscriptionInput(dispatch.subscription);
      const payload = dispatch.kind === 'test' ? sharedTestPayload(job.id) : sharedListingPayload(dispatch.listing, now());
      if (!payload) { await finish('discarded'); continue; }
      // An offline push provider must not retain a listing notification beyond
      // the source row's original expiry, even during the last five minutes.
      const remaining = dispatch.kind === 'listing' ? Date.parse(dispatch.listing.expires_at) - now() : 300000;
      if (remaining <= 0) { await finish('discarded'); continue; }
      const expired = await send({subscription, id: job.id, payload: {...payload,
        receipt: {id: job.id, token: dispatch.receipt.token, channel: 'shared'}}, ttl: Math.min(300, Math.floor(remaining / 1000))});
      if (typeof expired !== 'boolean') throw new Error('Monitor push provider result is unavailable');
      await finish(expired ? 'discarded' : 'sent', {p_expire_device: expired});
    } catch (error) {
      const retry = Math.max(Number.isFinite(error?.retryAt) ? error.retryAt : 0,
        now() + Math.min(3600000, 60000 * 2 ** job.attempts));
      await finish('retry', {p_retry: new Date(retry).toISOString()});
    }
  }
}

// One delivery budget covers both audiences. Existing personal alerts retain
// three slots when both queues are busy; shared alerts retain two. An idle queue
// yields capacity, while a failed shared preparation never blocks personal jobs.
export async function drainPushQueues({rpc, personal, shared, prepare}) {
  const claimPersonal = async limit => {
    const jobs = await rpc('monitor_push_claim_bounded', {p_limit: limit});
    if (!Array.isArray(jobs) || jobs.length > limit) throw new Error('Monitor push claims are unavailable');
    return jobs;
  };
  const first = await claimPersonal(3);
  await personal(first);
  let sharedCount = 0, sharedFailure = null;
  try {
    await prepare();
    const jobs = await rpc('monitor_shared_push_claim', {p_limit: 5 - first.length, p_only: null});
    if (!Array.isArray(jobs) || jobs.length > 5 - first.length) throw new Error('Monitor shared alert claims are unavailable');
    sharedCount = jobs.length;
    await shared(jobs);
  } catch (error) { sharedFailure = error; }
  const remaining = 5 - first.length - sharedCount;
  let personalCount = first.length;
  if (remaining > 0 && first.length === 3) {
    const borrowed = await claimPersonal(remaining);
    personalCount += borrowed.length;
    await personal(borrowed);
  }
  if (sharedFailure) throw sharedFailure;
  return {personal: personalCount, shared: sharedCount};
}
