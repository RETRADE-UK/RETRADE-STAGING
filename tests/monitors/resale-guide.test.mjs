import test from 'node:test';
import assert from 'node:assert/strict';
import catalog from '../../worker/monitors/src/catalog/camera-resale-guides.json' with { type: 'json' };
import { resaleGuideForListing } from '../../worker/monitors/src/engine/resale-guide.mjs';
import { assessCameraOpportunity, cameraMarket } from '../../worker/monitors/src/engine/camera-economics.mjs';

const NOW = Date.parse('2026-12-05T12:00:00Z');
const listing = (changes = {}) => ({
  title: 'Sony RX100 III digital camera', description: 'Fully working. Battery and charger included.',
  condition: 'good', detailComplete: true, brand: 'Sony', currency: 'GBP', itemPricePence: 15000,
  ...changes
});
const source = (changes = {}) => ({
  url: 'https://www.ebay.co.uk/itm/900000000001', soldAt: '2026-11-25',
  itemPricePence: 25000, sellerType: 'private', notes: 'Synthetic sold-price fixture.', ...changes
});
const guide = (changes = {}) => ({
  id: 'synthetic-guide', modelId: 'sony_rx100_m3', configuration: 'integrated_lens',
  lowPence: 25000, highPence: 28000, asOf: '2026-12-01', validUntil: '2026-12-31',
  confidence: 'medium', basis: 'observed_sold_prices', notes: 'Synthetic test data, not market advice.',
  sources: [source(), source({ url: 'https://www.ebay.co.uk/itm/900000000002', itemPricePence: 28000 })],
  ...changes
});
const estimate = (item = listing(), value = guide(), options = {}) =>
  resaleGuideForListing(item, { now: NOW, guides: [value], ...options });

test('assumed costs yield distinct profit, sale margin and fee-free scenarios in integer pence', () => {
  const result = estimate();
  assert.equal(result.status, 'estimate');
  assert.equal(result.resaleLowPence, 25000);
  assert.equal(result.resaleHighPence, 28000);
  const standard = result.scenarios.standard, feeFree = result.scenarios.feeFree;
  assert.equal(standard.landedCostPence, 16220);
  assert.equal(standard.capitalRequiredPence, 16220);
  assert.equal(standard.costs.buyerFeePence, 820);
  assert.equal(standard.costs.sellingFeeLowPence, 3750);
  assert.equal(standard.costs.sellingFeeHighPence, 4200);
  assert.equal(standard.costs.sellingFixedFeePence, 40);
  assert.equal(standard.costs.riskReservePence, 1000);
  assert.equal(standard.profitLowPence, 3390);
  assert.equal(standard.profitHighPence, 5940);
  assert.equal(standard.marginLowPercent, 13.56);
  assert.equal(standard.marginHighPercent, 21.21);
  assert.notEqual(standard.marginLowPercent, Math.round(3390 / 16220 * 10000) / 100);
  assert.equal(standard.grade, 'small_margin');
  assert.equal(feeFree.costs.sellingFeeBps, 0);
  assert.equal(feeFree.costs.sellingFixedFeePence, 0);
  assert.equal(feeFree.costs.sellingFeeLowPence, 0);
  assert.equal(feeFree.profitLowPence, 7180);
  assert.equal(feeFree.profitHighPence, 10180);
  assert.equal(feeFree.marginLowPercent, 28.72);
  assert.equal(feeFree.grade, 'decent_flip');
  assert.equal(feeFree.label, 'Potential decent flip');
  assert.match(result.assumptions.join(' '), /planning allowances/i);
  assert.match(result.assumptions.join(' '), /fully working/i);
  assert.match(result.assumptions.join(' '), /qualify/i);
});

test('shared pricing engine rounds both buyer fees and selling fees to pennies', () => {
  const result = estimate(listing({ itemPricePence: 10001 }), guide({ lowPence: 25003, highPence: 26007 }));
  const standard = result.scenarios.standard;
  assert.equal(standard.costs.buyerFeePence, 570);
  assert.equal(standard.landedCostPence, 10971);
  assert.equal(standard.costs.sellingFeeLowPence, 3750);
  assert.equal(standard.costs.sellingFeeHighPence, 3901);
  assert.equal(standard.profitLowPence, 8642);
  assert.equal(standard.profitHighPence, 9495);
  assert.equal(standard.marginLowPercent, 34.56);
  assert.equal(standard.grade, 'big_bargain');
  assert.equal(standard.label, 'Potential big bargain');
});

