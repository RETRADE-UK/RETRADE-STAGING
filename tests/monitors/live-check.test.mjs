import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLiveCheckArguments, createDiagnosticTransport, runLiveCheck, suppliedCameraLinks } from '../../scripts/monitors-live-check.mjs';

// Only dependency-injected synthetic HTTP is permitted in automated tests.
globalThis.fetch = () => { throw new Error('Live network is forbidden in tests'); };
const now = () => Date.parse('2026-12-01T20:00:00Z');
const url = 'https://www.vinted.co.uk/catalog?catalog[]=3075&brand_ids[]=217414&price_from=51&price_to=100&currency=GBP&order=newest_first';
const config = extra => parseLiveCheckArguments(['--url', url, '--models', '600D', '--per-page', '3', ...(extra || [])]);
const bootstrap = () => new Response('', { headers: {
  'content-type': 'text/html',
  'set-cookie': 'access_token_web=FIXTURE_PRIVATE_COOKIE; Domain=.vinted.co.uk; Path=/; Max-Age=3600',
} });
const item = (id, title = 'Canon EOS 600D body', amount = '80.00') => ({
  id, title, price: { amount, currency_code: 'GBP' }, url: '/items/' + id,
  item_box: { item_id: id, first_line: 'Canon', second_line: 'Very good' },
  user: { id: 91, login: 'PRIVATE_SELLER_DO_NOT_PRINT' },
});

test('CLI validates destination, numeric limits and option allowlist before requests', () => {
  const defaults = parseLiveCheckArguments([]);
  assert.equal(defaults.cycles, 1); assert.equal(defaults.intervalSeconds, 30);
  assert.equal(defaults.transport, 'fetch');
  assert.equal(parseLiveCheckArguments(['--suite', 'supplied-camera-bands']).urls.length, 4);
  assert.equal(parseLiveCheckArguments(['--transport', 'curl', '--cycles', '5']).cycles, 5);
  for (const args of [
    ['--cycles', '6'], ['--cycles', '0'], ['--interval', '29'], ['--interval', 'Infinity'],
    ['--timeout-ms', '30001'], ['--max-bytes', '5000001'], ['--per-page', '101'],
    ['--url', 'https://user:password@vinted.co.uk/catalog'], ['--url', 'https://evil.test/catalog'],
    ['--unknown', 'value'], ['--proxy', 'http://proxy.test'], ['--transport', 'browser'],
    ['--models', '600D,INVALID'], ['--cycles', '1', '--cycles', '2'], ['--url'],
    ['--url', url, '--suite', 'supplied-camera-bands'],
  ]) assert.throws(() => parseLiveCheckArguments(args));
  assert.deepEqual(parseLiveCheckArguments(['--help']), { help: true });
  assert.equal(suppliedCameraLinks.length, 4);
});

test('two cycles exercise real parser/source/matcher, deduplicate, recognize aliases and redact data', async () => {
  const cfg = config(['--cycles', '2']);
  const waits = [], requestUrls = []; let page = 0;
  const transport = createDiagnosticTransport(cfg, { now, fetchImpl: async (u, options) => {
    requestUrls.push(u);
    if (u.hostname === 'www.vinted.co.uk') return bootstrap();
    assert.equal(u.pathname, '/svc-catalogue/items');
    assert.equal(u.searchParams.get('attribute_ids[catalog]'), '3075');
    assert.equal(u.searchParams.get('attribute_ids[brand]'), '217414');
    assert.equal(u.searchParams.get('price_from'), '51.00');
    assert.equal(u.searchParams.get('price_to'), '100.00');
    assert.equal(u.searchParams.has('search_text'), false);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.authorization, undefined);
    page++;
    return Response.json({ items: page === 1
      ? [item(101), item(102, 'Battery charger for Canon 600D'), item(101)]
      : [item(101), item(103, 'Canon Rebel T3i digital camera')] });
  } });
  const report = await runLiveCheck({ config: cfg, ...transport, sleep: async ms => waits.push(ms), now });
  assert.equal(report.outcome, 'completed_with_validated_samples');
  assert.equal(requestUrls.length, 3); assert.deepEqual(waits, [30000]);
  assert.equal(report.cycles[0].rawCount, 3); assert.equal(report.cycles[0].normalizedCount, 2);
  assert.equal(report.cycles[0].duplicateRows, 1);
  assert.equal(report.cycles[0].matches.match, 1); assert.equal(report.cycles[0].matches.reject, 1);
  assert.equal(report.cycles[1].matches.match, 2);
  assert.equal(report.cycles[1].titleAliasCounts['600D:rebel t3i'], 1);
  assert.equal(report.cycles[1].repeatedFromPrevious, 1);
  assert.equal(report.cycles[1].newSincePrevious, 1);
  assert.equal(report.cycles[1].noLongerInSample, 1);
  assert(report.cycles[0].identityHashes.every(value => /^[a-f0-9]{20}$/.test(value)));
  const serialized = JSON.stringify(report);
  for (const privateValue of ['FIXTURE_PRIVATE_COOKIE', 'PRIVATE_SELLER_DO_NOT_PRINT', 'Canon EOS 600D body', 'Canon Rebel T3i digital camera'])
    assert(!serialized.includes(privateValue), privateValue);
  assert.equal(report.requests[1].facetEvidence.expectedCanonDisplayCount, 3);
  assert.equal(report.requests[1].facetEvidence.categoryMembership, 'not_returned_by_catalogue');
});

