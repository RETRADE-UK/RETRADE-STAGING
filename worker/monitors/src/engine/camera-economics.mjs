/** Camera recognition and reviewable economic estimates. No network, persistence
 * or notification effects. No matcher/contracts imports: the matcher consumes this. */
import market from '../catalog/camera-market.json' with { type: 'json' };

const DAY = 86_400_000;
const MAX_MONEY = 100_000_000;
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
export const cameraMarket = freeze(market);

function money(value, label, nullable = true) {
  if (value == null && nullable) return null;
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_MONEY) {
    throw new TypeError(label + ' must be non-negative integer GBP pence');
  }
  return value;
}
function rate(value, label) {
  if (value == null) return null;
  if (!Number.isSafeInteger(value) || value < 0 || value > 10000) {
    throw new TypeError(label + ' must be integer basis points between 0 and 10000');
  }
  return value;
}
function positiveInteger(value, label, maximum) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new TypeError('Invalid ' + label);
  return value;
}
function instant(value, endOfDay = false) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  if (value.length === 10 && new Date(parsed).toISOString().slice(0, 10) !== value) return null;
  return parsed + (endOfDay && value.length === 10 ? DAY - 1 : 0);
}
const normalize = value => String(value ?? '').normalize('NFKD')
  .replace(/\p{M}/gu, '').toLowerCase().replace(/α/g, ' alpha ')
  .replace(/[+&]/g, ' with ')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
const escaped = value => value.replace(/[.*+?^{}()|[\]\\$]/g, '\\$&');
const phrasePattern = (value, flags = 'g') => new RegExp('(?:^| )' + escaped(normalize(value)) + '(?= |$)', flags);
// The catalogue is frozen. Compile its bounded patterns once, never from listing
// data, and keep them private; scan patterns are used only by matchAll, not test.
const modelPatterns = cameraMarket.models.map(model => ({
  model, aliases: model.aliases.map(alias => phrasePattern(alias)),
  excluded: (model.excludedAliases ?? []).map(alias => phrasePattern(alias, '')),
  brand: normalize(model.brand),
  brandPrefix: new RegExp('(?:^| )' + escaped(normalize(model.brand)) + '(?: eos)? $')
}));
const patternsByModel = new Map(modelPatterns.map(entry => [entry.model.id, entry]));
const knownBrands = new Set(modelPatterns.map(entry => entry.brand));
const brandPatterns = [...knownBrands].map(brand => ({ brand, pattern: phrasePattern(brand) }));
brandPatterns.push({ brand: 'canon', pattern: /(?:^| )(?:eos(?= |r?\d)|(?:rebel|kiss)(?= |$))/g });
const ambiguousPatterns = cameraMarket.ambiguousFamilies.flatMap(family =>
  family.aliases.map(alias => phrasePattern(alias, '')));
