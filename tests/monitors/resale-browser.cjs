/* Synthetic resale UI checks. The startup harness fulfils or blocks every
 * request; no real listing, collector, account, or notification is used. */
const assert = require('node:assert/strict');
const {open, settled} = require('../startup-browser.cjs');

module.exports = async function checkResale(browser, mobile) {
  const demo = mobile;
  const {preset} = await import('../../worker/monitors/src/service-validation.mjs');
  const {page, context, errors} = await open(browser, {signedIn:true, mobile});
  const calls = [], unexpected = [];
  let failStatus = false;
  const date = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const monitor = {...preset(), id:'11111111-1111-4111-8111-111111111111',
    name:'Synthetic resale check', revision:1, enabled:true, notifications:false,
    status:'ready', baseline_at:new Date(Date.now() - 86400000).toISOString()};
  const costs = {buyerFeePence:570,inboundShippingPence:400,outboundShippingPence:500,
    packagingPence:100,riskReservePence:1000,sellingFeeBps:1500,sellingFixedFeePence:40};
  const guide = {
    status:'estimate', label:'Indicative resale', reason:'', configurationLabel:'Integrated lens',
    modelLabel:'Synthetic camera', resaleLowPence:22000, resaleHighPence:26000,
    asOf:date(-1), validUntil:date(7), confidence:'medium', basis:'observed_sold_prices',
    notes:'Synthetic price evidence for this UI check.',
    sources:[{url:'https://www.ebay.co.uk/itm/900000000001',soldAt:date(-3),itemPricePence:23000,
      sellerType:'private',notes:'Synthetic reference; this test does not visit eBay.'}],
    assumptions:['Buyer protection is an estimate.','No promotion or repair cost is assumed.'],
    scenarios:{
      standard:{grade:'decent_flip',label:'Potential decent flip',profitLowPence:6090,profitHighPence:9490,
        marginLowPercent:27.68,marginHighPercent:36.5,landedCostPence:10970,capitalRequiredPence:10970,costs},
      feeFree:{grade:'big_bargain',label:'Potential big bargain',profitLowPence:9430,profitHighPence:13430,
        marginLowPercent:42.86,marginHighPercent:51.65,landedCostPence:10970,capitalRequiredPence:10970,
        costs:{...costs,sellingFeeBps:0,sellingFixedFeePence:0}},
    },
  };
  const makeRow = (id, title, resaleGuide) => ({listing:{id:String(id), title, brand:'Sony',
    itemPricePence:10000, currency:'GBP', condition:'good'},
    result:{status:'match',warnings:[]}, observed_at:new Date().toISOString(),
    ...(resaleGuide ? {resaleGuide} : {})});
  const clone = value => JSON.parse(JSON.stringify(value));
  const rows = [
    makeRow(660001,'Synthetic Sony camera',guide),
    makeRow(660002,'Unknown model camera',{status:'unavailable',reason:'Exact generation is still needed.',scenarios:{standard:null,feeFree:null}}),
    makeRow(660003,'Camera needing a repair',{...clone(guide),status:'needs_review',label:'Check listing details',
      reason:'A known fault needs checking.',scenarios:{standard:null,feeFree:null}}),
    makeRow(660004,'Camera with old evidence',{...clone(guide),asOf:date(-60),validUntil:date(-30)}),
    makeRow(660005,'Camera with untrusted reference',{...clone(guide),notes:'<img src=x onerror="window.__resaleInjected=1">',
      sources:[{url:'javascript:window.__resaleInjected=1'},{url:'https://www.ebay.co.uk.evil.test/itm/123'},
        {url:'https://user:pass@www.ebay.co.uk/itm/123'},{url:'https://www.ebay.co.uk/itm/123?redirect=bad'}],
      scenarios:{standard:{...guide.scenarios.standard,label:'<svg onload="window.__resaleInjected=1">'},feeFree:guide.scenarios.feeFree}}),
    {...makeRow(660006,'Legacy response camera'),result:{status:'match',warnings:[],
      opportunity:{decision:'review',economicStatus:'unknown',estimatedProfitPence:null}}},
    makeRow(660007,'Camera with incomplete numbers',{...clone(guide),
      scenarios:{standard:{...guide.scenarios.standard,profitLowPence:null,marginHighPercent:'Infinity'},
        feeFree:{...guide.scenarios.feeFree,profitHighPence:null}}}),
  ];
  const original = JSON.stringify({monitor,rows});
  try {
    await settled(page);
    await page.route('**/functions/v1/monitor-service', async route => {
      const input = route.request().postDataJSON(); calls.push(input);
      let response, status = 200;
      if (input.op === 'bootstrap' || input.op === 'status') {
        const source = {status:'ready',message:'Synthetic saved feed.',checkedAt:new Date().toISOString()};
        if (failStatus && input.op === 'status') {
          status = 503; response = {error:'Synthetic offline status check'};
        } else response = demo ? {demoFeed:{enabled:true,readOnly:true},monitors:[],anonymous:true,source}
          : {monitors:[monitor],capabilities:{publicCatalogue:true},anonymous:false,source,
            connection:{state:'verified',stored:true,automatic:false,canStart:true},
            canonModels:preset().recipe.models,devices:0,pushDevices:[],pushKey:'A'.repeat(87)};
      } else if (input.op === (demo ? 'demoHistory' : 'history')) {
        assert.deepEqual(Object.keys(input).sort(),demo ? ['cursor','op','query'] : ['cursor','filter','id','op','query'],
          'The estimate scenario remains a local display choice');
        response = {rows:clone(rows),nextCursor:null};
      } else { unexpected.push(input.op); response = {error:'Unexpected resale UI operation'}; }
      await route.fulfill({status:response.error && status === 200 ? 400 : status,contentType:'application/json',body:JSON.stringify(response)});
    });
    await page.evaluate(isDemo => {
      _currentUserId='ui-test';
      window.__fixtureSession.user.is_anonymous=isDemo;
      window.__fixtureSession.access_token='synthetic-resale-ui';
      Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{getRegistration:async () => null}});
      const interval=window.setInterval;
      window.setInterval=function(fn,ms,...args) {
        if(ms===30000){window.__resalePoll=fn;return interval(() => {},ms);}
        return interval(fn,ms,...args);
      };
      goToTab('monitors');
    },demo);
    const root=page.locator('#p-monitors');
    const card=id => root.locator('.monitor-listing[data-listing="'+id+'"]');
    const mode=root.getByRole('combobox',{name:'Selling cost assumption',exact:true});
    await card(660006).waitFor();
    assert.equal(await mode.inputValue(),'standard');
    assert.match(await card(660001).locator('.monitor-resale-heading').textContent(),/Estimated resale£220–£260Potential decent flip/);
    assert.match(await card(660001).locator('.monitor-resale-figures').textContent(),/Est\. profit£60\.90–£94\.90Est\. margin27\.7%–36\.5%/);
    assert.equal(await card(660001).locator('.monitor-resale-details').evaluate(el => el.open),false);
    assert.match(await card(660002).textContent(),/Resale not yet valued/);
    assert.equal(await card(660002).locator('.monitor-resale-figures').count(),0);
    assert.match(await card(660003).textContent(),/Resale if working£220–£260/);
    assert.equal(await card(660003).locator('.monitor-resale-figures').count(),0,'Faulty listings do not display profitable estimates');
    assert.match(await card(660004).textContent(),/Price evidence needs refreshing/);
    assert.equal(await card(660004).locator('.monitor-resale-figures').count(),0,'Expired evidence has no buying signal');
    assert.match(await card(660006).locator('.monitor-opportunity').textContent(),/Review needed.*Estimated profitUnknown/);
    assert.equal(await card(660007).locator('.monitor-resale-figures').count(),0,'Invalid and missing numbers never become zero-valued profit');
    assert.equal(await card(660007).locator('.monitor-deal-label').textContent(),'Check listing details');
    await card(660005).locator('.monitor-resale-details > summary').click();
    assert.equal(await card(660005).locator('.monitor-resale-details a').count(),0,'Hostile evidence URLs are not links');
    assert.equal(await card(660005).locator('.monitor-resale img, .monitor-resale svg').count(),0,'Labels and notes remain escaped text');
    assert.equal(await page.evaluate(() => window.__resaleInjected),undefined);

    await card(660001).locator('.monitor-resale-details > summary').click();
    assert.equal(await card(660001).locator('.monitor-resale-sources a').getAttribute('href'),'https://www.ebay.co.uk/itm/900000000001');
    assert.match(await card(660001).locator('.monitor-resale-details').textContent(),/Margin is estimated profit divided by resale value/);
    assert.match(await card(660001).locator('.monitor-resale-details').textContent(),/15% \+ £0\.40/);
    await mode.focus();
    assert.equal(await mode.evaluate(el => el === document.activeElement),true,'The scenario picker is focused before changing its value');
    const requestsBeforeMode=calls.length;
    await mode.selectOption('feeFree');
    assert.equal(calls.length,requestsBeforeMode,'Changing the scenario makes no request');
    assert.match(await card(660001).locator('.monitor-resale-heading').textContent(),/Potential big bargain/);
    assert.match(await card(660001).locator('.monitor-resale-figures').textContent(),/£94\.30–£134\.30.*42\.9%–51\.6%/);
    assert.equal(await card(660001).locator('.monitor-resale-details').evaluate(el => el.open),true,'Breakdown stays open while scenarios change');
    assert.equal(await mode.evaluate(el => el === document.activeElement),true,'The scenario picker retains focus');

    await root.locator('.monitor-more-filters > summary').click();
    await root.locator('[name="minPrice"]').fill('125');
    const pollResponse=page.waitForResponse(r => r.url().includes('monitor-service') && ['history','demoHistory'].includes(r.request().postDataJSON().op));
    await page.evaluate(() => window.__resalePoll());
    await pollResponse;
    assert.equal(await mode.inputValue(),'feeFree','Saved-result polls keep the scenario');
    assert.equal(await root.locator('[name="minPrice"]').inputValue(),'125','A scenario/poll does not consume unfinished filters');
    assert.equal(await card(660001).locator('.monitor-resale-details').evaluate(el => el.open),true);

    // A guide can expire in a long-lived tab while the same saved rows remain
    // loaded. Even a failed status request must remove its old buying signal.
    failStatus = true;
    const historyBeforeExpiry = calls.filter(call => ['history','demoHistory'].includes(call.op)).length;
    await page.evaluate(expiredAt => {
      window.__resaleOriginalNow = Date.now; Date.now = () => expiredAt;
      return window.__resalePoll();
    },Date.parse(guide.validUntil) + 86400000 + 1);
    assert.match(await card(660001).textContent(),/Price evidence needs refreshing/);
    assert.equal(await card(660001).locator('.monitor-resale-figures').count(),0,
      'Unchanged rows lose expired profit figures even while the backend is unavailable');
    assert.equal(await card(660001).locator('.monitor-deal-label').count(),0,
      'Expired rows no longer show a potential bargain label');
    assert.equal(calls.filter(call => ['history','demoHistory'].includes(call.op)).length,historyBeforeExpiry,
      'Expiry is local: the failed status request prevented another history response');
    assert.equal(await mode.inputValue(),'feeFree');
    assert.equal(await root.locator('[name="minPrice"]').inputValue(),'125');
    failStatus = false;
    await page.evaluate(() => {Date.now = window.__resaleOriginalNow;return window.__resalePoll();});
    assert.equal(await card(660001).locator('.monitor-resale-figures').count(),1);
    await card(660001).locator('.monitor-resale-details > summary').click();
    for (const width of mobile ? [320,390] : [1024,1440]) {
      await page.setViewportSize({width,height:900});
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),false,'Estimates fit width '+width);
    }
    const capture=require('node:path').join(require('node:os').tmpdir(),'monitors-resale-'+(demo?'shared-mobile':'personal-desktop'));
    await card(660001).screenshot({path:capture+'-breakdown.png'});
    await card(660001).locator('.monitor-resale-details > summary').click();
    await card(660001).screenshot({path:capture+'-card.png'});

    await page.evaluate(() => goToTab('summary'));
    assert.equal(await root.textContent(),'');
    await page.evaluate(() => goToTab('monitors'));
    await card(660006).waitFor();
    assert.equal(await mode.inputValue(),'feeFree','Scenario survives leaving and returning');
    await page.evaluate(() => {
      window.__fixtureSession.user.id='another-resale-user';_currentUserId='another-resale-user';
      RETRADE_MONITORS.mount({root:document.querySelector('#p-monitors'),client:_sb,userId:'another-resale-user'});
    });
    await card(660006).waitFor();
    assert.equal(await mode.inputValue(),'standard','Scenario does not cross accounts');
    await page.evaluate(() => {
      window.__fixtureSession.user.id='ui-test';_currentUserId='ui-test';
      RETRADE_MONITORS.mount({root:document.querySelector('#p-monitors'),client:_sb,userId:'ui-test'});
    });
    await card(660006).waitFor();
    assert.equal(await mode.inputValue(),'feeFree','Original account restores its own assumption');
    assert.equal(JSON.stringify({monitor,rows}),original,'Presentation never changes stored listing or recipe state');
    assert.deepEqual(unexpected,[],'No scan, notification, or item-state operation is requested');
    assert.deepEqual(errors,[]);
    console.log('Monitor resale '+(demo?'shared mobile':'personal desktop')+': range, grades, margin, fee scenarios, stale/unknown/faulty values, safe evidence and account-scoped preference passed.');
  } finally {await context.close();}
};

if(require.main === module)(async () => {
  const {chromium,webkit}=require('playwright'),useWebkit=process.argv.includes('--webkit');
  const browser=await (useWebkit?webkit:chromium).launch({headless:true,
    ...(!useWebkit&&process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),
    args:useWebkit?[]:['--no-sandbox','--disable-dev-shm-usage']});
  try {for(const mobile of [false,true])await module.exports(browser,mobile);}
  finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
