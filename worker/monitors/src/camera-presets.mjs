/** Reviewable starter definitions only. Calling these functions never installs,
 * enables or sends anything. Historical Canon presets retain their own owner. */
import { createRecipe } from './contracts.mjs';
import { parseVintedSearchUrl } from './search-link.mjs';
import { cameraMarket } from './engine/camera-economics.mjs';

export const CAMERA_PRICE_BANDS = cameraMarket.policy.bands;
const SOURCE = Object.freeze({
  market: 'UK', currency: 'GBP', catalogId: 3075,
  observedAt: '2026-12-01',
  verification: 'One read-only UK catalogue observation returned 50 listings across several camera makers, without a brand or keyword restriction.',
  limitation: 'An observed working category filter is not proof of complete taxonomy coverage, continuous access or detection speed.'
});

function searchUrl(minPricePence, maxPricePence) {
  const url = new URL('https://www.vinted.co.uk/catalog');
  url.searchParams.append('catalog[]', String(SOURCE.catalogId));
  if (minPricePence) url.searchParams.set('price_from', (minPricePence / 100).toFixed(2));
  url.searchParams.set('price_to', (maxPricePence / 100).toFixed(2));
  url.searchParams.set('currency', 'GBP');
  url.searchParams.set('order', 'newest_first');
  return parseVintedSearchUrl(url.href).canonicalUrl;
}
function preset(band, cameraMode) {
  const reviewOnly = cameraMode === 'review';
  const recipe = createRecipe({
    kind: 'custom', cameraMode, models: [], customModels: [],
    searchUrl: searchUrl(band.minPricePence, band.maxPricePence),
    minPricePence: band.minPricePence, maxPricePence: band.maxPricePence,
    conditions: [], rejectTerms: [], titleRejectTerms: [], warningTerms: [],
    minProfitPence: band.minProfitPence, minRoiPercent: 0,
    minReviews: 5, minRating: 4.5, zeroReviews: 'risky', notifyLevels: []
  });
  return {
    key: band.id,
    data: { name: band.name, enabled: false, notifications: false, archived: false, recipe },
    metadata: {
      cameraMode, reviewOnly, policyStatus: 'proposed_target_policy',
      asOf: cameraMarket.asOf, source: { ...SOURCE }, searchUrl: recipe.searchUrl,
      modelCount: cameraMarket.models.length, allModelsInEveryLowerBand: true,
      minProfitPence: band.minProfitPence, hardAcquisitionCapPence: 50000,
      highSpendThresholdPence: cameraMarket.policy.highSpendThresholdPence,
      highSpendMinProfitPence: cameraMarket.policy.highSpendMinProfitPence,
      valuationStatus: 'review_required',
      note: reviewOnly
        ? 'Broad camera discovery up to £500, including unfamiliar or unclear models. Review-only; no automatic profit claim.'
        : 'Exact model recognition within this asking-price band. Profit targets use landed cost; dated valuations and costs still need review.',
      priceBasis: 'Source limits are asking prices. Assessment includes buyer protection, inbound delivery and preparation capital.',
      coverage: 'The camera category has no model or brand restriction. A premium model can match any cheaper band; exact known aliases are applied after retrieval.'
    }
  };
}

export function cameraTierPresets() {
  return CAMERA_PRICE_BANDS.map(band => preset(band, 'models'));
}
export function cameraReviewPreset() {
  return preset({ id: 'camera-review-500-v1', name: 'Camera discovery · review up to £500',
    minPricePence: 0, maxPricePence: 50000, minProfitPence: 0 }, 'review');
}
export function cameraPresets() {
  return [...cameraTierPresets(), cameraReviewPreset()];
}
export function cameraPresetManifest() {
  return {
    version: 1, asOf: cameraMarket.asOf, currency: 'GBP',
    policy: cameraMarket.policy, source: { ...SOURCE },
    modelCount: cameraMarket.models.length,
    models: cameraMarket.models.map(({ id, label, brand, aliases }) => ({ id, label, brand, aliases: [...aliases] })),
    evidenceSummary: { status: 'starter_incomplete', records: cameraMarket.evidence.length,
      approvedValuations: 0, provisionalValuations: cameraMarket.estimates.length },
    presets: cameraPresets(),
    notes: [
      'Installing this set creates paused, feed-only definitions. It does not enable notifications or promise profitable purchases.',
      'The five bands and profit targets are proposed policy, not guaranteed resale margins.',
      'A higher profit floor applies when acquisition capital exceeds the policy threshold, including buyer costs and preparation.',
      'Existing Canon presets and saved monitors are preserved separately.',
      'These definitions share a non-price source scope. Monitors in the same claimed batch can reuse catalogue pages; request and claim limits can extend individual scan intervals.'
    ]
  };
}
