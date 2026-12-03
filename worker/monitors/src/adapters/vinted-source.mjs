/** Experimental read-only source. Transport must be injected explicitly.
 * No sign-in, challenge handling, automatic retries or deployment entry point. */
import { createRecipe, pence } from '../contracts.mjs';
import { buildVintedSearchParams } from '../search-link.mjs';
import { recipeSourceQueries } from '../recipe-source.mjs';
import { ProviderContractError, parseSearchPage, mergeListing } from './vinted-normalize.mjs';
import { PUBLIC_AGENT, publicCookieHeader, acceptPublicCookies, validatePublicSession } from './vinted-public-session.mjs';

export class SourceError extends Error {
  constructor(code, { status = null, retryAt = null, diagnostics = null } = {}) {
    super(code); this.name = 'SourceError'; this.code = code; this.status = status; this.retryAt = retryAt;
    this.diagnostics = diagnostics;
  }
}

// Internal scheduler signal: this page was deferred before a provider request.
// It must never be confused with a refusal or an invalid provider response.
export class CycleBudgetExceeded extends Error {
  constructor() { super('cycle_budget'); this.name = 'CycleBudgetExceeded'; }
}

// A refusal is terminal regardless of these hints. Inspect at most 16 KiB for
// 250 ms, emit only fixed labels/booleans, and never follow a challenge URL.
export async function refusalDiagnostics(response) {
  const type=response.headers.get('content-type')?.toLowerCase() || '';
  const result={contentType:type.includes('json')?'json':type.includes('html')?'html':'other',
    inspected:false,challengeSignal:false,authenticationSignal:false,
    protectionHeader:['x-datadome','x-datadome-cid','x-dd-b','cf-mitigated'].some(h=>response.headers.has(h)),
    retryAfterSupplied:response.headers.has('retry-after')};
  const reader=response.body?.getReader();
  if(!reader)return result;
  let timer;
  try {
    const text=await Promise.race([
      new Promise(resolve=>{timer=setTimeout(()=>resolve(null),250);}),
      (async()=>{
        const chunks=[];let size=0;
        for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384)return null;chunks.push(value);}
        const bytes=new Uint8Array(size);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.byteLength;}
        return new TextDecoder().decode(bytes);
      })()
    ]);
    if(typeof text==='string') {
      result.inspected=true;
      result.challengeSignal=/captcha|captcha-delivery|datadome|challenge-platform/i.test(text);
      result.authenticationSignal=/invalid[_ -]token|token[_ -]expired|expired[_ -]token|invalid[_ -]grant|jwt[_ -]expired/i.test(text);
    }
  }catch { /* Preserve the original HTTP refusal if its body cannot be read. */ }
  finally {clearTimeout(timer);void reader.cancel().catch(()=>{});}
  return result;
}

export function retryAt(header, now, fallbackMs) {
  if (typeof header === 'string' && /^\d+(?:\.\d+)?$/.test(header.trim())) {
    const delay = Number(header) * 1000;
    if (Number.isSafeInteger(Math.ceil(delay)) && now + delay <= 8.64e15) return now + Math.ceil(delay);
  }
  const date = typeof header === 'string' ? Date.parse(header) : NaN;
  return Number.isFinite(date) && date > now ? date : now + fallbackMs;
}

export async function readJson(response, maxBytes) {
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) throw new SourceError('unexpected_content_type');
  const length = Number(response.headers.get('content-length'));
  if (length > maxBytes) throw new SourceError('response_too_large');
  if (!response.body) throw new SourceError('empty_body');
  const reader = response.body.getReader();
  const chunks = []; let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new SourceError('response_too_large');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  const joined = new Uint8Array(bytes); let offset = 0;
  for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.length; }
  try { return JSON.parse(new TextDecoder().decode(joined)); }
  catch { throw new SourceError('invalid_json'); }
}

export const VINTED_CATALOG_PATH = '/web/gateway/svc-catalogue/items';

export function validateAccessToken(value) {
  // Accept one cookie value, never a Cookie header, refresh token bundle or URL.
  if (typeof value !== 'string' || !/^[A-Za-z0-9._~-]{20,8192}$/.test(value))
    throw new TypeError('Enter only the access_token_web value, without quotes or other cookies.');
  return value;
}

