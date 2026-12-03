import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecipe } from '../../worker/monitors/src/contracts.mjs';
import { recipeSourceKey, recipeSourceQueries, groupSourcePriceScope } from '../../worker/monitors/src/recipe-source.mjs';
import { parseVintedSearchUrl, sourceSearchKey, buildVintedSearchParams } from '../../worker/monitors/src/search-link.mjs';
import { scanCatalog } from '../../worker/monitors/src/adapters/vinted-source.mjs';
import { matchListing } from '../../worker/monitors/src/engine/match.mjs';

globalThis.fetch = () => { throw new Error('Real network forbidden in source-price-mode tests'); };

function url(min, max, extra = '') {
  return 'https://www.vinted.co.uk/catalog?catalog[]=3075&currency=GBP&order=newest_first'
    + '&price_from=' + (min / 100).toFixed(2)
    + (max === null ? '' : '&price_to=' + (max / 100).toFixed(2)) + extra;
}
const linked = (min = 10001, max = 20000, changes = {}) => createRecipe({
  searchUrl: url(min, max), cameraMode: 'models', ...changes
});
const keywords = (min = 10001, max = 20000, changes = {}) => createRecipe({
  kind: 'canon', models: ['600D'], searchTerms: ['Canon', 'EOS'],
  minPricePence: min, maxPricePence: max, ...changes
});
const monitor = (id, recipe, user_id = 'owner-a') => ({ id, recipe, user_id });

test('default and explicit shared mode preserve legacy recipe serialization and grouping', () => {
  for (const original of [linked(), keywords()]) {
    assert.equal(Object.hasOwn(original, 'sourcePriceMode'), false);
    const explicit = createRecipe({ ...original, sourcePriceMode: 'shared' });
    assert.deepEqual(explicit, original);
    assert.equal(JSON.stringify(explicit), JSON.stringify(original));
    assert.equal(Object.hasOwn(explicit, 'sourcePriceMode'), false);
    const legacyKey = original.searchUrl
      ? 'url:' + sourceSearchKey(parseVintedSearchUrl(original.searchUrl))
      : 'terms:' + JSON.stringify(original.searchTerms);
    assert.equal(recipeSourceKey(explicit), legacyKey);
    const isolated = createRecipe({ ...original, sourcePriceMode: 'isolated' });
    assert.equal(isolated.sourcePriceMode, 'isolated');
    assert.deepEqual(createRecipe(JSON.parse(JSON.stringify(isolated))), isolated);
    assert.deepEqual(createRecipe({ ...isolated, sourcePriceMode: 'shared' }), original);
  }
});

test('source price mode rejects invalid values rather than silently broadening a query', () => {
  for (const mode of [null, '', 'Shared', 'isolated ', 'automatic', true, false, 0, 1, {}, [], ['isolated']]) {
    for (const original of [linked(), keywords()]) {
      assert.throws(() => createRecipe({ ...original, sourcePriceMode: mode }), /Unknown source price mode/);
    }
  }
});

test('isolated peers neither widen shared queries nor combine different isolated bounds', () => {
  for (const make of [linked, keywords]) {
    const shared = monitor('shared', make(10001, 20000));
    const sharedPeer = monitor('shared-peer', make(15000, 25000));
    const isolated = monitor('isolated', make(0, 50000, { sourcePriceMode: 'isolated' }));
    const isolatedPeer = monitor('isolated-peer', make(0, 50000, { sourcePriceMode: 'isolated' }));
    const unboundedIsolated = monitor('unbounded', make(0, null, { sourcePriceMode: 'isolated' }));
    const rows = [shared, sharedPeer, isolated, isolatedPeer, unboundedIsolated,
      monitor('other-owner', make(0, null), 'owner-b')];
    assert.deepEqual(groupSourcePriceScope(rows, shared), { minPricePence: 10001, maxPricePence: 25000 });
    assert.deepEqual(groupSourcePriceScope(rows, isolated), { minPricePence: 0, maxPricePence: 50000 });
    assert.deepEqual(groupSourcePriceScope(rows, unboundedIsolated), { minPricePence: 0, maxPricePence: null });
    assert.equal(recipeSourceKey(isolated.recipe), recipeSourceKey(isolatedPeer.recipe));
    assert.notEqual(recipeSourceKey(isolated.recipe), recipeSourceKey(unboundedIsolated.recipe));
    assert.notEqual(recipeSourceKey(make(10001, 20000, { sourcePriceMode: 'isolated' })), recipeSourceKey(shared.recipe));
    assert.throws(() => groupSourcePriceScope([monitor('foreign', isolated.recipe, 'owner-b')], isolated), /source group/);
  }
});