test('deal labels use conservative profit and raw percentage thresholds, not rounded display percentages', () => {
  const belowDecent = estimate(listing({ itemPricePence: 14220 }), guide({ lowPence: 20001, highPence: 30000 })).scenarios.feeFree;
  assert.equal(belowDecent.profitLowPence, 3000);
  assert.equal(belowDecent.marginLowPercent, 15);
  assert.equal(belowDecent.grade, 'small_margin');
  const decent = estimate(listing({ itemPricePence: 14219 }), guide({ lowPence: 20000, highPence: 20000 })).scenarios.feeFree;
  assert.equal(decent.profitLowPence, 3000);
  assert.equal(decent.marginLowPercent, 15);
  assert.equal(decent.grade, 'decent_flip');
  const belowBig = estimate(listing({ itemPricePence: 11363 }), guide({ lowPence: 20001, highPence: 30000 })).scenarios.feeFree;
  assert.equal(belowBig.profitLowPence, 6000);
  assert.equal(belowBig.marginLowPercent, 30);
  assert.equal(belowBig.grade, 'decent_flip');
  const big = estimate(listing({ itemPricePence: 11362 }), guide({ lowPence: 20000, highPence: 20000 })).scenarios.feeFree;
  assert.equal(big.profitLowPence, 6000);
  assert.equal(big.grade, 'big_bargain');
  const tiny = estimate(listing({ itemPricePence: 0 }), guide({ lowPence: 4500, highPence: 5000 })).scenarios.feeFree;
  assert.ok(tiny.marginLowPercent > 30);
  assert.equal(tiny.profitLowPence, 2430);
  assert.equal(tiny.grade, 'small_margin');
});

test('acquisition capital above £300 requires £100 conservative profit and the £500 cap includes buying costs', () => {
  const exact = estimate(listing({ itemPricePence: 28124 }), guide({ lowPence: 38000, highPence: 38000 })).scenarios.feeFree;
  assert.equal(exact.capitalRequiredPence, 30000);
  assert.equal(exact.grade, 'decent_flip');
  const above = estimate(listing({ itemPricePence: 28125 }), guide({ lowPence: 38000, highPence: 38000 })).scenarios.feeFree;
  assert.equal(above.capitalRequiredPence, 30001);
  assert.equal(above.grade, 'small_margin');
  const enough = estimate(listing({ itemPricePence: 28500 }), guide({ lowPence: 45000, highPence: 50000 })).scenarios.feeFree;
  assert.equal(enough.profitLowPence, 13005);
  assert.equal(enough.grade, 'decent_flip');
  assert.equal(estimate(listing({ itemPricePence: 47171 }), guide({ lowPence: 65000, highPence: 70000 })).status, 'estimate');
  const capped = estimate(listing({ itemPricePence: 47172 }), guide({ lowPence: 65000, highPence: 70000 }));
  assert.equal(capped.status, 'unavailable');
  assert.match(capped.reason, /£500/);
  assert.equal(capped.scenarios.standard, null);
});

test('zero and negative profits retain their meaning and losses are never clamped away', () => {
  const zero = estimate(listing({ itemPricePence: 0 }), guide({ lowPence: 2070, highPence: 2070 })).scenarios.feeFree;
  assert.equal(zero.profitLowPence, 0);
  assert.equal(zero.marginLowPercent, 0);
  assert.equal(zero.grade, 'likely_loss');
  const crossing = estimate(listing({ itemPricePence: 15000 }), guide({ lowPence: 18000, highPence: 28000 })).scenarios.standard;
  assert.ok(crossing.profitLowPence < 0);
  assert.ok(crossing.marginLowPercent < 0);
  assert.ok(crossing.profitHighPence > 0);
  assert.equal(crossing.grade, 'risk_of_loss');
  const loss = estimate(listing({ itemPricePence: 30000 })).scenarios.standard;
  assert.ok(loss.profitHighPence < 0);
  assert.equal(loss.grade, 'likely_loss');
});

