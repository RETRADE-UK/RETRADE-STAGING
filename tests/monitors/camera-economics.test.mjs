import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraMarket, classifyCamera, assessCameraOpportunity, cameraPriceBand } from '../../worker/monitors/src/engine/camera-economics.mjs';
import { cameraPresetManifest, cameraTierPresets, cameraReviewPreset } from '../../worker/monitors/src/camera-presets.mjs';
import { recipeSourceKey, groupSourcePriceScope, recipeSourceQueries } from '../../worker/monitors/src/recipe-source.mjs';
import { parseVintedSearchUrl } from '../../worker/monitors/src/search-link.mjs';
import { canonTierPresets } from '../../worker/monitors/src/presets.mjs';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const listing = (changes = {}) => ({
  platform: 'vinted', id: '900000001', title: 'Sony RX100 III digital camera',
  description: 'Tested and working. Includes battery and charger.',
  detailComplete: true, condition: 'good', brand: 'Sony',
  currency: 'GBP', itemPricePence: 10000, ...changes
});
const costs = (changes = {}) => ({
  currency: 'GBP', verified: true, asOf: '2026-12-01', validUntil: '2026-12-31',
  buyerFeePence: 500, inboundShippingPence: 450, resaleShippingChargedPence: 500,
  sellingFeeBps: 1500, promotionFeeBps: 200, sellingFixedFeePence: 30,
  outboundShippingPence: 600, packagingPence: 200, repairPence: 300,
  missingAccessoriesPence: 500, riskReservePence: 1000, saleTaxPence: 0, otherCostsPence: 70,
  ...changes
});
const approved = (changes = {}) => ({
  ...cameraMarket.estimates.find(row => row.modelId === 'sony_rx100_m3'),
  status: 'approved', ...changes
});
const assess = (item = listing(), options = {}) =>
  assessCameraOpportunity(item, { now: NOW, ...options });

test('all preserved Canon aliases identify the exact model, with bounded numbers', () => {
  for (const model of cameraMarket.models.filter(row => row.id.startsWith('canon_') && row.lensType === 'interchangeable')) {
    for (const alias of model.aliases) {
      assert.equal(classifyCamera(listing({ title: alias + ' camera body only', brand: 'Canon' })).modelId,
        model.id, alias);
    }
  }
  assert.equal(classifyCamera(listing({ title: 'Canon 1100D body only', brand: 'Canon' })).modelId, 'canon_1100d');
  assert.equal(classifyCamera(listing({ title: 'Nikon D53000 body only', brand: 'Nikon' })).modelId, null);
});

test('Roman numerals, punctuation and revised generations never collapse to a base', () => {
  const samples = [
    ['SONY DSC–RX100M3 digital camera', 'sony_rx100_m3'],
    ['Sony RX100 Mark III camera', 'sony_rx100_m3'],
    ['Sony RX100 IV camera', 'sony_rx100_m4'],
    ['Sony RX100 V camera', 'sony_rx100_m5'],
    ['Sony RX100 VA camera', 'sony_rx100_m5a'],
    ['Sony RX100 VI camera', 'sony_rx100_m6'],
    ['Sony RX100 VII camera', 'sony_rx100_m7'],
    ['Canon PowerShot G7 X Mark II', 'canon_g7x_m2'],
    ['Canon G7X MKIII digital camera', 'canon_g7x_m3'],
    ['Fujifilm X-T30 II body only', 'fujifilm_xt30ii']
  ];
  for (const [title, expected] of samples) {
    assert.equal(classifyCamera(listing({ title, brand: null })).modelId, expected, title);
  }
  for (const title of ['Sony RX100', 'Canon G7 X', 'Canon EOS 200D II', 'Ricoh GR IIIx']) {
    const result = classifyCamera(listing({ title, brand: null }));
    assert.equal(result.modelId, null, title);
    assert.equal(result.reason, 'unknown_variant', title);
  }
});