test('isolated URL queries preserve non-price filters and canonical cache reuse', () => {
  const first = linked(10001, 20000, {
    searchUrl: url(10001, 20000, '&brand_ids[]=217414&status_ids[]=3&status_ids[]=2&search_id=10&time=20'),
    sourcePriceMode: 'isolated'
  });
  const equivalent = linked(10001, 20000, {
    searchUrl: url(10001, 20000, '&time=99&brand_ids[]=217414&status_ids[]=2&status_ids[]=3&search_id=77'),
    sourcePriceMode: 'isolated'
  });
  assert.equal(recipeSourceKey(first), recipeSourceKey(equivalent));
  assert.deepEqual(recipeSourceQueries(first), recipeSourceQueries(equivalent));
  const query = recipeSourceQueries(first)[0];
  const params = buildVintedSearchParams(query.linkSearch);
  assert.equal(params.get('attribute_ids[catalog]'), '3075');
  assert.equal(params.get('attribute_ids[brand]'), '217414');
  assert.equal(params.get('attribute_ids[status]'), '2,3');
  assert.equal(params.get('price_from'), '100.01');
  assert.equal(params.get('price_to'), '200.00');
  assert.equal(params.has('sourcePriceMode'), false);
  assert.notEqual(recipeSourceKey(first), recipeSourceKey(linked(10001, 20000, {
    searchUrl: url(10001, 20000, '&brand_ids[]=99&status_ids[]=2&status_ids[]=3'), sourcePriceMode: 'isolated'
  })));
  assert.notEqual(recipeSourceKey(first), recipeSourceKey(linked(10001, 20000, {
    searchUrl: url(10001, 20000, '&brand_ids[]=217414&status_ids[]=2'), sourcePriceMode: 'isolated'
  })));
  assert.notDeepEqual(recipeSourceQueries(first), recipeSourceQueries(linked(10001, 20001, {
    searchUrl: url(10001, 20001, '&brand_ids[]=217414&status_ids[]=2&status_ids[]=3'), sourcePriceMode: 'isolated'
  })));
});

test('isolated URL and keyword scans reject both wider and narrower supplied price scopes', async () => {
  for (const make of [linked, keywords]) {
    const recipe = make(10001, 20000, { sourcePriceMode: 'isolated' });
    const exact = { minPricePence: 10001, maxPricePence: 20000 };
    assert.deepEqual(recipeSourceQueries(recipe, { priceScope: exact }), recipeSourceQueries(recipe));
    for (const priceScope of [
      { minPricePence: 0, maxPricePence: 20000 },
      { minPricePence: 10001, maxPricePence: 50000 },
      { minPricePence: 10001, maxPricePence: null },
      { minPricePence: 10002, maxPricePence: 20000 },
      { minPricePence: 10001, maxPricePence: 19999 }
    ]) {
      let requests = 0;
      await assert.rejects(scanCatalog({ recipe, priceScope, candidateLinkSearch: true,
        source: { searchPage: async () => { requests++; throw new Error('Unexpected transport'); } }
      }), /Isolated source prices must match the recipe/);
      assert.equal(requests, 0);
    }
    const open = make(0, null, { sourcePriceMode: 'isolated' });
    assert.doesNotThrow(() => recipeSourceQueries(open, { priceScope: { minPricePence: 0, maxPricePence: null } }));
    assert.throws(() => recipeSourceQueries(open, { priceScope: { minPricePence: 0, maxPricePence: 50000 } }), /Isolated source prices/);
  }
});

test('isolated keyword queries keep each exact search and price bound', () => {
  const recipe = keywords(5001, 10000, { sourcePriceMode: 'isolated' });
  assert.deepEqual(recipeSourceQueries(recipe), [
    { searchText: 'Canon', minPricePence: 5001, maxPricePence: 10000 },
    { searchText: 'EOS', minPricePence: 5001, maxPricePence: 10000 }
  ]);
  assert.notEqual(recipeSourceKey(recipe), recipeSourceKey(keywords(5001, 10000, {
    sourcePriceMode: 'isolated', searchTerms: ['Canon', 'Rebel']
  })));
  const shared = keywords(5001, 10000);
  assert.deepEqual(recipeSourceQueries(shared, { priceScope: { minPricePence: 0, maxPricePence: 50000 } }), [
    { searchText: 'Canon', minPricePence: 0, maxPricePence: 50000 },
    { searchText: 'EOS', minPricePence: 0, maxPricePence: 50000 }
  ]);
});

test('a crowded shared window stays incomplete while an isolated band sees its eligible rows', async () => {
  const shared = monitor('shared', linked());
  const isolated = monitor('isolated', linked(10001, 20000, { sourcePriceMode: 'isolated' }));
  const broad = monitor('review', linked(0, 50000, { cameraMode: 'review' }));
  const monitors = [shared, isolated, broad];
  // Synthetic newest-first catalogue: 100 cheap rows precede 10 target-band rows.
  // This models crowding, not an assertion about measured live coverage.
  const catalogue = Array.from({ length: 110 }, (_, i) => ({
    platform: 'vinted', id: String(i + 1), title: 'Canon 700D body only',
    currency: 'GBP', itemPricePence: i < 100 ? 3000 : 15000,
    condition: 'good', brand: 'Canon', description: null, detailComplete: false
  }));
  const source = { searchPage: async ({ linkSearch, page, perPage }) => {
    const filtered = catalogue.filter(item => item.itemPricePence >= linkSearch.minPricePence
      && (linkSearch.maxPricePence === null || item.itemPricePence <= linkSearch.maxPricePence));
    const listings = filtered.slice((page - 1) * perPage, page * perPage);
    return { listings, rawCount: listings.length };
  } };
  const scan = row => scanCatalog({ source, recipe: row.recipe, candidateLinkSearch: true,
    priceScope: groupSourcePriceScope(monitors, row), maxPages: 2, perPage: 50 });
  const broadResult = await scan(shared);
  const exactResult = await scan(isolated);
  assert.equal(broadResult.requests, 2);
  assert.equal(broadResult.coverageComplete, false);
  assert.deepEqual(broadResult.incomplete, [{ searchText: '[saved URL]', reason: 'page_limit' }]);
  assert.equal(broadResult.listings.filter(item => matchListing(item, shared.recipe).status === 'match').length, 0);
  assert.equal(exactResult.requests, 1);
  assert.equal(exactResult.coverageComplete, true);
  assert.equal(exactResult.listings.filter(item => matchListing(item, isolated.recipe).status === 'match').length, 10);
});
