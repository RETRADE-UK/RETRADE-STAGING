import { classifyCamera } from './engine/camera-economics.mjs';

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const listingId = value => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value);
const timestamp = value => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));
const text = (value, length) => typeof value === 'string' ? value.slice(0, length) : null;
const sevenDays = 7 * 24 * 60 * 60 * 1000;
const sourceStates = new Set(['blocked', 'paused', 'degraded', 'ready']);

function cursor(value) {
  if (value == null) return null;
  if (!isRecord(value) || !timestamp(value.at) || !listingId(value.id))
    throw new TypeError('Invalid shared feed cursor');
  return {at: value.at, id: value.id};
}

export function demoHistoryInput(input) {
  if (!isRecord(input) || Object.keys(input).some(key => !['op', 'query', 'cursor'].includes(key))
      || typeof input.query !== 'string' || input.query.length > 100
      || (input.cursor != null && (!isRecord(input.cursor) || Object.keys(input.cursor).some(key => !['at', 'id'].includes(key)))))
    throw new TypeError('Invalid shared feed request');
  return {p_query: input.query, p_cursor: cursor(input.cursor)};
}

// Dedicated RPCs contain public projections, but the HTTP boundary independently
// allowlists fields so future database additions cannot expose owner state.
export function demoSourceStatus(value) {
  if (!isRecord(value) || !sourceStates.has(value.status) || typeof value.message !== 'string')
    throw new Error('Monitor shared feed status is unavailable');
  return {
    status: value.status,
    message: value.message.slice(0, 400),
    checkedAt: timestamp(value.checkedAt) ? value.checkedAt : null,
    retryAt: null,
    ...(timestamp(value.lastFoundAt) ? {lastFoundAt: value.lastFoundAt} : {}),
  };
}

function photo(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password
      && (url.hostname === 'vinted.net' || url.hostname.endsWith('.vinted.net')) ? url.href : null;
  } catch { return null; }
}

function publicRow(row, now) {
  if (!isRecord(row) || !isRecord(row.listing) || !listingId(row.listing_id)
      || row.listing.id !== row.listing_id || !timestamp(row.observed_at) || !timestamp(row.expires_at)) return null;
  const observed = Date.parse(row.observed_at), expires = Date.parse(row.expires_at);
  const value = row.listing;
  if (observed > now || expires <= now || expires > observed + sevenDays
      || typeof value.title !== 'string' || !value.title.trim()
      || value.currency !== 'GBP' || !Number.isSafeInteger(value.itemPricePence)
      || value.itemPricePence < 0 || value.itemPricePence > 100_000_000) return null;
  const listing = {
    id: row.listing_id,
    url: 'https://www.vinted.co.uk/items/' + row.listing_id,
    title: text(value.title, 500),
    brand: text(value.brand, 120),
    currency: 'GBP',
    itemPricePence: value.itemPricePence,
    condition: ['new', 'very_good', 'good', 'satisfactory'].includes(value.condition) ? value.condition : null,
    imageUrls: Array.isArray(value.imageUrls) ? [...new Set(value.imageUrls.map(photo).filter(Boolean))].slice(0, 8) : [],
    observedAt: row.observed_at,
  };
  // Recheck public identity with the current classifier, never a private recipe
  // or a stored owner's result. Historical accessory false positives stay out.
  const camera = classifyCamera(listing);
  if (camera.status === 'reject') return null;
  return {
    listing_id: row.listing_id,
    listing,
    observed_at: row.observed_at,
    expires_at: row.expires_at,
    result: {
      status: 'match', reason: 'public_preview', warnings: camera.warnings,
      matchedModels: camera.modelId ? [camera.modelId] : [],
      camera: {
        modelId: camera.modelId, confidence: camera.confidence,
        model: camera.model ? {id: camera.model.id, label: camera.model.label, brand: camera.model.brand} : null,
      },
      opportunity: {decision: 'review', economicStatus: 'unknown', estimatedProfitPence: null, eligibleForProfitAlert: false},
    },
  };
}

export function demoHistoryPage(value, now = Date.now()) {
  if (!isRecord(value) || !Array.isArray(value.rows) || value.rows.length > 50)
    throw new Error('Monitor shared feed history is unavailable');
  return {
    rows: value.rows.map(row => publicRow(row, now)).filter(Boolean),
    // This is the last examined database position, including filtered rows.
    // Advancing it preserves pagination when an old accessory is removed.
    nextCursor: cursor(value.nextCursor),
  };
}
