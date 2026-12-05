/* Pure presentation filters for already loaded finds. No collection or storage. */
(function () {
  "use strict";
  var MAX_PRICE_PENCE = 100000000;
  var conditions = ["all", "new", "very_good", "good", "satisfactory", "unknown"];
  var sorts = ["newest", "oldest", "price-asc", "price-desc"];
  var ages = new Map([["1h", 3600000], ["24h", 86400000], ["3d", 259200000], ["7d", 604800000]]);
  var brandLabels = new Map([
    ["canon", "Canon"], ["nikon", "Nikon"], ["sony", "Sony"],
    ["fujifilm", "Fujifilm"], ["panasonic", "Panasonic"], ["olympus", "Olympus / OM System"],
    ["pentax", "Pentax"], ["kodak", "Kodak"], ["leica", "Leica"],
    ["ricoh", "Ricoh"], ["samsung", "Samsung"], ["casio", "Casio"], ["polaroid", "Polaroid"]
  ]);
  var brandAliases = new Map([
    ["fuji", "fujifilm"], ["fuji film", "fujifilm"], ["fuji-film", "fujifilm"],
    ["lumix", "panasonic"], ["panasonic lumix", "panasonic"],
    ["om system", "olympus"], ["om-system", "olympus"], ["olympus / om system", "olympus"]
  ]);
  var unknownBrands = new Set(["unknown", "unknown brand", "unbranded", "no brand", "n/a", "none", "all"]);
  function record(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
  function own(value, key) { return Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined; }
  function defaults() {
    return {brand:"all", minPrice:"", maxPrice:"", condition:"all", foundWithin:"all", sort:"newest"};
  }
  function brandKey(value) {
    if (typeof value !== "string" || value.length > 120 || /[<>\u0000-\u001f\u007f]/.test(value)) return null;
    var key = value.trim().replace(/\s+/g, " ").toLowerCase();
    if (!key || unknownBrands.has(key)) return "unknown";
    return brandAliases.get(key) || key;
  }
  function brand(row) {
    var model = row && row.result && row.result.camera && row.result.camera.model;
    var identified = brandKey(model && model.brand);
    if (identified && identified !== "unknown") return identified;
    return brandKey(row && row.listing && row.listing.brand) || "unknown";
  }
  function preferenceBrand(value) {
    if (typeof value !== "string" || !value.trim()) return null;
    return value.trim().toLowerCase() === "all" ? "all" : brandKey(value);
  }
  function price(value, name) {
    if (value == null || value === "") return {text:"", pence:null, error:null};
    if (typeof value !== "string" || value.length > 30)
      return {error:"Enter " + name + " in pounds, with up to 2 decimal places."};
    var text = value.trim();
    if (!text) return {text:"", pence:null, error:null};
    if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(text))
      return {error:"Enter " + name + " as a non-negative price in pounds, with up to 2 decimal places."};
    var parts = text.split("."), pence = Number(parts[0] || "0") * 100 + Number((parts[1] || "").padEnd(2, "0"));
    if (!Number.isSafeInteger(pence) || pence > MAX_PRICE_PENCE)
      return {error:"Enter " + name + " of £1,000,000 or less."};
    return {text:(pence / 100).toFixed(2), pence:pence, error:null};
  }
  // Corrupt or obsolete stored preferences cannot silently hide all listings.
  function normalize(value) {
    var state = defaults();
    if (!record(value)) return state;
    state.brand = preferenceBrand(own(value, "brand")) || "all";
    ["condition", "sort"].forEach(function (key) {
      var options = key === "condition" ? conditions : sorts;
      if (options.includes(own(value, key))) state[key] = value[key];
    });
    if (own(value, "foundWithin") === "all" || ages.has(own(value, "foundWithin"))) state.foundWithin = value.foundWithin;
    var minimum = price(own(value, "minPrice"), "a minimum price"), maximum = price(own(value, "maxPrice"), "a maximum price");
    state.minPrice = minimum.error ? "" : minimum.text;
    state.maxPrice = maximum.error ? "" : maximum.text;
    if (!minimum.error && !maximum.error && minimum.pence !== null && maximum.pence !== null && minimum.pence > maximum.pence)
      state.minPrice = state.maxPrice = "";
    return state;
  }
  // User edits use strict validation; forgiving normalization is for saved state.
  function validate(value) {
    if (!record(value)) return {value:null, error:"Choose valid listing filters."};
    var minimum = price(own(value, "minPrice"), "a minimum price"), maximum = price(own(value, "maxPrice"), "a maximum price");
    if (minimum.error || maximum.error) return {value:null, error:minimum.error || maximum.error};
    if (minimum.pence !== null && maximum.pence !== null && minimum.pence > maximum.pence)
      return {value:null, error:"Minimum price must be no higher than maximum price."};
    if (own(value, "brand") !== undefined && !preferenceBrand(value.brand)) return {value:null, error:"Choose a valid brand."};
    if (own(value, "condition") !== undefined && !conditions.includes(value.condition)) return {value:null, error:"Choose a valid reported condition."};
    if (own(value, "sort") !== undefined && !sorts.includes(value.sort)) return {value:null, error:"Choose a valid sort order."};
    if (own(value, "foundWithin") !== undefined && value.foundWithin !== "all" && !ages.has(value.foundWithin))
      return {value:null, error:"Choose a valid time since a listing was found."};
    return {value:normalize(value), error:null};
  }
  function askingPrice(row) {
    var listing = row && row.listing, amount = listing && listing.itemPricePence;
    return listing && (listing.currency == null || listing.currency === "GBP") &&
      Number.isSafeInteger(amount) && amount >= 0 && amount <= MAX_PRICE_PENCE ? amount : null;
  }
  function observed(row) {
    var value = row && row.observed_at;
    var at = typeof value === "string" && value.length <= 40 ? Date.parse(value) : NaN;
    return Number.isFinite(at) ? at : null;
  }
  function accepts(row, state, now) {
    if (!record(row) || !record(row.listing)) return false;
    if (state.brand !== "all" && brand(row) !== state.brand) return false;
    var amount = askingPrice(row), minimum = price(state.minPrice, "a minimum price").pence, maximum = price(state.maxPrice, "a maximum price").pence;
    if ((minimum !== null || maximum !== null) && amount === null) return false;
    if (minimum !== null && amount < minimum || maximum !== null && amount > maximum) return false;
    var condition = conditions.includes(row.listing.condition) && !["all", "unknown"].includes(row.listing.condition) ? row.listing.condition : "unknown";
    if (state.condition !== "all" && condition !== state.condition) return false;
    if (state.foundWithin !== "all") {
      var at = observed(row);
      if (at === null || !Number.isFinite(now) || at > now || now - at > ages.get(state.foundWithin)) return false;
    }
    return true;
  }
  function matches(row, state, now) {
    return accepts(row, normalize(state), now === undefined ? Date.now() : now);
  }
  function compareIds(left, right) {
    var a = typeof left.listing.id === "string" ? left.listing.id : "";
    var b = typeof right.listing.id === "string" ? right.listing.id : "";
    // Numeric IDs can exceed JavaScript's safe integer range.
    if (/^[1-9]\d{0,19}$/.test(a) && /^[1-9]\d{0,19}$/.test(b) && a.length !== b.length) return b.length - a.length;
    return a === b ? 0 : a < b ? 1 : -1;
  }
  function compareTime(left, right, oldest) {
    var a = observed(left), b = observed(right);
    if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
    return oldest ? a - b : b - a;
  }
  function apply(rows, state, now) {
    var chosen = normalize(state), clock = now === undefined ? Date.now() : now;
    return (Array.isArray(rows) ? rows : []).filter(function (row) { return accepts(row, chosen, clock); })
      .map(function (row, index) { return {row:row, index:index}; }).sort(function (left, right) {
        var result = 0, a, b;
        if (chosen.sort === "price-asc" || chosen.sort === "price-desc") {
          a = askingPrice(left.row); b = askingPrice(right.row);
          result = a === null || b === null ? a === b ? 0 : a === null ? 1 : -1 : chosen.sort === "price-asc" ? a - b : b - a;
        }
        return result || compareTime(left.row, right.row, chosen.sort === "oldest") || compareIds(left.row, right.row) || left.index - right.index;
      }).map(function (entry) { return entry.row; });
  }
  function brandLabel(key) {
    return brandLabels.get(key) || key.replace(/(^|[\s/-])\p{L}/gu, function (text) { return text.toUpperCase(); });
  }
  function brands(rows, current) {
    var keys = new Set();
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      var key = brand(row);
      if (key !== "unknown") keys.add(key);
    });
    var selected = preferenceBrand(current);
    if (selected && selected !== "all" && selected !== "unknown") keys.add(selected);
    var choices = Array.from(keys).map(function (key) { return {value:key, label:brandLabel(key)}; });
    choices.sort(function (a, b) { return a.label.localeCompare(b.label, "en-GB") || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0); });
    return [{value:"all", label:"All brands"}].concat(choices, [{value:"unknown", label:"Unknown brand"}]);
  }
  window.RT_MONITOR_FILTERS = Object.freeze({defaults:defaults, normalize:normalize, validate:validate,
    matches:matches, apply:apply, brand:brand, brands:brands});
})();