test('accessories, compatibility lists and GPU model collisions are rejected', () => {
  for (const title of [
    'Battery for Sony RX100 III', 'Sony A6000 battery', 'Canon EOS 200D box only',
    'Camera screen protector Sony A6000', 'Canon 700D battery grip',
    'Canon EF-S 18-55mm lens for Canon 200D', 'NVIDIA RTX A6000 graphics card',
    'Case for Canon G7X Mark II', 'Canon 200D manual only'
  ]) assert.equal(classifyCamera(listing({ title, brand: null })).status, 'reject', title);
  for (const title of [
    'Canon 200D camera with original case', 'Canon 200D + battery charger',
    'Sony A6000 body only with charger for sale', 'Canon 700D with 18-55mm lens for beginners'
  ]) assert.notEqual(classifyCamera(listing({ title, brand: null })).status, 'reject', title);
});

test('description-only, multi-model and conflicting identity remains reviewable', () => {
  const detail = classifyCamera(listing({ title: 'Compact camera', description: 'Sony RX100 III, fully working.' }));
  assert.equal(detail.modelId, 'sony_rx100_m3');
  assert.equal(detail.matchSource, 'description');
  assert.equal(detail.status, 'review');
  assert.equal(classifyCamera(listing({ title: 'Sony RX100 III and RX100 IV' })).reason, 'multiple_camera_models');
  assert.ok(classifyCamera(listing({ brand: 'Canon' })).warnings.includes('brand_conflict'));
});

test('body, single-lens kits, larger bundles and omitted lenses are distinguished', () => {
  const samples = [
    ['Canon 200D body only', 'body_only'],
    ['Canon 200D with 18-55mm lens', 'kit_18_55'],
    ['Sony A6000 with 16-50mm lens', 'kit_16_50'],
    ['Canon 200D with 18-55mm and 55-250mm lenses', 'bundle'],
    ['Canon 200D body only, no lens', 'body_only'],
    ['Canon 200D camera', 'unknown']
  ];
  for (const [title, expected] of samples) assert.equal(classifyCamera(listing({ title, brand: null })).configuration, expected, title);
  const contradicting = classifyCamera(listing({ title: 'Nikon D5300 with 18-55 lens', brand: 'Nikon',
    description: 'No lens included. Fully working body.' }));
  assert.equal(contradicting.configuration, 'unknown');
});

test('defects and missing accessories warn while simple negative defect statements do not', () => {
  const good = classifyCamera(listing({ description: 'Fully working. No fungus. Battery and charger included.' }));
  assert.equal(good.riskTerms.length, 0);
  assert.equal(good.status, 'identified');
  const bad = classifyCamera(listing({ description: 'Untested. No battery. Charger missing. Lens error.' }));
  assert.ok(bad.warnings.includes('condition_risk'));
  assert.ok(bad.warnings.includes('missing_battery'));
  assert.ok(bad.warnings.includes('missing_charger'));
  assert.equal(bad.status, 'review');
  assert.equal(classifyCamera(listing({ description: 'Not fully working.' })).testedWorking, false);
});

test('five exact bands are contiguous and high capital requires £100 profit', () => {
  const expected = [
    [0, 5000, 3000], [5001, 10000, 3000], [10001, 20000, 5000],
    [20001, 35000, 7500], [35001, 50000, 10000]
  ];
  for (const [low, high, profit] of expected) {
    assert.equal(cameraPriceBand(low).minProfitPence, profit);
    assert.equal(cameraPriceBand(high).minProfitPence, profit);
  }
  assert.equal(cameraPriceBand(50001), null);
  assert.equal(cameraPriceBand(null), null);
});