function positions(text, pattern) {
  if (!text) return [];
  return [...text.matchAll(pattern)].map(match => ({
    start: match.index + (match[0].startsWith(' ') ? 1 : 0),
    end: match.index + match[0].length
  }));
}
function foundModels(text) {
  if (!text) return [];
  const found = [];
  for (const { model, aliases, excluded } of modelPatterns) {
    if (excluded.some(pattern => pattern.test(text))) continue;
    for (const pattern of aliases) {
      for (const match of text.matchAll(pattern)) found.push({
        start: match.index + (match[0].startsWith(' ') ? 1 : 0),
        end: match.index + match[0].length, model
      });
    }
  }
  // A longer variant wins over its contained base model, never vice versa.
  return found.filter(match => !found.some(other => other.model.id !== match.model.id
    && other.start <= match.start && other.end >= match.end
    && other.end - other.start > match.end - match.start));
}
function uniqueModels(matches) {
  return [...new Map(matches.map(match => [match.model.id, match.model])).values()];
}
function identityMatches(text, matches, listedBrand) {
  if (!matches.length) return matches;
  const brands = brandPatterns.flatMap(({ brand, pattern }) =>
    positions(text, pattern).map(position => ({ ...position, brand })))
    .sort((left, right) => left.start - right.start);
  return matches.filter(match => {
    const expected = patternsByModel.get(match.model.id).brand;
    const preceding = brands.findLast(entry => entry.start <= match.start);
    // A brand on an included accessory does not name a later, separate camera.
    const adjacent = preceding && !/\b(?:with|and|plus|includes?|including)\b/.test(text.slice(preceding.end, match.start))
      ? preceding.brand : null;
    if (adjacent) return adjacent === expected;
    // Missing or mistagged seller metadata must not hide an explicitly named camera.
    if (brands.some(entry => entry.brand === expected)) return true;
    return !knownBrands.has(listedBrand) || listedBrand === expected;
  });
}
function unnegated(text, pattern) {
  return positions(text, pattern).some(({ start }) => {
    const prefix = text.slice(Math.max(0, start - 36), start).trim();
    return !/(?:^| )(?:no|not|without|free of|no signs of|no sign of|no known)(?: any)?$/.test(prefix);
  });
}
const DEFECT_TERMS = ['for parts', 'spares or repair', 'spares and repairs', 'not working',
  'does not work', 'doesn t work', 'doesnt work', 'won t turn on', 'wont turn on',
  'not tested', 'untested', 'faulty', 'broken', 'fungus', 'mould', 'water damage',
  'sensor damage', 'sensor fault', 'shutter fault', 'lens error'];
const defectPatterns = DEFECT_TERMS.map(term => ({ term, pattern: phrasePattern(term) }));
const workingPatterns = ['fully working', 'tested working', 'tested and working', 'good working order',
  'all functions work'].map(term => phrasePattern(term));
