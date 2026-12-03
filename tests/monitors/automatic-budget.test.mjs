import test from 'node:test';
import assert from 'node:assert/strict';
import { automaticScan } from '../../worker/monitors/src/automatic.mjs';
import { CycleBudgetExceeded, SourceError, scanCatalog } from '../../worker/monitors/src/adapters/vinted-source.mjs';
import { normalizeListing, ProviderContractError } from '../../worker/monitors/src/adapters/vinted-normalize.mjs';
import { createRecipe } from '../../worker/monitors/src/contracts.mjs';
import { seal } from '../../worker/monitors/src/connection.mjs';
import { publicSession } from './public-fixtures.mjs';

const now = Date.parse('2026-12-03T12:00:00Z');
const key = Buffer.alloc(32, 42).toString('base64');
const originalFetch = globalThis.fetch;
test.before(() => { globalThis.fetch = async () => { throw new Error('Real network is forbidden in budget fixtures'); }; });
test.after(() => { globalThis.fetch = originalFetch; });

const item = id => ({ id, title: 'Canon 600D body only', price: { amount: '80', currency_code: 'GBP' } });
const items = (start, count = 50) => Array.from({ length: count }, (_, i) => item(start + i));
const page = ids => ({ listings: ids.map(id => normalizeListing(item(id), { observedAt: new Date(now).toISOString() })), rawCount: ids.length });
const keywordRecipe = (searchTerms = ['Canon']) => createRecipe({
  kind: 'canon', models: ['600D'], searchTerms, minPricePence: 5100, maxPricePence: 10000
});
const linkRecipe = (brand, sourcePriceMode = 'shared') => createRecipe({
  searchUrl: `https://www.vinted.co.uk/catalog?catalog[]=3075&brand_ids[]=${brand}&price_from=51&price_to=100&currency=GBP&order=newest_first`,
  sourcePriceMode
});
const monitor = (n, recipe, user_id = 'owner-a') => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, user_id, revision: 1, recipe,
  last_success_at: new Date(now - 600000 + n * 1000).toISOString()
});

async function fixture(monitors, respond, { commit = true } = {}) {
  assert(monitors.length <= 5, 'Fixture follows the five-monitor claim contract');
  const requests = [], commits = [], failures = [], calls = [];
  const rpc = async (name, args) => {
    calls.push({ name, args });
    if (name === 'monitor_auto_claim') return [...monitors];
    if (name === 'monitor_connection_worker') return {
      mode: 'public', state: 'verified', generation: 'synthetic-generation',
      ciphertext: await seal(publicSession('synthetic-public-token', now), key, args.p_user),
      expiresAt: new Date(now + 3600000).toISOString()
    };
    if (name === 'monitor_connection_key') return key;
    if (name === 'monitor_public_session_save') return true;
    if (name === 'monitor_catalog_commit') { commits.push(args); return commit; }
    if (name === 'monitor_public_failure') { failures.push(args); return null; }
    throw new Error(`Unexpected fixture RPC: ${name}`);
  };
  const request = async (url, options) => {
    assert.equal(url.origin, 'https://api.vinted.co.uk');
    assert.equal(url.pathname, '/svc-catalogue/items');
    requests.push(new URL(url));
    assert(requests.length <= 6, 'Actual transport must remain bounded at six requests');
    return respond(url, options, requests.length);
  };
  const result = await automaticScan({ rpc, request, token: 'synthetic-lease', now: () => now, candidateLinkSearch: true });
  return { result, requests, commits, failures, calls };
}

test('typed cycle deferral retains fetched pages and still checks later queries for cached work', async () => {
  const calls = [];
  const result = await scanCatalog({
    recipe: keywordRecipe(['Canon', 'EOS']), perPage: 2, maxPages: 2,
    source: { async searchPage(query) {
      calls.push(`${query.searchText}:${query.page}`);
      if (query.searchText === 'Canon' && query.page === 1) return page([1, 2]);
      if (query.searchText === 'Canon') throw new CycleBudgetExceeded();
      return page([3]);
    } }
  });
  assert.deepEqual(calls, ['Canon:1', 'Canon:2', 'EOS:1']);
  assert.deepEqual(result.listings.map(x => x.id), ['1', '2', '3']);
  assert.equal(result.requests, 2, 'Deferred attempts do not count as a returned page');
  assert.equal(result.coverageComplete, false);
  assert.deepEqual(result.incomplete, [{ searchText: 'Canon', reason: 'cycle_budget' }]);

  const empty = await scanCatalog({
    recipe: keywordRecipe(), source: { async searchPage() { throw new CycleBudgetExceeded(); } }
  });
  assert.equal(empty.requests, 0);
  assert.deepEqual(empty.listings, []);
  assert.equal(empty.coverageComplete, false);
  assert.deepEqual(empty.incomplete, [{ searchText: 'Canon', reason: 'cycle_budget' }]);
  assert.equal(new CycleBudgetExceeded() instanceof SourceError, false);
});