test('starter URLs have observed camera category only and share one complete source scope', () => {
  const manifest = cameraPresetManifest();
  assert.equal(manifest.presets.length, 6);
  assert.equal(manifest.evidenceSummary.approvedValuations, 0);
  const keys = new Set();
  const monitors = manifest.presets.map((preset, index) => ({ id: String(index), user_id: 'owner-a', recipe: preset.data.recipe }));
  for (const preset of manifest.presets) {
    assert.equal(preset.data.enabled, false);
    assert.equal(preset.data.notifications, false);
    assert.deepEqual(preset.data.recipe.notifyLevels, []);
    const parsed = parseVintedSearchUrl(preset.data.recipe.searchUrl);
    assert.deepEqual(parsed.catalogIds, [3075]);
    assert.deepEqual(parsed.brandIds, []);
    assert.equal(parsed.searchText, '');
    keys.add(recipeSourceKey(preset.data.recipe));
  }
  assert.equal(keys.size, 1);
  const scope = groupSourcePriceScope(monitors, monitors[0]);
  assert.deepEqual(scope, { minPricePence: 0, maxPricePence: 50000 });
  assert.equal(recipeSourceQueries(monitors[0].recipe, { priceScope: scope }).length, 1);
  assert.equal(cameraTierPresets()[0].data.recipe.cameraMode, 'models');
  assert.equal(cameraReviewPreset().data.recipe.cameraMode, 'review');
  assert.equal(classifyCamera(listing({ title: 'Canon G7 X Mark III', brand: 'Canon', itemPricePence: 4000 })).modelId, 'canon_g7x_m3');
  assert.equal(canonTierPresets().length, 4);
});

test('unknown costs and provider quoted totals never become zero-cost profit', () => {
  const result = assess(listing({ quotedTotalPence: 10500 }));
  assert.equal(result.landedCostPence, null);
  assert.equal(result.estimatedProfitPence, null);
  assert.equal(result.eligibleForProfitAlert, false);
  assert.equal(result.decision, 'review');
  assert.ok(result.missingCosts.includes('buyerFeePence'));
  assert.equal(result.valuationStatus, 'provisional');
});

test('complete arithmetic includes fees on charged postage, promotion, preparation, tax and reserves', () => {
  const result = assess(listing(), { costProfile: costs(), valuation: approved() });
  assert.equal(result.landedCostPence, 10950);
  assert.equal(result.capitalRequiredPence, 11750);
  assert.equal(result.costs.sellingFeePence, 3375);
  assert.equal(result.costs.promotionFeePence, 450);
  assert.equal(result.costs.exitCostsPence, 5725);
  assert.equal(result.estimatedProfitPence, 5025);
  assert.equal(result.maxLandedCostPence, 10975);
  assert.equal(result.roiPercent, 42.77);
  assert.equal(result.evidenceCount, 3);
  assert.equal(result.economicStatus, 'supported_estimate');
  assert.equal(result.decision, 'candidate');
  assert.equal(result.eligibleForProfitAlert, true);
  const taxed = assess(listing(), { costProfile: costs({ saleTaxPence: 1000 }), valuation: approved() });
  assert.equal(taxed.estimatedProfitPence, 4025);
  assert.equal(taxed.decision, 'below_target');
});

test('seed estimates and user estimates never silently become approved valuations', () => {
  const seed = assess(listing(), { costProfile: costs() });
  assert.equal(seed.estimatedProfitPence, 5025);
  assert.equal(seed.economicStatus, 'provisional_estimate');
  assert.equal(seed.eligibleForProfitAlert, false);
  const manual = assess(listing(), { costProfile: costs(), resaleValuePence: 35000 });
  assert.equal(manual.decision, 'review');
  assert.equal(manual.valuationStatus, 'provisional');
  assert.equal(manual.evidenceCount, 0);
});

test('estimated, missing, stale or foreign cost inputs cannot support profit alerts', () => {
  const variants = [
    costs({ verified: false }), costs({ estimatedFields: ['inboundShippingPence'] }),
    costs({ buyerFeePence: null }), costs({ asOf: '2026-10-01', validUntil: '2026-10-31' }),
    costs({ currency: 'EUR' }), costs({ asOf: '2026-12-02' })
  ];
  for (const costProfile of variants) {
    assert.equal(assess(listing(), { costProfile, valuation: approved() }).eligibleForProfitAlert, false);
  }
  assert.equal(assess(listing(), { costProfile: costs({ buyerFeePence: null }), valuation: approved() }).estimatedProfitPence, null);
});