/** @param {{ request: (url: URL, options: RequestInit) => Promise<Response>, now?: () => number, timeoutMs?: number, maxBytes?: number, accessToken?: string|null }} options */
export function createVintedSource({ request, now = Date.now, timeoutMs = 10000, maxBytes = 1000000, accessToken = null, userAgent = 'RETRADE-Monitor/1.2', publicSession = null, candidateLinkSearch = false } = {}) {
  if (typeof request !== 'function') throw new TypeError('Explicit request transport required');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) throw new TypeError('Invalid timeout');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 5000000) throw new TypeError('Invalid response bound');
  if (accessToken !== null) validateAccessToken(accessToken);
  if (publicSession !== null) {
    validatePublicSession(publicSession);
    if (accessToken !== null) throw new TypeError('Public searches cannot use account credentials');
    userAgent = PUBLIC_AGENT;
  }
  if (typeof userAgent !== 'string' || !/^[\x20-\x7e]{10,512}$/.test(userAgent)) throw new TypeError('Invalid user agent');
  return {
    /** @param {{ searchText: string, minPricePence?: number, maxPricePence?: number|null, page?: number, perPage?: number, signal?: AbortSignal }} input */
    async searchPage({ searchText, minPricePence, maxPricePence, linkSearch = null, page = 1, perPage = 50, signal } = {}) {
      let params;
      if (linkSearch !== null) {
        // Candidate serialization is covered by fixtures, not provider acceptance.
        // No current service entry point opts into this capability.
        if (candidateLinkSearch !== true) throw new SourceError('link_search_unverified');
        if (searchText !== undefined || minPricePence !== undefined || maxPricePence !== undefined)
          throw new TypeError('URL search scope must not be overridden by legacy fields');
        params = buildVintedSearchParams(linkSearch, { page, perPage });
      } else {
        if (typeof searchText !== 'string' || !searchText.trim() || searchText.length > 200) throw new TypeError('Search text required');
        if (minPricePence === undefined) minPricePence = 0;
        if (maxPricePence === undefined) maxPricePence = null;
        pence(minPricePence, 'minPricePence', false); pence(maxPricePence, 'maxPricePence');
        if (maxPricePence !== null && maxPricePence < minPricePence) throw new TypeError('Invalid price range');
        params = new URLSearchParams({ search_text: searchText.trim(), price_from: (minPricePence / 100).toFixed(2),
          currency: 'GBP', order: 'newest_first', page, per_page: perPage });
        if (maxPricePence !== null) params.set('price_to', (maxPricePence / 100).toFixed(2));
      }
      if (!Number.isSafeInteger(page) || page < 1 || page > 100 || !Number.isSafeInteger(perPage) || perPage < 1 || perPage > 100) throw new TypeError('Invalid pagination');
      if (signal?.aborted) throw new SourceError('cancelled');
      const url = publicSession ? new URL('https://api.vinted.co.uk/svc-catalogue/items') : new URL(VINTED_CATALOG_PATH, 'https://www.vinted.co.uk');
      url.search = params.toString();
      const controller = new AbortController();
      let timer, onAbort;
      const aborted = new Promise((_, reject) => {
        const stop = code => { controller.abort(); reject(new SourceError(code)); };
        onAbort = () => stop('cancelled');
        signal?.addEventListener('abort', onAbort, { once: true });
        timer = setTimeout(() => stop('timeout'), timeoutMs);
      });
      try {
        return await Promise.race([aborted, (async () => {
          const response = await request(url, { method: 'GET', redirect: 'error', signal: controller.signal,
            headers: { accept: 'application/json', 'user-agent': userAgent,
              ...(publicSession ? { cookie: publicCookieHeader(publicSession,url,now()),
                'accept-language':'en-GB,en;q=0.9', origin:'https://www.vinted.co.uk',referer:'https://www.vinted.co.uk/',
                locale:'en-GB',platform:'web','x-next-app':'marketplace-web',
                ...(publicSession.anonId ? {'x-anon-id':publicSession.anonId} : {}) } : {}),
              ...(accessToken === null ? {} : { cookie: 'access_token_web=' + accessToken }) } });
          const observedAt = new Date(now()).toISOString();
          if (!response.ok) {
            // The HTTP result is already known. A stalled error body must not
            // turn a hard refusal into a retryable timeout.
            clearTimeout(timer);
            const diagnostics=[401,403].includes(response.status)?await refusalDiagnostics(response):null;
            if(!diagnostics)void response.body?.cancel().catch(() => {});
            const delay = response.status === 403 ? 300000 : 120000;
            throw new SourceError(response.status === 429 ? 'rate_limited' : response.status === 403 ? 'blocked' : 'http_error',
              { status: response.status, retryAt: retryAt(response.headers.get('retry-after'), now(), delay), diagnostics });
          }
          if (publicSession) acceptPublicCookies(publicSession,response.headers,url,now());
          const payload = await readJson(response, maxBytes);
          const listings = parseSearchPage(payload, { observedAt });
          if (payload.items.length > perPage) throw new ProviderContractError('Provider exceeded requested page size');
          return { listings, rawCount: payload.items.length, observedAt,
            // Promoted cards can move independently of newest-first order. They
            // remain candidates, but cannot establish/break organic overlap.
            ...(publicSession ? {overlapIds:payload.items.filter(x=>x.promoted!==true && x.content_source!=='search_promoted_items')
              .map(x=>String(x.id??x.item_id))} : {}) };
        })()]);
      } catch (error) {
        if (error instanceof SourceError || error instanceof ProviderContractError) throw error;
        throw new SourceError(controller.signal.aborted ? 'cancelled' : 'transport_failure');
      } finally {
        // Also release unread bodies on header/schema errors, not only on timeout.
        controller.abort();
        clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
      }
    }
  };
}