test('provider errors and errors merely named cycle_budget propagate after a successful page', async t => {
  const errors = [
    new Error('cycle_budget'), new SourceError('cycle_budget'),
    ...[401, 403, 429].map(status => new SourceError('provider_refusal', { status })),
    new ProviderContractError('Invalid source page result'), new Error('source_schema')
  ];
  for (const error of errors) await t.test(`${error.name}:${error.status ?? error.message}`, async () => {
    let calls = 0;
    await assert.rejects(scanCatalog({
      recipe: keywordRecipe(), perPage: 2,
      source: { async searchPage() { if (++calls === 1) return page([1, 2]); throw error; } }
    }), actual => actual === error);
    assert.equal(calls, 2);
  });
});

test('six-request cycle commits partial pages, reuses later isolated cache hits, and leaves a zero-page monitor untouched', async () => {
  const a = { ...monitor(1, keywordRecipe(['Canon', 'EOS'])), last_success_at: null };
  const b = monitor(2, linkRecipe(99));
  const c = monitor(3, linkRecipe(217414, 'isolated'));
  const d = monitor(4, createRecipe({ ...c.recipe, searchUrl: c.recipe.searchUrl + '&time=1234' }));
  const e = monitor(5, linkRecipe(333, 'isolated'));
  const f = await fixture([c, e, a, d, b], url => {
    const term = url.searchParams.get('search_text');
    const n = Number(url.searchParams.get('page'));
    if (term === 'Canon') return Response.json({ items: items(1000 + n * 100) });
    if (term === 'EOS') return Response.json({ items: items(2000, 10) });
    const brand = url.searchParams.get('attribute_ids[brand]');
    if (brand === '99') return Response.json({ items: items(3000 + n * 100) });
    assert.equal(brand, '217414', 'The deferred new scope must not reach transport');
    assert.equal(n, 1, 'No seventh request for the second isolated page');
    return Response.json({ items: items(4000) });
  });
  assert.equal(f.result.requests, 6);
  assert.equal(f.requests.length, 6);
  assert.equal(f.result.committed, 4);
  assert.equal(f.result.renewals, 0);
  assert.deepEqual(f.commits.map(x => x.p_id), [a.id, b.id, c.id, d.id], 'Oldest success first, independent of RPC return order');
  assert.deepEqual(f.result.diagnostics.map(x => x.monitorId), [a.id, b.id, c.id, d.id, e.id]);
  assert.deepEqual(f.result.diagnostics.map(x => x.providerRequests), [3, 2, 1, 0, 0]);
  assert.deepEqual(f.result.diagnostics.map(x => x.priceMode), ['shared', 'shared', 'isolated', 'isolated', 'isolated']);
  assert.equal(f.result.diagnostics.reduce((sum, x) => sum + x.providerRequests, 0), 6);
  for (const m of [c, d]) {
    const committed = f.commits.find(x => x.p_id === m.id);
    assert.equal(committed.p_complete, false, 'Partial pages cannot establish a baseline');
    assert.equal(committed.p_requests, 1);
    assert.deepEqual(committed.p_seen, items(4000).map(x => String(x.id)));
    assert.equal(committed.p_items.length, 50, 'Already fetched matches survive exhaustion');
    const diagnostic = f.result.diagnostics.find(x => x.monitorId === m.id);
    assert.deepEqual({ candidates: diagnostic.candidates, matched: diagnostic.matched, coverageComplete: diagnostic.coverageComplete,
      limited: diagnostic.limited, committed: diagnostic.committed, stage: diagnostic.stage },
    { candidates: 50, matched: 50, coverageComplete: false, limited: true, committed: true, stage: 'budget' });
    assert.deepEqual(diagnostic.incomplete, [{ searchText: '[saved URL]', reason: 'cycle_budget' }]);
  }
  const deferred = f.result.diagnostics.at(-1);
  assert.equal(deferred.candidates, 0);
  assert.equal(deferred.matched, 0);
  assert.equal(deferred.coverageComplete, false);
  assert.equal(deferred.limited, true);
  assert.equal(deferred.committed, false);
  assert.equal(deferred.stage, 'budget');
  assert.equal(f.commits.some(x => x.p_id === e.id), false, 'No success or baseline RPC for a monitor with no page');
  assert.equal(f.calls.filter(x => x.name === 'monitor_public_session_save').length, 6);
  assert.deepEqual(f.failures, [], 'An internal budget is not a provider failure');
});

