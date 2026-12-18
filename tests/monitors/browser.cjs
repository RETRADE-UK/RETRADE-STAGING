const assert = require("node:assert/strict");
const screenshotPrefix = require("node:path").join(require("node:os").tmpdir(), "monitors-");
const { chromium, webkit } = require("playwright");
const useWebkit = process.argv.includes('--webkit');
const { open, settled } = require("../startup-browser.cjs");
const checkFreshness = require("./freshness-browser.cjs");
const checkDemo = require("./demo-browser.cjs");
const checkBatches = require("./batch-browser.cjs");
(async () => {
  const { preset } = await import(
    "../../worker/monitors/src/service-validation.mjs"
  );
  const { parseVintedSearchUrl } = await import("../../worker/monitors/src/search-link.mjs");
  const browser = await (useWebkit ? webkit : chromium).launch({
    headless: true,
    ...(!useWebkit && process.env.CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.CHROMIUM_EXECUTABLE }
      : {}),
    args: useWebkit ? [] : ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  try {
    for (const mobile of [false, true]) {
      const { page, context, errors } = await open(browser, {
        signedIn: true,
        mobile,
      });
      await settled(page);
      let monitors = [
          {
            ...preset(),
            id: "11111111-1111-4111-8111-111111111111",
            revision: 1,
            status: "waiting",
          },
        ],
        calls = 0, failBootstrap = true, delayedSave = null, releaseSave = null, releaseSearch = null,
        statusState = "blocked", feedRows = [], failState = false, deviceRegistered = false,
        connectionState = {state:'disconnected',stored:false}, connectionTests = 0, disconnects = 0,
        sessionCapability = false, sessionMode = 'blocked', sessionCalls = 0, nextId = 2, saves = [], starterInstalls = 0;
      const newId = () => String(nextId++).padStart(8,'0') + '-1111-4111-8111-111111111111';
      const starter = {key:'camera-starter-fixture', data:{...preset(),name:'Camera starter · fixture',recipe:{...preset().recipe,cameraMode:'models'}}, metadata:{}};
      await page.route("**/functions/v1/monitor-service", async (route) => {
        calls++;
        const d = route.request().postDataJSON();
        let response = {};
        let status = 200;
        if (d.op === "bootstrap" || d.op === "status")
          response = {
            monitors,
            capabilities: {publicCatalogue:sessionCapability,sessionCheck:sessionCapability,persistentConnection:sessionCapability,automaticMonitoring:sessionCapability,savedSearchUrls:true},
            connection: connectionState,
            canonModels: preset().recipe.models,
            cameraPolicy: {highSpendThresholdPence:30000,highSpendMinProfitPence:10000},
            anonymous: false,
            devices: 0,
            pushKey: "A".repeat(87),
            source: {
              status: "blocked",
              message: "Source blocked (HTTP 403).",
              checkedAt: "2026-09-24T09:19:06Z",
            },
          };
        if (d.op === "bootstrap" && failBootstrap) {
          failBootstrap = false; status = 503; response = { error: "Temporary startup failure" };
        }
        if (d.op === "status") response.source.status = statusState;
        if (d.op === 'parseSearchUrl') {
          if(d.url.includes('search_id=delay')) await new Promise(resolve=>{releaseSearch=resolve;});
          try {
            const search=parseVintedSearchUrl(d.url);
            response={search:{canonicalUrl:search.canonicalUrl,searchText:search.searchText,minPricePence:search.minPricePence,maxPricePence:search.maxPricePence,
              facets:Object.fromEntries(['catalogIds','brandIds','statusIds','sizeIds','colorIds','materialIds','videoGamePlatformIds'].map(key=>[key,search[key]]))}};
          } catch(error) {status=400;response={error:error.message};}
        }
        if(d.op === 'cameraPresets') response={version:1,asOf:'2026-12-01',presets:[starter]};
        if(d.op === 'installCameraPresets') {
          starterInstalls++;
          if(!monitors.some(m=>m.preset_key===starter.key)) monitors.push({...starter.data,id:newId(),revision:1,preset_key:starter.key,enabled:false,notifications:false,archived:false});
          response={message:'Camera starters added paused.'};
        }
        if (d.op === 'catalogueTest') {
          connectionTests++;
          assert.equal(d.credentials,undefined,'No account credentials submitted');
          connectionState={state:'verified',stored:true,canStart:connectionTests>1,searchStatus:connectionTests>1?'ready':'access_rejected'};response={connection:connectionState,message:connectionTests>1?'Connection ready.':'Renewal test succeeded.'};
        }
        if (d.op === 'connectionAutomatic') {connectionState.automatic=d.enabled;response={connection:connectionState,message:'Automatic setting saved.'};}
        if (d.op === 'connectionDisconnect') {disconnects++;connectionState={state:'disconnected',stored:false};response={connection:connectionState,message:'Credentials deleted.'};}
        if (d.op === 'sessionCheck') throw new Error('Retired access-token flow must not be called');
        if (d.op === 'catalogueSample') {
          sessionCalls++;
          assert.equal(d.accessToken,undefined,'Saved checks never ask for an access token');
          const checked=monitors.find(m=>m.id===d.id); assert(checked);
          assert.equal(d.searchText,checked.recipe.searchUrl ? undefined : 'Canon');
          if(sessionMode === 'failure') {status=503;response={error:'Session check unavailable'};}
          else if(sessionMode === 'success') {
            feedRows=[{observed_at:'2026-10-06T10:00:00Z',baseline:true,result:{status:'match',warnings:[]},listing:{id:'67890',title:'Canon 600D session sample',itemPricePence:8000,captureMode:'session_check'}}];
            response={status:'sample_received',message:'Vinted returned listing data.',saved:1,retryAt:null};
          } else response={status:'blocked',message:'Vinted refused the server request (403).',saved:0,retryAt:null};
        }
        if (d.op === 'device') response={registered:deviceRegistered};
        if (d.op === 'subscribe') {deviceRegistered=true;response={ok:true};}
        if (d.op === 'unsubscribe') {deviceRegistered=false;response={ok:true};}
        if (d.op === 'testPush') response={message:'Push provider accepted the test. Check your phone to confirm receipt.'};
        if (d.op === 'history') response = {rows:feedRows.filter(r=>d.filter !== 'saved' || r.saved),nextCursor:null};
        if (d.op === 'itemState') {
          if(failState) {status=400;response={error:'Item save failed'};}
          else {const row=feedRows.find(r=>r.listing.id===d.listingId); if(d.saved!==undefined)row.saved=d.saved; if(d.read!==undefined)row.read_at=d.read?'2026-10-05T10:00:00Z':null;response={ok:true};}
        }
        if (d.op === "feed")
          response = {
            matches: feedRows,
            comparison: {
              rows: feedRows.length ? [{listingId:'12345',retradeAt:'2026-09-27T10:00:00Z',discordAt:'2026-09-27T10:00:01Z',differenceMs:-1000}] : [],
              observedDiscordIds: feedRows.length ? 1 : 0,
              pairedIds: feedRows.length ? 1 : 0,
              medianDifferenceMs: -1000,
              p95DifferenceMs: -1000,
              discordOnly: 0,
              retradeOnly: 0,
            },
            baselineExclusions: 0,
          };
        if (d.op === "save") {
          saves.push(d);
          if (d.name === "Fail save") {
            status = 400;
            response = { error: "Storage rejected the save" };
          } else {
            if (d.name === "Slow save") {
              delayedSave = new Promise(resolve => { releaseSave = resolve; });
              await delayedSave;
            }
            const m = {
              ...d,
              id: d.id || newId(),
              revision: (d.revision || 0) + 1,
            };
            monitors = monitors.filter((x) => x.id !== m.id).concat(m);
            response = { monitor: m };
          }
        }
        await route.fulfill({
          status,
          contentType: "application/json",
          body: JSON.stringify(response),
        });
      });
      await page.evaluate(() => {
        _currentUserId = "ui-test";
        window.__fixtureSession.access_token = "synthetic-test";
        const sub={endpoint:'https://fcm.googleapis.com/fcm/send/fixture',toJSON(){return {endpoint:this.endpoint,keys:{p256dh:'fixture',auth:'fixture'}};},async unsubscribe(){return true;}};
        window.__personalHasSub=false;window.__personalPermission='default';window.__personalInClick=false;
        Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{getRegistration:async()=>({active:true,showNotification:async()=>{window.__localNotification=true;},pushManager:{
          getSubscription:async()=>window.__personalHasSub?sub:null,
          subscribe:options=>{
            if(!window.__personalInClick)throw new Error('Personal subscription lost the direct click gesture');
            if(!options.userVisibleOnly||!(options.applicationServerKey instanceof Uint8Array))throw new Error('Invalid push subscription options');
            window.__pushPermissionAsked=true;window.__personalPermission='granted';window.__personalHasSub=true;return Promise.resolve(sub);
          }
        }})}});
        Object.defineProperty(window,'PushManager',{configurable:true,value:function(){}});
        Object.defineProperty(window,'Notification',{configurable:true,value:{get permission(){return window.__personalPermission;},requestPermission:()=>{throw new Error('Subscription must request consent from the direct gesture');}}});
        const interval = window.setInterval;
        window.setInterval = function(fn, ms, ...args) {
          if(ms === 30000) window.__monitorPoll = fn;
          if(ms === 1000) window.__monitorConnectionTick = fn;
          return interval(fn, ms, ...args);
        };
        goToTab("monitors");
      });
      await page.getByText("Temporary startup failure", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await page
        .getByText("Live source not connected", { exact: true })
        .waitFor();
      assert.equal(await page.locator('[data-panel="manage"]').isVisible(),false);
      assert.equal(await page.locator('.monitor-phone').isVisible(),false);
      await page.getByLabel('Monitor workspace').getByRole('button',{name:'Settings',exact:true}).click();
      assert.equal(await page.locator('.monitor-session-form').isVisible(),false,'Old backend never receives tokens');
      await page.getByText('Catalogue setup is not available yet. Refresh RETRADE after the update.',{exact:true}).waitFor();
      sessionCapability=true;
      await page.getByRole('button',{name:'Refresh',exact:true}).click();
      await page.getByRole('button',{name:'Check catalogue access',exact:true}).waitFor();
      assert.equal(await page.locator('input[name="accessToken"],input[name="refreshToken"],input[name="userAgent"]').count(),0,'Public monitoring never asks for account secrets');
      for(const width of mobile ? [320,390] : [1024,1440]) {
        await page.setViewportSize({width,height:900});
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'Setup fits width '+width);
      }
      await page.screenshot({path:screenshotPrefix+'connection-'+(mobile?'mobile':'desktop')+'.png',fullPage:true,animations:'disabled'});
      await page.evaluate(()=>{_applyResolvedTheme('dark');window.scrollTo(0,0);});
      await page.screenshot({path:screenshotPrefix+'connection-dark-'+(mobile?'mobile':'desktop')+'.png',fullPage:true,animations:'disabled'});
      await page.evaluate(()=>{_applyResolvedTheme('light');});
      const clock=Date.now();
      connectionState={state:'disconnected',stored:false,retryAt:new Date(clock+90000).toISOString(),checkRetryAt:new Date(clock+60000).toISOString()};
      await page.evaluate(t=>{window.__realNow=Date.now;Date.now=()=>t;},clock);
      await page.getByRole('button',{name:'Refresh',exact:true}).click();
      await page.getByText(/Next catalogue check in 1:30/).waitFor();
      assert.equal(await page.getByRole('button',{name:'Check catalogue access',exact:true}).isEnabled(),false);
      const checksBefore=connectionTests;
      await page.evaluate(t=>{Date.now=()=>t;window.__monitorConnectionTick();},clock+91000);
      assert.equal(await page.getByRole('button',{name:'Check catalogue access',exact:true}).isEnabled(),true,'Cooldown expires without refreshing');
      assert.equal(connectionTests,checksBefore,'Countdown never contacts Vinted');
      await page.evaluate(()=>{Date.now=window.__realNow;});
      connectionState={state:'disconnected',stored:false};
      monitors[0].enabled=true;monitors[0].notifications=false;
      await page.getByRole('button',{name:'Refresh',exact:true}).click();
      await page.getByRole('button',{name:'Check catalogue access',exact:true}).click();
      await page.getByText('Renewal test succeeded.',{exact:true}).waitFor();
      assert.equal(await page.getByRole('button',{name:'Start 12-hour trial',exact:true}).isEnabled(),false,'A refused catalogue cannot start a trial');
      await page.getByText('Catalogue access needs attention',{exact:true}).waitFor();
      assert.equal(disconnects,0);
      await page.screenshot({path:screenshotPrefix+'blocked-'+(mobile?'mobile':'desktop')+'.png',fullPage:true,animations:'disabled'});
      await page.getByRole('button',{name:'Check catalogue access',exact:true}).click();
      await page.getByText('Connection ready.',{exact:true}).waitFor();
      await page.locator('[data-connection="automatic"]:not(:disabled)').waitFor();
      assert.equal(await page.getByRole('button',{name:'Start 12-hour trial',exact:true}).isEnabled(),true,'Feed-only monitors can run with alerts off');
      await page.getByRole('button',{name:'Start 12-hour trial',exact:true}).click();
      await page.getByRole('button',{name:'Pause automatic searches',exact:true}).waitFor();
      assert.equal(await page.getByText('Monitoring is running',{exact:true}).count(),0,'Scheduled is not yet a successful scan');
      Object.assign(connectionState,{state:'unavailable',scanStatus:'degraded',scanMessage:'Catalogue renewal was interrupted.',scanRetryAt:new Date(Date.now()+300000).toISOString()});
      await page.getByRole('button',{name:'Refresh',exact:true}).click();
      await page.getByText('Monitoring will retry automatically',{exact:true}).waitFor();
      assert.equal(await page.getByText('Catalogue access needs attention',{exact:true}).count(),0,'Recoverable renewal does not ask for manual reconnection');
      Object.assign(connectionState,{state:'verified',scanStatus:'ready',scanRetryAt:null});
      await page.getByRole('button',{name:'Pause automatic searches',exact:true}).click();
      await page.getByRole('button',{name:'Start 12-hour trial',exact:true}).waitFor();
      assert.equal(connectionTests,2);
      await page.locator('.monitor-search-check > summary').click();
      sessionMode='success';
      await page.getByRole('button',{name:'Check saved search',exact:true}).click();
      await page.getByRole('button',{name:'View sample finds',exact:true}).click();
      await page.getByText('Connection sample · no alert',{exact:true}).waitFor();
      assert.equal(await page.getByRole('link',{name:'View on Vinted ↗'}).getAttribute('href'),'https://www.vinted.co.uk/items/67890');
      feedRows.push({observed_at:'2026-10-06T10:00:00Z',baseline:true,result:{status:'pending',warnings:[]},listing:{id:'67891',title:'Unverified lens candidate',itemPricePence:7000,captureMode:'session_check'}});
      await page.getByRole('button',{name:'Refresh',exact:true}).click();
      assert.equal(await page.getByText('Unverified lens candidate',{exact:true}).count(),0,'Non-matches never enter the feed');
      feedRows=[];
      await page.getByLabel('Monitor workspace').getByRole('button',{name:'Settings',exact:true}).click();
      await page.locator('.monitor-disconnect > summary').click();
      await page.getByRole('button',{name:'Reset connection',exact:true}).click();
      await page.getByText('Credentials deleted.',{exact:true}).waitFor();
      await page.waitForFunction(()=>!document.querySelector('[data-connection="test"]').disabled);
      assert.equal(await page.locator('[data-connection="test"]').isEnabled(),true,'A reset session can be checked without account credentials');
      assert.equal(await page.locator('input[name="accessToken"],input[name="refreshToken"]').count(),0);
      assert.equal(sessionCalls,1,'One search uses the saved connection');
      await page.getByRole('button',{name:'Finds',exact:true}).click();
      assert.equal(await page.locator('.monitor-tools').isVisible(),false,'Diagnostics stay out of the feed');
      await page.getByLabel('Monitor workspace').getByRole('button',{name:'Settings',exact:true}).click();
      await page.locator('.monitor-notification-checks > summary').click();
      assert.equal(await page.locator('[data-action="test"]').isEnabled(),false,'Another endpoint/account does not imply this device is ready');
      assert.equal(await page.evaluate(()=>!!window.__pushPermissionAsked),false,'Personal setup never prompts before the user enables alerts');
      await page.evaluate(()=>{
        const root=document.querySelector('#p-monitors'),click=root.onclick;
        root.onclick=function(event){window.__personalInClick=true;queueMicrotask(()=>{window.__personalInClick=false;});return click.call(this,event);};
      });
      await page.locator('[data-action="push"]').click();
      await page.getByText('This device is connected. Send a test to confirm receipt.',{exact:true}).waitFor();
      assert(await page.evaluate(()=>window.__pushPermissionAsked));
      await page.getByRole('button',{name:'Test this screen',exact:true}).click();
      assert(await page.evaluate(()=>window.__localNotification));
      await page.getByRole('button',{name:'Test all devices',exact:true}).click();
      await page.locator('[data-action="test"]').click();
      await page.getByText('Push provider accepted the test. Check your phone to confirm receipt.',{exact:true}).waitFor();
      await page.getByLabel('Monitor workspace').getByRole('button',{name:'Monitors',exact:true}).click();
      await page
        .getByRole("button", { name: "+ New monitor", exact: true })
        .click();
      const dialog = page.locator(".monitor-dialog");
      await dialog.waitFor();
      await dialog.getByLabel("Name", { exact: true }).fill("Fail save");
      await dialog.getByLabel("Search terms").fill("GoPro");
      await dialog.getByLabel("Model names").fill("Hero 12, Hero 13");
      await dialog.getByRole("button", { name: "Save monitor" }).click();
      await dialog.getByText("Storage rejected the save").waitFor();
      assert.equal(monitors.length, 1);
      await dialog.getByLabel("Name", { exact: true }).fill("GoPro under £100");
      await dialog.getByRole("button", { name: "Save monitor" }).click();
      await dialog.waitFor({ state: "detached" });
      await page.getByText("Monitor saved.", { exact: true }).waitFor();
      assert.equal(monitors.length, 2);
      assert.deepEqual(monitors[1].recipe.customModels, ["Hero 12", "Hero 13"]);
      // Closing an in-flight editor must not close a later editor or lose the save.
      await page.getByRole("button", { name: "+ New monitor", exact: true }).click();
      await dialog.getByLabel("Name", { exact: true }).fill("Slow save");
      await dialog.getByLabel("Search terms").fill("Canon");
      await dialog.getByLabel("Model names").fill("600D");
      const saveRequest = page.waitForRequest(r=>r.url().includes('monitor-service') && r.postDataJSON().name === 'Slow save');
      await dialog.getByRole("button", { name: "Save monitor" }).click();
      await saveRequest;
      await dialog.getByRole("button", { name: "Close builder" }).click();
      await page.getByRole("button", { name: "+ New monitor", exact: true }).click();
      await dialog.getByLabel("Name", { exact: true }).fill("Keep this draft");
      releaseSave();
      await page.locator('.monitor-list').getByText("Slow save", { exact: true }).waitFor();
      assert.equal(await dialog.getByLabel("Name", { exact: true }).inputValue(),"Keep this draft");
      await dialog.getByRole("button", { name: "Close builder" }).click();
      // The existing Canon codes keep their aliases; added phrases are custom.
      await page.locator('[data-action="edit"][data-id="11111111-1111-4111-8111-111111111111"]').click();
      await dialog.getByLabel("Model names").fill("600D, vintage camera");
      await dialog.getByRole("button", { name: "Save monitor" }).click();
      await dialog.waitFor({state:"detached"});
      assert.deepEqual(monitors.find(x=>x.id.startsWith('1111')).recipe.customModels,['vintage camera']);
      assert.deepEqual(monitors.find(x=>x.id.startsWith('1111')).recipe.models,['600D']);
      // Both Canon searches can be present. Check the edited monitor regardless of card order.
      const editedMonitor=page.locator('.monitor-card').filter({has:page.locator('[data-action="edit"][data-id="11111111-1111-4111-8111-111111111111"]')});
      const searchLink = new URL(await editedMonitor.getByRole('link',{name:'Search Canon on Vinted ↗'}).getAttribute('href'));
      assert.equal(searchLink.searchParams.get('price_from'),'51.00');
      // Saved URLs are parsed on the server; category-only searches keep exact filters and price gaps.
      const countBeforeUrl=monitors.length;
      await page.getByRole('button',{name:'+ New monitor',exact:true}).click();
      await dialog.getByLabel('Name',{exact:true}).fill('Camera URL £51.01–£99.99');
      await dialog.getByRole('combobox',{name:'Search method',exact:true}).selectOption('url');
      const urlInput=dialog.getByLabel('Vinted UK search URL',{exact:true});
      await urlInput.fill('https://www.vinted.co.uk/catalog?unsupported_filter=1');
      await dialog.getByRole('button',{name:'Read search filters',exact:true}).click();
      await dialog.locator('.monitor-form-error').getByText('Unsupported search parameter: unsupported_filter',{exact:true}).waitFor();
      assert.equal(monitors.length,countBeforeUrl,'Invalid URL never creates a monitor');
      const savedUrl='https://www.vinted.co.uk/catalog?catalog[]=2301&brand_ids[]=25&status_ids[]=2&price_from=51.01&price_to=99.99&currency=GBP&order=newest_first';
      const staleParse=page.waitForRequest(r=>r.url().includes('monitor-service') && r.postDataJSON().op==='parseSearchUrl' && r.postDataJSON().url.includes('search_id=delay'));
      await urlInput.fill(savedUrl+'&search_id=delay');
      await dialog.getByRole('button',{name:'Read search filters',exact:true}).click();
      await staleParse;
      await urlInput.fill(savedUrl);
      const staleResponse=page.waitForResponse(r=>r.url().includes('monitor-service') && r.request().postDataJSON().url?.includes('search_id=delay'));
      releaseSearch(); await staleResponse;
      await dialog.getByText('Read the filters to check this search.',{exact:true}).waitFor();
      await dialog.getByRole('button',{name:'Read search filters',exact:true}).click();
      await dialog.getByRole('region',{name:'Saved search filters'}).getByText('Category IDs',{exact:true}).waitFor();
      assert.equal(await dialog.getByLabel('Minimum £',{exact:true}).inputValue(),'51.01');
      assert.equal(await dialog.getByLabel('Maximum £ (blank = no cap)',{exact:true}).inputValue(),'99.99');
      assert(await dialog.getByLabel('Minimum £',{exact:true}).evaluate(e=>e.readOnly));
      assert.equal(await dialog.getByLabel('Model names').evaluate(e=>e.required),false);
      assert.equal(await dialog.evaluate(e=>e.scrollWidth>e.clientWidth),false,'Saved search builder fits its dialog');
      assert.equal(await dialog.locator('.monitor-source-help').evaluate(e=>getComputedStyle(e).fontSize),'16px');
      await page.screenshot({path:screenshotPrefix+'url-builder-'+(mobile?'mobile':'desktop')+'.png',fullPage:true,animations:'disabled'});
      await dialog.getByRole('combobox',{name:'Price-band checks',exact:true}).selectOption('isolated');
      await dialog.getByLabel('Exclude titles containing').fill('case only, wanted');
      await dialog.getByRole('button',{name:'Save monitor',exact:true}).click();
      await dialog.waitFor({state:'detached'});
      const urlMonitor=monitors.find(m=>m.name==='Camera URL £51.01–£99.99');
      assert(urlMonitor);
      assert.equal(urlMonitor.recipe.searchUrl,parseVintedSearchUrl(savedUrl).canonicalUrl);
      assert.equal(urlMonitor.recipe.minPricePence,5101); assert.equal(urlMonitor.recipe.maxPricePence,9999);
      assert.deepEqual(urlMonitor.recipe.searchTerms,[]); assert.deepEqual(urlMonitor.recipe.customModels,[]);
      assert.deepEqual(urlMonitor.recipe.titleRejectTerms,['case only','wanted']);
      assert.equal(urlMonitor.recipe.sourcePriceMode,'isolated');
      assert.equal(await page.locator('[data-action="select"][data-id="'+urlMonitor.id+'"]').locator('..').getByRole('link',{name:'Open saved Vinted search ↗'}).getAttribute('href'),urlMonitor.recipe.searchUrl);
      // Switching a duplicated URL recipe to keywords clears the old source URL.
      await page.locator('[data-action="duplicate"][data-id="'+urlMonitor.id+'"]').click();
      await dialog.getByRole('combobox',{name:'Search method',exact:true}).selectOption('keywords');
      assert.equal(await dialog.getByRole('combobox',{name:'Price-band checks',exact:true}).inputValue(),'isolated');
      await dialog.getByRole('combobox',{name:'Price-band checks',exact:true}).selectOption('shared');
      await dialog.getByLabel('Name',{exact:true}).fill('Camera keywords restored');
      await dialog.getByLabel('Search terms').fill('Canon');
      await dialog.getByLabel('Model names').fill('600D');
      await dialog.getByRole('button',{name:'Save monitor',exact:true}).click();
      await dialog.waitFor({state:'detached'});
      assert.equal(monitors.find(m=>m.name==='Camera keywords restored').recipe.searchUrl,undefined);
      assert.equal(monitors.find(m=>m.name==='Camera keywords restored').recipe.sourcePriceMode,undefined);
      // A URL check passes only the monitor ID; it never silently becomes a keyword search.
      await page.locator('[data-action="select"][data-id="'+urlMonitor.id+'"]').click();
      await page.getByLabel('Monitor workspace').getByRole('button',{name:'Settings',exact:true}).click();
      if(!(await page.locator('.monitor-search-check').evaluate(e=>e.open))) await page.locator('.monitor-search-check > summary').click();
      assert.equal(await page.getByLabel('Saved search to check',{exact:true}).isDisabled(),true);
      await page.getByRole('button',{name:'Check saved search',exact:true}).click();
      await page.getByText('Vinted returned listing data. 1 new sample finds saved.',{exact:true}).waitFor();
      feedRows=[];
      await page.getByLabel('Monitor workspace').getByRole('button',{name:'Monitors',exact:true}).click();
      // A settings backup cannot contain account identity, evidence or credentials.
      monitors[0].user_id='private-owner'; monitors[0].evidence=[{secret:'private-evidence'}];
      monitors[0].recipe.secret='private-secret';
      await page.getByRole('button',{name:'Refresh',exact:true}).click();
      const settingsDownloadEvent=page.waitForEvent('download');
      await page.getByRole('button',{name:'Export settings',exact:true}).click();
      const settingsDownload=await settingsDownloadEvent;
      const settingsText=require('node:fs').readFileSync(await settingsDownload.path(),'utf8');
      const backup=JSON.parse(settingsText);
      assert.equal(backup.format,'retrade-monitor-settings');
      assert(!settingsText.includes('private-owner')); assert(!settingsText.includes('private-evidence')); assert(!settingsText.includes('private-secret'));
      assert(!backup.monitors.some(m=>'id' in m || 'revision' in m || 'enabled' in m || 'notifications' in m));
      assert.deepEqual(backup.monitors.find(m=>m.name===urlMonitor.name).recipe.titleRejectTerms,['case only','wanted']);
      assert.equal(backup.monitors.find(m=>m.name===urlMonitor.name).recipe.sourcePriceMode,'isolated');
      const importedRow={...backup.monitors.find(m=>m.name===urlMonitor.name),name:'Original camera name',id:'foreign-id',user_id:'foreign-user',enabled:true,notifications:true,evidence:[{secret:'do not copy'}]};
      importedRow.recipe.credentials={token:'do not copy'};
      const beforeRestore=saves.length;
      await page.getByLabel('Monitor settings file',{exact:true}).setInputFiles({name:'saved-monitor-snapshot.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({data:{monitors:[importedRow]}}))});
      await dialog.getByRole('heading',{name:'Restore monitor settings',exact:true}).waitFor();
      assert.equal(saves.length,beforeRestore,'Selecting a file only previews it');
      await dialog.getByText('Original camera name',{exact:true}).waitFor();
      await dialog.getByRole('button',{name:'Restore 1 paused monitor',exact:true}).click();
      await dialog.waitFor({state:'detached'});
      const restored=monitors.find(m=>m.name==='Original camera name');
      assert(restored); assert.equal(restored.enabled,false); assert.equal(restored.notifications,false);
      assert.equal(restored.recipe.searchUrl,urlMonitor.recipe.searchUrl);
      assert.equal(restored.recipe.sourcePriceMode,'isolated');
      assert.deepEqual(restored.recipe.titleRejectTerms,urlMonitor.recipe.titleRejectTerms);
      assert.equal(restored.user_id,undefined); assert.equal(restored.recipe.credentials,undefined);
      assert.equal(saves.at(-1).id,null); assert.equal(saves.at(-1).revision,null);
      // A partial restore is reported without automatically retrying acknowledged writes.
      const restoreCount=monitors.length;
      const partialRows=['First restored copy','Fail save','Never attempted'].map(name=>({...backup.monitors[0],name}));
      await page.getByLabel('Monitor settings file',{exact:true}).setInputFiles({name:'partial.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({monitors:partialRows}))});
      await dialog.getByRole('button',{name:'Restore 3 paused monitors',exact:true}).click();
      await dialog.getByText('1 of 3 restores confirmed.',{exact:true}).waitFor();
      assert.equal(monitors.length,restoreCount+1);
      assert.equal(monitors.some(m=>m.name==='Never attempted'),false);
      assert.equal(await dialog.getByRole('button',{name:'Restore 3 paused monitors',exact:true}).isDisabled(),true);
      await dialog.getByRole('button',{name:'Close import preview',exact:true}).click();
      const invalidBefore=saves.length;
      await page.getByLabel('Monitor settings file',{exact:true}).setInputFiles({name:'names-only.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({monitors:[{name:'Unknown rules'}]}))});
      await page.getByText('A monitor is missing its saved rules.',{exact:true}).waitFor();
      assert.equal(saves.length,invalidBefore);
      // Starter sets are explicit and idempotent; the old Canon monitor is preserved.
      const originalCanon=JSON.stringify(monitors.find(m=>m.id==='11111111-1111-4111-8111-111111111111'));
      await page.getByRole('button',{name:'Camera starter set',exact:true}).click();
      await dialog.getByText('Camera starter · fixture',{exact:true}).waitFor();
      await dialog.locator('details > summary').filter({hasText:'Camera starter · fixture'}).click();
      await dialog.getByText('At least £100.00 when purchase and preparation costs exceed £300.00',{exact:true}).waitFor();
      assert.equal(starterInstalls,0);
      await dialog.getByRole('button',{name:'Add 1 paused camera monitors',exact:true}).click();
      await dialog.waitFor({state:'detached'});
      assert.equal(starterInstalls,1);
      assert.equal(JSON.stringify(monitors.find(m=>m.id==='11111111-1111-4111-8111-111111111111')),originalCanon);
      assert.equal(monitors.find(m=>m.preset_key===starter.key).notifications,false);
      await page.getByRole('button',{name:'Camera starter set',exact:true}).click();
      assert.equal(await dialog.getByRole('button',{name:'All starter monitors are already added',exact:true}).isDisabled(),true);
      await dialog.getByRole('button',{name:'Close camera starters',exact:true}).click();
      statusState = 'degraded';
      await page.evaluate(()=>window.__monitorPoll());
      await page.getByText("Catalogue temporarily unavailable", {exact:true}).waitFor();
      // Feed output remains text-safe and gallery preserves native disclosure state.
      feedRows = [{ listing: { id:'12345', title:'<script>hostile title</script>', itemPricePence:8500,
        imageUrls:['https://images.vinted.net/one.jpg','https://images.vinted.net/two.jpg','javascript:alert(1)'] },
        result:{status:'match',warnings:[],camera:{status:'identified',model:{label:'Canon EOS 600D'}},opportunity:{decision:'review',economicStatus:'unknown',estimatedProfitPence:null,minProfitPence:4000}}, observed_at:'2026-09-27T10:00:00Z' }];
      await page.getByRole('button',{name:'Finds',exact:true}).click();
      if(mobile) {
        assert.equal(await page.locator('.monitor-search-form').isVisible(),true);
        assert.equal(await page.getByLabel('Search history',{exact:true}).isVisible(),true);
      }
      await page.getByRole('button',{name:'Refresh',exact:true}).click();
      await page.getByText('<script>hostile title</script>',{exact:true}).waitFor();
      assert.equal(await page.locator('.monitor-feed script').count(),0);
      await page.getByRole('region',{name:'Camera review'}).getByText('Review needed',{exact:true}).waitFor();
      assert.equal(await page.locator('.monitor-opportunity dt').filter({hasText:/^Estimated profit$/}).locator('..').locator('dd').textContent(),'Unknown');
      assert.equal(await page.locator('.monitor-opportunity dt').filter({hasText:/^Target profit$/}).locator('..').locator('dd').textContent(),'£40.00');
      await page.locator('.monitor-item-details > summary').click();
      await page.locator('.monitor-gallery summary').click();
      assert.equal(await page.locator('.monitor-gallery img').count(),2);
      await page.getByRole('button',{name:'Refresh',exact:true}).click();
      assert(await page.locator('.monitor-gallery').evaluate(e=>e.open));
      failState=true;
      const failedItemWrite=page.waitForResponse(r=>r.url().includes('monitor-service') && r.request().postDataJSON().op==='itemState');
      await page.locator('[data-action="save-item"]').click();
      assert.equal((await failedItemWrite).status(),400);
      await page.getByText('Item save failed',{exact:true}).waitFor();
      assert.equal(await page.locator('[data-action="save-item"]').textContent(),'Save');
      failState=false;
      await page.locator('[data-action="save-item"]').click();
      await page.locator('[data-action="save-item"][aria-pressed="true"]').waitFor();
      await page.locator('[data-action="read-item"]').click();
      await page.getByRole('button',{name:'Mark unread',exact:true}).waitFor();
      await page.getByLabel('Monitor workspace').getByRole('button',{name:'Settings',exact:true}).click();
      await page.locator('.monitor-tools > summary').click();
      const downloadEvent=page.waitForEvent('download');
      await page.getByRole('button',{name:'Export sample CSV'}).click();
      const download=await downloadEvent;
      const csv=require('node:fs').readFileSync(await download.path(),'utf8');
      assert(csv.includes('"12345","2026-09-27T10:00:00Z","2026-09-27T10:00:01Z","-1000"'));
      assert(csv.includes('retrade_minus_discord_ms'));
      await page.getByRole("button", { name: "Preview example cards" }).click();
      await page
        .getByText("Canon EOS 600D with kit lens", { exact: true })
        .waitFor();
      assert.equal(await page.locator(".monitor-feed a").count(), 0);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
        "No horizontal overflow",
      );
      for (const width of mobile ? [320,390] : [1024,1440]) {
        await page.setViewportSize({width,height:900});
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth > innerWidth),false,'Width '+width);
      }
      await page.screenshot({
        path: screenshotPrefix + (mobile ? "mobile" : "desktop") + ".png",
        fullPage: true,
      });
      await page.evaluate(() => goToTab("summary"));
      assert.equal(await page.locator("#p-monitors").textContent(), "");
      assert.deepEqual(errors, []);
      await context.close();
      await checkFreshness(browser, mobile);
      await checkDemo(browser, mobile);
      await checkBatches(browser, mobile);
      await require("./personal-browser.cjs")(browser,mobile);
      console.log(
        "Monitor browser " +
          (mobile ? "mobile" : "desktop") +
          ": startup retry, keyword/URL rules, stale parses, safe backup/paused restore, idempotent starters, unknown profit, delayed-close race, live health, safe gallery, responsive widths and disposal passed.",
      );
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
