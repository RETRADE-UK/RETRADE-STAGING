import { canon, createRecipe } from '../contracts.mjs';
import { assessCameraOpportunity, classifyCamera } from './camera-economics.mjs';

const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
export function hasTerm(text, term) {
  const escaped = normalize(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return escaped !== '' && new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}([^\\p{L}\\p{N}]|$)`, 'u').test(normalize(text));
}

// An opt-in product search matches the title, never a compatibility list in
// the description. Older recipes and URL-only searches keep their semantics.
const productWords = value => normalize(value)
  .replace(/(\p{L})(\p{N})/gu,'$1 $2').replace(/(\p{N})(\p{L})/gu,'$1 $2')
  .replace(/[^\p{L}\p{N}+.]+/gu,' ').trim();
const accessories = {
  computer: 'sleeve|keyboard cover|charger|case|power adapter|screen protector|replacement screen',
  phone: 'screen protector|case|cover|charger|tempered glass|replacement screen|phone holder',
  gaming: 'carrying case|controller|joy cons?|charging dock|carry case|box only|empty box|stand|game code',
  camera: 'battery|strap|bag|case|lens cap|charger|manual|adapter',
  audio: 'charging case|ear pads?|ear tips?|replacement cable|headphone stand',
  fashion: 'laces|empty box|insoles'
};
function accessoryTitle(title, type) {
  if (!Object.hasOwn(accessories,type)) return false;
  const accessory = new RegExp('\\b(?:' + accessories[type] + ')\\b','u').exec(title);
  if (!accessory) return false;
  const before = title.slice(0,accessory.index);
  if (/\b(?:with|includes?|including)\s+(?:a\s+)?(?:\w+\s+){0,2}$|[+&]\s*$/.test(before) &&
      !/\b(?:only|compatible|replacement)\b/.test(title)) return false;
  return true;
}

// Two distinct named lenses must be included; generic "kit" earns no allowance.
export function includesKitLens(value) {
  const title=normalize(value).replace(/\s*-\s*/g,'-');
  if (/\b(?:no lenses?|without lenses?|lens(?:es)? not included|body only|sold separately)\b/.test(title)) return false;
  return /\b18-55(?:mm)?\b/.test(title);
}
export function isCameraBundle(value) {
  const title=normalize(value).replace(/\s*-\s*/g,'-');
  return includesKitLens(title) && /\b(?:55-250|75-300|70-300)(?:mm)?\b|\b50\s*mm\b/.test(title);
}

/** Three outcomes prevent an early catalog-only reject of description-only models. */
export function matchListing(listing, input) {
  const recipe = createRecipe(input);
  const text = `${listing.title ?? ''}\n${listing.description ?? ''}`;
  const warnings = recipe.warningTerms.filter(term => hasTerm(text, term));
  // Camera model names on a compatibility list do not make an accessory a camera.
  const title = normalize(listing.title);
  const descriptor = /\b(?:(?:expanded|field|user|instruction|pocket) guide|remote (?:switch|control)|rs[- ]?60e3|body cap|lens cap|battery grip|battery charger|screen protector)\b/.exec(title);
  const prefix = descriptor ? title.slice(0, descriptor.index) : '';
  const modelInPrefix = recipe.models.some(model => recipe.kind === 'canon'
    ? canon.models.find(m => m.id === model).aliases.some(alias => hasTerm(prefix, alias)) : hasTerm(prefix, model))
    || recipe.customModels.some(model => hasTerm(prefix, model));
  const bundledDescriptor = modelInPrefix && /(?:\b(?:with|includes?|including)\b|[+&])/.test(prefix);
  const accessoryOnly = recipe.kind === 'canon' && (
    /^(?:canon\s+)?(?:(?:replacement|genuine|original|new)\s+)*(?:battery|batteries|charger|lens|strap|case|bag|screen protector|manual|box|guide|remote switch|remote control|rs[- ]?60e3)\b/.test(title)
    || /\b(?:compatible with|for canon|fits canon)\b/.test(title)
    || /^(?:canon\s+)?ef(?:-s)?\s*\d/.test(title)
    || (descriptor !== null && !bundledDescriptor)
    || /\b(?:lens|charger|battery|manual|box|strap|bag) only\b/.test(title)
  );
  if (accessoryOnly) warnings.push('possible_accessory_only');
  let camera=null, opportunity=null;
  const result = (status, reason, matchedModels = []) => ({ status, reason, matchedModels, warnings,
    ...(camera?{camera,opportunity}:{}) });
  if (recipe.setupRequired) return result('reject', 'setup_required');
  if (recipe.productType && accessoryTitle(title,recipe.productType)) return result('reject','accessory_only');
  if (accessoryOnly) return result('reject', 'accessory_only');
  if (listing.platform !== 'vinted' || !listing.id) return result('reject', 'identity');
  if (listing.currency !== null && listing.currency !== 'GBP') return result('reject', 'currency');
  if (listing.itemPricePence != null && (!Number.isSafeInteger(listing.itemPricePence) || listing.itemPricePence < 0)) return result('reject', 'invalid_price');
  if (listing.itemPricePence == null || listing.currency == null) return result(listing.detailComplete ? 'reject' : 'pending', 'missing_price_or_currency');
  if (listing.itemPricePence < recipe.minPricePence || (recipe.maxPricePence !== null && listing.itemPricePence > recipe.maxPricePence)) return result('reject', 'price');
  const rejected = recipe.rejectTerms.find(term => hasTerm(text, term));
  if (rejected) return result('reject', `reject_term:${rejected}`);
  const rejectedTitle = recipe.titleRejectTerms.find(term => hasTerm(listing.title, term));
  if (rejectedTitle) return result('reject', `title_reject_term:${rejectedTitle}`);
  if (recipe.cameraMode) {
    // Assessment owns classification. Reuse that internally computed result;
    // no caller-supplied classification or cross-listing cache can bypass checks.
    opportunity=assessCameraOpportunity(listing,{minProfitPence:recipe.minProfitPence,minRoiPercent:recipe.minRoiPercent});
    camera=opportunity.classification;
    warnings.push(...camera.warnings.filter(w=>!warnings.includes(w)));
    if (camera.status==='reject') return result('reject','camera_'+camera.reason);
    if (recipe.cameraMode==='models' && !camera.modelId)
      return result(listing.detailComplete?'reject':'pending','camera_model_unknown');
  }
  const bundle=isCameraBundle(listing.title);
  if (recipe.bundleMode==='require' && !bundle) return result('reject','bundle_evidence');
  if (recipe.bundleMode==='exclude' && bundle) return result('reject','bundle_tier');
  const matchedModels = recipe.models.filter(model => recipe.kind === 'canon'
    ? canon.models.find(m => m.id === model).aliases.some(alias => hasTerm(text, alias)) : hasTerm(text, model));
  const titleOnly = recipe.productType && recipe.productType !== 'custom';
  const words = titleOnly ? productWords(title) : "";
  matchedModels.push(...recipe.customModels.filter(model => titleOnly
    ? hasTerm(words,productWords(model)) : hasTerm(text, model)));
  const requiresModel = recipe.models.length || recipe.customModels.length;
  if (requiresModel && !matchedModels.length) return result(titleOnly || listing.detailComplete ? 'reject' : 'pending', 'model');
  if (recipe.kind === 'canon' && !camera) {
    // The legacy alias path shares product-identity checks with the camera feeds.
    // A Ricoh FF-700D or a flash advertising 700D compatibility is not a Canon body.
    const identity = classifyCamera(listing);
    if (identity.status === 'reject') return result('reject', 'camera_' + identity.reason);
    if (identity.reason === 'brand_conflict') return result('reject', 'camera_brand_conflict');
    if (identity.warnings.includes('brand_conflict') && !warnings.includes('brand_conflict')) warnings.push('brand_conflict');
  }
  const kitAllowance = includesKitLens(title) ? recipe.kitAllowancePence : 0;
  if (matchedModels.length && matchedModels.every(model => recipe.modelMaxPricePence[model] !== undefined && listing.itemPricePence > recipe.modelMaxPricePence[model]+kitAllowance)) return result('reject', 'model_price', matchedModels);
  if (recipe.conditions.length && !listing.condition) return result(listing.detailComplete ? 'reject' : 'pending', 'missing_condition', matchedModels);
  if (recipe.conditions.length && !recipe.conditions.includes(listing.condition)) return result('reject', 'condition', matchedModels);
  // Restrictive buying rules need a complete description before final acceptance.
  if (recipe.rejectTerms.length && !listing.detailComplete) return result('pending', 'description_required', matchedModels);
  // Pending candidates remain internal until their required evidence is present.
  if (camera?.modelId) matchedModels.push(camera.modelId);
  return result('match', camera?.modelId?'camera_model':requiresModel ? 'model' : 'source_filters', [...new Set(matchedModels)]);
}