test('missing or invalid purchase money never becomes a free purchase; invalid resale amounts have no ratios', () => {
  for (const value of [undefined, null, '', '100', true, -1, NaN, Infinity, 100.5, 100000001]) {
    const result = estimate(listing({ itemPricePence: value }));
    assert.equal(result.status, 'unavailable', String(value));
    assert.equal(result.scenarios.standard, null);
  }
  for (const change of [{ lowPence: 0 }, { lowPence: -1 }, { lowPence: '100' }, { highPence: NaN }, { highPence: 1000 }]) {
    const result = estimate(listing(), guide(change));
    assert.equal(result.status, 'unavailable');
    assert.equal(result.resaleLowPence, null);
    assert.equal(result.scenarios.feeFree, null);
  }
});

test('unknown generations, accessories, conflicting identities and non-GBP listings have no valuation', () => {
  for (const change of [
    { title: 'Sony RX100 camera' }, { title: 'Sony RX100 IV camera' },
    { title: 'Battery for Sony RX100 III' }, { title: 'Sony RX100 III and RX100 IV' },
    { brand: 'Canon' }, { currency: 'EUR' }, { currency: null },
    { description: 'Sony RX100 IV in good condition.' },
    { title: 'Compact camera', description: 'Sony RX100 III fully working.' }
  ]) assert.equal(estimate(listing(change)).status, 'unavailable', JSON.stringify(change));
  assert.equal(estimate(listing(), guide({ modelId: 'sony_rx100_m4' })).status, 'unavailable');
  assert.equal(estimate(listing(), guide({ currency: 'EUR' })).status, 'unavailable');
});

test('explicit defects, missing accessories, language variants and description-review requests suppress profits', () => {
  for (const change of [
    { description: 'Untested, might work.' }, { description: 'Fully working but fungus.' },
    { description: 'Not fully working.' }, { description: 'Fully working, no battery.' },
    { description: 'Fully working, charger is missing.' },
    { description: 'Works without a battery being included.' },
    { description: 'Japanese menu only. Fully working.' },
    { title: 'Sony RX100 III camera, read description' }
  ]) {
    const result = estimate(listing(change));
    assert.equal(result.status, 'needs_review', JSON.stringify(change));
    assert.equal(result.scenarios.standard, null);
    assert.equal(result.scenarios.feeFree, null);
    assert.equal(result.resaleLowPence, 25000);
  }
  assert.equal(estimate(listing({ description: 'Fully working. No fungus. No known faults.' })).status, 'estimate');
});

test('common faults never inherit the favourable working-camera profit estimate', () => {
  const value = guide({ lowPence: 22000, highPence: 26500 });
  const working = estimate(listing({ itemPricePence: 8000 }), value);
  assert.equal(working.scenarios.standard.grade, 'big_bargain');
  assert.equal(working.scenarios.standard.profitLowPence, 8190);
  for (const description of [
    'Non-working camera', 'Camera does not power on.', 'The screen is cracked.', 'The camera is water damaged.',
    'The camera is nonfunctional.', 'Non-functional camera.', 'Non functioning camera.',
    'The camera is not functioning.', 'The camera won’t switch on.', 'Camera doesn’t turn on.',
    'Not powering on.', 'Stopped powering on.', 'Camera fails to turn on.', 'Will not boot up.',
    'Camera only works intermittently.', 'Intermittent problems with focus.', 'The camera is malfunctioning.',
    'The camera has a malfunction.', 'Water-damaged camera.', 'Some liquid damage.',
    'Cracked display.', 'Hairline crack in the screen.', 'Shattered LCD.', 'The lens is cracked.',
    'Cracks in the lens.', 'Scratched lens.', 'The lens has some light scratches.', 'Scratches on the sensor.',
    'The sensor is scratched.', 'Deep scratch on the front element.', 'Rear element has a scratch.',
    'Not tested.', 'Untested camera.', 'No water damage but the lens is scratched.',
    'The screen is not cracked but the camera does not power on.',
    'No cracks. Sensor scratches visible.', 'No malfunction, but non-working.',
    'The screen has no cracks but the lens has scratches.'
  ]) {
    const result = estimate(listing({ itemPricePence: 8000, description }), value);
    assert.equal(result.status, 'needs_review', description);
    assert.equal(result.label, 'Needs review', description);
    assert.equal(result.scenarios.standard, null, description);
    assert.equal(result.scenarios.feeFree, null, description);
    assert.equal(result.resaleLowPence, 22000, description);
    assert.match(result.reason, /working example/i, description);
  }
});

