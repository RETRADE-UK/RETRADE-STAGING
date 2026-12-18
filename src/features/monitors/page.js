/* Native monitor page. Everything received from the service is untrusted text. */
(function () {
  "use strict";
  var dispose = null;
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      }[c];
    });
  };
  var money = function (p) {
    return Number.isSafeInteger(p)
      ? "£" + (p / 100).toFixed(2)
      : "Price unknown";
  };
  var time = function (s) {
    return s ? new Date(s).toLocaleString("en-GB") : "Not yet";
  };
  function safeSearchLink(value) {
    try {
      var url = new URL(value);
      return url.protocol === "https:" && ["www.vinted.co.uk", "vinted.co.uk"].includes(url.hostname) &&
        !url.username && !url.password && !url.port && !url.hash && /^\/catalog\/?$/.test(url.pathname) ? url.href : null;
    } catch (_) { return null; }
  }
  // Export only the recipe contract, never account, delivery or observed-listing data.
  function portableRecipe(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("A monitor is missing its saved rules.");
    var next = {}, arrays = ["models", "customModels", "searchTerms", "conditions", "rejectTerms", "titleRejectTerms", "warningTerms", "notifyLevels"];
    arrays.forEach(function (key) {
      if (value[key] === undefined) return;
      if (!Array.isArray(value[key]) || value[key].length > 100 || value[key].some(function (v) { return typeof v !== "string" || !v.trim() || v.length > 200; }))
        throw new Error("The file contains invalid " + key + " rules.");
      next[key] = value[key].slice();
    });
    ["minPricePence", "maxPricePence", "minProfitPence", "kitAllowancePence"].forEach(function (key) {
      if (value[key] === undefined) return;
      if (key === "maxPricePence" && value[key] === null) { next[key] = null; return; }
      if (!Number.isSafeInteger(value[key]) || value[key] < 0 || value[key] > 100000000) throw new Error("The file contains an invalid price rule.");
      next[key] = value[key];
    });
    ["benchmark", "setupRequired", "learnFromSales"].forEach(function (key) {
      if (value[key] === undefined) return;
      if (typeof value[key] !== "boolean") throw new Error("The file contains an invalid monitor setting.");
      next[key] = value[key];
    });
    var choices = {productType:Object.keys(window.RT_MONITOR_PERSONAL.templates), kind:["canon", "custom"], cameraMode:["models", "review"], sourcePriceMode:["shared", "isolated"], bundleMode:["any", "require", "exclude"], zeroReviews:["risky", "hide", "allow"]};
    Object.keys(choices).forEach(function (key) {
      if (value[key] === undefined) return;
      if (!choices[key].includes(value[key])) throw new Error("The file contains an unknown " + key + " rule.");
      next[key] = value[key];
    });
    var limits = {minReviews:1000000, minRating:5, minRoiPercent:100000};
    Object.keys(limits).forEach(function (key) {
      if (value[key] === undefined) return;
      if (!Number.isFinite(value[key]) || value[key] < 0 || value[key] > limits[key] || (key === "minReviews" && !Number.isSafeInteger(value[key])))
        throw new Error("The file contains an invalid review or return rule.");
      next[key] = value[key];
    });
    if (value.version !== undefined && value.version !== 1) throw new Error("This recipe version is not supported.");
    next.version = 1;
    if (value.searchUrl !== undefined) {
      if (typeof value.searchUrl !== "string" || value.searchUrl.length > 4096 || !safeSearchLink(value.searchUrl)) throw new Error("A monitor has an invalid Vinted UK search URL.");
      next.searchUrl = value.searchUrl;
    }
    if (value.modelMaxPricePence !== undefined) {
      var caps = value.modelMaxPricePence;
      if (!caps || typeof caps !== "object" || Array.isArray(caps) || Object.keys(caps).length > 100) throw new Error("The file contains invalid model price limits.");
      next.modelMaxPricePence = Object.fromEntries(Object.keys(caps).map(function (key) {
        if (!next.models || !next.models.includes(key) || !Number.isSafeInteger(caps[key]) || caps[key] < 0 || caps[key] > 100000000) throw new Error("A model price limit is invalid.");
        return [key, caps[key]];
      }));
    }
    if (!Array.isArray(next.models) || !Array.isArray(next.customModels) || !Array.isArray(next.searchTerms) || next.minPricePence === undefined || next.maxPricePence === undefined)
      throw new Error("A monitor is missing its original model, search or price rules. Use a complete monitor settings file.");
    if (next.maxPricePence !== null && next.maxPricePence < next.minPricePence) throw new Error("A monitor has an invalid price range.");
    if (next.searchUrl ? next.searchTerms.length : (!next.searchTerms.length || next.searchTerms.length > 3)) throw new Error("A monitor must have a saved Vinted URL or one to three search terms.");
    return next;
  }
  function portableMonitors(value) {
    if (value && value.format !== undefined && (value.format !== "retrade-monitor-settings" || value.version !== 1)) throw new Error("This monitor settings format is not supported.");
    var rows = Array.isArray(value) ? value : value && (value.monitors || (value.data && value.data.monitors));
    if (!Array.isArray(rows) || !rows.length || rows.length > 30) throw new Error("Choose a settings file containing 1 to 30 monitors.");
    return rows.map(function (row) {
      if (!row || typeof row.name !== "string" || !row.name.trim() || row.name.length > 80 || (row.archived !== undefined && typeof row.archived !== "boolean")) throw new Error("A monitor has an invalid name or archive setting.");
      return {name:row.name, recipe:portableRecipe(row.recipe), archived:row.archived === true};
    });
  }
  function mount(ctx) {
    if (dispose) dispose();
    var viewFilter = window.RT_MONITOR_FILTERS;
    var viewStorageKey = "retrade:monitor-view-filters:v1:" + (window.RT_ASSETS && window.RT_ASSETS.environment || "staging") + ":" + ctx.userId;
    var personal = window.RT_MONITOR_PERSONAL, ownerViewKey = viewStorageKey;
    var viewFilters = viewFilter.defaults();
    try { viewFilters = viewFilter.normalize(JSON.parse(localStorage.getItem(viewStorageKey))); } catch (_) { /* Browsing works without device storage. */ }
    var resaleStorageKey = "retrade:monitor-resale-scenario:v1:" + (window.RT_ASSETS && window.RT_ASSETS.environment || "staging") + ":" + ctx.userId;
    var resaleScenario = "standard";
    try { if (localStorage.getItem(resaleStorageKey) === "feeFree") resaleScenario = "feeFree"; } catch (_) { /* Estimates work without device storage. */ }
    // A per-device preference only; it never changes monitoring cadence or server storage.
    var batchStorageKey = "retrade:monitor-batch-size:v1:" + (window.RT_ASSETS && window.RT_ASSETS.environment || "staging") + ":" + ctx.userId;
    var batchSize = 20;
    try {
      var storedBatchSize = Number(localStorage.getItem(batchStorageKey));
      if ([20, 40, 60].includes(storedBatchSize)) batchSize = storedBatchSize;
    } catch (_) { /* A missing storage permission must not block browsing. */ }
    var root = ctx.root,
      api = RT_MONITOR_CLOUD.create(ctx.client, ctx.userId),
      alive = true,
      data = null,
      selected = null,
      feedToken = 0,
      refreshToken = 0,
      refreshRequests = 0,
      historyRequests = 0,
      actionSerial = 0,
      lastControls = null,
      comparison = null,
      lastFeed = null,
      preview = false,
      historyRows = [], historyCursor = null, historyExpanded = false, historyFilter = "all", historyQuery = "", historyToken = 0,
      visibleLimit = batchSize,
      newFindsAvailable = false, historyHeadRows = [],
      feedModeApplied = null,
      sharedAlertSerial = 0, sharedDeviceSerial = 0, sharedAlertsBusy = false,
      sharedDevice = {checked:false, subscription:false, status:null, error:""},
      sharedPrepared = {registration:null, subscription:null, key:null}, sharedPublicKey = null,
      personalDeviceSerial = 0, personalPushSerial = 0, personalPushBusy = false,
      personalDevice = {checked:false, registration:null, subscription:null, key:null, registered:false, error:""},
      sharedAlertNotice = "",
      sampleObservedAt = null, sessionBusy = false, sessionSerial = 0, sessionRetryAt = null,
      timer = null, connectionTimer = null,
      dialog = null, dialogSerial = 0, settingsReadSerial = 0;
    var research = personal.research({ctx:ctx, esc:esc, openDialog:openDialog, storageKey:ownerViewKey + ":prices",
      redraw:function() { lastFeed = null; renderHistory(); }});
    root.innerHTML =
      '<div class="monitor-page"><header class="monitor-header"><div><span class="monitor-eyebrow">VINTED UK · STAGING</span><h1>Monitors</h1><p>Save a search and track new Vinted UK listings.</p></div><button class="btn btn-primary" data-action="new">+ New monitor</button></header><div class="monitor-message" role="status" aria-live="polite"></div><section class="monitor-health skeleton" aria-label="Loading source status"><p>Checking source connection…</p></section><div class="monitor-layout"><aside><div class="monitor-section-title"><h2>Your monitors</h2><button class="btn btn-secondary" data-action="refresh">Refresh</button></div><div class="monitor-list"><div class="monitor-card skeleton" style="height:160px"></div><div class="monitor-card skeleton" style="height:120px"></div></div><section class="monitor-card monitor-phone"><h2>Alerts on this phone</h2><p>Receive new matches even when RETRADE is closed. Alerts are separate from buying recommendations.</p><p class="monitor-push-help">On iPhone: Safari → Share → Add to Home Screen. Open that shortcut, then enable notifications.</p><div class="monitor-actions"><button class="btn btn-secondary" data-action="push">Enable notifications</button><button class="btn btn-secondary" data-action="test">Send test</button><button class="btn btn-secondary" data-action="unpush">Disable this device</button></div><p class="monitor-device-state"></p></section></aside><section class="monitor-results"><div class="monitor-section-title"><h2>Listing feed</h2><button class="btn btn-secondary" data-action="preview">Preview example cards</button></div><p class="monitor-feed-note"></p><div class="monitor-feed" aria-live="polite"></div><section class="monitor-card monitor-comparison"><div class="monitor-section-title"><h2>Compare with Discord</h2><button class="btn btn-secondary" data-action="export" disabled>Export sample CSV</button></div><p>Record the Vinted link and the actual Discord message time. This does not read your Discord account.</p><form class="monitor-compare-form"><label>Vinted listing link or ID<input name="listingId" required maxlength="2048" placeholder="https://www.vinted.co.uk/items/…"></label><label>Discord message time (your local time)<input name="observedAt" type="datetime-local" step="1" required></label><button class="btn btn-secondary" type="submit">Record observation</button></form><div class="monitor-stats"></div><div class="monitor-comparison-rows"></div></section></section></div></div>';
    var $ = function (s) {
      return root.querySelector(s);
    };
    $('[data-action="new"]').disabled = true;
    // Finds lead in DOM and visual order at every width.
    var nav = document.createElement("div");
    nav.className = "monitor-navigation"; nav.setAttribute("role", "navigation"); nav.setAttribute("aria-label", "Monitor workspace");
    nav.innerHTML = '<button class="btn btn-secondary is-active" data-action="section" data-section="finds" aria-current="page">Finds</button><button class="btn btn-secondary" data-action="section" data-section="manage">Monitors</button><button class="btn btn-secondary" data-action="section" data-section="settings">Settings</button>';
    nav.appendChild($('[data-action="refresh"]')); $(".monitor-layout").before(nav);
    var manage = $(".monitor-layout aside"), finds = $(".monitor-results"), alerts = $(".monitor-phone");
    manage.dataset.panel = "manage"; finds.dataset.panel = "finds"; alerts.dataset.panel = "alerts";
    var settingsFiles = document.createElement("section");
    settingsFiles.className = "monitor-settings-files";
    settingsFiles.setAttribute("aria-label", "Monitor settings files");
    settingsFiles.innerHTML = '<p>Keep a copy of your searches and rules, or restore saved monitor settings.</p><div class="monitor-actions"><button class="btn btn-secondary" data-action="export-settings">Export settings</button><button class="btn btn-secondary" data-action="import-settings">Import settings</button><button class="btn btn-secondary" data-action="camera-presets">Camera starter set</button></div><input type="file" accept="application/json,.json" aria-label="Monitor settings file" hidden>';
    manage.querySelector('.monitor-list').before(settingsFiles);
    $(".monitor-layout").appendChild(alerts); $(".monitor-layout").prepend(finds);
    manage.hidden = true; alerts.hidden = true;
    var connection = document.createElement("section");
    connection.className = "monitor-connection"; connection.dataset.panel = "settings"; connection.hidden = true;
    connection.innerHTML = '<header class="monitor-settings-heading"><h2>Monitor settings</h2><p>Connect Vinted and choose where your alerts arrive.</p></header><p class="monitor-connection-availability" role="status"></p><div class="monitor-settings-grid"></div>';
    var settingsGrid = connection.querySelector('.monitor-settings-grid');

    var persistent = document.createElement("section");
    persistent.className = "monitor-card monitor-persistent";
    persistent.hidden = true;
    persistent.innerHTML = '<div class="monitor-section-title"><h2>Vinted catalogue</h2><span class="monitor-connection-badge">Not checked</span></div><p>United Kingdom · Public listings · No Vinted token required</p><ol class="monitor-setup-steps" aria-label="Monitor setup progress"><li data-step="search"><span>1</span>Check access</li><li data-step="alerts"><span>2</span>Choose monitors</li><li data-step="running"><span>3</span>Start trial</li></ol><div class="monitor-connection-status" role="status"><strong class="monitor-persistent-state"></strong><p class="monitor-connection-next"></p></div><div class="monitor-actions monitor-connection-actions"><button class="btn btn-primary" type="button" data-connection="test" aria-describedby="monitor-connection-wait">Check catalogue access</button><button class="btn btn-primary" type="button" data-connection="automatic">Start 12-hour trial</button></div><p id="monitor-connection-wait" class="monitor-connection-wait" hidden></p><p class="monitor-persistent-result" role="status" aria-live="polite"></p><details class="monitor-search-check"><summary>Check an individual search</summary><p>Check one saved search. Matching samples appear in Finds without sending alerts.</p><form class="monitor-session-form" autocomplete="off"><label>Monitor<select name="monitor" aria-label="Monitor to check"></select></label><label>Saved search<select name="searchText" aria-label="Saved search to check"></select></label></form><button class="btn btn-secondary" type="button" data-connection="sample">Check saved search</button><p class="monitor-session-result" role="status" aria-live="polite"></p><button class="btn btn-secondary" data-action="session-finds" hidden>View sample finds</button></details>';
    settingsGrid.appendChild(persistent);
    var disconnectOptions = document.createElement('details');
    disconnectOptions.className = 'monitor-disconnect';
    disconnectOptions.innerHTML = '<summary>Reset catalogue connection</summary><p>This stops monitoring and deletes the saved session and any old Vinted credentials. Your monitors and finds remain.</p><button class="btn btn-destructive" type="button" data-connection="disconnect">Reset connection</button>';
    persistent.appendChild(disconnectOptions);
    delete alerts.dataset.panel; alerts.hidden = false;
    settingsGrid.appendChild(alerts);
    var connectionBusy = false, connectionOperation = null;
    async function runConnection(op) {
      if (connectionBusy || sessionBusy || !data || data.anonymous || !data.capabilities.publicCatalogue) return;
      ++refreshToken; // Ignore a status request started before this write.
      connectionBusy = true; connectionOperation = op; connectionControls();
      persistent.querySelector('.monitor-persistent-result').textContent = op === 'connectionDisconnect' ? 'Resetting catalogue access…' : 'Checking public catalogue access…';
      var payload = {id:selected};
      try {
        var result = await api.request(op, payload);
        if (!alive) return;
        data.connection = result.connection;
        sessionRetryAt = result.retryAt || null;
        persistent.querySelector('.monitor-persistent-result').textContent = result.message;
        await refresh();
      } catch(e) {
        if (alive) {
          sessionRetryAt = e.retryAt || sessionRetryAt;
          persistent.querySelector('.monitor-persistent-result').textContent = e.message;
        }
      } finally {
        connectionBusy = false; connectionOperation = null;
        if (alive) connectionControls();
      }
    }
    connection.querySelector('[data-connection="sample"]').onclick = async function() {
      if (!data || isDemoFeed() || sessionBusy || connectionBusy || !current()) return;
      ++refreshToken;
      var serial = ++sessionSerial; sessionBusy = true; connectionControls();
      persistent.querySelector('.monitor-persistent-result').textContent = 'Checking the selected search…';
      try {
        var sampleRequest = {id:selected};
        if (!current().recipe.searchUrl) sampleRequest.searchText = $('.monitor-session-form').elements.searchText.value;
        var result = await api.request('catalogueSample', sampleRequest);
        if (!alive || serial !== sessionSerial) return;
        sessionRetryAt = result.retryAt;
        if (result.connection) data.connection = result.connection;
        persistent.querySelector('.monitor-persistent-result').textContent = result.message + (result.status === 'sample_received' ? ' ' + result.saved + ' new sample finds saved.' : '');
        $('[data-action="session-finds"]').hidden = result.status !== 'sample_received';
        if (result.status === 'sample_received') await loadHistory(false);
      } catch(e) {if(alive && serial === sessionSerial) {sessionRetryAt=e.retryAt || null;persistent.querySelector('.monitor-persistent-result').textContent = e.message;}}
      finally {sessionBusy = false;if(alive) connectionControls();}
    };
    persistent.querySelector('[data-connection="automatic"]').onclick = async function() {
      if(!data || isDemoFeed() || connectionBusy || sessionBusy) return;
      ++refreshToken;
      connectionBusy=true;connectionOperation='automatic';connectionControls();
      try {
        var result=await api.request('connectionAutomatic',{enabled:!data.connection.automatic});
        if(!alive)return;
        data.connection=result.connection;message(result.message);await refresh();
      }catch(e){message(e.message,true);}
      finally{connectionBusy=false;connectionOperation=null;if(alive)connectionControls();}
    };
    persistent.querySelector('[data-connection="test"]').onclick = function() {void runConnection('catalogueTest');};
    persistent.querySelector('[data-connection="disconnect"]').onclick = function() {void runConnection('connectionDisconnect');};
    $(".monitor-layout").appendChild(connection);
    alerts.querySelector("h2").textContent = "Alerts on this device";
    alerts.querySelector("h2").nextElementSibling.textContent = "Receive new confirmed matches even when RETRADE is closed. Tap an item alert to open that listing on Vinted.";
    $(".monitor-eyebrow").textContent = "VINTED UK · STAGING";
    var device = document.createElement("p"); device.className = "monitor-device-status"; device.setAttribute("role","status"); alerts.querySelector(".monitor-actions").before(device);
    var installText = "On iPhone or iPad: open RETRADE in Safari → Share → Add to Home Screen. Turn on Open as Web App if shown, tap Add, then launch RETRADE from its Home Screen icon and enable alerts here.";
    var personalInstall = alerts.querySelector('.monitor-push-help');
    personalInstall.classList.add('monitor-install-help'); personalInstall.textContent = installText; personalInstall.hidden = true;
    $('[data-action="push"]').disabled = true;
    $('[data-action="test"]').disabled = true;
    $('[data-action="unpush"]').disabled = true;
    $('[data-action="unpush"]').textContent = 'Disable personal alerts';
    var personalRetry = document.createElement('button'); personalRetry.className = 'btn btn-secondary';
    personalRetry.dataset.action = 'push-prepare'; personalRetry.textContent = 'Try notification setup again'; personalRetry.hidden = true;
    alerts.querySelector('.monitor-actions').appendChild(personalRetry);
    var testAll=document.createElement("button");testAll.className="btn btn-secondary";testAll.dataset.action="test-all";testAll.textContent="Test all devices";alerts.querySelector('.monitor-actions').appendChild(testAll);
    var localTest=document.createElement("button");localTest.className="btn btn-secondary";localTest.dataset.action="test-local";localTest.textContent="Test this screen";alerts.querySelector('.monitor-actions').appendChild(localTest);
    var delivery=document.createElement("div");delivery.className="monitor-delivery";alerts.appendChild(delivery);
    var help=document.createElement("p");help.className="monitor-meta";help.textContent="If a device acknowledges the notification but no banner appears, check Notification Centre, Focus / Do Not Disturb, and notification permissions for RETRADE or your browser.";alerts.appendChild(help);
    var notificationChecks = document.createElement("details");
    notificationChecks.className = "monitor-notification-checks";
    notificationChecks.innerHTML = "<summary>Notification tests &amp; troubleshooting</summary>";
    ['test', 'test-all', 'test-local', 'unpush'].forEach(function(action) {
      notificationChecks.appendChild(alerts.querySelector('[data-action="' + action + '"]'));
    });
    notificationChecks.appendChild(delivery); notificationChecks.appendChild(help);
    alerts.appendChild(notificationChecks);
    var choices = document.createElement("div"); choices.className = "monitor-alert-list"; alerts.appendChild(choices);
    var toolbar = document.createElement("div"); toolbar.className = "monitor-feed-toolbar";
    toolbar.innerHTML = '<label>Monitor<select class="monitor-picker" aria-label="Choose monitor"></select></label><form class="monitor-search-form"><label>Search history<input name="query" type="search" maxlength="100" placeholder="Model, title or listing ID"></label><button class="btn btn-secondary" type="submit">Search</button></form><div class="monitor-filters" role="group" aria-label="Filter found items"><button class="btn btn-secondary is-active" data-action="filter" data-filter="all" aria-pressed="true">All matches</button><button class="btn btn-secondary" data-action="filter" data-filter="new" aria-pressed="false">Unread</button><button class="btn btn-secondary" data-action="filter" data-filter="saved" aria-pressed="false">Saved</button></div>';
    var quickFilters = document.createElement("div"); quickFilters.className = "monitor-quick-filters";
    quickFilters.innerHTML = '<label>Brand<select class="monitor-brand-picker" aria-label="Brand"></select></label><div class="monitor-price-filter"><span id="monitor-price-label">Asking price</span><div class="monitor-price-presets" role="group" aria-labelledby="monitor-price-label"><button type="button" class="btn btn-secondary" data-action="price-filter" data-price="all">Any price</button><button type="button" class="btn btn-secondary" data-action="price-filter" data-price="under100">Up to £100</button><button type="button" class="btn btn-secondary" data-action="price-filter" data-price="100to200">£100.01–£200</button><button type="button" class="btn btn-secondary" data-action="price-filter" data-price="200to350">£200.01–£350</button><button type="button" class="btn btn-secondary" data-action="price-filter" data-price="over350">Over £350</button></div></div>';
    toolbar.querySelector('.monitor-filters').before(quickFilters);
    var moreFilters = document.createElement("details"); moreFilters.className = "monitor-more-filters";
    moreFilters.innerHTML = '<summary>More filters<span class="monitor-filter-count" hidden></span></summary><form class="monitor-view-filter-form" novalidate><div class="monitor-view-filter-fields"><label>Minimum price (£)<input name="minPrice" inputmode="decimal" maxlength="12" placeholder="No minimum" autocomplete="off"></label><label>Maximum price (£)<input name="maxPrice" inputmode="decimal" maxlength="12" placeholder="No maximum" autocomplete="off"></label><label>Reported condition<select name="condition"><option value="all">Any condition</option><option value="new">New</option><option value="very_good">Very good</option><option value="good">Good</option><option value="satisfactory">Satisfactory</option><option value="unknown">Condition unknown</option></select></label><label>Found in the last<select name="foundWithin"><option value="all">Any time</option><option value="1h">Hour</option><option value="24h">24 hours</option><option value="3d">3 days</option><option value="7d">7 days</option></select></label><label>Sort loaded finds<select name="sort"><option value="newest">Newest found first</option><option value="oldest">Oldest found first</option><option value="price-asc">Price: low to high</option><option value="price-desc">Price: high to low</option></select></label></div><p class="monitor-view-filter-help">Prices exclude buyer fees and delivery. “Found” is when RETRADE discovered the listing.</p><p class="monitor-view-filter-error" role="alert" hidden></p><button type="submit" class="btn btn-primary">Apply filters</button></form>';
    quickFilters.after(moreFilters);
    var filterSummary = document.createElement("div"); filterSummary.className = "monitor-filter-summary";
    filterSummary.innerHTML = '<p class="monitor-active-filters"></p><button type="button" class="btn btn-secondary" data-action="clear-filters">Clear filters</button>';
    moreFilters.after(filterSummary);
    var resaleControls = document.createElement("div"); resaleControls.className = "monitor-resale-controls";
    resaleControls.innerHTML = '<label>Selling cost assumption<select class="monitor-resale-scenario" aria-label="Selling cost assumption"><option value="standard">15% selling fee allowance</option><option value="feeFree">0% selling fees</option></select></label><p>Resale and profit are estimates. Open a listing’s breakdown for costs and price evidence.</p>';
    filterSummary.after(resaleControls);
    resaleControls.querySelector('select').value = resaleScenario;
    finds.prepend(toolbar);
    var feedMeta = document.createElement("div"); feedMeta.className = "monitor-feed-meta";
    $(".monitor-feed-note").before(feedMeta);
    feedMeta.appendChild($(".monitor-feed-note"));
    var batchControl = document.createElement("label"); batchControl.className = "monitor-batch-control";
    batchControl.innerHTML = 'Listings per batch <select class="monitor-batch-size" aria-label="Listings per batch"><option value="20">20</option><option value="40">40</option><option value="60">60</option></select>';
    batchControl.querySelector("select").value = String(batchSize);
    feedMeta.appendChild(batchControl);
    var sharedAlerts = document.createElement("section");
    sharedAlerts.className = "monitor-card monitor-shared-alerts"; sharedAlerts.hidden = true;
    sharedAlerts.setAttribute("aria-label", "Shared listing alerts");
    sharedAlerts.innerHTML = '<div><h2>Shared camera listing alerts</h2><p>Notify this device about new public listings from the shared camera feed. Existing listings stay silent.</p><p class="monitor-shared-personal-note" hidden>These alerts are separate from your personal monitor filters and alert choices.</p></div><p class="monitor-install-help" hidden></p><div class="monitor-actions"><button class="btn btn-primary" data-action="shared-push" disabled>Enable listing alerts</button><button class="btn btn-secondary monitor-shared-retry" data-action="shared-prepare" hidden>Try alert setup again</button><button class="btn btn-secondary" data-action="shared-test" hidden disabled>Send test alert</button><button class="btn btn-secondary" data-action="shared-unpush" hidden disabled>Disable listing alerts</button></div><p class="monitor-shared-status" role="status" aria-live="polite"></p><p class="monitor-shared-notice" role="status" aria-live="polite" hidden></p><p class="monitor-shared-delivery" hidden></p><details class="monitor-shared-help"><summary>Phone setup &amp; notification help</summary><p class="monitor-install-instructions"></p><p>Allow the device’s notification prompt. Use Send test alert to check this device. If a banner is missing, check Notification Centre, Focus / Do Not Disturb and notification settings.</p><p>Notification permission is separate from cookie preferences. Disabling listing alerts here stops this shared feed on this device. Your browser permission and any separately enabled personal monitor alerts remain unchanged.</p></details>';
    sharedAlerts.querySelector('.monitor-install-help').textContent = installText;
    sharedAlerts.querySelector('.monitor-install-instructions').textContent = installText;
    finds.prepend(sharedAlerts);
    var alertShortcut = document.createElement('section'); alertShortcut.className = 'monitor-alert-shortcut'; alertShortcut.hidden = true;
    alertShortcut.setAttribute('aria-label', 'Listing alerts on this device');
    alertShortcut.innerHTML = '<div><strong>Camera listing alerts</strong><p class="monitor-alert-shortcut-status">Get new shared camera finds on this device.</p></div><button class="btn btn-secondary" data-action="alert-settings">Set up listing alerts</button>';
    finds.appendChild(alertShortcut);
    finds.insertAdjacentHTML("afterbegin",personal.choices(esc));
    var starters = $(".monitor-starters");
    var switcher = document.createElement("div");
    var previousOptions = "";
    switcher.className = "monitor-switcher";
    switcher.innerHTML = '<div class="monitor-current"><span></span><button type="button" data-action="current-edit" class="btn btn-secondary">Edit search</button></div>';
    switcher.prepend($(".monitor-picker").closest("label"));
    toolbar.prepend(switcher);
    var browse = document.createElement("details");
    browse.className = "monitor-browse";
    browse.innerHTML = '<summary>Filters &amp; selling costs</summary><div></div>';
    function compactFilters() {
      if (browse.isConnected || !data.capabilities?.productSearches || data.anonymous) return;
      toolbar.classList.add("is-personal");
      toolbar.appendChild(browse);
      $(".monitor-page").classList.add("has-personal-searches");
      browse.querySelector("summary").textContent = "Search, filters & selling costs";
      browse.querySelector("div").append($(".monitor-search-form"),quickFilters,moreFilters,resaleControls,batchControl,retention);
      toolbar.appendChild(filterSummary);
    }
    var searchToggle = document.createElement("button"); searchToggle.className = "btn btn-secondary monitor-search-toggle";
    searchToggle.dataset.action = "search-toggle"; searchToggle.textContent = "Search";
    searchToggle.hidden = true;
    searchToggle.setAttribute("aria-expanded","false"); searchToggle.setAttribute("aria-controls","monitor-history-search");
    $(".monitor-search-form").id = "monitor-history-search"; $(".monitor-filters").appendChild(searchToggle);
    var newFinds = document.createElement("button"); newFinds.className = "btn btn-secondary";
    newFinds.dataset.action = "new-finds"; newFinds.textContent = "Show new finds";
    newFinds.title = "New listings match this view. Show the latest finds.";
    $(".monitor-filters").appendChild(newFinds);
    // Reserve the action's space so new arrivals do not shift older cards.
    function setNewFindsAvailable(value) {
      newFindsAvailable = value;
      newFinds.style.visibility = value ? "" : "hidden";
      newFinds.setAttribute("aria-hidden", String(!value));
      newFinds.disabled = !value;
    }
    setNewFindsAvailable(false);
    var priceRanges = {all:["", ""], under100:["", "100.00"], "100to200":["100.01", "200.00"], "200to350":["200.01", "350.00"], over350:["350.01", ""]};
    var conditionNames = {new:"New", very_good:"Very good", good:"Good", satisfactory:"Satisfactory", unknown:"Condition unknown"};
    var ageNames = {"1h":"Last hour", "24h":"Last 24 hours", "3d":"Last 3 days", "7d":"Last 7 days"};
    var sortNames = {oldest:"Oldest found first", "price-asc":"Price: low to high", "price-desc":"Price: high to low"};
    var brandOptionsSignature = null;
    function syncViewControls(updateDraft) {
      var brandOptions = viewFilter.brands(historyRows, viewFilters.brand), signature = JSON.stringify(brandOptions);
      var brandPicker = $('.monitor-brand-picker');
      if (signature !== brandOptionsSignature && document.activeElement !== brandPicker) {
        brandPicker.innerHTML = brandOptions.map(function(option) { return '<option value="' + esc(option.value) + '">' + esc(option.label) + '</option>'; }).join('');
        brandOptionsSignature = signature;
      }
      brandPicker.value = viewFilters.brand;
      root.querySelectorAll('[data-action="price-filter"]').forEach(function(button) {
        var range = priceRanges[button.dataset.price], active = viewFilters.minPrice === range[0] && viewFilters.maxPrice === range[1];
        button.classList.toggle('is-active', active); button.setAttribute('aria-pressed', String(active));
      });
      var form = $('.monitor-view-filter-form');
      if (updateDraft) {
        var fields = Array.isArray(updateDraft) ? updateDraft : ['minPrice', 'maxPrice', 'condition', 'foundWithin', 'sort'];
        fields.forEach(function(key) { form.elements[key].value = viewFilters[key]; });
        $('.monitor-view-filter-error').hidden = true;
        form.querySelectorAll('[aria-invalid]').forEach(function(input) { input.removeAttribute('aria-invalid'); });
      }
      var labels = [], count = 0;
      if (viewFilters.brand !== 'all') {
        var option = brandOptions.find(function(value) { return value.value === viewFilters.brand; });
        labels.push(option ? option.label : viewFilters.brand);
      }
      if (viewFilters.minPrice || viewFilters.maxPrice) {
        labels.push(viewFilters.minPrice && viewFilters.maxPrice ? '£' + viewFilters.minPrice + '–£' + viewFilters.maxPrice : viewFilters.minPrice ? 'From £' + viewFilters.minPrice : 'Up to £' + viewFilters.maxPrice); count++;
      }
      if (viewFilters.condition !== 'all') { labels.push(conditionNames[viewFilters.condition]); count++; }
      if (viewFilters.foundWithin !== 'all') { labels.push(ageNames[viewFilters.foundWithin]); count++; }
      if (viewFilters.sort !== 'newest') { labels.push(sortNames[viewFilters.sort]); count++; }
      if (historyQuery) labels.push('Search: “' + historyQuery + '”');
      $('.monitor-active-filters').textContent = labels.length ? labels.join(' · ') : 'All brands · Any price · Newest first';
      filterSummary.hidden = !!data?.capabilities?.productSearches && !labels.length && historyFilter === "all";
      var badge = $('.monitor-filter-count'); badge.hidden = !count; badge.textContent = String(count);
    }
    function updateNewFindsForView() {
      var loaded = new Set(historyRows.map(function(row) { return row.listing.id; }));
      setNewFindsAvailable(historyHeadRows.some(function(row) {
        return row.result && row.result.status === 'match' && !loaded.has(row.listing.id) && viewFilter.matches(row, viewFilters, Date.now());
      }));
    }
    function applyViewFilters(next, updateDraft) {
      viewFilters = next;
      visibleLimit = batchSize;
      try { localStorage.setItem(viewStorageKey, JSON.stringify(viewFilters)); } catch (_) { /* Filters still work for this visit. */ }
      preview = false; $('[data-action="preview"]').textContent = 'Preview example cards';
      syncViewControls(updateDraft === undefined ? true : updateDraft); updateNewFindsForView(); renderHistory();
    }
    syncViewControls(true);
    $(".monitor-feed").setAttribute("tabindex", "-1");
    var retention = document.createElement("p"); retention.className = "monitor-meta";
    retention.textContent = "Listings kept for 7 days.";
    feedMeta.after(retention);
    var tools = document.createElement("details"); tools.className = "monitor-tools";
    tools.innerHTML = "<summary>Examples &amp; Discord comparison</summary><p>Testing tools only. These do not connect a listing source.</p>";
    tools.appendChild(finds.querySelector(".monitor-section-title")); tools.querySelector("h2").remove();
    tools.appendChild($(".monitor-comparison")); connection.appendChild(tools);
    var more = document.createElement("button"); more.className = "btn btn-secondary monitor-load-more";
    more.dataset.action = "more"; more.textContent = "Load older finds"; more.hidden = true;
    $(".monitor-feed").after(more);
    // Intersection-based loading keeps DOM/render work bounded. Never scan Vinted
    // or request older saved pages simply because the feed was opened.
    var autoMoreBusy = false;
    var moreObserver = typeof window.IntersectionObserver === "function" ? new IntersectionObserver(function(entries) {
      if (!entries.some(function(entry) { return entry.isIntersecting; }) || autoMoreBusy ||
          !alive || !data || preview || document.hidden || finds.hidden || more.hidden || historyRequests) return;
      // Short, heavily filtered lists must not trigger a chain of empty pages.
      if (viewFilter.apply(historyRows, viewFilters, Date.now()).length < Math.min(batchSize, 20)) return;
      autoMoreBusy = true; more.disabled = true;
      showMoreFinds().catch(function(error) { if (alive) message(error.message, true); }).finally(function() {
        autoMoreBusy = false;
        if (alive) more.disabled = false;
      });
    }, {rootMargin:"0px 0px 320px 0px"}) : null;
    if (moreObserver) moreObserver.observe(more);
    function isDemoFeed() {
      return !!(data && data.anonymous === true && data.demoFeed && data.demoFeed.enabled === true && data.demoFeed.readOnly === true);
    }
    function sharedAlertsAvailable() {
      return !!(data && (isDemoFeed() ? data.demoFeed.alertsAvailable === true : !data.anonymous && data.capabilities && data.capabilities.sharedAlerts === true));
    }
    function supportsPush() {
      return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    }
    function needsHomeScreen() {
      var appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      var standalone = navigator.standalone === true || (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches);
      return appleMobile && !standalone;
    }
    function pushKeyBytes(key) {
      if (typeof key !== 'string' || !key) throw new Error('Notification setup is not available yet. Try setup again.');
      return Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), function (c) { return c.charCodeAt(0); });
    }
    function sharedAlertControls() {
      var available = sharedAlertsAvailable();
      sharedAlerts.hidden = !available;
      alertShortcut.hidden = !available || isDemoFeed();
      if (!available) return;
      var demo = isDemoFeed();
      if (demo && sharedAlerts.parentNode !== finds) finds.prepend(sharedAlerts);
      if (!demo && sharedAlerts.parentNode !== settingsGrid) settingsGrid.appendChild(sharedAlerts);
      sharedAlerts.querySelector('.monitor-shared-personal-note').hidden = demo;
      var supported = supportsPush(), install = needsHomeScreen(), permission = supported ? Notification.permission : null;
      var enabled = !!(sharedDevice.status && sharedDevice.status.enabled === true);
      var prepared = !!(sharedPrepared.registration && sharedPrepared.registration.active && sharedPrepared.key && !sharedDevice.error);
      var enable = $('[data-action="shared-push"]'), test = $('[data-action="shared-test"]'), disable = $('[data-action="shared-unpush"]'), retry = $('[data-action="shared-prepare"]');
      enable.hidden = enabled && permission === "granted";
      enable.disabled = sharedAlertsBusy || !sharedDevice.checked || !prepared || !supported || install || permission === "denied";
      enable.textContent = enabled ? "Allow notifications" : "Enable listing alerts";
      test.hidden = !enabled; test.disabled = sharedAlertsBusy || !supported || install || permission !== "granted" || !sharedDevice.subscription;
      disable.hidden = !enabled; disable.disabled = sharedAlertsBusy || !sharedDevice.subscription;
      retry.hidden = !sharedDevice.error || !supported || install || permission === 'denied'; retry.disabled = sharedAlertsBusy;
      sharedAlerts.querySelector('.monitor-install-help').hidden = !install;
      sharedAlerts.setAttribute("aria-busy", String(sharedAlertsBusy || !sharedDevice.checked));
      var state = install ? "Add RETRADE to your Home Screen, then open its icon to enable alerts on this iPhone or iPad."
        : !supported
        ? "Web push is unavailable in this browser. On iPhone or iPad, add RETRADE to the Home Screen and open that app."
        : !sharedDevice.checked ? "Checking listing alerts on this device…"
        : permission === "denied" ? "Notifications are blocked in your browser or device settings. Allow them there, then reopen RETRADE."
        : sharedDevice.error ? "Could not prepare listing alerts on this device. Try alert setup again."
        : enabled && permission === "granted" ? "Listing alerts are on for this device."
        : enabled ? "Listing alerts are enabled, but this browser still needs notification permission."
        : "Listing alerts are off on this device.";
      if (enabled && sharedDevice.status.subscribedAt) state += " New finds after " + time(sharedDevice.status.subscribedAt) + ".";
      sharedAlerts.querySelector('.monitor-shared-status').textContent = state;
      alertShortcut.querySelector('.monitor-alert-shortcut-status').textContent = enabled && permission === 'granted'
        ? 'Shared camera alerts are on for this device.'
        : install ? 'Add RETRADE to your Home Screen to receive new camera finds.'
        : 'Get new shared camera finds on this device.';
      alertShortcut.querySelector('[data-action="alert-settings"]').textContent = enabled && permission === 'granted' ? 'Check listing alerts' : 'Set up listing alerts';
      var notice = sharedAlerts.querySelector('.monitor-shared-notice'); notice.textContent = sharedAlertNotice; notice.hidden = !sharedAlertNotice;
      var delivery = sharedDevice.status && sharedDevice.status.delivery, deliveryText = "";
      if (delivery) deliveryText = delivery.displayedAt ? "Device acknowledged a notification display request · " + time(delivery.displayedAt)
        : delivery.failedAt ? "This device could not display the notification. Check its notification settings."
        : delivery.receivedAt ? "This device received the push; display has not been confirmed."
        : delivery.state === "sent" ? "Push provider accepted the notification; awaiting this device’s acknowledgement."
        : delivery.state === "failed" ? "Notification delivery failed. Re-enable listing alerts and send another test."
        : "Notification queued; awaiting delivery.";
      var deliveryElement = sharedAlerts.querySelector('.monitor-shared-delivery'); deliveryElement.textContent = deliveryText; deliveryElement.hidden = !deliveryText;
    }
    async function sharedDeviceStatus() {
      if (!alive || !sharedAlertsAvailable() || sharedAlertsBusy) return;
      var serial = ++sharedDeviceSerial;
      var next = {checked:true, subscription:false, status:null, error:""};
      var prepared = {registration:null, subscription:null, key:null};
      var stillCurrent = function () { return alive && serial === sharedDeviceSerial && !sharedAlertsBusy && sharedAlertsAvailable(); };
      try {
        if (supportsPush() && !needsHomeScreen()) {
          var reg = await navigator.serviceWorker.getRegistration();
          if (!stillCurrent()) return;
          if (!reg || !reg.active || !reg.pushManager) throw new Error('Notification setup is not ready. Try alert setup again.');
          var sub = await reg.pushManager.getSubscription();
          if (!stillCurrent()) return;
          next.subscription = !!sub;
          if (!sharedPublicKey) {
            var config = await api.request('sharedPushConfig');
            if (!stillCurrent()) return;
            if (!config || config.available !== true) throw new Error('Listing alerts are not available yet. Try alert setup again.');
            sharedPublicKey = pushKeyBytes(config.publicKey);
          }
          if (sub) next.status = await api.request("sharedPushStatus", {endpoint:sub.endpoint});
          if (!stillCurrent()) return;
          prepared = {registration:reg, subscription:sub, key:sharedPublicKey};
        }
      } catch (_) { next.error = "unavailable"; }
      if (!stillCurrent()) return;
      sharedPrepared = prepared; sharedDevice = next; sharedAlertControls();
    }
    function publicSharedAlertError(error) {
      var text = String(error && error.message || "Could not update listing alerts. Please try again.");
      return /https?:\/\/|p256dh|vapid|endpoint/i.test(text)
        ? "Could not update listing alerts. Please refresh and try again." : text.slice(0, 300);
    }
    async function sharedPush(action) {
      if (!alive || !sharedAlertsAvailable() || sharedAlertsBusy) return;
      if (needsHomeScreen()) throw new Error("Open RETRADE from its Home Screen icon to enable listing alerts.");
      if (!supportsPush()) throw new Error("Web push is unavailable here. On iPhone or iPad, open the Home Screen app.");
      var serial = ++sharedAlertSerial;
      ++sharedDeviceSerial;
      sharedAlertsBusy = true; sharedAlertNotice = ""; sharedAlertControls();
      var stillCurrent = function () { return alive && serial === sharedAlertSerial && sharedAlertsAvailable(); };
      try {
        var permission = Notification.permission;
        if (action !== "shared-unpush" && (permission === 'denied' || (action !== 'shared-push' && permission !== 'granted')))
          throw new Error(permission === "denied" ? "Notifications are blocked. Allow them in your browser or device settings before enabling alerts." : "Notifications were not allowed. Tap Enable listing alerts when you are ready.");
        var reg = sharedPrepared.registration, sub = sharedPrepared.subscription;
        if (action === 'shared-push') {
          if (!sharedDevice.checked || sharedDevice.error || !reg || !reg.active || !reg.pushManager || !sharedPrepared.key)
            throw new Error('Notification setup is not ready. Try alert setup again.');
          if (!sub || permission !== 'granted') {
            // All read-only preparation happened before the button was enabled.
            // subscribe itself must run in this click, before the first await;
            // it owns the operating-system permission prompt on Apple devices.
            var subscriptionRequest = reg.pushManager.subscribe({userVisibleOnly:true, applicationServerKey:sharedPrepared.key});
            try { sub = await subscriptionRequest; }
            catch (_) { throw new Error(Notification.permission === 'denied' ? 'Notifications are blocked. Allow them in your device settings before enabling alerts.' : 'This browser could not enable listing alerts. Tap Enable listing alerts to try again.'); }
            if (!stillCurrent()) return;
            sharedPrepared.subscription = sub;
          }
        } else {
          reg = await navigator.serviceWorker.getRegistration();
          if (!stillCurrent()) return;
          if (!reg || !reg.active || !reg.pushManager) throw new Error('Notification setup is not ready. Try alert setup again.');
          sub = await reg.pushManager.getSubscription();
          if (!stillCurrent()) return;
          sharedPrepared.registration = reg; sharedPrepared.subscription = sub;
        }
        if (action === "shared-unpush") {
          if (sub) {
            var disabled = await api.request("sharedPushUnsubscribe", {endpoint:sub.endpoint});
            if (!stillCurrent()) return;
            if (!disabled || disabled.enabled !== false) throw new Error("Listing alerts could not be confirmed off. Please try again.");
          }
          // The browser endpoint may also carry personal monitor alerts. Only
          // remove the explicitly selected shared-feed audience on the server.
          sharedDevice = {checked:true, subscription:!!sub, status:{enabled:false,subscribedAt:null,delivery:null}, error:""};
          sharedAlertNotice = "Shared listing alerts are off on this device.";
        } else if (action === "shared-test") {
          if (!sub || !sharedDevice.status || sharedDevice.status.enabled !== true) throw new Error("Enable listing alerts on this device first.");
          var result = await api.request("sharedPushTest", {endpoint:sub.endpoint});
          if (!stillCurrent()) return;
          if (!result || result.ok !== true) throw new Error("The test alert could not be confirmed. Please try again.");
          sharedDevice.status = Object.assign({}, sharedDevice.status, {delivery:result.delivery || null});
          sharedAlertNotice = publicSharedAlertError({message:result.message || "Test requested for this device. Check for the RETRADE notification."});
        } else {
          if (!sub || Notification.permission !== 'granted') throw new Error('Notifications were not allowed. Tap Enable listing alerts when you are ready.');
          var enabled = await api.request("sharedPushSubscribe", {subscription:sub.toJSON()});
          if (!stillCurrent()) return;
          if (!enabled || enabled.enabled !== true) throw new Error("Listing alerts could not be confirmed on. Please try again.");
          sharedDevice = {checked:true, subscription:true, status:enabled, error:""};
          sharedAlertNotice = "Listing alerts enabled for new finds. Send a test alert to check this device.";
        }
      } catch (error) {
        if (stillCurrent()) sharedAlertNotice = publicSharedAlertError(error);
      } finally {
        if (alive && serial === sharedAlertSerial) { sharedAlertsBusy = false; sharedAlertControls(); }
      }
    }
    function showSection(name) {
      if (isDemoFeed() && name !== "finds") return;
      root.querySelectorAll("[data-panel]").forEach(function(el) {el.hidden = el.dataset.panel !== name;});
      nav.querySelectorAll('[data-action="section"]').forEach(function(el) {
        el.classList.toggle("is-active", el.dataset.section === name);
        if(el.dataset.section === name) el.setAttribute("aria-current","page"); else el.removeAttribute("aria-current");
      });
      if (data) {
        connectionControls();
        if (name === "settings" && sharedAlertsAvailable()) void sharedDeviceStatus();
      }
    }
    function message(s, error) {
      if (alive) {
        $(".monitor-message").textContent = s;
        $(".monitor-message").classList.toggle("is-error", !!error);
      }
    }
    function current() {
      return (
        data &&
        data.monitors.find(function (m) {
          return m.id === selected;
        })
      );
    }
    function clearFeed() {
      ++feedToken; ++historyToken;
      historyRows = []; historyCursor = null; historyExpanded = false; visibleLimit = batchSize;
      historyHeadRows = [];
      setNewFindsAvailable(false);
      lastFeed = null;
      comparison = null;
      $(".monitor-feed").innerHTML = '<p role="status">' + (isDemoFeed() ? 'Loading live camera finds…' : 'Loading this monitor…') + '</p>';
      $(".monitor-feed-note").textContent = "";
      $(".monitor-stats").replaceChildren();
      $(".monitor-comparison-rows").replaceChildren();
      $('[data-action="export"]').disabled = true;
    }
    function select(id) {
      ++sessionSerial;
      $(".monitor-session-result").textContent = "";
      $('[data-action="session-finds"]').hidden = true;
      if (id !== selected) {
        historyQuery = ""; historyFilter = "all";
        $(".monitor-search-form").elements.query.value = "";
        root.querySelectorAll('[data-action="filter"]').forEach(function(button) {
          var active = button.dataset.filter === "all";
          button.classList.toggle("is-active",active); button.setAttribute("aria-pressed",String(active));
        });
        var first = data && data.monitors[0];
        var legacy = !data?.capabilities?.productSearches && first && first.id === id;
        viewStorageKey = !id || isDemoFeed() || legacy ? ownerViewKey : ownerViewKey + ":monitor:" + id;
        viewFilters = viewFilter.defaults();
        try {
          viewFilters = viewFilter.normalize(JSON.parse(localStorage.getItem(viewStorageKey)));
          if (id && !isDemoFeed()) localStorage.setItem(ownerViewKey + ":last",id);
        } catch (_) { /* A session works without local storage. */ }
        sampleObservedAt = null;
      }
      selected = id;
      preview = false;
      $('[data-action="preview"]').textContent = "Preview example cards";
      clearFeed();
      syncViewControls(true);
    }
    function controls() {
      var demo = isDemoFeed();
      var signature = JSON.stringify([data, selected, sampleObservedAt, demo ? Math.floor(Date.now() / 60000) : null]);
      if (signature === lastControls) return;
      lastControls = signature;
      if (feedModeApplied !== demo) {
        feedModeApplied = demo;
        $(".monitor-header h1").textContent = demo ? "Live camera finds" : "Monitors";
        $(".monitor-header p").textContent = demo
          ? "Read-only shared staging feed. Browse recent public Vinted listings found by RETRADE."
          : "Save a search and track new Vinted UK listings.";
        $(".monitor-eyebrow").textContent = demo ? "VINTED UK · SHARED STAGING PREVIEW" : "VINTED UK · STAGING";
        $(".monitor-health").setAttribute("aria-label", demo ? "Shared feed status" : "Source status");
        $('[data-action="new"]').hidden = demo;
        $('[data-action="new"]').disabled = demo;
        nav.querySelectorAll('[data-action="section"]').forEach(function(button) {
          button.hidden = demo && button.dataset.section !== "finds";
          button.disabled = demo && button.dataset.section !== "finds";
        });
        $(".monitor-picker").closest("label").hidden = demo;
        toolbar.classList.toggle('is-shared-feed', demo);
        root.querySelectorAll('[data-action="filter"]').forEach(function(button) {
          button.hidden = demo && button.dataset.filter !== "all";
          button.disabled = demo && button.dataset.filter !== "all";
          if (button.dataset.filter === "all") button.textContent = demo ? "All finds" : "All matches";
        });
        tools.hidden = demo; alerts.hidden = demo; settingsFiles.hidden = demo;
        if (demo) { $(".monitor-list").replaceChildren(); showSection("finds"); }
      }
      sharedAlertControls();
      var activeSearch = current();
      if (!demo) compactFilters();
      starters.hidden = demo || data.anonymous || !!activeSearch || !data.capabilities?.productSearches;
      toolbar.hidden = !demo && !activeSearch;
      switcher.hidden = demo || !activeSearch;
      feedMeta.hidden = retention.hidden = !demo && !activeSearch;
      if (!demo && !activeSearch) {
        $(".monitor-feed").replaceChildren(); more.hidden = true;
        if (starters.hidden) $(".monitor-feed").textContent = "Choose New monitor to save your first search.";
      }
      if (demo) {
        var source = data.source || {}, checked = Date.parse(source.checkedAt), age = Date.now() - checked;
        var state = source.status || "blocked";
        if (state === "ready" && (!Number.isFinite(checked) || age > 180000)) state = "degraded";
        var title = state === "ready" ? "Shared feed is updating"
          : state === "paused" ? "Shared collection is paused"
          : state === "degraded" || state === "rate_limited" ? "Shared updates are delayed"
          : state === "starting" ? "Shared collection is starting"
          : "Shared feed is unavailable";
        var minutes = Number.isFinite(age) ? Math.max(0, Math.floor(age / 60000)) : null;
        var ageText = minutes === null ? "" : minutes < 1 ? "just now" : minutes < 60 ? minutes + " min ago" : minutes < 1440 ? Math.floor(minutes / 60) + " hr ago" : Math.floor(minutes / 1440) + (minutes < 2880 ? " day ago" : " days ago");
        var health = $(".monitor-health");
        health.classList.remove("skeleton"); health.dataset.state = state; health.setAttribute("aria-label", "Shared feed status");
        health.innerHTML = '<span class="monitor-dot"></span><div><strong>' + esc(title) + '</strong><p>' +
          esc(source.message || "Collection status is not available. Retained finds may still be browsed below.") + '</p><small>Last successful collection: ' +
          esc(Number.isFinite(checked) ? time(source.checkedAt) + " · " + ageText : "Not yet") +
          (source.retryAt ? " · Next attempt " + esc(time(source.retryAt)) : "") + '</small></div>';
        return;
      }
      var focus = document.activeElement;
      var focusAction = focus && focus.dataset && focus.dataset.action;
      var focusId = focus && focus.dataset && focus.dataset.id;
      var health = $(".monitor-health");
      health.classList.remove("skeleton");
      health.innerHTML =
        '<span class="monitor-dot"></span><div><strong>' +
        esc(
          data.source.intervalSeconds
            ? (data.source.status === "ready" ? "Automatic monitoring" : data.source.status === "starting" ? "Starting automatic searches…" : data.source.automatic ? "Automatic monitoring needs attention" : "Automatic searches paused")
            : data.source.status === "ready"
            ? "Catalogue reachable"
            : data.source.status === "degraded"
              ? "Catalogue temporarily unavailable"
              : sampleObservedAt ? "Connection test succeeded · background monitoring inactive" : "Live source not connected",
        ) +
        '</strong><details><summary>Details</summary><p>' +
        esc(sampleObservedAt && data.source.status === "blocked" && !data.source.intervalSeconds ? "Vinted returned a saved sample on " + time(sampleObservedAt) + ". This confirms that request worked; it does not establish a continuing connection. Background searches and listing alerts are not running." : data.source.message) +
        "</p><small>Checked " +
        esc(time(sampleObservedAt && data.source.status === "blocked" && !data.source.intervalSeconds ? sampleObservedAt : data.source.checkedAt)) +
        (data.source.retryAt && data.source.status !== "blocked" ? " · Next attempt " + esc(time(data.source.retryAt)) : "") +
        (data.source.trialEndsAt ? " · Trial ends " + esc(time(data.source.trialEndsAt)) : "") +
        "</small></details></div>";
      health.dataset.state = data.source.status;
      var setupAction = document.createElement('button');
      setupAction.className = 'btn btn-secondary'; setupAction.dataset.action = 'section'; setupAction.dataset.section = 'settings';
      setupAction.textContent = !data.connection || !data.connection.stored ? 'Set up Vinted' : data.connection.automatic ? 'Settings' : 'Review connection';
      if (!data.capabilities?.productSearches || (activeSearch && !data.connection?.automatic)) health.appendChild(setupAction);
      connectionControls();
      $('.monitor-delivery').innerHTML = (data.pushDevices || []).map(function(d) {
        var text = d.displayedAt ? 'Device requested notification display · ' + time(d.displayedAt) : d.failedAt ? 'Device could not display the notification' : d.receivedAt ? 'Device received the push; display not confirmed' : d.state === 'sent' ? 'Push provider accepted · awaiting device acknowledgement' : d.state === 'failed' ? 'Delivery failed · reconnect this device' : d.state ? 'Delivery queued' : 'Registered · no test recorded';
        return '<p><strong>'+esc(d.provider)+'</strong><br>'+esc(text)+'</p>';
      }).join('');
      $(".monitor-device-state").textContent = data.anonymous
        ? "Developer bypass: builder testing only. Sign in with a registered staging account for background scans and phone alerts."
        : data.devices +
          " subscribed device" + (data.devices === 1 ? "" : "s") +
          " across this account. Enable alerts on each monitor you want.";
      var groups = new Map();
      data.monitors.forEach(function(m) {
        var group = m.archived ? "Archived" : personal.label(m.recipe);
        if (!groups.has(group)) groups.set(group,[]);
        groups.get(group).push('<option value="'+esc(m.id)+'"'+(m.id === selected ? " selected" : "")+'>'+esc(m.name)+(m.enabled || m.archived ? "" : " · Paused")+'</option>');
      });
      var options = Array.from(groups, function(pair) {
        return '<optgroup label="'+esc(pair[0])+'">'+pair[1].join("")+'</optgroup>';
      }).join("");
      var picker = $(".monitor-picker");
      if (previousOptions !== options && document.activeElement !== picker) {
        picker.innerHTML = options;
        previousOptions = options;
      }
      if (activeSearch) {
        picker.value = selected;
        var rule = activeSearch.recipe;
        $(".monitor-current span").textContent = personal.label(rule) + (rule.maxPricePence == null ? " · No cap" : " · Up to " + money(rule.maxPricePence)) +
          (activeSearch.archived ? " · Archived" : !activeSearch.enabled ? " · Paused" : data.connection?.automatic ? " · Enabled" : " · Scans off");
      }
      $(".monitor-alert-list").innerHTML = '<h2>Alerts by monitor</h2><p>Only enabled monitors with alerts on can notify you. The first scan stays silent.</p>' + data.monitors.filter(function(m) {return !m.archived;}).map(function(m) {
        return '<div class="monitor-alert-row"><div><strong>' + esc(m.name) + '</strong><small>' + (!m.enabled ? "Paused · no alerts" : data.source.status === "blocked" ? "Waiting for source" : "Enabled") + '</small></div><button class="btn btn-secondary" data-action="alerts-toggle" data-id="' + esc(m.id) + '" aria-pressed="' + !!m.notifications + '" ' + (data.anonymous || m.recipe.setupRequired ? "disabled" : "") + '>' + (m.notifications ? "Alerts on" : "Alerts off") + '</button></div>';
      }).join("");
      $(".monitor-list").innerHTML = data.monitors
        .map(function (m) {
          return (
            '<article class="monitor-card ' +
            (m.id === selected ? "is-selected" : "") +
            '"><button class="monitor-select" data-action="select" data-id="' +
            esc(m.id) +
            '"><span class="monitor-state">' +
            esc(
              m.recipe.setupRequired
                ? "Needs original rules"
                : m.archived
                ? "Archived"
                : !m.enabled
                  ? "Paused"
                  : data.source.status === "blocked"
                    ? "Waiting for source"
                    : m.status,
            ) +
            "</span><strong>" +
            esc(m.name) +
            "</strong><span>" +
            esc(m.recipe.searchUrl ? "Saved Vinted search" : m.recipe.searchTerms.join(" / ")) +
            " · " +
            money(m.recipe.minPricePence) +
            "–" +
            (m.recipe.maxPricePence == null
              ? "No cap"
              : money(m.recipe.maxPricePence)) +
            "</span><small>Last scan: " +
            esc(time(m.last_success_at)) +
            " · Alerts " +
            (m.notifications ? "on" : "off") +
            '</small><span class="monitor-open-label">View finds →</span></button><div class="monitor-actions"><button class="btn btn-secondary" data-action="edit" data-id="' +
            esc(m.id) +
            '">Edit</button><button class="btn btn-secondary" data-action="toggle" data-id="' +
            esc(m.id) +
            '" ' +
            (data.anonymous || m.archived || m.recipe.setupRequired ? "disabled" : "") +
            ">" +
            (m.enabled ? "Pause" : "Resume") +
            '</button><button class="btn btn-secondary" data-action="duplicate" data-id="' +
            esc(m.id) +
            '">Duplicate</button><button class="btn btn-secondary" data-action="archive" data-id="' +
            esc(m.id) +
            '">' +
            (m.archived ? "Restore" : "Archive") +
            "</button></div>" +
            (m.message ? '<p class="monitor-meta">' + esc(m.message) + '</p>' : '') +
            '<div class="monitor-search-links">' + (m.recipe.searchUrl ? (safeSearchLink(m.recipe.searchUrl) ? '<a target="_blank" rel="noopener noreferrer" href="' + esc(safeSearchLink(m.recipe.searchUrl)) + '">Open saved Vinted search ↗</a>' : '') : m.recipe.searchTerms.map(function (term) {
              var u = new URL("https://www.vinted.co.uk/catalog");
              u.searchParams.set("search_text", term);
              u.searchParams.set("price_from", (m.recipe.minPricePence / 100).toFixed(2));
              if (m.recipe.maxPricePence != null) u.searchParams.set("price_to", (m.recipe.maxPricePence / 100).toFixed(2));
              u.searchParams.set("currency", "GBP");
              u.searchParams.set("order", "newest_first");
              return '<a target="_blank" rel="noopener noreferrer" href="' + esc(u.href) + '">Search ' + esc(term) + ' on Vinted ↗</a>';
            }).join('')) + '<small>Manual search; model rules still need checking.</small></div></article>'
          );
        })
        .join("");
      if (focusAction && focusId && !document.contains(focus)) {
        var replacement = Array.from(root.querySelectorAll('[data-action]')).find(function (b) {
          return b.dataset.action === focusAction && b.dataset.id === focusId;
        });
        if (replacement) replacement.focus({ preventScroll: true });
      }
    }
    // Clock-only updates never rebuild fields, move focus or make network requests.
    function connectionActions() {
      if (!data || isDemoFeed()) return;
      var c = data.connection || {state:'disconnected',stored:false};
      var busy = connectionBusy || sessionBusy || c.state === 'testing';
      var retry = Math.max(Date.parse(c.retryAt) || 0, Date.parse(c.checkRetryAt) || 0, Date.parse(sessionRetryAt) || 0);
      var seconds = Math.max(0, Math.ceil((retry - Date.now()) / 1000));
      var monitor = current(), hasSearch = !!(monitor && !monitor.archived && (monitor.recipe.searchUrl || monitor.recipe.searchTerms.length));
      var check = persistent.querySelector('[data-connection="test"]');
      check.textContent = connectionBusy && connectionOperation === 'catalogueTest' ? 'Checking catalogue…' : 'Check catalogue access';
      check.disabled = busy || seconds > 0 || !hasSearch;
      check.classList.toggle('btn-primary', c.canStart !== true && !c.automatic);
      check.classList.toggle('btn-secondary', c.canStart === true || !!c.automatic);
      persistent.querySelector('[data-connection="sample"]').disabled = busy || seconds > 0 || !hasSearch;
      persistent.querySelector('[data-connection="disconnect"]').disabled = busy;
      var autoButton = persistent.querySelector('[data-connection="automatic"]');
      autoButton.textContent = connectionOperation === 'automatic' ? 'Updating monitoring…' : c.automatic ? 'Pause automatic searches' : 'Start 12-hour trial';
      var enabled = data.monitors.some(function(m) {return m.enabled && !m.archived && !m.recipe.setupRequired;});
      autoButton.disabled = busy || (!c.automatic && (c.canStart !== true || !enabled));
      autoButton.title = !c.automatic && !enabled ? 'Enable a monitor in the Monitors tab.' : !c.automatic && c.canStart !== true ? 'Check catalogue access before starting the trial.' : '';
      var wait = persistent.querySelector('.monitor-connection-wait');
      wait.hidden = !seconds || busy;
      wait.textContent = seconds ? 'Next catalogue check in ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') + '. The button enables automatically.' : '';
      if (!hasSearch && !busy) { wait.hidden = false; wait.textContent = 'Create a monitor in the Monitors tab before checking access.'; }
    }
    function connectionControls() {
      if (isDemoFeed()) return;
      var supported = !!(data.capabilities && data.capabilities.publicCatalogue) && !data.anonymous;
      persistent.hidden = !supported;
      var c = data.connection || {state:'disconnected',stored:false};
      var title, next, badge = 'Not checked', tone = 'waiting';
      if (connectionBusy || sessionBusy || c.state === 'testing') {
        title = connectionOperation === 'connectionDisconnect' ? 'Resetting catalogue access…' : 'Checking catalogue access…';
        next = 'Please wait. The result will appear here.'; badge = 'Working';
      } else if (c.automatic && ['degraded','rate_limited'].includes(c.scanStatus)) {
        title = 'Monitoring will retry automatically'; badge = 'Retrying';
        next = (c.scanMessage || 'A temporary connection issue interrupted scanning.') + (c.scanRetryAt ? ' Next attempt ' + time(c.scanRetryAt) + '.' : '');
      } else if (['blocked','unavailable','reconnect'].includes(c.state) || ['access_rejected','blocked','endpoint_unavailable','schema_changed'].includes(c.searchStatus)) {
        title = 'Catalogue access needs attention'; badge = 'Paused'; tone = 'attention';
        next = c.scanMessage || 'Vinted catalogue access could not be verified from the server. No account token is needed. Monitoring stays paused until a check succeeds.';
      } else if (c.automatic) {
        var ready = c.scanStatus === 'ready';
        title = ready ? 'Monitoring is running' : c.scanStatus === 'waiting' ? 'Trial scheduled' : 'Monitoring needs attention';
        badge = ready ? 'Running' : c.scanStatus === 'waiting' ? 'Starting' : 'Limited'; tone = ready ? 'ready' : 'waiting';
        next = (ready ? 'Automatic checks are running. New matches appear in Finds.' : c.scanMessage || 'Waiting for the first successful scan. The initial baseline is silent.') + (c.trialEndsAt ? ' Trial ends ' + time(c.trialEndsAt) + '.' : '');
      } else if (c.canStart === true) {
        title = 'Ready to start monitoring'; badge = 'Ready'; tone = 'ready';
        next = 'Catalogue access works. Enable the monitors you want, then start the 12-hour trial. Existing listings form a silent baseline. Alerts are optional.';
      } else {
        title = c.state === 'rate_limited' || c.searchStatus === 'rate_limited' ? 'Vinted asked us to wait' : 'Check catalogue access';
        next = c.searchStatus === 'empty' ? 'The check returned no listings, so access is not verified yet.' : c.scanStatus === 'completed' ? 'Your 12-hour trial finished. Check access to start another trial.' : 'Check that the server can read public Vinted UK listings. RETRADE manages the session automatically; you do not need to paste a token.';
      }
      persistent.querySelector('.monitor-persistent-state').textContent = title;
      persistent.querySelector('.monitor-connection-next').textContent = next;
      persistent.querySelector('.monitor-connection-status').dataset.tone = tone;
      var badgeEl = persistent.querySelector('.monitor-connection-badge'); badgeEl.textContent = badge; badgeEl.dataset.tone = tone;
      persistent.querySelectorAll('.monitor-setup-steps li').forEach(function(step) {
        var complete = step.dataset.step === 'search' ? c.searchStatus === 'ready' : step.dataset.step === 'alerts' ? data.monitors.some(function(m) {return m.enabled && !m.archived && !m.recipe.setupRequired;}) : !!c.automatic && c.scanStatus === 'ready';
        step.classList.toggle('is-complete', complete);
        step.querySelector('span').textContent = complete ? '✓' : step.dataset.step === 'search' ? '1' : step.dataset.step === 'alerts' ? '2' : '3';
      });
      persistent.querySelector('[data-connection="automatic"]').hidden = !(data.capabilities && data.capabilities.automaticMonitoring);
      disconnectOptions.hidden = !c.stored;
      $('.monitor-search-check').hidden = !supported;
      $('.monitor-connection-availability').textContent = !supported
        ? data.anonymous ? 'Sign in with a registered staging account to start monitoring.' : 'Catalogue setup is not available yet. Refresh RETRADE after the update.' : '';
      connectionActions();
      var form = $('.monitor-session-form');
      form.hidden = !supported;
      form.elements.monitor.innerHTML = data.monitors.filter(function(m) {return !m.archived;}).map(function(m) {
        return '<option value="' + esc(m.id) + '"' + (m.id === selected ? ' selected' : '') + '>' + esc(m.name) + '</option>';
      }).join('');
      var m = current(), oldSearch = form.elements.searchText.value;
      form.elements.searchText.innerHTML = m && !m.archived ? (m.recipe.searchUrl ? '<option value="">Saved Vinted search · all URL filters</option>' : m.recipe.searchTerms.map(function(term) {
        return '<option value="' + esc(term) + '">' + esc(term) + '</option>';
      }).join('')) : '';
      form.elements.searchText.disabled = !!(m && m.recipe.searchUrl);
      if (m && m.recipe.searchTerms.includes(oldSearch)) form.elements.searchText.value = oldSearch;
    }
    async function refresh(background) {
      var token = ++refreshToken, historyAtStart = historyToken;
      ++refreshRequests;
      try {
        var result = await api.request(data ? "status" : "bootstrap");
        if (!alive || token !== refreshToken) return;
        // A pagination, search or selection action started while status was in
        // flight owns its history response, even if that response already ended.
        var updateHistory = !background || (!historyRequests && historyToken === historyAtStart);
        data = result;
        if (isDemoFeed()) {
          // A local view identity only: never sent as an owner or monitor ID.
          if (selected !== "shared-staging-preview") select("shared-staging-preview");
        } else if (!selected || !current() || current().archived) {
          var remembered;
          try { remembered = localStorage.getItem(ownerViewKey + ":last"); } catch (_) {}
          var first = data.monitors.find(function(m) {return m.id === remembered && !m.archived;}) ||
            data.monitors.find(function(m) {return !m.archived && m.enabled;}) ||
            data.monitors.find(function(m) {return !m.archived && !m.recipe.setupRequired;}) || data.monitors.find(function(m) {return !m.archived;}) || data.monitors[0];
          select(first && first.id);
        }
        controls();
        connectionControls();
        // Prepare notification APIs while the independent listing read runs.
        // Nothing in this path requests permission or creates a subscription.
        var deviceChecks = isDemoFeed() ? sharedDeviceStatus() : Promise.all([
          deviceStatus(), sharedAlertsAvailable() ? sharedDeviceStatus() : Promise.resolve()
        ]);
        if (updateHistory) {
          if (historyExpanded) await checkHistoryHead();
          else await loadHistory(false);
        }
        if (!alive || token !== refreshToken) return;
        await deviceChecks;
        if (isDemoFeed()) return;
        if (alive && token === refreshToken && $(".monitor-tools").open) await loadFeed();
      } catch (error) {
        if (alive && token === refreshToken) {
          if (isDemoFeed()) controls();
          if (historyRows.length) renderHistory();
        }
        throw error;
      } finally {
        --refreshRequests;
      }
    }
    function refreshWhenVisible() {
      if (!alive || document.hidden || dialog || preview) return;
      // Expire loaded valuations using the local clock before asking the service.
      // A refused, slow or offline refresh must not preserve an old buying signal.
      if (historyRows.length) renderHistory();
      if (connectionBusy || sessionBusy || sharedAlertsBusy || personalPushBusy || refreshRequests || historyRequests) return;
      // Status/history read RETRADE's saved results; they never scan Vinted.
      var token = refreshToken + 1;
      return refresh(true).catch(function (e) { if (token === refreshToken) message(e.message, true); });
    }
    function personalPushControls() {
      if (!alive || !data || isDemoFeed()) return;
      var supported = supportsPush(), install = needsHomeScreen(), permission = supported ? Notification.permission : null;
      var prepared = !!(personalDevice.checked && personalDevice.registration && personalDevice.registration.active && personalDevice.key && !personalDevice.error);
      var ready = prepared && personalDevice.registered && !!personalDevice.subscription && permission === 'granted';
      var note = data.anonymous ? 'Sign in with a registered staging account to enable push.'
        : install ? 'Add RETRADE to your Home Screen, then open its icon to enable alerts on this iPhone or iPad.'
        : !supported ? 'Web push is unavailable here. On iPhone or iPad, open the Home Screen app.'
        : !personalDevice.checked ? 'Checking notification setup on this device…'
        : permission === 'denied' ? 'Permission blocked. Allow notifications in device or browser settings.'
        : personalDevice.error ? 'Could not prepare notifications on this device. Try notification setup again.'
        : ready ? 'This device is connected. Send a test to confirm receipt.'
        : personalDevice.subscription ? 'Reconnect this device to this account.'
        : 'Notifications are not enabled on this device.';
      $('.monitor-device-status').textContent = note;
      personalInstall.hidden = !install;
      $('[data-action="push"]').textContent = ready ? 'Reconnect device' : 'Enable notifications';
      $('[data-action="push"]').disabled = !!data.anonymous || personalPushBusy || !supported || install || !prepared || permission === 'denied';
      $('[data-action="test"]').disabled = personalPushBusy || !ready || install;
      $('[data-action="unpush"]').disabled = personalPushBusy || !personalDevice.subscription || !personalDevice.registered;
      $('[data-action="test-local"]').disabled = personalPushBusy || !prepared || permission !== 'granted' || install;
      $('[data-action="test-all"]').disabled = personalPushBusy || !!data.anonymous;
      personalRetry.hidden = !personalDevice.error || !supported || install || permission === 'denied' || !!data.anonymous;
      personalRetry.disabled = personalPushBusy;
    }
    async function deviceStatus() {
      if (!alive || !data || isDemoFeed() || personalPushBusy) return;
      var serial = ++personalDeviceSerial;
      var next = {checked:true, registration:null, subscription:null, key:null, registered:false, error:''};
      var stillCurrent = function () { return alive && serial === personalDeviceSerial && !personalPushBusy && !isDemoFeed(); };
      personalPushControls();
      try {
        if (!data.anonymous && supportsPush() && !needsHomeScreen()) {
          var reg = await navigator.serviceWorker.getRegistration();
          if (!stillCurrent()) return;
          if (!reg || !reg.active || !reg.pushManager) throw new Error('Notification setup is not ready.');
          var sub = await reg.pushManager.getSubscription();
          if (!stillCurrent()) return;
          next.registration = reg; next.subscription = sub; next.key = pushKeyBytes(data.pushKey);
          if (sub) next.registered = (await api.request('device', {endpoint:sub.endpoint})).registered === true;
        }
      } catch (_) { next.error = 'unavailable'; }
      if (!stillCurrent()) return;
      personalDevice = next; personalPushControls();
    }
    async function loadHistory(more) {
      if (!selected || preview) return null;
      var token = ++historyToken, id = selected;
      ++historyRequests;
      var result;
      try {
        result = await historyRequest(more ? historyCursor : null);
      } catch (error) {
        if (alive && token === historyToken && id === selected && isDemoFeed() && !historyRows.length) {
          $(".monitor-feed").innerHTML = '<p role="status">Could not load live camera finds. Use Refresh to try again.</p>';
          lastFeed = null;
        }
        throw error;
      } finally { --historyRequests; }
      if (!alive || token !== historyToken || id !== selected || preview) return null;
      var matches = result.rows.filter(function(row) { return row.result && row.result.status === "match"; });
      if (!isDemoFeed() && current()) {
        var unchanged = function() {return alive && token === historyToken && id === selected && !preview;};
        await research.prepare(matches,current(),unchanged);
        if (!unchanged()) return null;
        // A corrected sale, refund or expired comparison can change a price
        // even if the Vinted history response did not change.
      }
      historyRows = more ? historyRows.concat(matches) : matches;
      if (!more) visibleLimit = batchSize;
      historyExpanded = !!more || visibleLimit > batchSize;
      if (!more) { historyHeadRows = []; setNewFindsAvailable(false); }
      historyCursor = result.nextCursor;
      historyRows.forEach(function(row) { if(row.listing.captureMode === "session_check" && (!sampleObservedAt || Date.parse(row.observed_at) > Date.parse(sampleObservedAt))) sampleObservedAt = row.observed_at; });
      controls();
      updateNewFindsForView(); renderHistory();
      // The 60-card preference can require a second existing 50-row history page.
      // This is a read of saved finds, not a new marketplace scan.
      if (!more && batchSize === 60 && historyRows.length < batchSize && historyCursor) return loadHistory(true);
      return token;
    }
    async function showMoreFinds() {
      if (!alive || !data || !selected || preview || historyRequests) return;
      var matching = viewFilter.apply(historyRows, viewFilters, Date.now());
      if (matching.length <= visibleLimit && !historyCursor) return;
      var oldLimit = visibleLimit;
      visibleLimit += batchSize;
      historyExpanded = true;
      if (matching.length < visibleLimit && historyCursor) {
        more.disabled = true;
        more.textContent = 'Loading older finds…';
        try { await loadHistory(true); }
        catch (error) { visibleLimit = oldLimit; renderHistory(); throw error; }
        finally { if (alive) more.disabled = false; }
      } else {
        renderHistory();
      }
    }
    function renderHistory() {
      if (!alive || preview || !data) return;
      var now = Date.now(), matchingRows = viewFilter.apply(historyRows, viewFilters, now);
      var visibleRows = matchingRows.slice(0, visibleLimit);
      syncViewControls(false);
      $(".monitor-feed-note").textContent = 'Showing ' + visibleRows.length + ' of ' + historyRows.length + ' loaded finds' +
        (historyQuery ? ' for “' + historyQuery + '”' : '') +
        (matchingRows.length > visibleLimit ? '. More matching finds are ready below.' :
          historyCursor ? '. Scroll or load older finds to check more listings.' : '.') +
        (isDemoFeed() ? ' Shared staging preview.' : ' Current monitor rules.');
      var hasLocalMore = matchingRows.length > visibleLimit;
      more.hidden = !hasLocalMore && !historyCursor;
      more.textContent = hasLocalMore ? 'Show ' + Math.min(batchSize, matchingRows.length - visibleLimit) + ' more finds' : 'Load older finds';
      var prices = !isDemoFeed() && current() ? visibleRows.map(function(row) {return research.quote(row,current(),resaleScenario);}) : [];
      var signature = JSON.stringify([selected, historyFilter, viewFilters, resaleScenario, prices, visibleRows,
        visibleRows.map(function(row) { return resaleGuideIsStale(row.resaleGuide, now); }), !!historyCursor, historyRows.length]);
      if (signature === lastFeed) return;
      var expanded = Array.from($(".monitor-feed").querySelectorAll(".monitor-listing details[open]")).map(function(el) {return el.closest("[data-listing]").dataset.listing + ":" + el.className;});
      var focus = document.activeElement, focusId = focus && focus.dataset.listing, focusAction = focus && focus.dataset.action;
      cards(visibleRows,false,prices); lastFeed = signature;
      $(".monitor-feed").querySelectorAll(".monitor-listing details").forEach(function(el) {el.open = expanded.includes(el.closest("[data-listing]").dataset.listing + ":" + el.className);});
      if (focusId) {
        var next = Array.from($(".monitor-feed").querySelectorAll("[data-action], a[data-listing]")).find(function(el) {return el.dataset.listing === focusId && el.dataset.action === focusAction;});
        if(next) next.focus({preventScroll:true});
      }
    }
    function historyRequest(cursor) {
      return isDemoFeed()
        ? api.request("demoHistory", {query:historyQuery, cursor:cursor})
        : api.request("history", {id:selected, filter:historyFilter, query:historyQuery, cursor:cursor});
    }
    async function checkHistoryHead() {
      if (!selected || preview || !historyExpanded || historyRequests) return;
      var token = ++historyToken, id = selected;
      ++historyRequests;
      var result;
      try {
        result = await historyRequest(null);
      } finally { --historyRequests; }
      if (!alive || token !== historyToken || id !== selected || preview || !historyExpanded) return;
      historyHeadRows = result.rows;
      if (!isDemoFeed() && current()) {
        var active = function() { return alive && token === historyToken && id === selected && !preview; };
        await research.prepare([],current(),active);
        if (!active()) return;
      }
      updateNewFindsForView();
      // Relative-age filters continue to age even while an older page is open.
      renderHistory();
    }
    function safePhoto(s) {
      try {
        var u = new URL(s);
        return u.protocol === "https:" &&
          !u.port &&
          !u.username &&
          !u.password &&
          (u.hostname === "vinted.net" || u.hostname.endsWith(".vinted.net"))
          ? u.href
          : null;
      } catch (e) {
        return null;
      }
    }
    function opportunitySummary(result) {
      var camera = result.camera, opportunity = result.opportunity;
      if (!camera && !opportunity) return '';
      var title = opportunity && opportunity.decision === 'below_target' ? 'Below profit target' : opportunity && opportunity.eligibleForProfitAlert && opportunity.economicStatus === 'supported_estimate' ? 'Profit target met by estimate' : 'Review needed';
      var rows = [];
      if (camera && camera.model && camera.model.label) rows.push(['Model', camera.model.label]);
      if (opportunity) {
        rows.push(['Estimated profit', Number.isSafeInteger(opportunity.estimatedProfitPence) ? money(opportunity.estimatedProfitPence) + (opportunity.economicStatus === 'provisional_estimate' ? ' · provisional' : '') : 'Unknown']);
        if (Number.isSafeInteger(opportunity.minProfitPence)) rows.push(['Target profit', money(opportunity.minProfitPence)]);
        if (Number.isSafeInteger(opportunity.landedCostPence)) rows.push(['Estimated total cost', money(opportunity.landedCostPence)]);
        if (Number.isSafeInteger(opportunity.resaleValuePence)) rows.push(['Resale estimate', money(opportunity.resaleValuePence)]);
      }
      return '<section class="monitor-opportunity" aria-label="Camera review"><strong>' + esc(title) + '</strong><dl class="monitor-rule-list">' + rows.map(function (row) { return '<div><dt>' + esc(row[0]) + '</dt><dd>' + esc(row[1]) + '</dd></div>'; }).join('') + '</dl>' +
        (opportunity && opportunity.economicStatus === 'unknown' ? '<p>Checkout costs or resale evidence are still needed to estimate profit.</p>' : '') +
        (opportunity && opportunity.economicStatus === 'provisional_estimate' ? '<p>This estimate uses assumptions that still need checking.</p>' : '') + '</section>';
    }
    function resaleGuideIsStale(guide, now) {
      if (!guide || !['estimate','needs_review'].includes(guide.status)) return false;
      var asOf = Date.parse(guide.asOf), until = Date.parse(guide.validUntil);
      if (typeof guide.validUntil === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(guide.validUntil)) until += 86400000 - 1;
      return !Number.isFinite(asOf) || !Number.isFinite(until) || asOf > now || until < now || now - asOf > 30 * 86400000;
    }
    function resaleSummary(row) {
      var guide = row.resaleGuide;
      if (!guide || typeof guide !== 'object' || Array.isArray(guide)) return opportunitySummary(row.result);
      var amount = function(value) { return Number.isSafeInteger(value) && Math.abs(value) <= 100000000; };
      var shortMoney = function(value) {
        return (value < 0 ? '−' : '') + '£' + (Math.abs(value) / 100).toFixed(value % 100 ? 2 : 0);
      };
      var range = function(low, high, format) { return format(low) + (low === high ? '' : '–' + format(high)); };
      var percent = function(value) { return (value < 0 ? '−' : '') + Math.abs(value).toFixed(1).replace(/\.0$/, '') + '%'; };
      var date = function(value) {
        return typeof value === 'string' && Number.isFinite(Date.parse(value))
          ? new Date(value).toLocaleDateString('en-GB', {day:'numeric', month:'short', year:'numeric'}) : '';
      };
      // A tab can remain open past a guide's validity. Old numbers must not keep
      // their buying signal while the next server refresh is still pending.
      if (resaleGuideIsStale(guide, Date.now())) {
        return '<section class="monitor-resale monitor-resale-unavailable" aria-label="Resale estimate"><p><strong>Resale not yet valued</strong><span>Price evidence needs refreshing.</span></p></section>';
      }
      if (!['estimate','needs_review'].includes(guide.status)) {
        return '<section class="monitor-resale monitor-resale-unavailable" aria-label="Resale estimate"><p><strong>Resale not yet valued</strong><span>' + esc(typeof guide.reason === 'string' ? guide.reason : 'A matching resale guide is still needed.') + '</span></p></section>';
      }
      var hasRange = amount(guide.resaleLowPence) && amount(guide.resaleHighPence) && guide.resaleLowPence > 0 && guide.resaleHighPence >= guide.resaleLowPence;
      var scenario = guide.scenarios && guide.scenarios[resaleScenario];
      var hasProfit = guide.status === 'estimate' && hasRange && scenario && amount(scenario.profitLowPence) && amount(scenario.profitHighPence) && scenario.profitHighPence >= scenario.profitLowPence && Number.isFinite(scenario.marginLowPercent) && Number.isFinite(scenario.marginHighPercent) && scenario.marginHighPercent >= scenario.marginLowPercent && scenario.marginHighPercent <= 100;
      var grades = ['big_bargain','decent_flip','small_margin','risk_of_loss','likely_loss','needs_review'];
      var grade = hasProfit && grades.includes(scenario.grade) ? scenario.grade : 'needs_review';
      var label = hasProfit ? {big_bargain:'Potential big bargain',decent_flip:'Potential decent flip',small_margin:'Small margin',risk_of_loss:'Risk of loss',likely_loss:'Likely loss',needs_review:'Needs review'}[grade] : 'Check listing details';
      var rows = [], costs = scenario && scenario.costs || {};
      if (guide.modelLabel) rows.push(['Model', String(guide.modelLabel)]);
      if (guide.configurationLabel) rows.push(['Valued as', String(guide.configurationLabel)]);
      if (scenario && amount(scenario.landedCostPence)) rows.push(['Purchase with buyer costs', shortMoney(scenario.landedCostPence)]);
      [['buyerFeePence','Buyer protection allowance'], ['inboundShippingPence','Delivery to you'], ['outboundShippingPence','Resale delivery'], ['packagingPence','Packaging'], ['riskReservePence','Contingency']].forEach(function(field) {
        if (amount(costs[field[0]])) rows.push([field[1], shortMoney(costs[field[0]])]);
      });
      if (Number.isSafeInteger(costs.sellingFeeBps) && costs.sellingFeeBps >= 0 && costs.sellingFeeBps <= 10000) {
        rows.push(['Selling fee allowance', percent(costs.sellingFeeBps / 100) + (amount(costs.sellingFixedFeePence) && costs.sellingFixedFeePence ? ' + ' + shortMoney(costs.sellingFixedFeePence) : '')]);
      }
      var sources = (Array.isArray(guide.sources) ? guide.sources : []).slice(0, 12).map(function(source) {
        if (!source || typeof source !== 'object' || typeof source.url !== 'string') return '';
        var url;
        try {
          url = new URL(source.url);
          if (url.protocol !== 'https:' || !['www.ebay.co.uk','ebay.co.uk'].includes(url.hostname) || url.username || url.password || url.port || url.search || url.hash || !/^\/itm\/\d+$/.test(url.pathname)) return '';
        } catch (_) { return ''; }
        var description = [date(source.soldAt), amount(source.itemPricePence) && source.itemPricePence > 0 ? shortMoney(source.itemPricePence) : '', source.sellerType === 'business' ? 'Business seller' : source.sellerType === 'private' ? 'Private seller' : ''].filter(Boolean).join(' · ');
        return '<li><a target="_blank" rel="noopener noreferrer" href="' + esc(url.href) + '">eBay price reference' + (description ? ' · ' + esc(description) : '') + '</a>' + (typeof source.notes === 'string' && source.notes ? '<span>' + esc(source.notes.slice(0, 600)) + '</span>' : '') + '</li>';
      }).filter(Boolean);
      var assumptions = (Array.isArray(guide.assumptions) ? guide.assumptions : []).filter(function(value) { return typeof value === 'string' && value; }).slice(0, 12);
      var confidence = guide.confidence === 'medium' ? 'Medium confidence' : 'Limited price evidence';
      return '<section class="monitor-resale" aria-label="Resale estimate"><div class="monitor-resale-heading"><p><span>' + (guide.status === 'needs_review' ? 'Resale if working' : 'Estimated resale') + '</span><strong>' + (hasRange ? esc(range(guide.resaleLowPence, guide.resaleHighPence, shortMoney)) : 'Not yet valued') + '</strong></p><span class="monitor-deal-label" data-grade="' + grade + '">' + esc(label) + '</span></div>' +
        (hasProfit ? '<dl class="monitor-resale-figures"><div><dt>Est. profit</dt><dd>' + esc(range(scenario.profitLowPence, scenario.profitHighPence, shortMoney)) + '</dd></div><div><dt>Est. margin</dt><dd>' + esc(range(scenario.marginLowPercent, scenario.marginHighPercent, percent)) + '</dd></div></dl><p class="monitor-resale-condition">' + (guide.configurationLabel ? esc(String(guide.configurationLabel)) + ' · ' : '') + 'Assumes working condition and the costs below.</p>' : '<p class="monitor-resale-condition">' + esc(typeof guide.reason === 'string' ? guide.reason : 'Check condition and included items before estimating profit.') + '</p>') +
        '<details class="monitor-resale-details"><summary>Estimate breakdown</summary><p class="monitor-resale-evidence-note">' + esc(confidence + (date(guide.asOf) ? ' · Checked ' + date(guide.asOf) : '')) + '</p>' +
        (rows.length ? '<dl class="monitor-rule-list">' + rows.map(function(pair) { return '<div><dt>' + esc(pair[0]) + '</dt><dd>' + esc(pair[1]) + '</dd></div>'; }).join('') + '</dl>' : '') +
        (typeof guide.notes === 'string' && guide.notes ? '<p>' + esc(guide.notes.slice(0, 1000)) + '</p>' : '') +
        (assumptions.length ? '<ul class="monitor-resale-assumptions">' + assumptions.map(function(value) { return '<li>' + esc(value.slice(0, 600)) + '</li>'; }).join('') + '</ul>' : '') +
        '<p>Margin is estimated profit divided by resale value. Figures are before income tax; actual fees, delivery and condition may change the result.</p>' +
        (sources.length ? '<h4>Price evidence</h4><ul class="monitor-resale-sources">' + sources.join('') + '</ul>' : '') + '</details></section>';
    }
    function pricingPanel(row, isPreview, quote) {
      if (isPreview || isDemoFeed() || !current()) return resaleSummary(row);
      var panel = research.panel(row,current(),quote);
      var guide = row.resaleGuide;
      if (current().recipe.productType && current().recipe.productType !== "camera") return panel;
      if (!guide) return resaleSummary(row) + panel;
      if (quote.price && guide.status === "estimate")
        return panel + '<details class="monitor-guide-alternative"><summary>Camera guide and cost range</summary>'+resaleSummary(row)+'</details>';
      if (guide.status === "unavailable" && quote.price) return panel;
      return resaleSummary(row) + panel;
    }
    function cards(rows, isPreview, prices) {
      var demo = isDemoFeed();
      if (!isPreview) rows = rows.filter(function(row) { return row.result && row.result.status === "match"; });
      if (!rows.length) {
        $(".monitor-feed").innerHTML =
          '<div class="monitor-empty"><div class="monitor-radar" aria-hidden="true">◎</div><h3>' + (historyRows.length ? 'No loaded finds match' : 'No finds to show') + '</h3><p>' +
          (historyRows.length ? 'Try a different brand or price, or use Clear filters.' + (historyCursor ? ' Load older finds below to check more listings.' : '') :
            demo && historyCursor ? "No eligible camera listings on this page. Load older finds to continue through the shared feed." :
            historyQuery ? "No matches for this search. Try a different model, title or listing ID." :
            demo ? "No recent listings are available in the shared staging feed. The source status above shows when collection last succeeded." :
            historyFilter === "saved" ? "Save listings to keep a shortlist here. This saves in RETRADE, not in your Vinted favourites." :
            historyFilter === "new" ? "You have no unread confirmed matches." :
            data.source.status === "blocked" ? "Your searches are saved, but the live listing source is not connected. No items have been invented or imported from Discord." :
            !current()?.enabled ? "This monitor is paused. Resume it in Monitors to collect new matches." :
            !data.connection?.automatic ? "Your search is saved. Open Settings to check catalogue access and start automatic searches." :
            "New matching listings will appear here.") +
          "</p></div>";
        return;
      }
      var previousDay = {match:"",pending:""};
      var rendered = rows
        .map(function (row, index) {
          var l = row.listing,
            photos = (l.imageUrls || []).map(safePhoto).filter(Boolean).slice(0, 8),
            photo = photos[0],
            id = /^[1-9]\d{0,19}$/.test(l.id) ? l.id : null;
          var day = isPreview ? "Example layout" : new Date(row.observed_at).toLocaleDateString("en-GB", {day:"numeric",month:"long",year:"numeric"});
          var group = !isPreview && row.result.status === "pending" ? "pending" : "match";
          var heading = (!isPreview && /^price-/.test(viewFilters.sort)) || day === previousDay[group] ? "" : '<h2 class="monitor-day">' + esc(day) + '</h2>'; previousDay[group] = day;
          var markup = (
            heading + '<article class="monitor-card monitor-listing" data-listing="' + esc(l.id) + '">' +
            (photo
              ? '<img loading="lazy" referrerpolicy="no-referrer" alt="" src="' +
                esc(photo) +
                '">'
              : '<div class="monitor-photo-empty" aria-hidden="true">' +
                (isPreview ? "EXAMPLE" : "NO PHOTO") +
                "</div>") +
            '<div><div class="monitor-section-title"><span class="monitor-state">' +
            (isPreview
              ? "Example · not a live listing"
              : demo ? "Public listing · read-only preview"
              : l.captureMode === "session_check"
                ? (row.result.status === "pending" ? "Connection sample · needs details" : "Connection sample · no alert")
              : row.baseline
                ? "Initial baseline · no alert"
                : row.result.status === "pending"
                  ? "Needs listing details"
                  : row.read_at ? "Viewed" : "Unread match") +
            "</span><strong>" +
            money(l.itemPricePence) +
            "</strong></div><h3>" +
            esc(l.title || "Untitled listing") +
            '</h3><p class="monitor-meta">' +
            esc(l.brand || "Brand unknown") +
            " · " +
            esc(conditionNames[l.condition] || l.condition || "Condition unknown") +
            '</p>' + (demo || !l.seller?.username && l.seller?.rating == null && l.seller?.reviews == null ? '' : '<p class="monitor-meta">Seller ' +
            esc((l.seller && l.seller.username) || "unknown") +
            " · " +
            esc(
              l.seller && l.seller.rating != null
                ? l.seller.rating + "/5"
                : "Rating unknown",
            ) +
            " · " +
            esc(
              l.seller && l.seller.reviews != null
                ? l.seller.reviews + " reviews"
                : "Review count unknown",
            ) +
            '</p>') + pricingPanel(row,isPreview,prices?.[index]) + '<details class="monitor-item-details"><summary>' + (demo ? 'Photos &amp; listing details' : 'Description &amp; photos') + '</summary><p>' +
            esc(demo ? "Open Vinted for the full description and current availability." : l.description || "Description not supplied by the catalogue.") +
            '</p><p class="monitor-meta">Buyer fee and delivery: not verified. Check availability and the final total on Vinted.</p>' +
            (photos.length > 1 ? '<details class="monitor-gallery"><summary>' + photos.length + ' listing photos</summary><div>' + photos.map(function (src) {
              return '<img loading="lazy" referrerpolicy="no-referrer" alt="Listing photo" src="' + esc(src) + '">';
            }).join('') + '</div></details>' : '') +
            (!isPreview && l.sourceUpdatedAt ? '<p class="monitor-meta">Updated on Vinted ' + esc(time(l.sourceUpdatedAt)) + '</p>' : '') +
            (!isPreview && !demo && current()?.recipe.productType && !current().recipe.benchmark
              ? '<button class="btn btn-secondary" data-action="refine" data-listing="'+esc(l.id)+'">Exclude a phrase from this title</button>' : '') +
            "</details>" +
            ((row.result.warnings || []).length
              ? '<p class="monitor-warning">Check: ' +
                esc(row.result.warnings.join(", ").replaceAll("_", " ")) +
                "</p>"
              : "") +
            '<div class="monitor-item-actions"><small>' +
            (isPreview
              ? "Preview only"
              : demo ? "Found " + esc(time(row.observed_at))
              : (row.result.status === "match" ? "Confirmed " + esc(time(row.confirmed_at || row.observed_at)) : "First seen " + esc(time(row.observed_at)))) +
            "</small>" +
            (id && !isPreview
              ? '<a class="btn btn-primary"' + (demo ? '' : ' data-action="view-item"') + ' data-listing="' + id + '" target="_blank" rel="noopener noreferrer" href="https://www.vinted.co.uk/items/' +
                id +
                '">View on Vinted ↗</a>' + (demo ? '' : '<button class="btn btn-secondary" data-action="save-item" data-listing="' + id + '" aria-pressed="' + !!row.saved + '">' + (row.saved ? 'Saved' : 'Save') + '</button><button class="btn btn-secondary" data-action="read-item" data-listing="' + id + '">' + (row.read_at ? 'Mark unread' : 'Mark read') + '</button>')
              : "") +
            "</div></div></article>"
          );
          return markup;
        })
        .join("");
      $(".monitor-feed").innerHTML = rendered;
    }
    function stats(result) {
      var c = result.comparison;
      comparison = c;
      $('[data-action="export"]').disabled = !c.rows.length;
      $(".monitor-stats").innerHTML = [
        ["Discord IDs", c.observedDiscordIds],
        ["Seen by both", c.pairedIds],
        ["Discord only", c.discordOnly],
        ["RETRADE only", c.retradeOnly],
      ]
        .map(function (x) {
          return (
            "<div><strong>" + x[1] + "</strong><span>" + x[0] + "</span></div>"
          );
        })
        .join("");
      var note = result.truncated
        ? "Recent sample only; exported rows are not a full-history audit. "
        : "";
      if (result.baselineReady === false) note += "Initial baseline is not complete. These observations do not establish detection coverage. ";
      note +=
        result.baselineExclusions +
        " baseline observations excluded. " +
        (c.pairedIds
          ? "Median RETRADE − Discord: " +
            (c.medianDifferenceMs / 1000).toFixed(1) +
            "s; p95: " + (c.p95DifferenceMs / 1000).toFixed(1) +
            "s. Negative means RETRADE was earlier."
          : "No paired timings yet. Coverage and speed are unproven.");
      $(".monitor-comparison-rows").innerHTML =
        '<p class="monitor-meta">' +
        esc(note) +
        "</p>" +
        c.rows
          .slice(0, 15)
          .map(function (r) {
            return (
              '<div class="monitor-compare-row"><span>' +
              esc(r.listingId) +
              "</span><span>" +
              (!r.retradeAt
                ? "Discord only"
                : !r.discordAt
                  ? "RETRADE only"
                  : (r.differenceMs / 1000).toFixed(1) + "s") +
              "</span></div>"
            );
          })
          .join("");
    }
    function exportComparison() {
      if (!comparison || !comparison.rows.length) return;
      var rows = [["listing_id", "retrade_observed_at_utc", "discord_observed_at_utc", "retrade_minus_discord_ms"]];
      comparison.rows.forEach(function (r) { rows.push([r.listingId, r.retradeAt, r.discordAt, r.differenceMs]); });
      var csv = rows.map(function (r) { return r.map(function (v) { return '"' + String(v == null ? '' : v).replaceAll('"', '""') + '"'; }).join(','); }).join('\r\n');
      var url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      var a = document.createElement('a'); a.href = url; a.download = 'retrade-monitor-comparison-sample.csv'; a.click();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }
    async function loadFeed() {
      if (isDemoFeed() || !selected || preview) return;
      var token = ++feedToken,
        id = selected;
      var result = await api.request("feed", { id: id });
      if (!alive || token !== feedToken || id !== selected || preview) return;
      stats(result);
    }
    function examples() {
      if (isDemoFeed()) return;
      preview = !preview;
      lastFeed = null;
      ++feedToken; ++historyToken;
      setNewFindsAvailable(false);
      $(".monitor-feed-note").textContent = preview
        ? "EXAMPLES ONLY · fictional listings, never saved or notified."
        : "";
      $('[data-action="preview"]').textContent = preview
        ? "Back to live feed"
        : "Preview example cards";
      if (!preview) return loadHistory(false);
      $('[data-action="more"]').hidden = true;
      cards(
        [
          {
            listing: {
              id: "1",
              title: "Canon EOS 600D with kit lens",
              itemPricePence: 8500,
              brand: "Canon",
              condition: "good",
              seller: { username: "Example seller", reviews: 28, rating: 4.8 },
            },
            result: { warnings: [] },
          },
          {
            listing: {
              id: "2",
              title: "Canon Rebel T3 · untested",
              itemPricePence: 6500,
              brand: "Canon",
              seller: { reviews: 0 },
            },
            result: { warnings: ["untested", "zero reviews"] },
          },
        ],
        true,
      );
    }
    function openDialog(html) {
      ++dialogSerial;
      if (dialog) dialog.remove();
      var ownDialog = document.createElement("dialog");
      ownDialog.className = "monitor-dialog";
      ownDialog.innerHTML = html;
      dialog = ownDialog;
      root.appendChild(ownDialog);
      ownDialog.addEventListener("close", function () {
        this.remove();
        if (dialog === this) dialog = null;
      });
      ownDialog.querySelector("[data-close]").onclick = function () { ownDialog.close(); };
      if (window.rtSheets?.show) window.rtSheets.show(ownDialog);
      else {
        ownDialog.showModal();
        const head = ownDialog.querySelector("h2");
        let origin;
        head?.addEventListener("pointerdown",function(e) {
          if (!e.isPrimary || e.button !== 0 || !matchMedia("(max-width:700px)").matches) return;
          origin = e.clientY;
          head.setPointerCapture(e.pointerId);
        });
        head?.addEventListener("pointermove",function(e) {
          if (origin != null && e.isPrimary) ownDialog.style.translate = "0 "+Math.max(0,e.clientY-origin)+"px";
        });
        head?.addEventListener("lostpointercapture",function(){origin=null;ownDialog.style.translate="";});
        head?.addEventListener("pointerup",function(e){
          if (origin != null && e.isPrimary && e.clientY-origin>86) ownDialog.close();
        });
      }
      return ownDialog;
    }
    function searchFilterSummary(search) {
      var rows = [["Search", search.searchText || "All items within these filters"], ["Price", money(search.minPricePence) + "–" + (search.maxPricePence === null ? "No cap" : money(search.maxPricePence))], ["Order", "Newest first"], ["Market", "United Kingdom · GBP"]];
      var facets = search.facets || {}, names = {catalogIds:"Category IDs", brandIds:"Brand IDs", statusIds:"Condition IDs", sizeIds:"Size IDs", colorIds:"Colour IDs", materialIds:"Material IDs", videoGamePlatformIds:"Platform IDs"};
      Object.keys(names).forEach(function (key) {
        if (Array.isArray(facets[key]) && facets[key].length) rows.push([names[key], facets[key].join(", ")]);
      });
      return '<dl class="monitor-rule-list">' + rows.map(function (row) { return '<div><dt>' + esc(row[0]) + '</dt><dd>' + esc(row[1]) + '</dd></div>'; }).join('') + '</dl><a target="_blank" rel="noopener noreferrer" href="' + esc(safeSearchLink(search.canonicalUrl) || "") + '">Open this search on Vinted ↗</a>';
    }
    function recipeSummary(recipe, search) {
      var rows = [["Search", recipe.searchUrl ? "Saved Vinted URL" : recipe.searchTerms.join(" / ")], ["Price", money(recipe.minPricePence) + "–" + (recipe.maxPricePence === null ? "No cap" : money(recipe.maxPricePence))], ["Models or phrases", recipe.models.concat(recipe.customModels).join(", ") || (recipe.cameraMode === 'models' ? "Recognised camera models" : recipe.cameraMode === 'review' ? "Cameras needing manual review" : "All matching search results")]];
      if (Number.isSafeInteger(recipe.minProfitPence)) rows.push(["Saved profit target", money(recipe.minProfitPence)]);
      var policy = data && data.cameraPolicy;
      if (recipe.cameraMode && policy && Number.isSafeInteger(policy.highSpendThresholdPence) && Number.isSafeInteger(policy.highSpendMinProfitPence))
        rows.push(["Camera profit rule", "At least " + money(policy.highSpendMinProfitPence) + " when purchase and preparation costs exceed " + money(policy.highSpendThresholdPence)]);
      rows.push(["Price-band checks", recipe.sourcePriceMode === 'isolated' ? 'Separate price band' : 'Share compatible searches']);
      if (recipe.titleRejectTerms && recipe.titleRejectTerms.length) rows.push(["Exclude titles", recipe.titleRejectTerms.join(", ")]);
      if (recipe.conditions && recipe.conditions.length) rows.push(["Reported condition", recipe.conditions.join(", ").replaceAll('_', ' ')]);
      if (recipe.warningTerms && recipe.warningTerms.length) rows.push(["Flag for review", recipe.warningTerms.join(", ")]);
      if (recipe.bundleMode && recipe.bundleMode !== 'any') rows.push(["Two-lens bundles", recipe.bundleMode === 'require' ? "Required" : "Excluded"]);
      if (recipe.modelMaxPricePence && Object.keys(recipe.modelMaxPricePence).length) rows.push(["Model price limits", Object.keys(recipe.modelMaxPricePence).map(function (key) { return key + " " + money(recipe.modelMaxPricePence[key]); }).join(", ")]);
      if (recipe.kitAllowancePence) rows.push(["Kit lens allowance", money(recipe.kitAllowancePence)]);
      return '<dl class="monitor-rule-list">' + rows.map(function (row) { return '<div><dt>' + esc(row[0]) + '</dt><dd>' + esc(row[1]) + '</dd></div>'; }).join('') + '</dl>' +
        (search ? searchFilterSummary(search) : '') + (recipe.setupRequired ? '<p>Recovered draft: original rules are still needed before this can run.</p>' : '');
    }
    function exportSettings() {
      var snapshot = {format:'retrade-monitor-settings', version:1, exportedAt:new Date().toISOString(), monitors:portableMonitors(data)};
      var url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2) + '\n'], {type:'application/json'}));
      var a = document.createElement('a'); a.href = url; a.download = 'retrade-monitor-settings-' + snapshot.exportedAt.slice(0, 10) + '.json'; a.click();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      message(snapshot.monitors.length + ' monitor settings exported.');
    }
    function restorePreview(rows) {
      var available = Math.max(0, 30 - data.monitors.length);
      var ownDialog = openDialog('<div class="monitor-editor"><div class="monitor-section-title"><h2>Restore monitor settings</h2><button type="button" class="btn btn-secondary" data-close aria-label="Close import preview">Close</button></div><p>' + rows.length + ' monitor' + (rows.length === 1 ? '' : 's') + ' will be added as paused copies, with alerts off. Your existing monitors remain in place.</p><div class="monitor-import-preview">' +
        rows.map(function (row) { return '<details><summary>' + esc(row.name) + (row.archived ? ' · archived' : '') + '</summary>' + recipeSummary(row.recipe, row.search) + '</details>'; }).join('') +
        '</div><p class="monitor-restore-status" role="status" aria-live="polite"></p><p class="monitor-form-error" role="alert">' + (rows.length > available ? 'There is room for ' + available + ' more monitors in this account. This file contains ' + rows.length + '.' : '') + '</p><button class="btn btn-primary" type="button" data-restore' + (rows.length > available ? ' disabled' : '') + '>Restore ' + rows.length + ' paused monitor' + (rows.length === 1 ? '' : 's') + '</button></div>');
      var busy = false, attempted = false;
      ownDialog.addEventListener('cancel', function (event) { if (busy) event.preventDefault(); });
      ownDialog.querySelector('[data-restore]').onclick = async function () {
        if (busy || attempted) return;
        attempted = true; busy = true;
        var button = this, close = ownDialog.querySelector('[data-close]'), count = 0;
        button.disabled = true; close.disabled = true;
        try {
          for (var row of rows) {
            if (!alive) return;
            ownDialog.querySelector('.monitor-restore-status').textContent = 'Restoring ' + (count + 1) + ' of ' + rows.length + '…';
            await api.request('save', {id:null, revision:null, name:row.name, recipe:row.recipe, archived:row.archived, enabled:false, notifications:false});
            count++;
          }
          if (!alive) return;
          await refresh();
          ownDialog.close();
          message(count + ' monitor' + (count === 1 ? '' : 's') + ' restored paused. Review their settings before enabling alerts.');
        } catch (e) {
          if (!alive) return;
          ownDialog.querySelector('.monitor-restore-status').textContent = count + ' of ' + rows.length + ' restores confirmed.';
          ownDialog.querySelector('.monitor-form-error').textContent = e.message + ' Check your monitor list before importing again. No further restores were attempted.';
          try { await refresh(); } catch (_) { /* Keep the original restore error visible. */ }
        } finally {
          busy = false; close.disabled = false;
        }
      };
    }
    settingsFiles.querySelector('input[type="file"]').onchange = async function (event) {
      if (!data || isDemoFeed()) return;
      var file = event.target.files && event.target.files[0];
      var serial = ++settingsReadSerial, expectedDialog = dialogSerial;
      event.target.value = '';
      if (!file) return;
      try {
        if (file.size > 1024 * 1024) throw new Error('Choose a monitor settings file smaller than 1 MB.');
        var raw;
        try { raw = JSON.parse(await file.text()); } catch (_) { throw new Error('This file is not valid JSON. Choose a RETRADE monitor settings file.'); }
        var rows = portableMonitors(raw);
        await Promise.all(rows.map(async function (row) {
          if (!row.recipe.searchUrl) return;
          var result = await api.request('parseSearchUrl', {url:row.recipe.searchUrl});
          if (!result.search || row.recipe.minPricePence !== result.search.minPricePence || row.recipe.maxPricePence !== result.search.maxPricePence) throw new Error('The price rules do not match the saved URL for “' + row.name + '”.');
          row.recipe.searchUrl = result.search.canonicalUrl;
          row.search = result.search;
        }));
        if (alive && serial === settingsReadSerial && expectedDialog === dialogSerial) restorePreview(rows);
      } catch (e) { if (serial === settingsReadSerial && expectedDialog === dialogSerial) message(e.message, true); }
    };
    async function cameraStarterPreview() {
      var expectedDialog = dialogSerial;
      var result = await api.request('cameraPresets');
      if (!alive || expectedDialog !== dialogSerial) return;
      if (!Array.isArray(result.presets) || !result.presets.length) throw new Error('The camera starter set is not available yet.');
      var available = result.presets.filter(function (entry) { return !data.monitors.some(function (m) { return m.preset_key === entry.key; }); });
      var ownDialog = openDialog('<div class="monitor-editor"><div class="monitor-section-title"><h2>Camera starter set</h2><button type="button" class="btn btn-secondary" data-close aria-label="Close camera starters">Close</button></div><p>Camera searches grouped by asking price, plus a broad review monitor. New monitors are added paused, with alerts off. Existing starter monitors keep your settings.</p>' +
        (result.asOf ? '<p class="monitor-meta">Starter rules dated ' + esc(result.asOf) + '.</p>' : '') + '<div class="monitor-import-preview">' +
        result.presets.map(function (entry) { var saved = !available.includes(entry); return '<details><summary>' + esc(entry.data.name) + (saved ? ' · already added' : '') + '</summary>' + recipeSummary(entry.data.recipe) + (entry.metadata && entry.metadata.note ? '<p>' + esc(entry.metadata.note) + '</p>' : '') + '</details>'; }).join('') +
        (Array.isArray(result.models) && result.models.length ? '<details><summary>Models covered (' + result.models.length + ')</summary><p>' + result.models.map(function (model) { return esc(model.label); }).join(', ') + '</p></details>' : '') +
        '</div><p class="monitor-form-error" role="alert"></p><button class="btn btn-primary" type="button" data-install' + (!available.length ? ' disabled' : '') + '>' + (available.length ? 'Add ' + available.length + ' paused camera monitors' : 'All starter monitors are already added') + '</button></div>');
      var busy = false;
      ownDialog.addEventListener('cancel', function (event) { if (busy) event.preventDefault(); });
      ownDialog.querySelector('[data-install]').onclick = async function () {
        if (busy) return;
        busy = true; this.disabled = true;
        var button = this, close = ownDialog.querySelector('[data-close]'); close.disabled = true;
        try {
          var installed = await api.request('installCameraPresets');
          if (!alive) return;
          await refresh(); ownDialog.close();
          message(installed.message || 'Camera starter monitors added paused. Review the rules before enabling alerts.');
        } catch (e) {
          if (alive) ownDialog.querySelector('.monitor-form-error').textContent = e.message;
        } finally { busy = false; button.disabled = false; close.disabled = false; }
      };
    }
    function acceptSavedMonitor(saved) {
      if (!saved || !saved.id || !Number.isSafeInteger(saved.revision) || !data) return;
      // An immediate second edit must use the revision just acknowledged by
      // the server, even when the following status request is still pending.
      var index = data.monitors.findIndex(function(m){return m.id===saved.id;});
      if (index < 0) data.monitors.push(saved);
      else if (data.monitors[index].revision < saved.revision)
        data.monitors[index] = Object.assign({}, data.monitors[index], saved);
    }
    function refine(m, row) {
      if (!m || !row || m.recipe.benchmark || m.archived || !m.recipe.productType) return;
      var title = String(row.listing.title || "");
      var popup = openDialog('<form class="monitor-editor"><div class="monitor-section-title"><h2>Refine '+esc(m.name)+'</h2>' +
        '<button type="button" class="btn btn-secondary" data-close>Cancel</button></div><strong>'+esc(title)+'</strong>' +
        '<label>Exclude titles containing<input name="phrase" type="text" required maxlength="100" autocomplete="off" placeholder="e.g. box only"></label>' +
        '<p>Choose a word or phrase from this title. RETRADE will skip future matches containing it in this search only. Saving restarts the search silently. You can remove the phrase in Edit search.</p>' +
        '<p role="alert" class="monitor-form-error"></p><button class="btn btn-primary" type="submit">Exclude phrase</button></form>');
      var form = popup.querySelector("form");
      form.onsubmit = async function(event) {
        event.preventDefault();
        var phrase = form.elements.phrase.value.trim().replace(/\s+/g," ");
        var button = form.querySelector('[type="submit"]');
        if (button.disabled) return;
        try {
          var words = phrase.replace(/[.*+?^$()|[\]{}\\]/g,"\\$&");
          if (phrase.includes(",") || !/[\p{L}\p{N}]/u.test(phrase) ||
              !new RegExp("(^|[^\\p{L}\\p{N}])"+words+"([^\\p{L}\\p{N}]|$)","iu").test(title.replace(/\s+/g," ")))
            throw new Error("Use a complete word or phrase from this title.");
          var excluded = m.recipe.titleRejectTerms || [];
          if (excluded.some(function(t){return t.toLowerCase() === phrase.toLowerCase();})) throw new Error("Already excluded.");
          if (excluded.length >= 100) throw new Error("Remove an exclusion before adding another.");
          if (m.id !== selected || current()?.revision !== m.revision) throw new Error("Search changed. Open this listing again.");
          button.disabled = true;
          var result = await api.request("save", {id:m.id, name:m.name, revision:m.revision, enabled:m.enabled,
            archived:false, notifications:m.notifications, recipe:Object.assign({},m.recipe,{titleRejectTerms:excluded.concat(phrase)})});
          if (!alive) return;
          acceptSavedMonitor(result.monitor);
          if (popup.open) popup.close();
          if (selected === m.id) { clearFeed(); await refresh(); message("Exclusion saved to "+m.name+"."); }
        } catch (error) {
          if (popup.isConnected && popup.open) form.querySelector('[role="alert"]').textContent=error.message;
          else if (alive) message(error.message,true);
        } finally { button.disabled=false; }
      };
    }
    function editor(m, duplicate, initialType) {
      var editing = m && !duplicate,
        recipe = m ? m.recipe : {kind:"custom", models:[], customModels:[], searchTerms:[], minPricePence:0, maxPricePence:10000, warningTerms:[], titleRejectTerms:[]};
      var ownDialog = openDialog(
        '<form class="monitor-editor"><div class="monitor-section-title"><h2>' + (editing ? "Edit monitor" : "New monitor") +
        '</h2><button type="button" class="btn btn-secondary" data-close aria-label="Close builder">Close</button></div><label>Name<input name="name" maxlength="80" required value="' +
        esc(m ? (duplicate ? m.name + " copy" : m.name) : "") +
        '"></label><label>Search method<select name="sourceMode"><option value="keywords">Keywords</option><option value="url"' + (recipe.searchUrl ? ' selected' : '') + '>Saved Vinted URL</option></select></label><p class="monitor-source-help"></p><div class="monitor-keyword-fields"><label>Search terms (comma separated, up to 3)<input name="terms" value="' +
        esc(recipe.searchTerms.join(", ")) +
        '" placeholder="e.g. MacBook Air"></label></div><div class="monitor-url-fields"><label>Vinted UK search URL<input name="searchUrl" type="url" maxlength="4096" value="' + esc(recipe.searchUrl || '') +
        '" placeholder="https://www.vinted.co.uk/catalog?…" autocomplete="off" spellcheck="false"></label><button class="btn btn-secondary" type="button" data-read-filters>Read search filters</button><section class="monitor-url-preview" aria-label="Saved search filters" aria-live="polite"><p>Paste a catalogue search to see its filters.</p></section></div><label>Model names / matching phrases (comma separated)<textarea name="models" rows="3" placeholder="e.g. MacBook Air, MacBook Pro">' +
        esc(recipe.models.concat(recipe.customModels).join(", ")) +
        '</textarea></label><p class="monitor-model-help"></p><div class="monitor-price-fields"><label>Minimum £<input name="min" type="number" min="0" max="1000000" step="0.01" required value="' +
        recipe.minPricePence / 100 +
        '"></label><label>Maximum £ (blank = no cap)<input name="max" type="number" min="0" max="1000000" step="0.01" value="' +
        (recipe.maxPricePence == null ? "" : recipe.maxPricePence / 100) +
        '"></label></div><label>Price-band checks<select name="sourcePriceMode"><option value="shared">Share compatible searches</option><option value="isolated"' + (recipe.sourcePriceMode === 'isolated' ? ' selected' : '') + '>Check this price band separately</option></select></label><p>Separate checks help a quieter price band stay visible in a busy category. They use more requests, so other searches may wait longer.</p><label>Exclude titles containing (comma separated)<textarea name="titleRejectTerms" rows="2" placeholder="e.g. box only, wanted, faulty"' + (recipe.benchmark ? ' disabled' : '') + '>' +
        esc((recipe.titleRejectTerms || []).join(", ")) +
        '</textarea></label>' + (recipe.benchmark ? '<p>This comparison monitor keeps every matching title. Use warning words to flag an item for review.</p>' : '<p>These words or phrases exclude a listing when they appear in its title.</p>') +
        '<label>Flag these words for review (comma separated)<textarea name="warnings" rows="2" placeholder="faulty, untested, spares">' +
        esc((recipe.warningTerms || []).join(", ")) +
        '</textarea></label><p class="monitor-meta">' +
        (recipe.setupRequired ? 'Recovered name only: original model, price and bundle rules are still needed. This draft cannot scan or send alerts. ' : '') +
        (recipe.conditions && recipe.conditions.length ? 'Required reported condition: ' + esc(recipe.conditions.join(', ')) + '. Missing condition is excluded. ' : '') +
        (recipe.bundleMode === 'require' ? 'Bundle requires 18–55mm plus a named 55–250mm, 75–300mm, 70–300mm or 50mm lens in the title. ' : recipe.bundleMode === 'exclude' ? 'Named two-lens bundles go to the Bundles tier to avoid duplicate alerts. ' : '') +
        (recipe.kitAllowancePence ? 'Named 18–55mm kits allow ' + money(recipe.kitAllowancePence) + ' above the body cap, within the tier limit. ' : '') +
        (recipe.modelMaxPricePence && Object.keys(recipe.modelMaxPricePence).length ? 'Model caps: ' + Object.keys(recipe.modelMaxPricePence).map(function(k){return esc(k) + ' ' + money(recipe.modelMaxPricePence[k]);}).join(', ') + '. ' : '') +
        (recipe.kind === "canon" ? "Known Canon model codes include their Rebel aliases. " : "") +
        'Seller claims and faults hidden in descriptions are not verified by a catalogue match. Changing matching rules starts a new silent baseline.</p><label class="monitor-check"><input name="enabled" type="checkbox" ' +
        (m && m.enabled && !duplicate ? "checked" : "") + ' ' + (data.anonymous || recipe.setupRequired ? "disabled" : "") +
        '> Monitor enabled</label><label class="monitor-check"><input name="notifications" type="checkbox" ' +
        (m && m.notifications && !duplicate ? "checked" : "") + ' ' + (data.anonymous || recipe.setupRequired ? "disabled" : "") +
        '> Send alerts for new confirmed matches</label><p class="monitor-form-error" role="alert"></p><button class="btn btn-primary" type="submit">Save monitor</button></form>'
      );
      var form = ownDialog.querySelector('form'), previewBox = ownDialog.querySelector('.monitor-url-preview'), readButton = ownDialog.querySelector('[data-read-filters]');
      var parsedSearch = null, parsedInput = null, parseSerial = 0, busy = false;
      var readProduct = personal.setup(form, recipe, !!m, initialType, !!data.capabilities?.productSearches, esc);
      var keywordPrices = {min:form.elements.min.value, max:form.elements.max.value};
      function showMode() {
        var isUrl = form.elements.sourceMode.value === 'url';
        ownDialog.querySelector('.monitor-keyword-fields').hidden = isUrl;
        ownDialog.querySelector('.monitor-url-fields').hidden = !isUrl;
        form.elements.terms.required = !isUrl;
        form.elements.searchUrl.required = isUrl;
        form.elements.models.required = !isUrl && !data.capabilities?.productSearches;
        form.elements.min.readOnly = isUrl; form.elements.max.readOnly = isUrl;
        ownDialog.querySelector('.monitor-source-help').textContent = isUrl ? 'Paste a Vinted UK catalogue search. Its categories, brands, conditions and exact price limits stay attached to this monitor.' : 'Choose up to three searches, then narrow their results with your model and title rules.';
        ownDialog.querySelector('.monitor-model-help').textContent = isUrl ? recipe.cameraMode ? 'Camera checks remain enabled. Optional phrases further narrow the saved search.' : 'Optional: leave this blank to accept every item matching the saved search filters.' : data.capabilities?.productSearches ? 'Optional. Leave blank to match the search terms above.' : 'A listing must match at least one model or phrase.';
        if (!isUrl) {
          form.elements.min.value = keywordPrices.min; form.elements.max.value = keywordPrices.max;
        } else if (parsedSearch) {
          form.elements.min.value = (parsedSearch.minPricePence / 100).toFixed(2);
          form.elements.max.value = parsedSearch.maxPricePence === null ? '' : (parsedSearch.maxPricePence / 100).toFixed(2);
        }
      }
      async function readSearchFilters() {
        var url = form.elements.searchUrl.value.trim(), serial = ++parseSerial;
        if (!url) throw new Error('Paste a Vinted UK catalogue search URL.');
        readButton.disabled = true;
        previewBox.textContent = 'Reading saved search filters…';
        try {
          var result = await api.request('parseSearchUrl', {url:url});
          if (!alive || !ownDialog.isConnected || serial !== parseSerial || url !== form.elements.searchUrl.value.trim() || form.elements.sourceMode.value !== 'url') return null;
          if (!result.search || !safeSearchLink(result.search.canonicalUrl) || !Number.isSafeInteger(result.search.minPricePence) || !(result.search.maxPricePence === null || Number.isSafeInteger(result.search.maxPricePence))) throw new Error('The saved search filters could not be read. Try again.');
          parsedSearch = result.search; parsedInput = url;
          previewBox.innerHTML = searchFilterSummary(parsedSearch);
          showMode();
          return parsedSearch;
        } catch (e) {
          if (!alive || !ownDialog.isConnected || serial !== parseSerial) return null;
          if (alive && ownDialog.isConnected && serial === parseSerial) {
            parsedSearch = null; parsedInput = null; previewBox.textContent = e.message;
          }
          throw e;
        } finally {
          if (serial === parseSerial && !busy) readButton.disabled = false;
        }
      }
      form.elements.sourceMode.onchange = function () {
        ++parseSerial; readButton.disabled = false;
        if (form.elements.sourceMode.value === 'url') keywordPrices = {min:form.elements.min.value, max:form.elements.max.value};
        showMode();
      };
      form.elements.searchUrl.oninput = function () {
        ++parseSerial; parsedSearch = null; parsedInput = null; readButton.disabled = false;
        previewBox.textContent = 'Read the filters to check this search.';
        ownDialog.querySelector('.monitor-form-error').textContent = '';
      };
      readButton.onclick = async function () {
        ownDialog.querySelector('.monitor-form-error').textContent = '';
        try { await readSearchFilters(); } catch (e) { if (ownDialog.isConnected) ownDialog.querySelector('.monitor-form-error').textContent = e.message; }
      };
      showMode();
      if (recipe.searchUrl) readSearchFilters().catch(function () {});
      form.onsubmit = async function (event) {
        event.preventDefault();
        if (busy) return;
        busy = true;
        var button = form.querySelector('[type="submit"]'), fields = Array.from(form.elements), disabledBefore = fields.map(function (field) { return field.disabled; });
        var fd = new FormData(form), isUrl = fd.get('sourceMode') === 'url';
        fields.forEach(function (field) { if (!field.hasAttribute('data-close')) field.disabled = true; });
        button.disabled = true;
        form.querySelector('.monitor-form-error').textContent = '';
        function terms(k) { return String(fd.get(k) || '').split(/[,\n]/).map(function (s) { return s.trim(); }).filter(Boolean); }
        try {
          var search = isUrl ? (parsedInput === String(fd.get('searchUrl')).trim() ? parsedSearch : await readSearchFilters()) : null;
          if (isUrl && (!search || form.elements.sourceMode.value !== 'url' || String(fd.get('searchUrl')).trim() !== form.elements.searchUrl.value.trim())) throw new Error('The search changed while its filters were being read. Check the filters and save again.');
          if (!alive || !ownDialog.isConnected) return;
          var models = terms('models'), canonModels = data.canonModels || recipe.models;
          if (!models.length && !isUrl && !recipe.benchmark && recipe.kind === "custom" &&
              (!m || recipe.productType || form.elements.productType.value !== "custom" && !recipe.cameraMode))
            models = terms("terms");
          function canonCode(name) { return canonModels.find(function (code) { return code.toLowerCase() === name.toLowerCase(); }); }
          var next = Object.assign({}, recipe, {
            models: recipe.kind === 'canon' ? models.map(canonCode).filter(Boolean) : [],
            customModels: recipe.kind === 'canon' ? models.filter(function (name) { return !canonCode(name); }) : models,
            searchTerms: isUrl ? [] : terms('terms'),
            minPricePence: isUrl ? search.minPricePence : Math.round(Number(fd.get('min')) * 100),
            maxPricePence: isUrl ? search.maxPricePence : fd.get('max') === '' ? null : Math.round(Number(fd.get('max')) * 100),
            warningTerms: terms('warnings'),
            titleRejectTerms: recipe.benchmark ? [] : terms('titleRejectTerms')
          });
          readProduct(next);
          if (isUrl) next.searchUrl = search.canonicalUrl; else delete next.searchUrl;
          if (fd.get('sourcePriceMode') === 'isolated') next.sourcePriceMode = 'isolated'; else delete next.sourcePriceMode;
          if (next.modelMaxPricePence) next.modelMaxPricePence = Object.fromEntries(Object.entries(next.modelMaxPricePence).filter(function(pair){return next.models.includes(pair[0]);}));
          fields.forEach(function (field) { if (!field.hasAttribute('data-close')) field.disabled = true; });
          var result = await api.request('save', {id:editing ? m.id : null, revision:editing ? m.revision : null, name:fd.get('name'), recipe:next, enabled:fd.get('enabled') === 'on', notifications:fd.get('notifications') === 'on', archived:editing ? m.archived : false});
          if (!alive) return;
          acceptSavedMonitor(result.monitor);
          select(result.monitor.id);
          if (ownDialog.open) ownDialog.close();
          ownDialog.remove();
          if (dialog === ownDialog) dialog = null;
          await refresh();
          if (!m && data.capabilities?.productSearches && !dialog) showSection("finds");
          message('Monitor saved' + (data.anonymous ? ' paused in your test workspace.' : '.'));
        } catch (e) {
          if (alive && ownDialog.isConnected) form.querySelector('.monitor-form-error').textContent = e.message;
          else message(e.message, true);
        } finally {
          busy = false;
          fields.forEach(function (field, index) { field.disabled = disabledBefore[index]; });
          button.disabled = false;
        }
      };
    }
    async function push(action) {
      if (!alive || personalPushBusy) return;
      if (needsHomeScreen()) throw new Error('Open RETRADE from its Home Screen icon to enable notifications.');
      if (!supportsPush())
        throw new Error(
          "Push is unavailable here. On iPhone, add staging to your Home Screen and open it there.",
        );
      if (data.anonymous)
        throw new Error(
          "Sign in with a registered staging account to enable phone alerts.",
        );
      var serial = ++personalPushSerial;
      ++personalDeviceSerial;
      personalPushBusy = true; personalPushControls();
      var stillCurrent = function () { return alive && serial === personalPushSerial && data && !data.anonymous; };
      try {
        var permission = Notification.permission, reg = personalDevice.registration, sub = personalDevice.subscription;
        if (action === 'push') {
          if (permission === 'denied') throw new Error('Notifications are blocked. Allow them in device or browser settings before enabling alerts.');
          if (!personalDevice.checked || personalDevice.error || !reg || !reg.active || !reg.pushManager || !personalDevice.key)
            throw new Error('Notification setup is not ready. Try notification setup again.');
          if (!sub || permission !== 'granted') {
            // Keep subscription creation in the button gesture. The registration,
            // existing endpoint and bootstrap public key were prepared earlier.
            var subscriptionRequest = reg.pushManager.subscribe({userVisibleOnly:true, applicationServerKey:personalDevice.key});
            try { sub = await subscriptionRequest; }
            catch (_) { throw new Error(Notification.permission === 'denied' ? 'Notifications are blocked. Allow them in device settings before enabling alerts.' : 'This browser could not enable notifications. Tap Enable notifications to try again.'); }
            if (!stillCurrent()) return;
            personalDevice.subscription = sub;
          }
          if (!sub || Notification.permission !== 'granted') throw new Error('Notifications were not allowed. Tap Enable notifications when you are ready.');
        } else {
          reg = await navigator.serviceWorker.getRegistration();
          if (!stillCurrent()) return;
          if (!reg || !reg.active || !reg.pushManager) throw new Error('Notification setup is not ready. Try notification setup again.');
          sub = await reg.pushManager.getSubscription();
          if (!stillCurrent()) return;
        }
        if (action === "unpush") {
          if (sub) {
            await api.request("unsubscribe", { endpoint: sub.endpoint });
            if (!stillCurrent()) return;
          }
          // This origin endpoint can also carry explicitly enabled shared
          // camera alerts. Remove only the personal server audience here.
          personalDevice.subscription = sub; personalDevice.registered = false;
          message("Personal monitor alerts are off on this device. Shared listing alerts are unchanged.");
          await refresh(); return;
        }
        if (action === "test-local") {
          if(permission!=='granted')throw new Error('Enable notifications on this device first.');
          await reg.showNotification('RETRADE · Screen test',{body:'Your device accepted a local notification.',tag:'monitor-local-'+Date.now(),icon:'/assets/icons/app-180.png'});
          if (!stillCurrent()) return;
          message('Your device accepted the display request. Check Notification Centre if no banner appeared.');return;
        }
        if (action === "test" || action === "test-all") {
          if (!sub && action !== "test-all") throw new Error("Enable notifications first.");
          var result = await api.request("testPush", { endpoint: sub && sub.endpoint, all: action === "test-all" });
          if (!stillCurrent()) return;
          message(result.message);
          await refresh(); return;
        }
        await api.request("subscribe", { subscription: sub.toJSON() });
        if (!stillCurrent()) return;
        personalDevice.registered = true;
        message("This device is subscribed. Enable alerts on the monitors you want, then send a test.");
        await refresh();
      } finally {
        if (alive && serial === personalPushSerial) {personalPushBusy = false;personalPushControls();}
      }
    }
    root.onclick = async function (event) {
      var b = event.target.closest("[data-action]");
      if (!b) return;
      if (!data && b.dataset.action !== "refresh") return;
      // Hidden owner controls remain inert even if dispatched programmatically.
      // Public listing links have no data-action and never write read state.
      if (isDemoFeed() && (
        !["section", "refresh", "search-toggle", "filter", "price-filter", "clear-filters", "more", "new-finds", "shared-push", "shared-test", "shared-unpush", "shared-prepare"].includes(b.dataset.action) ||
        (b.dataset.action === "section" && b.dataset.section !== "finds") ||
        (b.dataset.action === "filter" && b.dataset.filter !== "all")
      )) { event.preventDefault(); return; }
      var action = b.dataset.action,
        actionNumber = ++actionSerial,
        m = data && data.monitors.find(function (x) {
          return x.id === b.dataset.id;
        });
      b.disabled = true;
      try {
        if (action === "new") editor(null, false);
        if (action === "start-type" && Object.hasOwn(personal.templates,b.dataset.type)) editor(null,false,b.dataset.type);
        if (action === "current-edit" && current()) editor(current(),false);
        if (action === "refine" && !preview && !data.anonymous)
          refine(current(),historyRows.find(function(row){return row.listing.id === b.dataset.listing;}));
        if (action === "record-price" && current() && !preview) {
          var find = historyRows.find(function(r){return r.listing.id === b.dataset.listing;});
          if (find) research.manage(find,current(),resaleScenario);
        }
        if (action === "edit") editor(m, false);
        if (action === "duplicate") editor(m, true);
        if (action === "select") { select(m.id); controls(); showSection("finds"); await loadHistory(false); }
        if (action === "section") showSection(b.dataset.section);
        if (action === 'alert-settings' && sharedAlertsAvailable() && !isDemoFeed()) {
          showSection('settings');
          sharedAlerts.scrollIntoView({block:'nearest'});
        }
        if (action === "session-finds") {
          historyFilter = "all"; historyQuery = ""; preview = false;
          $('[data-action="preview"]').textContent = "Preview example cards";
          $(".monitor-search-form").elements.query.value = "";
          root.querySelectorAll('[data-action="filter"]').forEach(function(el) {
            el.classList.toggle("is-active",el.dataset.filter === "all"); el.setAttribute("aria-pressed",String(el.dataset.filter === "all"));
          });
          clearFeed(); showSection("finds"); await loadHistory(false);
        }
        if (action === "search-toggle") {
          var isOpen = $(".monitor-search-form").classList.toggle("is-open");
          b.setAttribute("aria-expanded",String(isOpen));
          if (isOpen) $(".monitor-search-form input").focus();
        }
        if (action === "filter") {
          historyFilter = b.dataset.filter; preview = false; clearFeed();
          $('[data-action="preview"]').textContent = "Preview example cards";
          root.querySelectorAll('[data-action="filter"]').forEach(function(el) {el.classList.toggle("is-active",el === b); el.setAttribute("aria-pressed",String(el === b));});
          await loadHistory(false);
        }
        if (action === "price-filter" && priceRanges[b.dataset.price]) {
          var range = priceRanges[b.dataset.price];
          applyViewFilters(Object.assign({}, viewFilters, {minPrice:range[0], maxPrice:range[1]}), ['minPrice', 'maxPrice']);
        }
        if (action === "clear-filters") {
          var reloadHistory = !!historyQuery || historyFilter !== 'all' || preview;
          historyQuery = ''; historyFilter = 'all';
          $('.monitor-search-form').elements.query.value = '';
          root.querySelectorAll('[data-action="filter"]').forEach(function(button) {
            var active = button.dataset.filter === 'all';
            button.classList.toggle('is-active', active); button.setAttribute('aria-pressed', String(active));
          });
          applyViewFilters(viewFilter.defaults());
          if (reloadHistory) { clearFeed(); await loadHistory(false); }
        }
        if (action === "more") await showMoreFinds();
        if (action === "new-finds") {
          var findsMonitor = selected;
          var committedHistory = await loadHistory(false);
          if (committedHistory !== null && committedHistory === historyToken && alive && actionNumber === actionSerial && selected === findsMonitor && !preview)
            $(".monitor-feed").focus({preventScroll:true});
        }
        if (["save-item","read-item","view-item"].includes(action)) {
          var item = historyRows.find(function(row) {return row.listing.id === b.dataset.listing;});
          if (item) {
            await api.request("itemState", {id:selected,listingId:item.listing.id,
              saved:action === "save-item" ? !item.saved : undefined,
              read:action === "save-item" ? undefined : action === "view-item" ? true : !item.read_at});
            // Keep the expanded feed and scroll position when saving or reading.
            // The server write succeeded; avoid discarding older loaded pages.
            var wasSaved = !!item.saved;
            if (action === "save-item") item.saved = !wasSaved;
            else item.read_at = (action === "view-item" || !item.read_at) ? new Date().toISOString() : null;
            if ((historyFilter === "saved" && !item.saved) || (historyFilter === "new" && item.read_at))
              historyRows = historyRows.filter(function(row) { return row !== item; });
            updateNewFindsForView(); renderHistory();
            if (actionNumber === actionSerial) message(action === "save-item" ? (wasSaved ? "Removed from your RETRADE saved list." : "Saved in RETRADE. Vinted favourites are unchanged.") : "Read status updated.");
          }
        }
        if (action === "preview") { showSection("finds"); await examples(); }
        if (action === "export") exportComparison();
        if (action === "export-settings") exportSettings();
        if (action === "import-settings") settingsFiles.querySelector('input[type="file"]').click();
        if (action === "camera-presets") await cameraStarterPreview();
        if (action === "refresh") { message(""); historyCursor = null; historyExpanded = false; await refresh(); if(actionNumber === actionSerial) message(isDemoFeed() ? "Live camera finds refreshed." : "Monitors refreshed."); }
        if (action === 'shared-prepare' && sharedAlertsAvailable() && !sharedAlertsBusy) {
          sharedPublicKey = null; sharedDevice.checked = false; sharedDevice.error = ''; sharedAlertNotice = ''; sharedAlertControls();
          await sharedDeviceStatus();
        }
        if (action === 'push-prepare' && !data.anonymous && !personalPushBusy) {
          personalDevice.checked = false; personalDevice.error = ''; personalPushControls();
          await deviceStatus();
        }
        if (["shared-push", "shared-test", "shared-unpush"].includes(action)) await sharedPush(action);
        if (["push", "test", "test-all", "test-local", "unpush"].includes(action)) await push(action);
        if (action === "toggle" || action === "archive" || action === "alerts-toggle") {
          await api.request(
            "save",
            Object.assign({}, m, {
              enabled: action === "toggle" ? !m.enabled : action === "archive" ? false : m.enabled,
              notifications: action === "alerts-toggle" ? !m.notifications : m.notifications,
              archived: action === "archive" ? !m.archived : m.archived,
            }),
          );
          await refresh();
          message("Monitor updated.");
        }
      } catch (e) {
        message(e.message, true);
      } finally {
        b.disabled = action === "new-finds" ? !newFindsAvailable : false;
        if (["shared-push", "shared-test", "shared-unpush", "shared-prepare"].includes(action) && alive) sharedAlertControls();
        if (["push","test","test-all","test-local","unpush"].includes(action)) await deviceStatus();
        if (action === 'push-prepare' && alive) personalPushControls();
      }
    };
    $(".monitor-session-form").elements.monitor.onchange = async function(event) {
      if (!data || isDemoFeed()) return;
      select(event.target.value); controls(); connectionControls();
      try {await loadHistory(false);} catch(e) {message(e.message,true);}
    };
    $(".monitor-session-form").onsubmit = function(event) { event.preventDefault(); };
    $(".monitor-picker").onchange = async function(event) {
      if (!data || isDemoFeed()) return;
      select(event.target.value); controls(); connectionControls();
      try {await loadHistory(false);} catch(e) {message(e.message,true);}
    };
    $('.monitor-batch-size').onchange = async function() {
      if (!alive) return;
      var next = Number(this.value);
      if (![20, 40, 60].includes(next)) return;
      batchSize = next; visibleLimit = next;
      try { localStorage.setItem(batchStorageKey, String(next)); } catch (_) { /* This visit still uses the selected size. */ }
      if (data && !preview) {
        renderHistory();
        if (batchSize === 60 && historyRows.length < batchSize && historyCursor && !historyRequests) {
          try { await loadHistory(true); } catch (error) { if (alive) message(error.message, true); }
        }
      }
    };
    $('.monitor-brand-picker').onchange = function(event) {
      if (!data || !alive) return;
      applyViewFilters(viewFilter.normalize(Object.assign({}, viewFilters, {brand:event.target.value})), false);
    };
    $('.monitor-brand-picker').onblur = function() { if (alive) syncViewControls(false); };
    $('.monitor-resale-scenario').onchange = function() {
      if (!alive || !data || !['standard','feeFree'].includes(this.value)) return;
      resaleScenario = this.value;
      try { localStorage.setItem(resaleStorageKey, resaleScenario); } catch (_) { /* Keep this visit's choice. */ }
      preview = false; $('[data-action="preview"]').textContent = 'Preview example cards';
      renderHistory();
    };
    $('.monitor-view-filter-form').onsubmit = function(event) {
      event.preventDefault();
      if (!data || !alive) return;
      var next = Object.assign({}, viewFilters), form = this;
      ['minPrice', 'maxPrice', 'condition', 'foundWithin', 'sort'].forEach(function(key) { next[key] = form.elements[key].value; });
      var checked = viewFilter.validate(next), error = $('.monitor-view-filter-error');
      error.textContent = checked.error || ''; error.hidden = !checked.error;
      if (checked.error) {
        form.elements.minPrice.setAttribute('aria-invalid', 'true'); form.elements.maxPrice.setAttribute('aria-invalid', 'true');
        return;
      }
      applyViewFilters(checked.value);
    };
    $(".monitor-search-form").onsubmit = async function(event) {
      event.preventDefault(); historyQuery = this.elements.query.value.trim(); preview = false; clearFeed();
      $('[data-action="preview"]').textContent = "Preview example cards";
      try {await loadHistory(false);} catch(e) {message(e.message,true);}
    };
    $(".monitor-tools").ontoggle = function() {if (this.open && data && !isDemoFeed()) loadFeed().catch(function(e) {message(e.message,true);});};
    $(".monitor-compare-form").onsubmit = async function (event) {
      event.preventDefault();
      if (!data || isDemoFeed()) return;
      var form = event.currentTarget,
        button = form.querySelector("button"),
        fd = new FormData(form);
      button.disabled = true;
      try {
        if (!selected) throw new Error("Choose a monitor first.");
        await api.request("compare", {
          id: selected,
          listingId: fd.get("listingId"),
          observedAt: new Date(fd.get("observedAt")).toISOString(),
        });
        await loadFeed();
        message("Discord observation saved.");
        form.reset();
      } catch (e) {
        message(e.message, true);
      } finally {
        button.disabled = false;
      }
    };
    var authSub = ctx.client.auth.onAuthStateChange(function (event, session) {
      if (
        event === "SIGNED_OUT" ||
        (session && session.user.id !== ctx.userId)
      ) {
        if (dispose) dispose();
        root.replaceChildren();
      }
    });
    dispose = function () {
      alive = false;

      ++feedToken;
      ++refreshToken; ++historyToken;
      ++sharedAlertSerial; ++sharedDeviceSerial;
      ++personalPushSerial; ++personalDeviceSerial;
      api.close();
      if (moreObserver) moreObserver.disconnect();
      clearInterval(timer);
      clearInterval(connectionTimer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener("pageshow", refreshWhenVisible);
      authSub.data.subscription.unsubscribe();
      root.onclick = null;
      if (dialog) {
        var closing = dialog;
        dialog = null;
        closing.close();
        closing.remove();
      }
      root.replaceChildren();
      dispose = null;
    };
    refresh().catch(function (e) {
      if (!alive) return;
      message(e.message, true);
      if (isDemoFeed()) return;
      $(".monitor-health").classList.remove("skeleton");
      $(".monitor-health").textContent =
        "Could not load monitors. Use Refresh to try again.";
    });
    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener("pageshow", refreshWhenVisible);
    timer = setInterval(refreshWhenVisible, 30000);
    connectionTimer = setInterval(function() {
      if (alive && !document.hidden && !connection.hidden) connectionActions();
    }, 1000);
  }
  window.RETRADE_MONITORS = {
    mount: mount,
    unmount: function () {
      if (dispose) dispose();
    },
  };
})();