const ACCESSORY = /\b(?:battery|batteries|charger|charging dock|case|bag|strap|screen protector|body cap|lens cap|battery grip|manual|instruction book|user guide|remote control|remote switch|eyecup)\b/;
// Observed short titles omit the product type. These bounded manufacturer names
// are accessories: Nikon SB-700 Speedlight and JOBY's GorillaPod tripod family.
// https://www.nikon.co.uk/en_GB/product/accessories/camera-accessories/speedlight-sb-700
// https://joby.com/collections/gorillapod
const SUPPORT_ACCESSORY = /\b(?:flash(?:gun)?s?|speedlites?|speedlights?|tripods?|monopods?|sb[\s-]*700|gorilla[\s-]*pod)\b/i;
function includesCameraAfter(title, matches, accessoryStart) {
  return matches.some(match => {
    if (match.start <= accessoryStart) return false;
    const between = title.slice(accessoryStart, match.start);
    if (/\b(?:for|fits|compatible|replacement)\b/.test(between)
      || !/\b(?:with|and|plus|includes?|including)\b/.test(between)) return false;
    return /^ (?:(?:digital|dslr|slr|mirrorless) )?(?:camera|body|kit)\b/.test(title.slice(match.end));
  });
}
function standaloneSupportAccessory(title, matches, rawTitle) {
  const accessory = SUPPORT_ACCESSORY.exec(title);
  if (!accessory) return false;
  const before = title.slice(0, accessory.index);
  const rawAccessory = SUPPORT_ACCESSORY.exec(rawTitle);
  const punctuatedCamera = rawAccessory && /\b(?:camera|body(?:\s+only)?|kit)\s*[,;]\s*/i.test(rawTitle.slice(0, rawAccessory.index));
  // A built-in/absent flash is a camera feature or fault, not a separate product.
  if (matches.some(match => match.end <= accessory.index)
    && /\b(?:built in|pop up|integrated|internal|no|without) $/.test(before)) return false;
  const bundled = matches.some(match => {
    if (match.end <= accessory.index) {
      const between = title.slice(match.end, accessory.index);
      return /\b(?:with|and|plus|includes?|including|bundle)\b/.test(between)
        || (punctuatedCamera && /\b(?:camera|body|kit)\b/.test(between));
    }
    return false;
  });
  // Keep clearly described cameras outside the recognition catalogue in review.
  const unknownCameraBundle = /\b(?:camera|body|kit) (?:with|and|plus|includes?|including)\b/.test(before);
  return !bundled && !unknownCameraBundle && !includesCameraAfter(title, matches, accessory.index);
}
function conflictingProductContext(title, matches) {
  // A model number can belong to lighting equipment or a vehicle manual.
  // Conjunctions can occur inside those product names, so inspect the full title.
  const contexts = [
    [/\b(?:aputure|amaran)\b/, /\b(?:(?:led|cob)(?: video)?|video|studio|camera) lights?\b/],
    [/\b(?:haynes|mercedes(?: benz)?|w123)\b/, /\b(?:workshop|service|repair|owners?) manuals?\b/]
  ];
  if (!contexts.some(([brand, product]) => brand.test(title) && product.test(title))) return false;
  // A separately named camera/body/kit can be included before or after the light.
  // Compatibility references and the light's own model number are not that camera.
  return !matches.some(match => {
    const suffix = title.slice(match.end);
    const camera = /^ (?:(?:digital|dslr|slr) )?(?:camera|body|kit)\b/.exec(suffix);
    if (!camera) return false;
    const prefix = title.slice(0, match.start).replace(patternsByModel.get(match.model.id).brandPrefix, ' ');
    if (/\b(?:for|fits|compatible(?: with)?|replacement for)(?: (?:a|the))? $/.test(prefix)
      || /\b(?:aputure|amaran|haynes|mercedes(?: benz)?|w123) $/.test(prefix)) return false;
    // "200D camera light/manual" and "200D body compatible with" describe accessories.
    return !/^(?: only)? (?:compatible|light|lighting|manual|guide|case|bag|strap|mount|adapter|battery|charger|cap)\b/.test(suffix.slice(camera[0].length));
  });
}
function accessoryOnly(title, matches, rawTitle) {
  const firstModel = matches.reduce((min, match) => Math.min(min, match.start), Infinity);
  if (standaloneSupportAccessory(title, matches, rawTitle)) return true;
  if (conflictingProductContext(title, matches)) return true;
  if (/\b(?:nvidia|quadro|graphics card|graphics processor|gpu)\b/.test(title)) return true;
  if (/\b(?:camera bag|camera case|camera strap|camera manual|camera cover)\b/.test(title)) {
    const first = matches.reduce((min, match) => Math.min(min, match.start), Infinity);
    const accessory = ACCESSORY.exec(title);
    if (!Number.isFinite(first) || (accessory && accessory.index < first)) return true;
  }
  if (/\b(?:battery|charger|lens|lenses|manual|box|case|bag|strap|body cap|lens cap) only\b/.test(title)) return true;
  if (/\b(?:box only|empty box|no camera included|camera not included)\b/.test(title)) return true;
  const compatibility = /\b(?:for|fits|compatible with|replacement for)\b/.exec(title);
  if (ACCESSORY.test(title) && compatibility && firstModel > compatibility.index) return true;
  if (/^(?:(?:canon|sony|nikon|panasonic|olympus|fujifilm|ricoh)\s+)?(?:genuine |original |replacement |new )*(?:battery|batteries|charger|case|bag|strap|manual|screen protector|body cap|lens cap|battery grip)\b/.test(title)
    && !includesCameraAfter(title, matches, 0)) return true;
  if (/^(?:canon )?ef(?: s)? \d|^(?:sony )?(?:sel\d|fe \d)|^(?:nikon )?(?:nikkor|af s nikkor)\b/.test(title)) return true;
  const descriptor = /\b(?:screen protector|body cap|lens cap|battery grip|battery charger|remote control|user guide)\b/.exec(title);
  if (descriptor) {
    const prefix = title.slice(0, descriptor.index);
    const cameraBefore = matches.some(match => match.end <= descriptor.index);
    if (!cameraBefore || !/\b(?:with|includes?|including|and|plus|camera|body)\b/.test(prefix)) return true;
  }
  const accessory = ACCESSORY.exec(title);
  if (accessory && firstModel < accessory.index
    && !/\b(?:with|includes?|including|and|plus|camera|body|no|without)\b/.test(title.slice(0, accessory.index))
    && !/^ (?:missing|not included)\b/.test(title.slice(accessory.index + accessory[0].length))) return true;
  return /\blens(?:es)?\b/.test(title) && compatibility !== null && firstModel > compatibility.index;
}
function configurationFor(model, title, description) {
  if (model.lensType === 'integrated') return 'integrated_lens';
  const withoutLens = /\b(?:body only|body alone|no lens|without lens|lens not included|lenses not included)\b/;
  const titleBody = withoutLens.test(title);
  const details = title + ' ' + description;
  const bodyOnly = titleBody || withoutLens.test(description);
  const kit18 = /\b18 55(?:mm| mm)?\b/;
  const kit16 = /\b16 50(?:mm| mm)?\b/;
  const kit15 = /\b15 45(?:mm| mm)?\b/;
  const includedDetails = /\b(?:with|includes?|including|comes with|supplied with)\b/.test(description);
  const lens18 = kit18.test(title) || (includedDetails && kit18.test(description));
  const lens16 = kit16.test(title) || (includedDetails && kit16.test(description));
  const lens15 = kit15.test(title) || (includedDetails && kit15.test(description));
  if (bodyOnly) return (lens18 || lens16 || lens15) && !titleBody ? 'unknown' : 'body_only';
  const withoutKitNames = details.replace(/\b(?:18 55|16 50|15 45)(?:mm| mm)?\b/g, '');
  const extraLens = /\b(?:(?:55 250|55 200|75 300|70 300|18 140|18 105|11 22)(?:mm| mm)?|22 ?mm|32 ?mm|35 ?mm|50 ?mm)\b/.test(withoutKitNames);
  if (((lens18 || lens16 || lens15) && extraLens) || [lens18, lens16, lens15].filter(Boolean).length > 1
    || /\b(?:two lenses|2 lenses|three lenses|3 lenses)\b/.test(details)) return 'bundle';
  if (lens18) return 'kit_18_55';
  if (lens16) return 'kit_16_50';
  if (lens15) return 'kit_15_45';
  return 'unknown';
}

