import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraMarket, cameraPriceBand, assessCameraOpportunity } from '../../worker/monitors/src/engine/camera-economics.mjs';

globalThis.fetch = () => { throw new Error('Network forbidden in camera profit-floor tests'); };

const NOW = '2026-12-03T12:00:00Z';
const listing = itemPricePence => ({
  platform: 'vinted', id: '123', title: 'Canon 200D body only', brand: 'Canon',
  description: 'Tested and working. Includes battery and charger.', detailComplete: true,
  condition: 'good', currency: 'GBP', itemPricePence
});
// Explicit synthetic zero-cost components let boundary tests isolate the floor.
const costs = (changes = {}) => ({
  currency: 'GBP', verified: true, asOf: '2026-12-03', validUntil: '2026-12-31',
  buyerFeePence: 0, inboundShippingPence: 0, resaleShippingChargedPence: 0,
  sellingFixedFeePence: 0, sellingFeeBps: 0, promotionFeeBps: 0,
  outboundShippingPence: 0, packagingPence: 0, repairPence: 0,
  missingAccessoriesPence: 0, riskReservePence: 0, saleTaxPence: 0, otherCostsPence: 0,
  ...changes
});
const assess = (itemPricePence, options = {}) =>
  assessCameraOpportunity(listing(itemPricePence), { now: NOW, ...options });

test('the £200.01–£350 band retains £75 while the separate high-spend policy requires £100', () => {
  assert.equal(cameraMarket.policy.highSpendThresholdPence, 30000);
  assert.equal(cameraMarket.policy.highSpendMinProfitPence, 10000);
  for (const value of [20001, 30000, 30001, 35000]) {
    assert.equal(cameraPriceBand(value).minProfitPence, 7500);
  }
  assert.equal(assess(20001).minProfitPence, 7500);
});

test('the asking-price floor begins at £300.01 and never lowers a requested target', () => {
  const atBoundary = assess(30000);
  assert.equal(atBoundary.minProfitPence, 7500);
  assert.equal(atBoundary.highSpendProfitFloorApplied, false);
  const above = assess(30001, { minProfitPence: 1000 });
  assert.equal(above.minProfitPence, 10000);
  assert.equal(above.highSpendProfitFloorApplied, true);
  assert.equal(above.acquisitionCapitalLowerBoundPence, 30001);
  assert.equal(above.landedCostPence, null);
  assert.equal(above.capitalRequiredPence, null);
  assert.equal(assess(30001, { minProfitPence: 12500 }).minProfitPence, 12500);
  assert.equal(assess(35001, { minProfitPence: 1000 }).minProfitPence, 10000);
});

test('known buyer fees and inbound delivery can cross the high-spend threshold', () => {
  const atBoundary = assess(29900, { costProfile: costs({ buyerFeePence: 50, inboundShippingPence: 50 }) });
  assert.equal(atBoundary.landedCostPence, 30000);
  assert.equal(atBoundary.minProfitPence, 7500);
  assert.equal(atBoundary.highSpendProfitFloorApplied, false);
  const above = assess(29900, { costProfile: costs({ buyerFeePence: 50, inboundShippingPence: 51 }) });
  assert.equal(above.landedCostPence, 30001);
  assert.equal(above.capitalRequiredPence, 30001);
  assert.equal(above.band.minProfitPence, 7500);
  assert.equal(above.minProfitPence, 10000);
  assert.equal(above.highSpendProfitFloorApplied, true);
});

test('repairs and missing accessories count as acquisition capital for the floor', () => {
  for (const field of ['repairPence', 'missingAccessoriesPence']) {
    const atBoundary = assess(29900, { costProfile: costs({ [field]: 100 }) });
    assert.equal(atBoundary.capitalRequiredPence, 30000, field);
    assert.equal(atBoundary.minProfitPence, 7500, field);
    const above = assess(29900, { costProfile: costs({ [field]: 101 }) });
    assert.equal(above.landedCostPence, 29900, field);
    assert.equal(above.capitalRequiredPence, 30001, field);
    assert.equal(above.minProfitPence, 10000, field);
    assert.equal(above.highSpendProfitFloorApplied, true, field);
  }
});

test('known acquisition costs can trigger the floor without pretending missing costs are zero', () => {
  const result = assess(29900, { costProfile: { currency: 'GBP', repairPence: 101 } });
  assert.equal(result.acquisitionCapitalLowerBoundPence, 30001);
  assert.equal(result.minProfitPence, 10000);
  assert.equal(result.landedCostPence, null);
  assert.equal(result.capitalRequiredPence, null);
  assert.equal(result.costs.buyerFeePence, null);
  assert.equal(result.costs.inboundShippingPence, null);
  assert.equal(result.costStatus, 'incomplete');
  assert.equal(result.estimatedProfitPence, null);
  assert.equal(result.eligibleForProfitAlert, false);
});

test('resale expenses do not become acquisition capital and the floor cannot approve a valuation', () => {
  const exitCosts = assess(30000, { costProfile: costs({ outboundShippingPence: 500, riskReservePence: 500 }) });
  assert.equal(exitCosts.acquisitionCapitalLowerBoundPence, 30000);
  assert.equal(exitCosts.highSpendProfitFloorApplied, false);
  assert.equal(exitCosts.minProfitPence, 7500);
  const unapproved = assess(30001, { costProfile: costs(), resaleValuePence: 45000 });
  assert.equal(unapproved.minProfitPence, 10000);
  assert.equal(unapproved.estimatedProfitPence, 14999);
  assert.equal(unapproved.valuationStatus, 'provisional');
  assert.equal(unapproved.evidenceCount, 0);
  assert.equal(unapproved.decision, 'review');
  assert.equal(unapproved.eligibleForProfitAlert, false);
  assert.ok(cameraMarket.estimates.every(estimate => estimate.status !== 'approved'));
});