test('a zero-page deferral does not block later cached monitors and cache never crosses owners', async () => {
  const recipe = keywordRecipe(['Canon', 'EOS', 'Rebel']);
  const a = monitor(1, recipe), b = monitor(2, linkRecipe(99));
  const c = monitor(3, recipe), d = monitor(4, recipe, 'owner-b');
  const f = await fixture([a, b, c, d], (url, options, n) => Response.json({ items: items(n * 1000) }));
  assert.equal(f.requests.length, 6);
  assert.equal(f.result.committed, 2);
  assert.deepEqual(f.commits.map(x => x.p_id), [a.id, c.id]);
  assert.deepEqual(f.commits[1].p_seen, f.commits[0].p_seen);
  assert.equal(f.commits[1].p_items.length, 300);
  assert.deepEqual(f.result.diagnostics.map(x => x.providerRequests), [6, 0, 0, 0]);
  assert.deepEqual(f.result.diagnostics.map(x => x.committed), [true, false, true, false]);
  assert.equal(f.result.diagnostics[1].stage, 'budget');
  assert.equal(f.result.diagnostics[3].stage, 'budget');
  assert.equal(f.result.diagnostics[3].candidates, 0, 'Another owner cannot consume the first owner\'s cached listings');
  assert.deepEqual(f.failures, []);
});

test('a successful empty page and its cache hit both commit complete empty scans', async () => {
  const recipe = keywordRecipe();
  const f = await fixture([monitor(1, recipe), monitor(2, recipe)], () => Response.json({ items: [] }));
  assert.equal(f.requests.length, 1);
  assert.equal(f.result.committed, 2);
  for (const committed of f.commits) {
    assert.deepEqual(committed.p_items, []);
    assert.deepEqual(committed.p_seen, []);
    assert.equal(committed.p_complete, true);
    assert.equal(committed.p_requests, 1);
  }
  assert.deepEqual(f.result.diagnostics.map(x => x.providerRequests), [1, 0]);
  assert(f.result.diagnostics.every(x => x.candidates === 0 && x.matched === 0 && x.coverageComplete && !x.limited && x.committed));
});

test('provider refusal or schema failure after a fetched page remains a failure without a partial commit', async t => {
  const cases = [
    ...[401, 403, 429].map(status => ({ name: String(status), status, stop: status !== 429,
      response: () => new Response('synthetic refusal', { status, headers: { 'retry-after': '600' } }) })),
    { name: 'invalid provider schema', status: null, stop: true, response: () => Response.json({ not_items: [] }) },
    { name: 'missing title evidence', status: null, stop: true, response: () => Response.json({ items: [{ id: 9999, price: { amount: '80', currency_code: 'GBP' } }] }) }
  ];
  for (const scenario of cases) await t.test(scenario.name, async () => {
    const recipe = keywordRecipe();
    const f = await fixture([monitor(1, recipe), monitor(2, recipe)], (url, options, n) =>
      n === 1 ? Response.json({ items: items(1000) }) : scenario.response());
    assert.equal(f.result.requests, 2);
    assert.equal(f.requests.length, 2, 'Peers of a failed owner must not retry');
    assert.equal(f.result.committed, 0);
    assert.deepEqual(f.commits, []);
    assert.equal(f.failures.length, 1);
    assert.equal(f.failures[0].p_stop, scenario.stop);
    assert.equal(f.failures[0].p_http, scenario.status);
    assert.equal(f.failures[0].p_status, scenario.stop ? 'blocked' : 'rate_limited');
    if (scenario.status === 429) assert.equal(Date.parse(f.failures[0].p_retry), now + 600000);
    const diagnostic = f.result.diagnostics[0];
    assert.equal(diagnostic.stage, 'scan');
    assert.equal(diagnostic.httpStatus, scenario.status);
    assert.equal(diagnostic.providerRequests, 2);
    assert.equal(diagnostic.committed, false);
    assert.equal(diagnostic.limited, true);
    assert.equal(diagnostic.candidates, undefined, 'A thrown scan does not claim an observed candidate count');
    assert.equal(diagnostic.matched, undefined);
    assert.equal(diagnostic.coverageComplete, undefined);
    assert.equal(JSON.stringify(f.result).includes('synthetic refusal'), false);
  });
});

test('a declined commit is reported as uncommitted even when source coverage is complete', async () => {
  const f = await fixture([monitor(1, keywordRecipe())], () => Response.json({ items: items(1000, 1) }), { commit: false });
  assert.equal(f.commits.length, 1);
  assert.equal(f.result.committed, 0);
  assert.equal(f.result.diagnostics[0].committed, false);
  assert.equal(f.result.diagnostics[0].coverageComplete, true);
  assert.equal(f.result.diagnostics[0].matched, 1);
});

test('adapter validation before transport records zero actual provider requests', async () => {
  const recipe = createRecipe({ ...linkRecipe(99), searchUrl: linkRecipe(99).searchUrl + '&video_game_platform_ids[]=8' });
  const f = await fixture([monitor(1, recipe)], () => { throw new Error('Unsupported facet must not reach transport'); });
  assert.equal(f.requests.length, 0);
  assert.equal(f.result.requests, 0);
  assert.equal(f.result.committed, 0);
  assert.equal(f.result.diagnostics[0].providerRequests, 0);
  assert.equal(f.result.diagnostics[0].committed, false);
  assert.equal(f.failures.length, 1);
  assert.equal(f.failures[0].p_requests, 0);
});