/** Uncertain generations and accessories never inherit a higher model's value. */
export function classifyCamera(listing = {}) {
  const title = normalize(listing.title);
  const description = normalize(listing.description);
  const brand = normalize(listing.brand);
  const titleMatches = foundModels(title);
  const base = { status: 'review', reason: 'unknown_model', modelId: null, modelIds: [],
    model: null, configuration: 'unknown', matchSource: null, confidence: 'unknown',
    warnings: [], riskTerms: [], testedWorking: false };
  if (accessoryOnly(title, titleMatches, String(listing.title ?? ''))) {
    return { ...base, status: 'reject', reason: 'accessory_or_non_camera', warnings: ['accessory_only'] };
  }
  const descriptionMatches = foundModels(description);
  const titleModels = uniqueModels(identityMatches(title, titleMatches, brand));
  const descriptionModels = uniqueModels(identityMatches(description, descriptionMatches, brand));
  const selected = titleMatches.length ? titleModels : descriptionModels;
  const matchSource = titleMatches.length ? 'title' : descriptionMatches.length ? 'description' : null;
  if (!selected.length && (titleMatches.length || descriptionMatches.length)) {
    return { ...base, reason: 'brand_conflict', matchSource, warnings: ['brand_conflict'] };
  }
  if (selected.length !== 1) {
    const family = ambiguousPatterns.some(pattern => pattern.test(title + ' ' + description));
    const excluded = modelPatterns.some(entry => entry.excluded.some(pattern => pattern.test(title)));
    return { ...base, modelIds: selected.map(model => model.id), matchSource,
      confidence: selected.length > 1 ? 'ambiguous' : 'unknown',
      reason: selected.length > 1 ? 'multiple_camera_models' : family || excluded ? 'unknown_variant' : 'unknown_model',
      warnings: [selected.length > 1 ? 'multiple_camera_models' : family || excluded ? 'generation_not_confirmed' : 'model_not_in_catalogue'] };
  }
  const model = selected[0];
  const text = title + ' ' + description;
  const warnings = [];
  if (matchSource !== 'title') warnings.push('model_only_in_description');
  if (titleModels.length && descriptionModels.some(other => other.id !== model.id)) warnings.push('description_mentions_other_models');
  if (listing.detailComplete !== true || !description) warnings.push('description_unavailable');
  const riskTerms = defectPatterns.filter(({ pattern }) => unnegated(text, pattern)).map(({ term }) => term);
  if (riskTerms.length) warnings.push('condition_risk');
  if (/\b(?:no charger|without charger|charger missing|charger not included)\b/.test(text)) warnings.push('missing_charger');
  if (/\b(?:no battery|without battery|battery missing|battery not included)\b/.test(text)) warnings.push('missing_battery');
  if (/\b(?:read description|read desc|see description|see desc)\b/.test(title)) warnings.push('description_review_requested');
  if (/\b(?:japanese only|japan only|japanese menu|japanese language)\b/.test(text)) warnings.push('language_variant');
  if (knownBrands.has(brand) && brand !== patternsByModel.get(model.id).brand) warnings.push('brand_conflict');
  const testedWorking = workingPatterns.some(pattern => unnegated(text, pattern));
  if (!testedWorking && listing.condition !== 'new') warnings.push('working_condition_unconfirmed');
  const configuration = configurationFor(model, title, description);
  if (configuration === 'unknown') warnings.push('kit_or_body_not_confirmed');
  if (configuration === 'bundle') warnings.push('bundle_requires_separate_valuation');
  return { ...base, status: warnings.length ? 'review' : 'identified', reason: 'exact_model',
    modelId: model.id, modelIds: [model.id],
    model: { id: model.id, label: model.label, brand: model.brand, lensType: model.lensType },
    configuration, matchSource, confidence: matchSource === 'title' ? 'exact' : 'unknown',
    warnings: [...new Set(warnings)], riskTerms, testedWorking };
}

