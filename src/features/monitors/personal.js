/* Personal monitor setup and price research. The account service owns searches.
   The only additional local records are user-entered, expiring price references. */
(function (root) {
  "use strict";
  const pricing = root.RT_MONITOR_PRICING;
  const templates = {
    camera:   ["Cameras","Canon EOS 700D","Canon 700D, EOS 700D","700D",200],
    computer: ["Computers","MacBook Air","MacBook Air","MacBook Air",500],
    phone:    ["Phones","iPhone 15","iPhone 15","iPhone 15",300],
    gaming:   ["Gaming","Nintendo Switch OLED","Switch OLED","Switch OLED",150],
    audio:    ["Audio","Sony WH-1000XM5","WH-1000XM5","WH-1000XM5, WH1000XM5",150],
    fashion:  ["Clothing & shoes","Nike Air Max 90","Air Max 90","Air Max 90",60],
    custom:   ["Custom search","","","",null]
  };
  const excludes = "spares, repairs, faulty, broken, untested, parts only, not working, wanted, reserved";
  const typeOf = recipe => Object.hasOwn(templates,recipe.productType) ? recipe.productType :
    recipe.kind === "canon" || recipe.cameraMode ? "camera" : "custom";
  const label = recipe => templates[typeOf(recipe)][0];
  const conditions = [["new","New"],["very_good","Very good"],["good","Good"],["satisfactory","Satisfactory"]];
  const pounds = value => (value < 0 ? "−" : "") + "£" + (Math.abs(value)/100).toFixed(value%100 ? 2 : 0);
  function choices(esc) {
    return '<div class="monitor-starters" hidden><h2>What are you looking for?</h2>' +
      '<p>Start with an example or make your own search. You can change every rule before saving.</p><div>' +
      Object.entries(templates).map(([id,t]) => '<button type="button" data-action="start-type" data-type="'+id+'"><strong>'+
        esc(t[0])+'</strong><span>'+esc(t[1] || "Keywords or a Vinted link")+'</span></button>').join("") + '</div></div>';
  }

  function setup(form, recipe, existing, initialType, capability, esc) {
    const fields = form.elements;
    const heading = form.querySelector(".monitor-section-title");
    const lockedType = recipe.kind === "canon" || !!recipe.cameraMode;
    const group = document.createElement("div");
    group.className = "monitor-product";
    group.innerHTML = '<label>Monitor type<select name="productType">' +
      Object.entries(templates).map(([id,t]) => '<option value="'+id+'">'+esc(t[0])+'</option>').join("") +
      '</select></label><p class="monitor-type-info"></p>';
    heading.after(group);
    fields.productType.disabled = lockedType || !capability;
    fields.productType.value = typeOf(recipe);
    if (!capability) group.hidden = true;
    const rules = document.createElement("div");
    rules.className = "monitor-buy-rules";
    rules.innerHTML = '<label>Target profit (£)<input name="goal" type="number" inputmode="decimal" min="0" max="1000000" step="0.01" required value="'+
      (recipe.minProfitPence ?? 5000)/100+'"></label><label>Condition<select name="quality"><option value="">Any condition</option>'+
      '<option value="good_up">Good or better</option><option value="very_good_up">Very good or better</option>'+
      conditions.map(([id,t]) => '<option value="'+id+'">'+t+' only</option>').join("")+
      '<option value="keep" hidden>Keep saved conditions</option></select></label>';
    form.querySelector(".monitor-price-fields").after(rules);
    const quality = {good_up:["new","very_good","good"], very_good_up:["new","very_good"], "":[]};
    conditions.forEach(([k])=>{quality[k]=[k];});
    const desired = [...(recipe.conditions || [])].sort().join();
    fields.quality.value = Object.keys(quality).find(k => [...quality[k]].sort().join() === desired) ?? "keep";
    fields.quality.disabled = !!recipe.benchmark;
    const learn = document.createElement("label");
    learn.className = "monitor-check";
    learn.innerHTML = '<input name="learn" type="checkbox">Use my recent eBay sales for price suggestions';
    fields.notifications.closest("label").after(learn);
    fields.learn.checked = recipe.learnFromSales !== false;
    learn.hidden = !capability;

    const advanced = document.createElement("details");
    advanced.className = "monitor-advanced";
    advanced.innerHTML = '<summary>Exclusions, warnings and price bands</summary>';
    const priceMode = fields.sourcePriceMode.closest("label");
    priceMode.before(advanced);
    const last = fields.enabled.closest("label");
    while (advanced.nextElementSibling && advanced.nextElementSibling !== last) advanced.append(advanced.nextElementSibling);
    advanced.open = !capability || lockedType || !!existing;
    const tip = form.querySelector(".monitor-type-info");
    const fill = (type, replace) => {
      const t = templates[type];
      if (!t) return;
      fields.productType.value = type;
      if (replace) {
        fields.name.value = t[1]; fields.terms.value = t[2]; fields.models.value = t[3];
        fields.max.value = t[4] ?? ""; fields.min.value = "0";
        fields.titleRejectTerms.value = type === "custom" ? "" : excludes;
        fields.warnings.value = type === "custom" ? "" : "missing, damaged, scratched, no charger";
      }
      tip.textContent = lockedType ? "This saved search uses the camera rules." :
        type === "custom" ? "Use keywords or a saved Vinted UK search." : "Searches titles and skips common accessories.";
    };
    let untouched = !existing;
    form.addEventListener("input", event => {
      if (event.target !== fields.productType && ["name","terms","models","min","max","titleRejectTerms","warnings","searchUrl"].includes(event.target.name)) untouched = false;
    });
    fields.productType.onchange = () => fill(fields.productType.value, untouched && fields.sourceMode.value === "keywords");
    fields.sourceMode.addEventListener("change",()=>{
      if (fields.sourceMode.value === "url") advanced.open = true;
    });
    fill(initialType || fields.productType.value,!!initialType && !existing);
    if (capability && !lockedType) {
      form.classList.add("monitor-guided");
      fields.min.closest("label").firstChild.textContent = "Minimum (£)";
      fields.max.closest("label").firstChild.textContent = "Maximum (£)";
      fields.max.placeholder = "No limit";
      fields.terms.closest("label").firstChild.textContent = "Search terms (up to 3, comma separated)";
      fields.quality.options[0].textContent = "Any";
      const options = document.createElement("details");
      options.className = "monitor-advanced monitor-specific";
      options.innerHTML = '<summary>Name and matching phrases</summary>';
      advanced.before(options);
      options.append(fields.name.closest("label"),fields.models.closest("label"),form.querySelector(".monitor-model-help"));
      const source = fields.sourceMode.closest("label");
      group.appendChild(source);
      if (existing) options.open = true;
      form.addEventListener("invalid",event=>{
        const box = event.target.closest("details");
        if (box) box.open=true;
      },true);
      // A renamed search or a deliberately narrower phrase is an owner choice.
      // Only follow term edits while those fields still use the default values.
      const template = templates[fields.productType.value];
      const sameExample = fields.terms.value === template[2];
      let autoName = !existing || fields.name.value === fields.terms.value.split(",")[0].trim() ||
        (sameExample && fields.name.value === template[1]);
      let autoModels = !existing || fields.models.value === fields.terms.value ||
        (sameExample && fields.models.value === template[3]);
      fields.name.oninput = ()=>{ autoName=false; };
      fields.models.oninput = ()=>{ autoModels=false; };
      fields.terms.addEventListener("input",()=>{
        if (autoName) fields.name.value = fields.terms.value.split(",")[0].trim().slice(0,80);
        if (autoModels) fields.models.value = "";
      });
      let keywordDefaults;
      fields.sourceMode.addEventListener("change",()=>{
        if (fields.sourceMode.value === "url") {
          options.open=true;
          keywordDefaults = {name:fields.name.value, models:fields.models.value};
          if (autoModels) fields.models.value = "";
          if (autoName) fields.name.value = "";
        } else if (keywordDefaults) {
          if (autoModels) fields.models.value = keywordDefaults.models;
          if (autoName) fields.name.value = keywordDefaults.name;
        }
      });
      if (fields.sourceMode.value === "url") options.open=true;
    }
    if (!existing && capability) {
      fields.enabled.checked = !fields.enabled.disabled;
      fields.max.value = initialType ? fields.max.value : "";
    }
    return function readProduct(next) {
      // Do not convert a pre-existing keyword search just by opening it.
      if (capability && !lockedType && (!existing || recipe.productType || fields.productType.value !== "custom"))
        next.productType = fields.productType.value;
      if (capability && !fields.learn.checked) next.learnFromSales = false;
      else if (capability) delete next.learnFromSales;
      next.conditions = fields.quality.value === "keep" ? recipe.conditions : quality[fields.quality.value];
      next.minProfitPence = Math.round(Number(fields.goal.value) * 100);
      if (next.maxPricePence != null && next.maxPricePence < next.minPricePence)
        throw new Error("The maximum price must be at least the minimum.");
      if (next.searchTerms.length > 3) throw new Error("Use up to three search terms.");
    };
  }

  function research({ctx,esc,openDialog,storageKey,redraw}) {
    const keys = new WeakMap();
    let notes = [], sales = new Map();
    const read = () => {
      try {
        const data = JSON.parse(localStorage.getItem(storageKey) || "[]");
        return Array.isArray(data) ? data.slice(0,100).filter(n => pricing.validNote(n,Date.now())) : [];
      } catch (_) { return []; }
    };
    const write = next => {
      if (next.length > 100) throw new Error("Remove an older sale before adding another.");
      try { localStorage.setItem(storageKey, JSON.stringify(next)); }
      catch (_) { throw new Error("This device could not save that price. Check browser storage."); }
      notes = next;
      redraw();
    };
    async function prepare(rows, monitor, current) {
      if (!monitor) return;
      const now = Date.now();
      let snapshot = new Map();
      if (monitor.recipe.learnFromSales !== false) {
        try { snapshot = ctx.recentSales?.(now) || snapshot; }
        catch (_) { /* Keep the listings usable if the inventory is unavailable. */ }
      }
      const refs = read();
      await Promise.all(rows.map(async row => {
        const item = row.listing;
        const key = await pricing.fingerprint(pricing.identity(item.title),item.condition).catch(()=>"");
        if (current()) keys.set(row,key);
      }));
      if (current()) { notes = refs; sales = snapshot; }
    }
    function quote(row, monitor, scenario) {
      return pricing.assess(row,{own:monitor.recipe.learnFromSales === false ? new Map() : sales,
        notes, key:keys.get(row), feeFree:scenario === "feeFree", goal:monitor.recipe.minProfitPence ?? 5000});
    }
    function panel(row, monitor, q) {
      const id = esc(row.listing.id);
      const count = q.sample.length, own = q.sample.filter(s=>s.source==="own").length;
      const sources = count + (count===1 ? " sale" : " sales") + " in 90 days" + (own ? " · "+own+" of yours" : "");
      const researchLink = '<a href="'+esc(q.url)+'" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Check eBay sold listings ↗</a>';
      const title = q.price ? '<div class="monitor-sale-line"><span>Suggested eBay price</span><strong>'+pounds(q.price)+'</strong></div>'+
        '<p class="monitor-price-target" data-met="'+q.target+'">Est. profit '+pounds(q.profit)+' · '+q.margin+'% margin · '+(q.target?"Meets":"Below")+' '+pounds(q.goal)+' target</p>' : '';
      const summary = q.price ? sources : count ? sources+" · More evidence needed" : "Check resale value";
      const offer = !q.price ? "" : q.maxOffer > 0 ?
        '<p>Pay up to <strong>'+pounds(q.maxOffer)+'</strong> for '+pounds(q.goal)+' estimated profit at this sale price.</p>' :
        '<p>This sale price cannot cover your target and estimated costs.</p>';
      const rows = q.sample.slice(0,12).map(s => '<li><span>' + (s.source === "own" ? "Your eBay sale" :
        '<a target="_blank" rel="noopener noreferrer" href="https://www.ebay.co.uk/itm/'+esc(s.id)+'">'+(s.source === "guide" ? "eBay reference" : "Added by you")+' ↗</a>') +
        ' · '+esc(s.day)+'</span><strong>'+pounds(s.pence)+'</strong></li>').join("");
      return '<section class="monitor-research" aria-label="eBay price research">'+title+'<details class="monitor-sale-evidence"><summary>'+esc(summary)+'</summary>'+
        '<p>'+esc(q.reason)+(q.excluded ? " Excluded "+q.excluded+" outlying prices." : "")+'</p>'+offer+
        (q.price ? '<p>Assumes a working item. Allows 5% + £0.70 buyer protection, £4 inbound and £5 outbound delivery, £1 packaging, £10 reserve and '+pounds(q.fees)+' selling costs. Check fees and postage before buying.</p>' : "")+
        (rows ? '<ul>'+rows+'</ul>' : "")+
        '<p>Uses dated references'+(monitor.recipe.learnFromSales === false ? "" : " and matching eBay sales in your workspace")+'. Check eBay for newer sales.</p>'+
        (q.canRecord ? '<button type="button" class="btn btn-secondary" data-action="record-price" data-listing="'+id+'">Manage sold prices</button>' : "")+
        '</details>'+researchLink+'</section>';
    }
    function manage(row, monitor, scenario) {
      const q = quote(row,monitor,scenario), key = keys.get(row);
      if (!q.canRecord || !key) return;
      const dialog = openDialog('<form class="monitor-editor"><div class="monitor-section-title"><h2>Sold prices</h2><button type="button" class="btn btn-secondary" data-close>Close</button></div>'+
        '<strong>'+esc(row.listing.title)+'</strong><p>Use the final eBay UK item price for the same model, specification and condition. Exclude postage and buyer protection. Skip undisclosed offers.</p>'+
        '<label>eBay UK item link or number<input name="reference" maxlength="2048" required autocomplete="off"></label>'+
        '<div class="monitor-price-fields"><label>Sold for (£)<input name="amount" type="number" step="0.01" min="0.01" max="1000000" required inputmode="decimal"></label>'+
        '<label>Sold on<input name="sold" type="date" required max="'+new Date().toISOString().slice(0,10)+'"></label></div>'+
        '<p>Saved on this device for this account. Only the last 90 days count.</p><p class="monitor-form-error" role="alert"></p>'+
        '<button type="submit" class="btn btn-primary">Add sold price</button><div class="monitor-notes"></div></form>');
      const form = dialog.querySelector("form"), error = form.querySelector('[role="alert"]');
      const draw = () => {
        form.querySelector(".monitor-notes").innerHTML = notes.filter(n=>n.key===key).map(n=>
          '<div class="monitor-sale-line"><span>'+esc(n.day)+' · '+pounds(n.pence)+'</span><button class="btn btn-secondary" type="button" data-remove="'+n.id+'">Remove</button></div>').join("");
      };
      draw();
      form.onclick = e => {
        const id = e.target.dataset.remove;
        if (!id) return;
        try { write(read().filter(n=>n.id!==id || n.key!==key)); draw(); error.textContent=""; }
        catch (err) { error.textContent=err.message; }
      };
      form.onsubmit = event => {
        event.preventDefault();
        try {
          const id = pricing.ebayId(form.elements.reference.value);
          const note = {id,day:form.elements.sold.value,pence:Math.round(Number(form.elements.amount.value)*100),key};
          if (!id) throw new Error("Use a valid eBay UK item link or number.");
          if (!pricing.validNote(note,Date.now())) throw new Error("Use an actual price and a sale in the last 90 days.");
          const previous = read();
          if (previous.some(n=>n.id===id) || q.sample.some(s=>s.source==="guide" && s.id===id))
            throw new Error("This eBay sale is already recorded.");
          write([note,...previous]); form.reset(); draw(); error.textContent="";
        } catch (err) { error.textContent=err.message; }
      };
    }
    return {prepare, quote, panel, manage};
  }
  root.RT_MONITOR_PERSONAL = Object.freeze({templates,typeOf,label,choices,setup,research});
})(globalThis);