test('ordinary negations and cosmetic accessory wear do not turn good cameras into faulty listings', () => {
  for (const description of [
    'Fully working. No cracks.', 'Fully working. The screen is not cracked.',
    'No water damage. Fully working.', 'Never had water damage. Fully working.',
    'The camera has not been water damaged. Fully working.', 'The lens has no scratches. Fully working.',
    'No lens scratches. Fully working.', 'Scratch-free lens. Fully working.', 'Crack-free display. Fully working.',
    'No intermittent problems. Fully working.', 'It is not malfunctioning. Fully working.',
    'No cracks or scratches on the lens. Fully working.', 'No cracks, scratches or water damage. Fully working.',
    'The lens cap is scratched. The lens is clean. Fully working.',
    'Scratched lens cap only, camera fully working.', 'Body casing has scratches, lens is clean. Fully working.',
    'The screen protector is cracked, the screen is fine. Fully working.',
    'The screen is not cracked; the lens is not scratched. Fully working.',
    'No signs of water damage. Fully working.', 'No evidence of water damage. Fully working.'
  ]) {
    const result = estimate(listing({ itemPricePence: 8000, description }));
    assert.equal(result.status, 'estimate', description + ': ' + result.reason);
    assert.equal(result.scenarios.standard.grade, 'big_bargain', description);
    assert.ok(Number.isSafeInteger(result.scenarios.standard.profitLowPence), description);
  }
});

test('satisfactory condition without details requires review of wear before showing profit', () => {
  const value = guide({ modelId: 'canon_700d', configuration: 'body_only', lowPence: 14000, highPence: 16000 });
  const body = listing({ title: 'Canon 700D body only', brand: 'Canon', itemPricePence: 4000,
    condition: 'satisfactory', description: null, detailComplete: false });
  const result = estimate(body, value);
  assert.equal(result.status, 'needs_review');
  assert.equal(result.scenarios.standard, null);
  assert.equal(result.scenarios.feeFree, null);
  assert.match(result.reason, /satisfactory.*no description/i);
  assert.equal(estimate({ ...body, description: '   ' }, value).status, 'needs_review');
  for (const condition of ['good', 'very_good', 'new', null]) {
    assert.equal(estimate({ ...body, condition }, value).status, 'estimate', String(condition));
  }
});

test('catalogue-only listings remain conditional estimates without manufacturing working confirmation', () => {
  const result = estimate(listing({ description: null, detailComplete: false }));
  assert.equal(result.status, 'estimate');
  assert.equal(result.scenarios.standard.profitLowPence, 3390);
  assert.match(result.assumptions.join(' '), /assumes a fully working/i);
  assert.equal(Object.hasOwn(result, 'testedWorking'), false);
});

test('limited evidence and duplicate source URLs can show conditional figures but never favourable deal grades', () => {
  for (const value of [
    guide({ confidence: 'limited' }), guide({ sources: [source()] }),
    guide({ sources: [source(), source({ url: 'https://ebay.co.uk/itm/900000000001?tracking=1' })] })
  ]) {
    const result = estimate(listing({ itemPricePence: 5000 }), value);
    assert.equal(result.status, 'estimate');
    assert.equal(result.confidence, 'limited');
    assert.ok(result.scenarios.standard.profitLowPence > 5000);
    assert.equal(result.scenarios.standard.grade, 'needs_review');
    assert.equal(result.scenarios.feeFree.grade, 'needs_review');
  }
});