export function cameraPriceBand(value) {
  const amount = money(value, 'Camera price');
  if (amount === null) return null;
  return cameraMarket.policy.bands.find(band => amount >= band.minPricePence && amount <= band.maxPricePence) ?? null;
}

const COST_MONEY_FIELDS = ['buyerFeePence', 'inboundShippingPence', 'resaleShippingChargedPence',
  'sellingFixedFeePence', 'outboundShippingPence', 'packagingPence', 'repairPence',
  'missingAccessoriesPence', 'riskReservePence', 'saleTaxPence', 'otherCostsPence'];
const COST_RATE_FIELDS = ['sellingFeeBps', 'promotionFeeBps'];
function freshness(record, now, maxAgeDays) {
  const asOf = instant(record?.asOf);
  const until = instant(record?.validUntil, true);
  if (asOf === null || until === null || until < asOf || asOf > now) return 'invalid';
  return now > until || now - asOf > maxAgeDays * DAY ? 'stale' : 'current';
}
function usableEvidence(evidence, classification, now, maxAgeDays) {
  const soldAt = instant(evidence?.soldAt);
  const observedAt = instant(evidence?.observedAt);
  if (!evidence || evidence.kind !== 'sold' || evidence.currency !== 'GBP'
    || evidence.modelId !== classification.modelId || evidence.configuration !== classification.configuration
    || evidence.priceConfirmed !== true || evidence.relisted || evidence.bestOfferAccepted
    || !['observed_sold_price', 'approved'].includes(evidence.status)
    || soldAt === null || soldAt > now || now - soldAt > maxAgeDays * DAY
    || observedAt === null || observedAt > now || observedAt < soldAt
    || !Number.isSafeInteger(evidence.itemPricePence) || evidence.itemPricePence <= 0
    || evidence.itemPricePence > MAX_MONEY || evidence.location !== 'United Kingdom') return false;
  try {
    const url = new URL(evidence.url);
    return url.protocol === 'https:' && ['www.ebay.co.uk', 'ebay.co.uk'].includes(url.hostname)
      && /^\/itm\/\d+$/.test(url.pathname) && !url.username && !url.password && !url.port;
  } catch { return false; }
}

