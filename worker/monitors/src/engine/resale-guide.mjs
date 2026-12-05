/** Read-time resale guidance only. Never feeds matching, alert eligibility,
 * persistence or the approved valuation catalogue. All costs are assumptions. */
import defaultCatalog from '../catalog/camera-resale-guides.json' with { type: 'json' };
import { assessCameraOpportunity, cameraMarket, classifyCamera } from './camera-economics.mjs';

const DAY = 86_400_000;
const MAX_MONEY = 100_000_000;
const CONFIGURATION_LABELS = Object.freeze({
  body_only: 'Body only', kit_18_55: 'With 18–55mm lens',
  kit_16_50: 'With 16–50mm lens', kit_15_45: 'With 15–45mm lens',
  integrated_lens: 'Built-in lens'
});
const GRADE_LABELS = Object.freeze({
  big_bargain: 'Potential big bargain', decent_flip: 'Potential decent flip',
  small_margin: 'Small margin', risk_of_loss: 'Risk of loss',
  likely_loss: 'Likely loss', needs_review: 'Needs review'
});
const ASSUMPTIONS = Object.freeze([
  'Assumes a fully working camera in good used condition, with a working battery and charger; verify the listing before buying.',
  'Planning allowances only, not verified checkout totals or published marketplace fee rates: buyer protection 5% of the asking price plus £0.70, and inbound delivery £4.',
  'Outbound delivery £5, packaging £1 and a £10 risk reserve are deducted in both scenarios.',
  'Standard selling-cost allowance: 15% of resale revenue plus £0.40. The fee-free scenario assumes £0 selling fees only if your account and sale qualify.',
  'Resale is total sale revenue with postage included; no extra postage is charged to the buyer.',
  'Promotion, repairs, replacement accessories, tax and other costs are assumed to be £0; any applicable cost reduces profit.',
  'Margin is estimated profit divided by resale revenue. These are estimates before income tax, not guaranteed sale prices or profit.'
]);
// These extra checks suppress advisory figures only. They do not change which
// listings the collector keeps, or the separate approved economics policy.
const ADVISORY_DEFECT_PATTERNS = [
  /\b(?:non ?(?:working|functional|functioning|operational)|not (?:fully working|functional|functioning|operational|in working order))\b/g,
  /\b(?:does not|doesn t|doesnt|will not|won t|wont|cannot|can not|can t|cant|fails? to|refuses? to) (?:always |reliably )?(?:power|switch|turn|boot|come) (?:on|up)\b/g,
  /\b(?:not|stopped) (?:powering|switching|turning|booting|coming) (?:on|up)\b/g,
  /\b(?:water|liquid) damage(?:d)?\b/g,
  /\bmalfunction(?:s|ing|ed)?\b/g,
  /\bintermittent(?:ly)? (?:faults?|problems?|issues?|errors?|working|functioning|power)\b/g,
  /\b(?:works?|working|functions?|functioning|powers? on|turns? on) (?:only )?intermittently\b/g
];
const DAMAGE_WORDS = /\b(?:cracks?|cracked|shattered|scratches|scratched|scratch)\b/g;
const DAMAGE_CONNECTORS = '(?:is|was|are|were|has|have|with|a|an|the|some|several|few|small|light|deep|badly|slightly|visibly|severely|minor|hairline|not|no|any|itself|marks|and)';
const DAMAGE_CONTEXTS = Object.freeze(Object.fromEntries([
  ['crack', '(?:screen|display|lcd|lens|sensor|(?:front|rear) element)'],
  ['scratch', '(?:lens|sensor|(?:front|rear) element)']
].map(([kind, component]) => [kind, {
  before: new RegExp('\\b' + component + '(?: ' + DAMAGE_CONNECTORS + '){0,6} $'),
  after: new RegExp('^ (?:are |is )?(?:(?:on|to|in|across|over|of) )?(?:(?:a|an|the|its) )?'
    + component + '\\b(?! (?:cap|hood|protector|cover)\\b)')
}])));

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validMoney = value => Number.isSafeInteger(value) && value >= 0 && value <= MAX_MONEY;
const safeText = (value, limit = 1000) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
function dayInstant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value ? parsed : null;
}
function publicSource(source, guide, now, asOf) {
  if (!isRecord(source) || !validMoney(source.itemPricePence) || source.itemPricePence === 0
    || (source.currency !== undefined && source.currency !== 'GBP')
    || (source.modelId !== undefined && source.modelId !== guide.modelId)
    || (source.configuration !== undefined && source.configuration !== guide.configuration)
    || source.priceConfirmed === false || source.bestOfferAccepted === true || source.relisted === true) return null;
  const soldAt = dayInstant(source.soldAt);
  if (soldAt === null || soldAt > now || soldAt > asOf
    || now - soldAt > cameraMarket.policy.evidenceMaxAgeDays * DAY) return null;
  try {
    const url = new URL(source.url);
    if (url.protocol !== 'https:' || !['www.ebay.co.uk', 'ebay.co.uk'].includes(url.hostname)
      || url.username || url.password || url.port || !/^\/itm\/\d+\/?$/.test(url.pathname)) return null;
    return {
      url: 'https://www.ebay.co.uk' + url.pathname.replace(/\/$/, ''),
      soldAt: source.soldAt, itemPricePence: source.itemPricePence,
      sellerType: ['private', 'business'].includes(source.sellerType) ? source.sellerType : 'unknown',
      notes: safeText(source.notes)
    };
  } catch { return null; }
}
function reviewedGuide(guide, now) {
  if (!isRecord(guide) || !Object.hasOwn(CONFIGURATION_LABELS, guide.configuration)
    || !validMoney(guide.lowPence) || guide.lowPence === 0 || !validMoney(guide.highPence)
    || guide.highPence < guide.lowPence || !['limited', 'medium'].includes(guide.confidence)
    || guide.basis !== 'observed_sold_prices' || (guide.currency !== undefined && guide.currency !== 'GBP')) {
    return { reason: 'The resale guide is incomplete or invalid.' };
  }
  const asOf = dayInstant(guide.asOf), validUntil = dayInstant(guide.validUntil);
  if (asOf === null || validUntil === null || validUntil < asOf || asOf > now) {
    return { reason: 'The resale guide has an invalid or future evidence date.' };
  }
  if (now - asOf > 30 * DAY || now > validUntil + DAY - 1) {
    return { reason: 'The resale guide has expired and needs a fresh sold-price check.' };
  }
  if (!Array.isArray(guide.sources) || !guide.sources.length || guide.sources.length > 20) {
    return { reason: 'Comparable sold-price evidence is unavailable.' };
  }
  const projected = guide.sources.map(source => publicSource(source, guide, now, asOf));
  if (projected.some(source => source === null)) {
    return { reason: 'Comparable sold-price evidence is invalid, dated in the future or too old.' };
  }
  const sources = [...new Map(projected.map(source => [source.url, source])).values()];
  // Every freshness test above is inclusive at its boundary. Publish that same
  // final usable instant, including evidence that expires before the guide date.
  const effectiveExpiry = Math.min(validUntil + DAY - 1, asOf + 30 * DAY,
    ...sources.map(source => dayInstant(source.soldAt) + cameraMarket.policy.evidenceMaxAgeDays * DAY));
  return { guide: {
    modelId: guide.modelId, configuration: guide.configuration,
    lowPence: guide.lowPence, highPence: guide.highPence,
    asOf: guide.asOf, validUntil: guide.validUntil,
    effectiveValidUntil: new Date(effectiveExpiry).toISOString(),
    confidence: guide.confidence === 'medium' && sources.length >= 2 ? 'medium' : 'limited',
    basis: guide.basis, notes: safeText(guide.notes), sources
  } };
}
function empty(reason, modelLabel = null) {
  return {
    status: 'unavailable', label: 'Resale estimate unavailable', reason,
    configurationLabel: null, modelLabel, resaleLowPence: null, resaleHighPence: null,
    asOf: null, validUntil: null, confidence: null, basis: null, notes: '',
    sources: [], assumptions: [], scenarios: { standard: null, feeFree: null }
  };
}
function assertionNegated(clause, start, end) {
  const before = clause.slice(Math.max(0, start - 120), start);
  const after = clause.slice(end, end + 20);
  return /\b(?:no|not|never|without|free of|no (?:signs?|evidence|history) of)(?: (?:any|known|visible|obvious))? $/.test(before)
    || /\b(?:not|never)(?: been| had| suffered| experienced){1,2} $/.test(before)
    || /\b(?:no|without) (?:lens|sensor|screen|display|lcd) $/.test(before)
    || /\b(?:no|without|free of) (?:(?:cracks?|scratches|water damage|malfunctions?|faults?|problems?|issues?) (?:(?:, ?(?:or |and )?)|or |and )){1,4}$/.test(before)
    || /^ free\b/.test(after);
}
function advisoryDefect(clauses, riskTerms) {
  const existingPatterns = riskTerms.map(term => new RegExp('\\b'
    + term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g'));
  return clauses.some(clause => {
    for (const pattern of [...existingPatterns, ...ADVISORY_DEFECT_PATTERNS]) {
      for (const match of clause.matchAll(pattern)) {
        if (!assertionNegated(clause, match.index, match.index + match[0].length)) return true;
      }
    }
    for (const match of clause.matchAll(DAMAGE_WORDS)) {
      if (assertionNegated(clause, match.index, match.index + match[0].length)) continue;
      const context = DAMAGE_CONTEXTS[match[0].startsWith('scratch') ? 'scratch' : 'crack'];
      if (context.before.test(clause.slice(Math.max(0, match.index - 100), match.index))
        || context.after.test(clause.slice(match.index + match[0].length, match.index + match[0].length + 100))) return true;
    }
    return false;
  });
}
function conditionReason(classification, listing) {
  const warnings = classification.warnings;
  const clauses = [listing.title, listing.description ?? ''].flatMap(value => value.split(/[.!?;\n]+/))
    .map(value => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
      .replace(/,/g, ' , ').replace(/[^\p{L}\p{N},]+/gu, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const details = clauses.join(' ');
  if (advisoryDefect(clauses, classification.riskTerms)) {
    return 'The listing describes a fault or untested condition. The resale range is for a working example; profit needs review.';
  }
  if (warnings.includes('missing_battery') || warnings.includes('missing_charger')
    || /\b(?:without|no) (?:a |the )?(?:working )?(?:battery|charger)\b/.test(details)
    || /\b(?:battery|charger) (?:is |was )?(?:missing|not included|not supplied)\b/.test(details)) {
    return 'A battery or charger is missing. Confirm replacement costs before estimating profit.';
  }
  if (warnings.includes('language_variant')) return 'Check the camera language variant before using this resale guide.';
  if (warnings.includes('description_review_requested')) return 'The seller asks you to read the description. Review it before estimating profit.';
  if (listing.condition === 'satisfactory' && !listing.description?.trim()) {
    return 'The listing is marked satisfactory and has no description to assess its wear. Check its condition against the working examples before estimating profit.';
  }
  return null;
}
function gradeFor(low, high, resaleLowPence, capitalRequiredPence, confidence) {
  if (confidence !== 'medium') return 'needs_review';
  if (high <= 0) return 'likely_loss';
  if (low <= 0) return 'risk_of_loss';
  const highSpendFloor = capitalRequiredPence > cameraMarket.policy.highSpendThresholdPence
    ? cameraMarket.policy.highSpendMinProfitPence : 0;
  // Compare unrounded integer ratios; displayed percentages must not promote a grade.
  if (low >= Math.max(5000, highSpendFloor) && low * 100 >= resaleLowPence * 30) return 'big_bargain';
  if (low >= Math.max(2500, highSpendFloor) && low * 100 >= resaleLowPence * 15) return 'decent_flip';
  return 'small_margin';
}
function scenarioFor(listing, classification, guide, now, feeFree) {
  // A known camera with an unknown lens bundle can use a body-only value floor.
  // The private projection exists solely to reuse the established money engine;
  // it claims no seller confirmation and never leaves this read-time function.
  const arithmeticListing = classification.configuration === 'unknown' ? {
    title: classification.model.label + ' body only', description: null,
    brand: classification.model.brand, condition: listing.condition, detailComplete: false,
    itemPricePence: listing.itemPricePence, currency: 'GBP'
  } : listing;
  const arithmeticConfiguration = classification.configuration === 'unknown' ? 'body_only' : classification.configuration;
  const costProfile = {
    currency: 'GBP', verified: false, asOf: guide.asOf, validUntil: guide.validUntil,
    buyerFeePence: Math.round(listing.itemPricePence * 500 / 10000) + 70,
    inboundShippingPence: 400, resaleShippingChargedPence: 0,
    sellingFeeBps: feeFree ? 0 : 1500, sellingFixedFeePence: feeFree ? 0 : 40,
    promotionFeeBps: 0, outboundShippingPence: 500, packagingPence: 100,
    repairPence: 0, missingAccessoriesPence: 0, riskReservePence: 1000,
    saleTaxPence: 0, otherCostsPence: 0
  };
  const assess = resaleValuePence => assessCameraOpportunity(arithmeticListing, {
    now, costProfile,
    valuation: {
      modelId: classification.modelId, configuration: arithmeticConfiguration,
      currency: 'GBP', resaleValuePence, status: 'provisional',
      asOf: guide.asOf, validUntil: guide.validUntil, evidence: []
    }
  });
  const low = assess(guide.lowPence), high = assess(guide.highPence);
  if (!Number.isSafeInteger(low.estimatedProfitPence) || !Number.isSafeInteger(high.estimatedProfitPence)
    || low.eligibleForProfitAlert || high.eligibleForProfitAlert) return null;
  const grade = gradeFor(low.estimatedProfitPence, high.estimatedProfitPence,
    guide.lowPence, low.capitalRequiredPence, guide.confidence);
  return {
    grade, label: GRADE_LABELS[grade],
    profitLowPence: low.estimatedProfitPence, profitHighPence: high.estimatedProfitPence,
    marginLowPercent: Math.round(low.estimatedProfitPence / guide.lowPence * 10000) / 100,
    marginHighPercent: Math.round(high.estimatedProfitPence / guide.highPence * 10000) / 100,
    landedCostPence: low.landedCostPence, capitalRequiredPence: low.capitalRequiredPence,
    costs: {
      itemPricePence: listing.itemPricePence, buyerFeePence: low.costs.buyerFeePence,
      inboundShippingPence: low.costs.inboundShippingPence,
      resaleShippingChargedPence: low.costs.resaleShippingChargedPence,
      sellingFeeBps: low.costs.sellingFeeBps, sellingFixedFeePence: low.costs.sellingFixedFeePence,
      sellingFeeLowPence: low.costs.sellingFeePence, sellingFeeHighPence: high.costs.sellingFeePence,
      promotionFeeBps: low.costs.promotionFeeBps,
      promotionFeeLowPence: low.costs.promotionFeePence, promotionFeeHighPence: high.costs.promotionFeePence,
      outboundShippingPence: low.costs.outboundShippingPence, packagingPence: low.costs.packagingPence,
      repairPence: low.costs.repairPence, missingAccessoriesPence: low.costs.missingAccessoriesPence,
      riskReservePence: low.costs.riskReservePence, saleTaxPence: low.costs.saleTaxPence,
      otherCostsPence: low.costs.otherCostsPence,
      exitCostsLowPence: low.costs.exitCostsPence, exitCostsHighPence: high.costs.exitCostsPence
    }
  };
}

/** Public allowlist. Neither the input listing nor a raw assessment is returned. */
export function resaleGuideForListing(listing, { now = Date.now(), guides = defaultCatalog.guides } = {}) {
  const at = typeof now === 'string' ? Date.parse(now) : now;
  if (!Number.isFinite(at) || !isRecord(listing)) return empty('A valid listing and assessment date are needed.');
  if (listing.currency !== 'GBP') return empty('The listing price must be confirmed in GBP.');
  if (!validMoney(listing.itemPricePence)) return empty('The asking price is missing or invalid.');
  if (typeof listing.title !== 'string' || listing.title.length > 2000
    || (typeof listing.description === 'string' && listing.description.length > 20000)) {
    return empty('The listing details need review before a resale estimate can be made.');
  }
  const input = {
    title: listing.title, description: typeof listing.description === 'string' ? listing.description : null,
    brand: typeof listing.brand === 'string' ? listing.brand : null,
    condition: typeof listing.condition === 'string' ? listing.condition : null,
    detailComplete: listing.detailComplete === true, currency: 'GBP', itemPricePence: listing.itemPricePence
  };
  const classification = classifyCamera(input), modelLabel = classification.model?.label ?? null;
  if (classification.status === 'reject') return empty('This listing is an accessory or another product, rather than a camera.', modelLabel);
  if (!classification.modelId || classification.confidence !== 'exact') {
    return empty('Confirm the exact camera model and generation before estimating resale value.', modelLabel);
  }
  if (classification.warnings.some(warning => ['brand_conflict', 'description_mentions_other_models'].includes(warning))) {
    return empty('The listing contains conflicting camera model or brand information.', modelLabel);
  }
  const acquisition = input.itemPricePence + Math.round(input.itemPricePence * 500 / 10000) + 70 + 400;
  if (acquisition > cameraMarket.policy.hardAcquisitionCapPence) {
    return empty('Estimated acquisition cost exceeds the monitor’s £500 buying limit.', modelLabel);
  }
  if (!Array.isArray(guides) || guides.length > 1000) return empty('The resale guide is unavailable.', modelLabel);
  const matching = guides.filter(guide => isRecord(guide) && guide.modelId === classification.modelId);
  const bodyFloor = ['unknown', 'bundle'].includes(classification.configuration);
  const configuration = bodyFloor ? 'body_only' : classification.configuration;
  const candidates = matching.filter(guide => guide.configuration === configuration)
    .sort((left, right) => (dayInstant(right.asOf) ?? 0) - (dayInstant(left.asOf) ?? 0));
  if (!candidates.length) return empty('No current resale guide matches this camera and its included lens configuration.', modelLabel);
  let selected = null, invalidReason = null;
  for (const candidate of candidates) {
    const reviewed = reviewedGuide(candidate, at);
    if (reviewed.guide) { selected = reviewed.guide; break; }
    invalidReason ??= reviewed.reason;
  }
  if (!selected) return empty(invalidReason, modelLabel);
  const result = {
    status: 'estimate', label: 'Estimated resale',
    reason: selected.confidence === 'limited'
      ? 'Limited sold-price evidence; treat these figures as conditional estimates.'
      : 'Estimated from comparable sold listings, using the cost allowances below.',
    configurationLabel: bodyFloor ? 'Body-only value floor' : CONFIGURATION_LABELS[selected.configuration],
    modelLabel, resaleLowPence: selected.lowPence, resaleHighPence: selected.highPence,
    asOf: selected.asOf, validUntil: selected.effectiveValidUntil, confidence: selected.confidence,
    basis: selected.basis, notes: selected.notes, sources: selected.sources,
    assumptions: [...ASSUMPTIONS], scenarios: { standard: null, feeFree: null }
  };
  if (bodyFloor) result.assumptions.unshift('Body-only value floor: no extra resale value is assigned to included lenses or other bundle items.');
  const blocked = conditionReason(classification, input);
  if (blocked) return { ...result, status: 'needs_review', label: 'Needs review', reason: blocked };
  result.scenarios.standard = scenarioFor(input, classification, selected, at, false);
  result.scenarios.feeFree = scenarioFor(input, classification, selected, at, true);
  if (!result.scenarios.standard || !result.scenarios.feeFree) {
    return { ...result, status: 'needs_review', label: 'Needs review', reason: 'The cost estimate needs review.',
      scenarios: { standard: null, feeFree: null } };
  }
  result.label = result.scenarios.standard.label;
  return result;
}
