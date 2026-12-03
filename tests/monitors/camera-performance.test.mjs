import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecipe } from '../../worker/monitors/src/contracts.mjs';
import { classifyCamera, assessCameraOpportunity } from '../../worker/monitors/src/engine/camera-economics.mjs';
import { matchListing } from '../../worker/monitors/src/engine/match.mjs';

globalThis.fetch = () => { throw new Error('Network forbidden in camera performance tests'); };
const searchUrl = 'https://www.vinted.co.uk/catalog?catalog[]=3075&price_to=500&currency=GBP&order=newest_first';
const recipe = changes => createRecipe({ kind: 'custom', cameraMode: 'models', searchUrl, ...changes });
const listing = (title, changes = {}) => ({
  platform: 'vinted', id: '123', title, brand: null, currency: 'GBP', itemPricePence: 15000,
  description: 'Tested and working. Includes battery and charger.',
  detailComplete: true, condition: 'good', ...changes
});

test('100 candidates across five camera rules compile no hot-path aliases and classify each result once', t => {
  const titles = ['Canon EOS 700D body only', 'Canon EOS 200D with 18-55mm lens',
    'Sony RX100 III digital camera', 'Nikon D5300 body only', 'Fujifilm X-T30 II body only'];
  const candidates = Array.from({ length: 100 }, (_, i) => listing(titles[i % titles.length], {
    id: String(1000 + i), itemPricePence: 5000 + (i % 45) * 1000
  }));
  const recipes = [0, 5000, 7500, 10000, 12500].map((minProfitPence, i) => recipe({
    minProfitPence, cameraMode: i % 2 ? 'review' : 'models'
  }));
  const originalNormalize = String.prototype.normalize;
  const OriginalRegExp = globalThis.RegExp;
  let normalizations = 0, patternConstructions = 0;
  const results = [];
  const started = process.cpuUsage();
  try {
    String.prototype.normalize = function (form) {
      if (form === 'NFKD') normalizations++;
      return originalNormalize.call(this, form);
    };
    globalThis.RegExp = new Proxy(OriginalRegExp, {
      construct(target, args) {
        patternConstructions++;
        return Reflect.construct(target, args);
      }
    });
    for (const rules of recipes) for (const candidate of candidates) results.push(matchListing(candidate, rules));
  } finally {
    String.prototype.normalize = originalNormalize;
    globalThis.RegExp = OriginalRegExp;
  }
  const cpu = process.cpuUsage(started);
  // Deterministic work bounds protect the actual regression without a flaky clock gate:
  // each classification normalizes only the current title, description and brand.
  assert.equal(results.length, 500);
  assert.equal(patternConstructions, 0);
  assert.equal(normalizations, 500 * 3);
  assert.ok(results.every(result => result.status === 'match' && result.camera.modelId));
  assert.ok(results.every(result => result.opportunity.eligibleForProfitAlert === false));
  t.diagnostic(`500 camera matches: ${((cpu.user + cpu.system) / 1000).toFixed(2)} ms process CPU; ${normalizations} listing normalizations; ${patternConstructions} pattern constructions`);
});

test('reused catalogue patterns retain generation, overlap and accessory decisions across repeated calls', () => {
  const cases = [
    ['Canon EOS 200D body only', 'canon_200d', 'exact_model'],
    ['Canon EOS 200D II body only', null, 'unknown_variant'],
    ['Sony RX100 III digital camera', 'sony_rx100_m3', 'exact_model'],
    ['Sony RX100 IV digital camera', 'sony_rx100_m4', 'exact_model'],
    ['Canon G7 X digital camera', null, 'unknown_variant'],
    ['Canon G7 X Mark II digital camera', 'canon_g7x_m2', 'exact_model'],
    ['Fujifilm X-T30 II body only', 'fujifilm_xt30ii', 'exact_model'],
    ['Aputure and Amaran 200d S LED video light', null, 'accessory_or_non_camera'],
    ['Battery for Canon EOS 200D', null, 'accessory_or_non_camera']
  ];
  const expected = cases.map(([title, modelId, reason]) => {
    const result = classifyCamera(listing(title));
    assert.equal(result.modelId, modelId, title);
    assert.equal(result.reason, reason, title);
    return result;
  });
  for (let pass = 0; pass < 20; pass++) {
    cases.forEach(([title], index) => assert.deepEqual(classifyCamera(listing(title)), expected[index], title));
  }
});

test('classification reuse never trusts input options, previous output or a reused listing ID', () => {
  const rules = recipe();
  const item = listing('Canon EOS 200D body only');
  const previous = matchListing(item, rules);
  previous.camera.modelId = 'forged_camera';
  previous.camera.warnings.length = 0;
  previous.opportunity.eligibleForProfitAlert = true;
  assert.equal(matchListing(item, rules).camera.modelId, 'canon_200d');
  assert.equal(matchListing(item, rules).opportunity.eligibleForProfitAlert, false);

  item.title = 'Battery for Canon EOS 200D';
  const rejected = matchListing(item, rules);
  assert.equal(rejected.status, 'reject');
  assert.equal(rejected.reason, 'camera_accessory_or_non_camera');
  const injected = assessCameraOpportunity(item, {
    classification: previous.camera, camera: previous.camera, opportunity: previous.opportunity
  });
  assert.equal(injected.decision, 'reject');
  assert.equal(injected.classification.modelId, null);
  assert.equal(injected.eligibleForProfitAlert, false);

  item.title = 'Canon EOS 200D body only';
  item.itemPricePence = 50001;
  assert.equal(matchListing(item, rules).reason, 'price');
});