/** Cost amounts are GBP pence, rates are basis points INCLUDING any fee VAT.
 * Explicit zero means not applicable; missing means unknown. No default private
 * fee waiver, buyer fee formula or shipping assumption.
 * valuation: {modelId, configuration, currency, resaleValuePence, status,
 * asOf, validUntil, evidenceIds?, evidence?}. Status approved plus recent exact
 * sold comparables supports a profit alert; seeded estimates are provisional.
 * costProfile: all COST_MONEY_FIELDS/COST_RATE_FIELDS, verified, asOf, validUntil,
 * currency:'GBP', estimatedFields?: string[]. Even verified inputs forecast
 * future profit: the result is never described as realised or guaranteed. */
export function assessCameraOpportunity(listing = {}, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('Options must be an object');
  const now = typeof options.now === 'string' ? Date.parse(options.now) : (options.now ?? Date.now());
  if (!Number.isFinite(now)) throw new TypeError('Valid assessment time required');
  const classification = classifyCamera(listing);
  const item = money(listing.itemPricePence, 'Item price');
  const evidenceMaxAgeDays = positiveInteger(options.evidenceMaxAgeDays ?? cameraMarket.policy.evidenceMaxAgeDays, 'evidence age', 365);
  const valuationMaxAgeDays = positiveInteger(options.valuationMaxAgeDays ?? cameraMarket.policy.valuationMaxAgeDays, 'valuation age', 365);
  const minimumComparableCount = positiveInteger(options.minimumComparableCount ?? cameraMarket.policy.minimumComparableCount, 'comparable count', 100);
  const requestedProfit = money(options.minProfitPence ?? 0, 'Minimum profit', false);
  const minRoiPercent = options.minRoiPercent ?? 0;
  if (!Number.isFinite(minRoiPercent) || minRoiPercent < 0 || minRoiPercent > 100000) throw new TypeError('Invalid minimum ROI');
  const profile = options.costProfile ?? {};
  if (typeof profile !== 'object' || Array.isArray(profile)) throw new TypeError('Cost profile must be an object');
  const costs = Object.fromEntries(COST_MONEY_FIELDS.map(key => [key, money(profile[key], key)]));
  for (const key of COST_RATE_FIELDS) costs[key] = rate(profile[key], key);
  if ((costs.sellingFeeBps ?? 0) + (costs.promotionFeeBps ?? 0) > 10000) throw new TypeError('Selling rates exceed total revenue');
  const missingCosts = [...COST_MONEY_FIELDS, ...COST_RATE_FIELDS].filter(key => costs[key] === null);
  const landed = item !== null && costs.buyerFeePence !== null && costs.inboundShippingPence !== null
    ? item + costs.buyerFeePence + costs.inboundShippingPence : null;
  const capital = landed !== null && costs.repairPence !== null && costs.missingAccessoriesPence !== null
    ? landed + costs.repairPence + costs.missingAccessoriesPence : null;
  // Known acquisition amounts establish a lower bound, not a complete cost estimate.
  // Missing costs remain unknown and cannot reduce the profit floor already required.
  const capitalLowerBound = item === null ? null : [item, costs.buyerFeePence,
    costs.inboundShippingPence, costs.repairPence, costs.missingAccessoriesPence]
    .filter(value => value !== null).reduce((total, value) => total + value, 0);
  const highSpendFloor = capitalLowerBound !== null
    && capitalLowerBound > cameraMarket.policy.highSpendThresholdPence;
  const band = cameraPriceBand(landed ?? item);
  const target = Math.max(requestedProfit, band?.minProfitPence ?? cameraMarket.policy.bands.at(-1).minProfitPence,
    highSpendFloor ? cameraMarket.policy.highSpendMinProfitPence : 0);
  const base = { decision: 'review', eligibleForProfitAlert: false, economicStatus: 'unknown',
    modelId: classification.modelId, classification, band, bandBasis: landed === null ? 'asking_price_pending_costs' : 'landed_cost',
    minProfitPence: target, minRoiPercent, hardAcquisitionCapPence: cameraMarket.policy.hardAcquisitionCapPence,
    highSpendProfitFloorApplied: highSpendFloor, acquisitionCapitalLowerBoundPence: capitalLowerBound,
    landedCostPence: landed, capitalRequiredPence: capital, resaleValuePence: null,
    estimatedProfitPence: null, roiPercent: null, maxLandedCostPence: null,
    costs, missingCosts, valuationStatus: 'missing', costStatus: 'incomplete',
    evidenceCount: 0, warnings: [...classification.warnings], reasons: [] };
  if (classification.status === 'reject') return { ...base, decision: 'reject', reasons: [classification.reason] };
  if (listing.currency !== 'GBP') return { ...base, decision: listing.currency == null ? 'review' : 'reject', reasons: ['currency_not_confirmed_gbp'] };
  if (item === null) return { ...base, reasons: ['item_price_unknown'] };
  if ([item, landed, capital].some(value => value !== null && value > cameraMarket.policy.hardAcquisitionCapPence)) {
    return { ...base, decision: 'reject', reasons: ['above_capital_limit'] };
  }
  if (profile.currency !== undefined && profile.currency !== 'GBP') {
    return { ...base, reasons: ['cost_currency_not_gbp'] };
  }
  const seed = cameraMarket.estimates.find(estimate => estimate.modelId === classification.modelId
    && estimate.configuration === classification.configuration);
  const explicitlySupplied = options.resaleValuePence !== undefined;
  const valuation = options.valuation ?? (explicitlySupplied ? {
    modelId: classification.modelId, configuration: classification.configuration,
    currency: 'GBP', resaleValuePence: options.resaleValuePence, status: 'user_estimate'
  } : seed);
  if (valuation !== undefined && (valuation === null || typeof valuation !== 'object' || Array.isArray(valuation))) {
    throw new TypeError('Valuation must be an object');
  }
  if (explicitlySupplied && options.valuation && options.valuation.resaleValuePence !== options.resaleValuePence) {
    throw new TypeError('Conflicting resale values');
  }
  const resale = money(valuation?.resaleValuePence, 'Resale value');
  const valuationMatches = resale !== null && valuation?.currency === 'GBP'
    && classification.modelId !== null && valuation.modelId === classification.modelId
    && valuation.configuration === classification.configuration && classification.configuration !== 'unknown';
  if (valuation && !valuationMatches) base.reasons.push('valuation_model_configuration_or_currency_mismatch');
  base.resaleValuePence = valuationMatches ? resale : null;
  const timeStatus = freshness(valuation, now, valuationMaxAgeDays);
  if (valuation?.evidenceIds !== undefined && !Array.isArray(valuation.evidenceIds)) throw new TypeError('Invalid evidence IDs');
  if (valuation?.evidence !== undefined && !Array.isArray(valuation.evidence)) throw new TypeError('Invalid evidence records');
  const evidence = [...(valuation?.evidenceIds ?? []).map(id => cameraMarket.evidence.find(item => item.id === id)),
    ...(valuation?.evidence ?? [])].filter(Boolean);
  const distinctEvidence = [...new Map(evidence.map(item => [item.url, item])).values()];
  base.evidenceCount = distinctEvidence.filter(item => usableEvidence(item, classification, now, evidenceMaxAgeDays)).length;
  if (valuationMatches) {
    base.valuationStatus = timeStatus === 'stale' ? 'stale'
      : valuation.status === 'approved' && timeStatus === 'current' && base.evidenceCount >= minimumComparableCount ? 'approved' : 'provisional';
  }
  if (base.valuationStatus !== 'approved') base.reasons.push(base.valuationStatus === 'stale' ? 'valuation_stale' : 'valuation_requires_review');
  if (valuationMatches && base.evidenceCount < minimumComparableCount) base.reasons.push('insufficient_recent_sold_evidence');
  const costTimeStatus = freshness(profile, now, valuationMaxAgeDays);
  const estimatedFields = profile.estimatedFields ?? [];
  if (!Array.isArray(estimatedFields) || estimatedFields.some(field => typeof field !== 'string')) throw new TypeError('Invalid estimated cost fields');
  base.costStatus = missingCosts.length ? 'incomplete' : costTimeStatus === 'stale' ? 'stale'
    : profile.verified === true && profile.currency === 'GBP' && costTimeStatus === 'current' && !estimatedFields.length ? 'verified' : 'estimated';
  if (base.costStatus !== 'verified') base.reasons.push(base.costStatus === 'stale' ? 'cost_profile_stale'
    : missingCosts.length ? 'costs_incomplete' : 'cost_estimates_require_review');
  if (classification.modelId === null || classification.confidence !== 'exact') base.reasons.push('model_requires_review');
  if (classification.warnings.length) base.reasons.push('listing_requires_review');
  if (!missingCosts.length && valuationMatches && landed !== null) {
    const revenue = resale + costs.resaleShippingChargedPence;
    const sellingFeePence = Math.round(revenue * costs.sellingFeeBps / 10000);
    const promotionFeePence = Math.round(revenue * costs.promotionFeeBps / 10000);
    const exitCosts = sellingFeePence + promotionFeePence + costs.sellingFixedFeePence
      + costs.outboundShippingPence + costs.packagingPence + costs.riskReservePence
      + costs.saleTaxPence + costs.otherCostsPence;
    const preparation = costs.repairPence + costs.missingAccessoriesPence;
    base.costs = { ...costs, sellingFeePence, promotionFeePence, exitCostsPence: exitCosts };
    base.estimatedProfitPence = revenue - exitCosts - preparation - landed;
    base.roiPercent = capital > 0 ? Math.round(base.estimatedProfitPence / capital * 10000) / 100 : null;
    base.maxLandedCostPence = Math.max(0, Math.min(cameraMarket.policy.hardAcquisitionCapPence - preparation,
      revenue - exitCosts - preparation - target));
    base.economicStatus = base.valuationStatus === 'approved' && base.costStatus === 'verified'
      ? 'supported_estimate' : 'provisional_estimate';
    const ready = base.economicStatus === 'supported_estimate' && classification.confidence === 'exact'
      && !classification.warnings.length && classification.modelId !== null && base.roiPercent !== null;
    if (ready) {
      const meetsTarget = base.estimatedProfitPence >= target && base.estimatedProfitPence > 0 && base.roiPercent >= minRoiPercent;
      base.decision = meetsTarget ? 'candidate' : 'below_target';
      base.eligibleForProfitAlert = meetsTarget;
      base.reasons.push(meetsTarget ? 'supported_estimate_meets_targets' : 'below_economic_targets');
    }
  }
  return base;
}