/** Bounded overlapping catalog scan, not a persistent scheduler. Partial coverage
 * is explicit; a caller must not establish a baseline from an incomplete scan. */
export async function scanCatalog({ source, recipe: input, maxPages = 2, perPage = 50, maxRequests = 6, knownIds = new Set(), signal, candidateLinkSearch = false, priceScope = null }) {
  const recipe = createRecipe(input);
  if (!Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 10 || !Number.isSafeInteger(maxRequests) || maxRequests < 1 || maxRequests > 30) throw new TypeError('Invalid scan budget');
  if (!Number.isSafeInteger(perPage) || perPage < 1 || perPage > 100) throw new TypeError('Invalid page size');
  if (recipe.searchUrl && candidateLinkSearch !== true) throw new SourceError('link_search_unverified');
  const queries = recipeSourceQueries(recipe, { priceScope });
  const candidates = new Map(); let requests = 0;
  const incomplete = [];
  for (const query of queries) {
    const searchText = query.linkSearch ? '[saved URL]' : query.searchText;
    for (let page = 1; page <= maxPages; page++) {
      if (signal?.aborted) throw new SourceError('cancelled');
      if (requests >= maxRequests) { incomplete.push({ searchText, reason: 'request_budget' }); break; }
      let result;
      try { result = await source.searchPage({ ...query, page, perPage, signal }); }
      catch (error) {
        if (!(error instanceof CycleBudgetExceeded)) throw error;
        incomplete.push({ searchText, reason: 'cycle_budget' });
        // Keep previous pages, and allow later queries to reuse cached pages.
        break;
      }
      // Count returned pages, including cache hits; a denied request is no page.
      // Callers use zero to distinguish deferral from a successful empty scan.
      requests++;
      if (!Array.isArray(result.listings) || !Number.isSafeInteger(result.rawCount) || result.rawCount < result.listings.length || result.rawCount > perPage) throw new ProviderContractError('Invalid source page result');
      for (const listing of result.listings) {
        const previous = candidates.get(listing.id);
        candidates.set(listing.id, previous ? mergeListing(previous, listing) : listing);
      }
      if (result.rawCount < perPage) break;
      // A whole distinct page already recorded by a previous cycle establishes
      // overlap with durable history. Full duplicate/malformed pages never do.
      const overlap=result.overlapIds ?? result.listings.map(x=>x.id);
      if(!Array.isArray(overlap) || overlap.some(id=>!result.listings.some(x=>x.id===id))) throw new ProviderContractError('Invalid overlap identities');
      const distinct=new Set(overlap).size===overlap.length && (result.overlapIds!==undefined || result.listings.length===result.rawCount);
      if (distinct && overlap.length>=Math.min(10,perPage) && overlap.every(id=>knownIds.has(id))) break;
      if (page === maxPages) incomplete.push({ searchText, reason: 'page_limit' });
    }
  }
  return { listings: [...candidates.values()], requests, incomplete, coverageComplete: incomplete.length === 0 };
}
