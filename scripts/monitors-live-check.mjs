#!/usr/bin/env node
/**
 * Explicit, bounded public-source diagnostic. Never runs from the test suite.
 * Uses the production parser, public session, source normalizer and matcher.
 * Examples:
 * node scripts/monitors-live-check.mjs --transport curl --cycles 2
 * node scripts/monitors-live-check.mjs --suite supplied-camera-bands --transport curl
 * No account credentials, notifications, database writes or automatic retries.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleepFor } from 'node:timers/promises';
import { canon, createRecipe } from '../worker/monitors/src/contracts.mjs';
import { hasTerm, matchListing } from '../worker/monitors/src/engine/match.mjs';
import { createPublicSession } from '../worker/monitors/src/adapters/vinted-public-session.mjs';
import { createVintedSource } from '../worker/monitors/src/adapters/vinted-source.mjs';
import { parseVintedSearchUrl } from '../worker/monitors/src/search-link.mjs';

const DEFAULT_URL = 'https://www.vinted.co.uk/catalog?catalog[]=3075&price_to=500&currency=GBP&order=newest_first';
const MODEL_IDS = canon.models.map(model => model.id);
const FACETS = ['catalogIds', 'brandIds', 'statusIds', 'sizeIds', 'colorIds', 'materialIds', 'videoGamePlatformIds'];
const DENIED = new Set([401, 403, 407, 429, 451]);
const hash = value => createHash('sha256').update(String(value)).digest('hex').slice(0, 20);
const count = (map, key) => { map[key] = (map[key] || 0) + 1; };
const fail = code => { throw Object.assign(new Error(code), { code }); };

export const suppliedCameraLinks = Object.freeze([[0, 50], [51, 100], [101, 200], [201, 300]].map(([min, max]) =>
  'https://www.vinted.co.uk/catalog?catalog[]=3075&brand_ids[]=217414&status_ids[]=1&status_ids[]=2&status_ids[]=3&status_ids[]=4&status_ids[]=6&currency=GBP&order=newest_first&price_to='
  + max + (min ? '&price_from=' + min : '')));

export function parseLiveCheckArguments(args = []) {
  const allowed = new Set(['--url', '--suite', '--transport', '--cycles', '--interval', '--per-page', '--timeout-ms', '--max-bytes', '--models']);
  const values = new Map();
  if (args.length === 1 && args[0] === '--help') return { help: true };
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i + 1];
    if (!allowed.has(key) || values.has(key) || typeof value !== 'string' || value.startsWith('--')) fail('invalid_arguments');
    values.set(key, value);
  }
  if (values.has('--url') && values.has('--suite')) fail('choose_url_or_suite');
  const integer = (key, fallback, min, max) => {
    const raw = values.get(key) ?? String(fallback);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) < min || Number(raw) > max) fail('invalid_numeric_option');
    return Number(raw);
  };
  const suite = values.get('--suite');
  if (suite !== undefined && suite !== 'supplied-camera-bands') fail('unknown_suite');
  const transport = values.get('--transport') ?? 'fetch';
  if (!['fetch', 'curl'].includes(transport)) fail('unknown_transport');
  const urls = suite ? [...suppliedCameraLinks] : [values.get('--url') ?? DEFAULT_URL];
  // Strict parser rejects foreign hosts, credentials, unknown parameters and overrides.
  for (const url of urls) parseVintedSearchUrl(url);
  const models = values.has('--models') ? values.get('--models').split(',') : [...MODEL_IDS];
  if (!models.length || models.some(model => !MODEL_IDS.includes(model)) || new Set(models).size !== models.length) fail('unknown_model');
  return {
    urls, transport, models, cycles: integer('--cycles', 1, 1, 5),
    intervalSeconds: integer('--interval', 30, 30, 300),
    perPage: integer('--per-page', 50, 1, 100),
    timeoutMs: integer('--timeout-ms', 15000, 1000, 30000),
    maxBytes: integer('--max-bytes', 1000000, 1000, 5000000),
  };
}

function destination(value, options) {
  const url = new URL(value);
  const permitted = (url.hostname === 'www.vinted.co.uk' && url.pathname === '/' && !url.search)
    || (url.hostname === 'api.vinted.co.uk' && url.pathname === '/svc-catalogue/items');
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || !permitted
    || (options.method ?? 'GET') !== 'GET' || options.redirect !== 'error') fail('destination_rejected');
  return url;
}

function facetEvidence(payload, url) {
  if (!Array.isArray(payload?.items)) return { itemsArray: false };
  const brands = {}, knownBrands = ['canon', 'nikon', 'sony', 'panasonic', 'fujifilm', 'olympus', 'pentax', 'samsung', 'kodak', 'polaroid', 'gopro', 'lumix'];
  let categoryIdPresent = 0, brandIdPresent = 0, statusIdPresent = 0, expectedBrandDisplay = 0, otherBrandDisplay = 0;
  for (const item of payload.items) {
    if (!item || typeof item !== 'object') continue;
    if (item.catalog_id != null) categoryIdPresent++;
    if (item.brand_id != null) brandIdPresent++;
    if (item.status_id != null) statusIdPresent++;
    const display = String(item.brand_title || item.brand?.title || item.item_box?.first_line || '').trim().toLowerCase();
    count(brands, knownBrands.includes(display) ? display : 'other_or_unknown');
    if (url.searchParams.get('attribute_ids[brand]') === '217414') {
      if (display === 'canon') expectedBrandDisplay++;
      else if (display) otherBrandDisplay++;
    }
  }
  return { itemsArray: true, rawItems: payload.items.length, categoryIdPresent, brandIdPresent, statusIdPresent,
    brandDisplayCounts: brands, ...(url.searchParams.get('attribute_ids[brand]') === '217414'
      ? { expectedCanonDisplayCount: expectedBrandDisplay, otherDisplayCount: otherBrandDisplay } : {}),
    categoryMembership: categoryIdPresent ? 'explicit_ids_present_requires_taxonomy_check' : 'not_returned_by_catalogue' };
}

async function boundedBody(response, maxBytes) {
  const chunks = []; let bytes = 0;
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const denied = DENIED.has(response.status), limit = denied ? 16384 : maxBytes;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      if (bytes + value.byteLength > limit) {
        if (denied) { chunks.push(Buffer.from(value.subarray(0, limit - bytes))); break; }
        fail('response_too_large');
      }
      bytes += value.byteLength; chunks.push(Buffer.from(value));
    }
  } catch (error) { if (!denied) throw error; }
  finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}

async function curlResponse(url, options, { maxBytes, timeoutMs }) {
  // Optional transport for executors whose existing mandatory network config
  // cannot be used by Node fetch. Never changes proxy settings or retries.
  const directory = await mkdtemp(join(tmpdir(), 'retrade-live-check-'));
  const headerPath = join(directory, 'headers'), bodyPath = join(directory, 'body');
  try {
    const headers = new Headers(options.headers);
    const config = [...headers].map(([key, value]) => {
      if (/[\r\n\0]/.test(key + value)) fail('invalid_header');
      return 'header = "' + (key + ': ' + value).replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"';
    }).join('\n') + '\n';
    // Header values (including anonymous cookies) travel via stdin, never argv.
    const args = ['--disable', '--silent', '--show-error', '--proto', '=https',
      '--max-time', String(timeoutMs / 1000), '--max-filesize', String(maxBytes),
      '--dump-header', headerPath, '--output', bodyPath, '--write-out', '%{http_code}',
      '--url', url.href, '--config', '-'];
    const result = await new Promise((resolveResult, reject) => {
      const child = spawn('curl', args, { stdio: ['pipe', 'pipe', 'pipe'] });
      let output = '', stderrBytes = 0, settled = false;
      const abort = () => child.kill('SIGKILL');
      const timer = setTimeout(abort, timeoutMs + 500);
      const finish = (error, code) => {
        if (settled) return; settled = true; clearTimeout(timer);
        options.signal?.removeEventListener('abort', abort);
        if (error) reject(Object.assign(new Error('curl_unavailable'), { code: 'curl_unavailable' }));
        else resolveResult({ code, status: /^\d{3}$/.test(output) ? Number(output) : null });
      };
      options.signal?.addEventListener('abort', abort, { once: true });
      if (options.signal?.aborted) abort();
      child.stdout.on('data', chunk => { output += chunk.toString(); if (output.length > 1000) abort(); });
      child.stderr.on('data', chunk => { stderrBytes += chunk.length; if (stderrBytes > 4096) abort(); });
      child.on('error', error => finish(error));
      child.on('close', code => finish(null, code));
      child.stdin.on('error', () => {}); child.stdin.end(config);
    });
    if (!DENIED.has(result.status) && result.code !== 0) fail(result.code === 28 ? 'timeout' : 'curl_transport_failure');
    if (!result.status) fail('transport_failure');
    const headerInfo = await stat(headerPath);
    if (headerInfo.size > 65536) fail('headers_too_large');
    const blocks = (await readFile(headerPath, 'utf8')).trim().split(/\r?\n\r?\n/);
    const lines = blocks.at(-1).split(/\r?\n/), responseHeaders = new Headers();
    for (const line of lines.slice(1)) {
      const at = line.indexOf(':'); if (at > 0) responseHeaders.append(line.slice(0, at), line.slice(at + 1).trim());
    }
    let body;
    try {
      const size = (await stat(bodyPath)).size;
      if (size > maxBytes) fail('response_too_large');
      body = await readFile(bodyPath);
    } catch (error) { if (!DENIED.has(result.status)) throw error; body = Buffer.alloc(0); }
    if (DENIED.has(result.status)) body = body.subarray(0, 16384);
    return new Response([204, 205, 304].includes(result.status) ? null : body, { status: result.status, headers: responseHeaders });
  } finally { await rm(directory, { recursive: true, force: true }); }
}

export function createDiagnosticTransport(config, { fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const observations = [], maxRequests = 1 + config.urls.length * config.cycles;
  const request = async (value, options = {}) => {
    const url = destination(value, options);
    if (observations.length >= maxRequests) fail('request_budget');
    const row = { host: url.hostname, path: url.pathname, status: null, bytes: 0 };
    if (url.hostname === 'api.vinted.co.uk') row.requestFilters = {
      priceFrom: url.searchParams.get('price_from'), priceTo: url.searchParams.get('price_to'),
      currency: url.searchParams.get('currency'), order: url.searchParams.get('order'),
      catalog: url.searchParams.get('attribute_ids[catalog]'), brand: url.searchParams.get('attribute_ids[brand]'),
      status: url.searchParams.get('attribute_ids[status]'), page: url.searchParams.get('page'), perPage: url.searchParams.get('per_page'),
      hasKeyword: url.searchParams.has('search_text'),
    };
    observations.push(row); const started = now();
    const maxBytes = url.hostname === 'www.vinted.co.uk' ? 5000000 : config.maxBytes;
    try {
      let response;
      if (config.transport === 'curl') response = await curlResponse(url, options, { maxBytes, timeoutMs: config.timeoutMs });
      else response = await fetchImpl(url, { ...options,
        signal: AbortSignal.any([...(options.signal ? [options.signal] : []), AbortSignal.timeout(config.timeoutMs)]) });
      row.status = response.status; row.retryAfterSupplied = response.headers.has('retry-after');
      row.contentType = response.headers.get('content-type')?.includes('json') ? 'json'
        : response.headers.get('content-type')?.includes('html') ? 'html' : 'other';
      const body = await boundedBody(response, maxBytes); row.bytes = body.length;
      if (response.ok && row.contentType === 'json' && url.hostname === 'api.vinted.co.uk') {
        try { row.facetEvidence = facetEvidence(JSON.parse(body.toString()), url); }
        catch { row.facetEvidence = { validJson: false }; }
      }
      return new Response([204, 205, 304].includes(response.status) ? null : body, { status: response.status, headers: response.headers });
    } catch (error) {
      row.error = ['response_too_large', 'headers_too_large', 'timeout', 'curl_unavailable', 'curl_transport_failure'].includes(error.code)
        ? error.code : error.name === 'AbortError' || error.name === 'TimeoutError' ? 'timeout_or_cancelled' : 'transport_failure';
      throw error;
    } finally { row.durationMs = Math.max(0, now() - started); }
  };
  return { request, observations };
}

function summarizePage(page, recipe, previous, seen) {
  const hadPreviousSample = previous !== null;
  previous ??= new Set();
  const ids = new Set(page.listings.map(listing => hash('vinted:' + listing.id)));
  const schema = { missingTitle: 0, missingPrice: 0, missingCurrency: 0, nonGbp: 0, missingUrl: 0, outOfPriceRange: 0 };
  const matches = { match: 0, pending: 0, reject: 0 }, reasons = {}, aliases = {}, conditions = {};
  const prices = [];
  for (const listing of page.listings) {
    if (!listing.title) schema.missingTitle++;
    if (!Number.isSafeInteger(listing.itemPricePence)) schema.missingPrice++;
    else {
      prices.push(listing.itemPricePence);
      if (listing.itemPricePence < recipe.minPricePence || (recipe.maxPricePence !== null && listing.itemPricePence > recipe.maxPricePence)) schema.outOfPriceRange++;
    }
    if (!listing.currency) schema.missingCurrency++; else if (listing.currency !== 'GBP') schema.nonGbp++;
    if (!listing.url) schema.missingUrl++;
    count(conditions, listing.condition || 'unknown');
    const matched = matchListing(listing, recipe); matches[matched.status]++; count(reasons, matched.reason);
    for (const model of canon.models.filter(model => recipe.models.includes(model.id))) {
      for (const alias of model.aliases) if (hasTerm(listing.title || '', alias)) count(aliases, model.id + ':' + alias);
    }
  }
  const invalid = Object.values(schema).some(value => value > 0);
  return {
    outcome: invalid ? 'schema_or_price_mismatch' : page.listings.length ? 'validated_listing_sample' : 'empty_sample',
    rawCount: page.rawCount, normalizedCount: page.listings.length, duplicateRows: page.rawCount - page.listings.length,
    schema, matches, matchReasons: reasons, titleAliasCounts: aliases, conditions,
    observedPricePence: { min: prices.length ? Math.min(...prices) : null, max: prices.length ? Math.max(...prices) : null },
    identityHashFormat: 'sha256(vinted:item-id), first 20 hex characters',
    identityHashes: [...ids].sort(), repeatedFromPrevious: [...ids].filter(id => previous.has(id)).length,
    newSincePrevious: hadPreviousSample ? [...ids].filter(id => !previous.has(id)).length : null,
    firstSeenThisRun: [...ids].filter(id => !seen.has(id)).length,
    noLongerInSample: [...previous].filter(id => !ids.has(id)).length,
  };
}

export async function runLiveCheck({ config, request, observations = [], sleep = sleepFor, now = Date.now }) {
  const searches = config.urls.map(parseVintedSearchUrl);
  const recipes = searches.map(search => createRecipe({ kind: 'canon', searchUrl: search.originalUrl, models: config.models }));
  const previous = searches.map(() => null), seen = searches.map(() => new Set());
  const report = {
    version: 1, startedAt: new Date(now()).toISOString(), transport: config.transport,
    mode: 'bounded_live_public_read', alertsSent: 0, personalAccountCredentialsUsed: false,
    cyclesRequested: config.cycles, intervalSeconds: config.intervalSeconds, perPage: config.perPage,
    matchingScope: 'Catalogue/title matching only. No profit, full-description, seller or purchase verdict.',
    coverageScope: 'First page per saved search only; a full page does not prove complete listing coverage.',
    searches: searches.map(search => ({ searchHash: hash(search.canonicalUrl), keywordPresent: Boolean(search.searchText),
      minPricePence: search.minPricePence, maxPricePence: search.maxPricePence, currency: search.currency,
      order: search.order, ...Object.fromEntries(FACETS.map(key => [key, search[key]])) })),
    cycles: [], requests: observations, outcome: 'not_started',
  };
  try {
    const { session, expiresAt } = await createPublicSession({ request, timeoutMs: config.timeoutMs, now });
    report.publicSession = { established: true, expiresAt };
    const source = createVintedSource({ request, publicSession: session, candidateLinkSearch: true,
      timeoutMs: config.timeoutMs, maxBytes: config.maxBytes, now });
    for (let cycle = 0; cycle < config.cycles; cycle++) {
      if (cycle > 0) await sleep(config.intervalSeconds * 1000);
      for (let index = 0; index < searches.length; index++) {
        const page = await source.searchPage({ linkSearch: searches[index], perPage: config.perPage });
        const sample = summarizePage(page, recipes[index], previous[index], seen[index]);
        report.cycles.push({ cycle: cycle + 1, search: index + 1, observedAt: page.observedAt,
          pageSaturated: page.rawCount >= config.perPage, ...sample });
        previous[index] = new Set(sample.identityHashes);
        for (const id of previous[index]) seen[index].add(id);
        if (sample.outcome === 'schema_or_price_mismatch') { report.outcome = sample.outcome; return report; }
      }
    }
    report.outcome = report.cycles.some(cycle => cycle.normalizedCount > 0) ? 'completed_with_validated_samples' : 'completed_empty_samples';
  } catch (error) {
    const codes = ['blocked', 'rate_limited', 'http_error', 'session_missing', 'session_invalid', 'session_expired',
      'unexpected_content_type', 'invalid_json', 'response_too_large', 'timeout', 'cancelled', 'transport_failure', 'link_search_unverified'];
    report.outcome = 'stopped';
    report.failure = {
      code: codes.includes(error.code) ? error.code : error.name === 'ProviderContractError' ? 'provider_schema_error' : 'diagnostic_error',
      httpStatus: Number.isInteger(error.status) ? error.status : null,
      retryAt: Number.isFinite(error.retryAt) ? new Date(error.retryAt).toISOString() : null,
      noAutomaticRetry: true,
      ...(error.diagnostics ? { refusal: {
        contentType: error.diagnostics.contentType, inspected: error.diagnostics.inspected === true,
        challengeSignal: error.diagnostics.challengeSignal === true, authenticationSignal: error.diagnostics.authenticationSignal === true,
      } } : {}),
    };
  } finally { report.completedAt = new Date(now()).toISOString(); }
  return report;
}

async function main() {
  try {
    const config = parseLiveCheckArguments(process.argv.slice(2));
    if (config.help) {
      console.log([
        'Bounded live RETRADE Vinted diagnostic (no alerts or writes).',
        '--url <Vinted UK catalog URL> OR --suite supplied-camera-bands',
        '--transport fetch|curl (fetch default; curl retains existing executor networking)',
        '--cycles 1..5 (default 1); --interval 30..300 seconds (default 30)',
        '--per-page 1..100; --timeout-ms 1000..30000; --max-bytes 1000..5000000',
        '--models comma-separated canonical Canon IDs (all known Canon IDs by default)',
        'Prints redacted JSON. No raw titles, sellers, cookies or account tokens.',
      ].join('\n')); return;
    }
    const transport = createDiagnosticTransport(config);
    const report = await runLiveCheck({ config, ...transport });
    console.log(JSON.stringify(report, null, 2));
    if (report.outcome === 'stopped' || report.outcome === 'schema_or_price_mismatch') process.exitCode = 2;
  } catch {
    console.log(JSON.stringify({ outcome: 'invalid_arguments', help: 'Run with --help. No source requests made.' }));
    process.exitCode = 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