test('unknown configurations and larger lens bundles use only the exact model body-only floor', () => {
  const bodyGuide = guide({ modelId: 'canon_700d', configuration: 'body_only', lowPence: 14000, highPence: 16000 });
  for (const title of ['Canon 700D camera', 'Canon 700D with 18-55mm and 55-250mm lenses']) {
    const result = estimate(listing({ title, brand: 'Canon', itemPricePence: 8000 }), bodyGuide);
    assert.equal(result.status, 'estimate', title);
    assert.equal(result.configurationLabel, 'Body-only value floor');
    assert.equal(result.resaleLowPence, 14000);
    assert.ok(Number.isSafeInteger(result.scenarios.standard.profitLowPence));
    assert.match(result.assumptions.join(' '), /no extra resale value.*lenses/i);
  }
  const unknown = listing({ title: 'Canon 700D camera', brand: 'Canon' });
  assert.equal(estimate(unknown, guide({ modelId: 'canon_700d', configuration: 'kit_18_55' })).status, 'unavailable');
  const body = listing({ title: 'Canon 700D body only', brand: 'Canon' });
  assert.equal(estimate(body, guide({ modelId: 'canon_700d', configuration: 'kit_18_55' })).status, 'unavailable');
  assert.equal(estimate(body, bodyGuide).configurationLabel, 'Body only');
});

test('15–45mm kits use the shared classifier and never inherit the other M50 generation', () => {
  const value = guide({ modelId: 'canon_m50_m2', configuration: 'kit_15_45', lowPence: 32000, highPence: 35000 });
  const kit = listing({ title: 'Canon M50 Mark II with 15-45mm lens', brand: 'Canon' });
  assert.equal(estimate(kit, value).status, 'estimate');
  assert.equal(estimate(kit, value).configurationLabel, 'With 15–45mm lens');
  for (const title of ['Canon M50 with 15-45mm lens', 'Canon M50 Mark II camera', 'Canon M50 Mark II body only']) {
    assert.equal(estimate(listing({ title, brand: 'Canon' }), value).status, 'unavailable', title);
  }
});

test('expired, older-than-30-days, impossible and future guide dates cannot produce estimates', () => {
  for (const change of [
    { asOf: '2026-11-04' }, { validUntil: '2026-12-04' }, { asOf: '2026-12-06' },
    { asOf: '2026-11-31' }, { validUntil: '2026-02-31' }, { validUntil: '2026-11-30' }
  ]) assert.equal(estimate(listing(), guide(change)).status, 'unavailable', JSON.stringify(change));
  const boundary = guide({ asOf: '2026-11-05', sources: [source({ soldAt: '2026-11-01' })] });
  const exactly = Date.parse('2026-12-05T00:00:00Z');
  assert.equal(estimate(listing(), boundary, { now: exactly }).status, 'estimate');
  assert.equal(estimate(listing(), boundary, { now: exactly + 1 }).status, 'unavailable');
  assert.equal(estimate(listing(), guide(), { now: NaN }).status, 'unavailable');
});

test('published expiry is the final usable instant of the same guide, including early evidence expiry', () => {
  const cases = [
    { value: guide(), boundary: Date.parse('2026-12-31T00:00:00Z'), cause: 'guide age' },
    { value: guide({ validUntil: '2026-12-10' }), boundary: Date.parse('2026-12-10T23:59:59.999Z'), cause: 'configured date' },
    { value: guide({ sources: [source({ soldAt: '2026-09-09' }),
      source({ url: 'https://www.ebay.co.uk/itm/900000000002', soldAt: '2026-11-25' })] }),
    boundary: Date.parse('2026-12-08T00:00:00Z'), cause: 'oldest sold observation' }
  ];
  for (const { value, boundary, cause } of cases) {
    const current = estimate(listing(), value);
    assert.equal(current.status, 'estimate', cause);
    assert.equal(current.validUntil, new Date(boundary).toISOString(), cause);
    assert.equal(current.scenarios.standard.profitLowPence, 3390, cause);
    const finalInstant = estimate(listing(), value, { now: boundary });
    assert.equal(finalInstant.status, 'estimate', cause);
    assert.equal(finalInstant.validUntil, current.validUntil, cause);
    assert.equal(finalInstant.scenarios.standard.profitLowPence, 3390, cause);
    const expired = estimate(listing(), value, { now: boundary + 1 });
    assert.equal(expired.status, 'unavailable', cause);
    assert.equal(expired.scenarios.standard, null, cause);
    assert.equal(expired.scenarios.feeFree, null, cause);
  }
});