test('stale, future, mismatched and sparse comparable valuations require review', () => {
  for (const valuation of [
    approved({ asOf: '2026-10-01', validUntil: '2026-10-31' }),
    approved({ asOf: '2026-12-02' }),
    approved({ configuration: 'body_only' }),
    approved({ modelId: 'sony_rx100_m4' }),
    approved({ evidenceIds: [] })
  ]) assert.equal(assess(listing(), { costProfile: costs(), valuation }).eligibleForProfitAlert, false);
  assert.equal(assess(listing(), { costProfile: costs(), valuation: approved({ configuration: 'body_only' }) }).estimatedProfitPence, null);
  assert.equal(assess(listing(), { costProfile: costs(), valuation: approved({ asOf: '2026-10-01', validUntil: '2026-10-31' }) }).valuationStatus, 'stale');
});

test('duplicate records, unknown accepted offers and relistings do not inflate evidence counts', () => {
  const original = cameraMarket.evidence[0];
  const evidence = [
    original, { ...original }, { ...original, url: 'https://www.ebay.co.uk/itm/9999999991', bestOfferAccepted: true },
    { ...original, url: 'https://www.ebay.co.uk/itm/9999999992', relisted: true },
    { ...original, url: 'https://www.ebay.co.uk/itm/9999999993', priceConfirmed: false },
    { ...original, url: 'https://www.ebay.co.uk/itm/9999999994', soldAt: '2026-12-02' }
  ];
  const result = assess(listing(), { costProfile: costs(), valuation: approved({ evidenceIds: [], evidence }) });
  assert.equal(result.evidenceCount, 1);
  assert.equal(result.eligibleForProfitAlert, false);
});

test('landed cost selects the stricter band and a lower custom target cannot override its floor', () => {
  const result = assess(listing({ itemPricePence: 19900 }), { costProfile: costs(), minProfitPence: 3000 });
  assert.equal(result.landedCostPence, 20850);
  assert.equal(result.bandBasis, 'landed_cost');
  assert.equal(result.minProfitPence, 7500);
  assert.equal(assess(listing({ itemPricePence: 35001 })).minProfitPence, 10000);
});

test('the £500 capital cap includes delivery, buyer fees and preparation costs', () => {
  const above = assess(listing({ itemPricePence: 49900 }), { costProfile: costs() });
  assert.equal(above.decision, 'reject');
  assert.ok(above.reasons.includes('above_capital_limit'));
  const preparation = assess(listing({ itemPricePence: 48000 }), { costProfile: costs({ repairPence: 2000 }) });
  assert.equal(preparation.decision, 'reject');
  assert.equal(assess(listing({ itemPricePence: 50001 })).decision, 'reject');
});

test('losses remain negative and higher ROI policies can suppress otherwise adequate profit', () => {
  const loss = assess(listing({ itemPricePence: 30000 }), { costProfile: costs(), valuation: approved() });
  assert.ok(loss.estimatedProfitPence < 0);
  assert.equal(loss.decision, 'below_target');
  const roi = assess(listing(), { costProfile: costs(), valuation: approved(), minRoiPercent: 50 });
  assert.equal(roi.decision, 'below_target');
});

test('condition review and unidentified generations cannot claim profit even with approved inputs', () => {
  for (const changes of [
    { detailComplete: false }, { description: 'Untested, no battery.' }, { brand: 'Canon' },
    { title: 'Sony RX100 camera' }, { title: 'Compact camera', description: 'Sony RX100 III, fully working.' }
  ]) assert.equal(assess(listing(changes), { costProfile: costs(), valuation: approved() }).eligibleForProfitAlert, false);
});

test('invalid minor units/rates fail rather than coercing strings, blanks or booleans', () => {
  for (const value of ['100', '', true, -1, NaN, Infinity, 100.5]) {
    assert.throws(() => assess(listing({ itemPricePence: value })), TypeError);
  }
  assert.throws(() => assess(listing(), { costProfile: costs({ sellingFeeBps: 1500.5 }) }), TypeError);
  assert.throws(() => assess(listing(), { costProfile: costs({ sellingFeeBps: 9000, promotionFeeBps: 2000 }) }), TypeError);
  assert.equal(assess(listing({ currency: null })).decision, 'review');
  assert.equal(assess(listing({ currency: 'EUR' })).decision, 'reject');
});
