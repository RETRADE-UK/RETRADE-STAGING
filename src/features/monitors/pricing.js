/* Read-only price research. No network, listing storage or alert decisions here. */
(function (root) {
  "use strict";
  const DAY = 86400000, MAX = 100000000;
  const positive = n => Number.isSafeInteger(n) && n > 0 && n <= MAX;
  const date = value => {
    if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value)) return NaN;
    const n = Date.parse(value);
    return Number.isFinite(n) && new Date(n).toISOString().slice(0,10) === value ? n : NaN;
  };
  function recent(day, now) {
    const age = Math.floor(now / DAY) * DAY - date(day);
    return age >= 0 && age < 90 * DAY;
  }
  function expiry(value) {
    if (typeof value !== "string") return NaN;
    if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) && Number.isFinite(date(value.slice(0,10))))
      return Date.parse(value);
    return date(value) + DAY - 1;
  }
  function ebayId(text) {
    if (typeof text !== "string" || text.length > 2048) return null;
    text = text.trim();
    if (/^[1-9]\d{8,14}$/.test(text)) return text;
    try {
      const u = new URL(text);
      if (u.protocol !== "https:" || !["www.ebay.co.uk","ebay.co.uk"].includes(u.hostname) ||
          u.username || u.password || u.port) return null;
      return /^\/itm\/(?:[^/]+\/)?([1-9]\d{8,14})\/?$/.exec(u.pathname)?.[1] || null;
    } catch (_) { return null; }
  }
  const risk = /\b(?:spares?|repairs?|parts?|faulty|defective|untested|broken|damaged?|cracked|locked|stolen|blacklisted|replica|fake|read description|not working|doesn.t work|no power|won.t turn on|missing|no battery|no charger|water damage|box only|for sale as seen|bundle|job lot|sold separately|screen protector|replacement|compatible with|case only|charger only|lens only)\b/i;
  // Prefer a missed comparison to mixing generations, capacities, sizes or kits.
  // Keep suffixes like Pro/Max, model numbers, decimals and focal lengths intact.
  function identity(title) {
    if (typeof title !== "string" || title.length > 500 || risk.test(title)) return "";
    let name = title.normalize("NFKC").toLowerCase()
      .replace(/(\d)\s*(gb|tb|mm|inch|inches)\b/g, "$1$2")
      .replace(/(\d)\s*[-–—]\s*(\d)/g, "$1-$2")
      .replace(/\b(?:excellent condition|very good condition|good condition|mint condition|fully working|pre[ -]owned|used|dslr|digital camera)\b/g," ")
      .replace(/[^\p{L}\p{N}.+-]+/gu," ").replace(/(?:^|\s)[.-]+(?=\s|$)/g," ")
      .trim().replace(/\s+/g," ");
    // Normalise only known product lines. Never discard an arbitrary brand,
    // storage size, lens, chip generation, grade or model variant.
    name = name.replace(/^(?:apple )?iphone\s*(?=\d)/, "iphone ")
      .replace(/^apple (?=macbook |ipad )/, "")
      .replace(/^canon (?:eos )?(\d{2,4})\s*d\b/, "canon $1d")
      .replace(/^sony wh[- ]?1000\s*xm(\d+)\b/, "sony wh-1000xm$1");
    const namedModel = name.length >= 12 && name.split(" ").length >= 3;
    return name.length >= 5 && /\p{L}/u.test(name) && (/\d/.test(name) || namedModel) ? name : "";
  }
  function soldUrl(title) {
    const u = new URL("https://www.ebay.co.uk/sch/i.html");
    u.searchParams.set("_nkw",String(title || "").slice(0,100));
    u.searchParams.set("LH_Complete","1");
    u.searchParams.set("LH_Sold","1");
    u.searchParams.set("LH_PrefLoc","1");
    u.searchParams.set("_sop","13");
    return u.href;
  }

  // Extract only confirmed eBay sale cycles. An item's default marketplace
  // alone is insufficient. Private prices in RETRADE include buyer protection.
  function ownSales(items, {personal, buyerFee}, now) {
    const sales = new Map(), seen = new Set();
    for (const item of items) {
      if (!item || !item.id || item.scrappedAt || item.isReturned || personal(item) ||
          item.bundleId || item.resaleBundleId || item.bundleRef || item.resaleBundleRef ||
          item.bundleTotal || item.resaleBundleTotal || item.condition === "spares" ||
          item.returnData || item.supplierRefund || item.scrapReason ||
          item.returnHistory?.length || item.refund || item.refundAmount || item.resaleDateSold ||
          item.resaleSalePrice || (item.currency && item.currency !== "GBP") ||
          !recent(item.dateSold, now) || seen.has(String(item.id))) continue;
      const platform = item.salePlatform || item.soldOnPlatform;
      if (!["ebay","ebay_biz"].includes(platform)) continue;
      if (item.soldOnPlatform && item.salePlatform && item.salePlatform !== item.soldOnPlatform) continue;
      const price = item.salePrice;
      if (typeof price !== "number" || !Number.isFinite(price) || price <= 0 || price > MAX / 100) continue;
      const key = identity(item.item);
      if (!key) continue;
      const pence = Math.round(price * 100) - (platform === "ebay" ? Math.round(buyerFee(price) * 100) : 0);
      if (!positive(pence)) continue;
      seen.add(String(item.id));
      if (!sales.has(key)) sales.set(key, []);
      sales.get(key).push({source:"own", day:item.dateSold, pence});
    }
    return sales;
  }
  function reference(source, now) {
    const id = ebayId(source?.url);
    if (!id || !positive(source.itemPricePence) || !recent(source.soldAt,now) ||
        source.priceConfirmed === false || source.bestOfferAccepted || source.relisted ||
        (source.currency && source.currency !== "GBP")) return null;
    return {source:"guide", day:source.soldAt, pence:source.itemPricePence, id};
  }
  function validNote(note, now) {
    return note && typeof note.id === "string" && ebayId(note.id) === note.id &&
      positive(note.pence) && recent(note.day,now) && /^[0-9a-f]{64}$/.test(note.key);
  }
  async function fingerprint(name, condition) {
    if (!name || !globalThis.crypto?.subtle) return "";
    const bytes = new TextEncoder().encode(JSON.stringify([name,condition]));
    const digest = await globalThis.crypto.subtle.digest("SHA-256",bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("");
  }
  function median(values) {
    const prices = values.slice().sort((a,b)=>a-b);
    const middle = prices.length >> 1;
    return prices.length % 2 ? prices[middle] : Math.round((prices[middle-1]+prices[middle])/2);
  }
  function assess(row, {own = new Map(), notes = [], key = "", now = Date.now(), feeFree = false, goal = 5000} = {}) {
    const item = row.listing || {}, guide = row.resaleGuide;
    const name = identity(item.title);
    const check = {url:soldUrl(name || item.title), sample:[], price:null, reason:"Check the exact model and condition."};
    if (!name || item.currency !== "GBP" || !positive(item.itemPricePence) ||
        row.result?.camera?.warnings?.some(w=>["brand_conflict","description_mentions_other_models","condition_risk"].includes(w)) ||
        !["good","very_good","new"].includes(item.condition) || item.needsReview ||
        risk.test(item.description || "") || guide?.status === "needs_review" ||
        (row.result?.warnings || []).some(w => !["description_unavailable","working_condition_unconfirmed"].includes(w)) ||
        row.result?.status !== "match") return check;
    const known = new Set(), unlinked = new Set();
    function add(s) {
      if (!s || !recent(s.day,now) || !positive(s.pence)) return;
      const signature = s.day + "/" + s.pence;
      if (s.id) {
        if (known.has(s.id)) return;
        known.add(s.id);
      } else if (unlinked.has(signature)) return;
      unlinked.add(signature);
      check.sample.push(s);
    }
    if (guide?.status === "estimate" && guide.basis === "observed_sold_prices" &&
        guide.configurationLabel !== "Body-only value floor" && item.condition !== "new" &&
        recent(guide.asOf,now) && now - date(guide.asOf) <= 30*DAY && expiry(guide.validUntil) >= now &&
        Array.isArray(guide.sources)) {
      guide.sources.slice(0,20).forEach(s => { if (s?.soldAt <= guide.asOf) add(reference(s,now)); });
    }
    if (key) for (const s of notes) if (validNote(s,now) && s.key === key) add({source:"entered",id:s.id,day:s.day,pence:s.pence});
    // Historical inventory does not consistently grade sealed vs used goods.
    if (item.condition !== "new" && /\d/.test(name)) for (const s of own.get(name) || []) add(s);
    check.canRecord = !!key;
    check.sample.sort((a,b)=>b.day.localeCompare(a.day));
    const values = check.sample.map(s=>s.pence);
    if (values.length < 3) return {...check, reason:"At least 3 comparable sales in the last 90 days are needed."};
    const midpoint = median(values);
    const close = values.filter(value => Math.abs(value - midpoint) <= midpoint * 0.30);
    if (close.length < 3 || close.length * 3 < values.length * 2 ||
        Math.max(...close) > Math.min(...close)*1.5)
      return {...check,reason:"Prices vary too widely. Check the model and included items."};
    const price = median(close);
    const fees = feeFree ? 0 : Math.round(price * 0.15) + 40;
    const proceeds = price - (70 + 400 + 500 + 100 + 1000 + fees);
    const profitAt = offer => proceeds - offer - Math.round(offer / 20);
    const profit = profitAt(item.itemPricePence);
    // Round to a whole penny and check the boundary with the same fee rule.
    let maxOffer = Math.max(0, Math.floor((proceeds - goal) * 20 / 21));
    if (profitAt(maxOffer + 1) >= goal) maxOffer++;
    return {...check,price,profit,fees,goal,maxOffer,margin:Math.round(1000 * profit / price) / 10,
      target:profit >= goal, used:close.length, reason:"Median sale price, excluding postage and buyer protection.",
      excluded:values.length-close.length};
  }
  root.RT_MONITOR_PRICING = Object.freeze({identity, soldUrl, ebayId, validNote, fingerprint, ownSales, assess});
})(globalThis);