test('future, stale, mismatched and unsafe source evidence cannot support a resale guide', () => {
  for (const change of [
    { soldAt: '2026-12-06' }, { soldAt: '2026-12-03' }, { soldAt: '2026-08-01' }, { soldAt: '2026-11-31' },
    { itemPricePence: 0 }, { itemPricePence: -10 }, { currency: 'EUR' }, { modelId: 'sony_rx100_m4' },
    { configuration: 'body_only' }, { priceConfirmed: false }, { bestOfferAccepted: true }, { relisted: true },
    { url: 'javascript:alert(1)' }, { url: 'https://www.ebay.co.uk.evil.example/itm/900000000001' },
    { url: 'https://user:secret@www.ebay.co.uk/itm/900000000001' }
  ]) {
    const result = estimate(listing(), guide({ sources: [source(change)] }));
    assert.equal(result.status, 'unavailable', JSON.stringify(change));
    assert.equal(result.sources.length, 0);
  }
  assert.equal(estimate(listing(), guide({ sources: [] })).status, 'unavailable');
});

test('public projection neither reflects private fields nor mutates listing, guide or approved economics', () => {
  const item = listing({ user_id: 'private-owner', seller: { email: 'secret@example.test' }, raw: { token: 'private-token' }, quotedTotalPence: 1 });
  const value = guide({ secret: 'catalog-private', sources: [source({ raw: 'source-private', sellerEmail: 'email-private' })] });
  const before = JSON.stringify({ item, value, estimates: cameraMarket.estimates });
  const originalAssessment = assessCameraOpportunity(item, { now: NOW });
  const result = estimate(item, value), encoded = JSON.stringify(result);
  assert.deepEqual(Object.keys(result).sort(), [
    'status', 'label', 'reason', 'configurationLabel', 'modelLabel', 'resaleLowPence', 'resaleHighPence',
    'asOf', 'validUntil', 'confidence', 'basis', 'notes', 'sources', 'assumptions', 'scenarios'
  ].sort());
  assert.deepEqual(Object.keys(result.sources[0]).sort(), ['url', 'soldAt', 'itemPricePence', 'sellerType', 'notes'].sort());
  for (const privateText of ['private-owner', 'secret@example.test', 'private-token', 'catalog-private', 'source-private', 'email-private']) {
    assert.equal(encoded.includes(privateText), false);
  }
  assert.equal(result.scenarios.standard.landedCostPence, 16220);
  assert.equal(JSON.stringify({ item, value, estimates: cameraMarket.estimates }), before);
  assert.deepEqual(assessCameraOpportunity(item, { now: NOW }), originalAssessment);
  assert.equal(originalAssessment.eligibleForProfitAlert, false);
});

test('the checked-in advisory catalogue has usable guides without approving its valuations', () => {
  assert.ok(catalog.guides.length > 0);
  for (const value of catalog.guides) {
    const model = cameraMarket.models.find(row => row.id === value.modelId);
    assert.ok(model, value.id);
    const suffix = ({ body_only: ' body only', kit_18_55: ' with 18-55mm lens',
      kit_16_50: ' with 16-50mm lens', kit_15_45: ' with 15-45mm lens', integrated_lens: ' digital camera' })[value.configuration];
    const item = listing({ title: model.label + suffix, brand: model.brand, itemPricePence: 8000 });
    const result = resaleGuideForListing(item, { now: NOW });
    assert.equal(result.status, 'estimate', value.id + ': ' + result.reason);
    assert.ok(result.sources.length >= 1, value.id);
    assert.equal(assessCameraOpportunity(item, { now: NOW }).eligibleForProfitAlert, false, value.id);
  }
});