test('403 and 429 stop the whole suite without retries and preserve cooldown evidence', async () => {
  for (const status of [403, 429]) {
    const cfg = parseLiveCheckArguments(['--suite', 'supplied-camera-bands', '--cycles', '5']);
    let calls = 0, waits = 0;
    const transport = createDiagnosticTransport(cfg, { now, fetchImpl: async u => {
      calls++;
      return u.hostname === 'www.vinted.co.uk' ? bootstrap()
        : new Response('captcha PRIVATE_REFUSAL_PAYLOAD', { status, headers: { 'retry-after': '180', 'content-type': 'text/html' } });
    } });
    const report = await runLiveCheck({ config: cfg, ...transport, now, sleep: async () => { waits++; } });
    assert.equal(report.outcome, 'stopped'); assert.equal(calls, 2); assert.equal(waits, 0);
    assert.equal(report.failure.httpStatus, status);
    assert.equal(report.failure.retryAt, '2026-12-01T20:03:00.000Z');
    assert.equal(report.failure.noAutomaticRetry, true); assert.equal(report.cycles.length, 0);
    assert(!JSON.stringify(report).includes('PRIVATE_REFUSAL_PAYLOAD'));
  }
});

test('a price-filter violation is reported as a failure, never validated from HTTP 200', async () => {
  const cfg = config(['--cycles', '2']); let calls = 0;
  const transport = createDiagnosticTransport(cfg, { now, fetchImpl: async u => {
    calls++; return u.hostname === 'www.vinted.co.uk' ? bootstrap() : Response.json({ items: [item(101, undefined, '100.01')] });
  } });
  const report = await runLiveCheck({ config: cfg, ...transport, now, sleep: async () => assert.fail('Must stop') });
  assert.equal(calls, 2); assert.equal(report.outcome, 'schema_or_price_mismatch');
  assert.equal(report.cycles[0].schema.outOfPriceRange, 1);
  assert.equal(report.cycles[0].matches.reject, 1);
});

test('empty first sample is inconclusive and later IDs count as new observations', async () => {
  const cfg = config(['--cycles', '2']); let page = 0;
  const transport = createDiagnosticTransport(cfg, { now, fetchImpl: async u => u.hostname === 'www.vinted.co.uk'
    ? bootstrap() : Response.json({ items: ++page === 1 ? [] : [item(101)] }) });
  const report = await runLiveCheck({ config: cfg, ...transport, now, sleep: async () => {} });
  assert.equal(report.cycles[0].outcome, 'empty_sample');
  assert.equal(report.cycles[0].newSincePrevious, null);
  assert.equal(report.cycles[1].newSincePrevious, 1);
});

test('transport rejects alternate destinations and write methods before touching fetch', async () => {
  let calls = 0;
  const transport = createDiagnosticTransport(config(), { fetchImpl: async () => { calls++; return bootstrap(); } });
  for (const [u, options] of [
    ['https://evil.test/', { redirect: 'error' }],
    ['https://www.vinted.co.uk/items/123', { redirect: 'error' }],
    ['https://api.vinted.co.uk/svc-catalogue/items', { method: 'POST', redirect: 'error' }],
    ['https://www.vinted.co.uk/', { redirect: 'follow' }],
  ]) await assert.rejects(transport.request(u, options));
  assert.equal(calls, 0);
});

test('oversize JSON stops within the configured response bound', async () => {
  const cfg = config(['--max-bytes', '1000']);
  const transport = createDiagnosticTransport(cfg, { now, fetchImpl: async u => u.hostname === 'www.vinted.co.uk'
    ? bootstrap() : Response.json({ items: [], padding: 'x'.repeat(2000) }) });
  const report = await runLiveCheck({ config: cfg, ...transport, now });
  assert.equal(report.outcome, 'stopped');
  assert.equal(report.requests.at(-1).error, 'response_too_large');
  assert.equal(report.cycles.length, 0);
});
