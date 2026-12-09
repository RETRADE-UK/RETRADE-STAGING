/* Synthetic saved-find pages: no Vinted, push, or Supabase collection is contacted. */
const assert = require('node:assert/strict');
const {open, settled} = require('../startup-browser.cjs');

module.exports = async function checkBatches(browser, mobile) {
  const {preset} = await import('../../worker/monitors/src/service-validation.mjs');
  const {page, context, errors} = await open(browser, {signedIn:true, mobile});
  const monitor = {...preset(), id:'11111111-1111-4111-8111-111111111111',
    revision:1, status:'ready', enabled:true, notifications:false, name:'Camera batch fixture'};
  const at = Date.now();
  const rows = Array.from({length:125}, (_, index) => ({
    listing:{id:String(990000-index), title:'Camera batch find ' + (index+1),
      brand:'Canon', itemPricePence:10000+index*100, currency:'GBP', condition:'good',
      imageUrls:['https://images1.vinted.net/t/01_00000_fake-picture/f800/1.jpg']},
    result:{status:'match', warnings:[]}, baseline:false,
    observed_at:new Date(at-index*60000).toISOString(),
    confirmed_at:new Date(at-index*60000).toISOString(),
    saved:false, read_at:null,
  }));
  const calls = [];
  try {
    await settled(page);
    await page.route('**/functions/v1/monitor-service', async route => {
      const input = route.request().postDataJSON();
      calls.push(input.op);
      let response;
      if (input.op === 'bootstrap' || input.op === 'status') {
        response = {monitors:[monitor], anonymous:false,
          capabilities:{publicCatalogue:false,sharedAlerts:false},
          connection:{state:'disconnected',stored:false,automatic:false},
          canonModels:preset().recipe.models, devices:0, pushDevices:[],pushKey:'A'.repeat(87),
          source:{status:'paused',message:'Synthetic saved finds only.',checkedAt:new Date().toISOString()}};
      } else if (input.op === 'history') {
        assert.equal(input.id,monitor.id);
        const filtered=rows.filter(row =>
          (input.filter !== 'saved' || row.saved) &&
          (!input.query || (row.listing.title+' '+row.listing.id).toLowerCase().includes(input.query.toLowerCase())));
        const start=input.cursor ? filtered.findIndex(row=>row.listing.id===input.cursor.id)+1 : 0;
        const pageRows=filtered.slice(start,start+50), last=pageRows.at(-1);
        response={rows:pageRows,nextCursor:start+50<filtered.length && last
          ? {at:last.observed_at,id:last.listing.id}:null};
      } else if(input.op==='itemState') {
        const row=rows.find(x=>x.listing.id===input.listingId);
        if(row) {if(typeof input.saved==='boolean')row.saved=input.saved;
          if(typeof input.read==='boolean')row.read_at=input.read ? new Date().toISOString():null;}
        response={ok:true};
      } else {
        throw new Error('Unexpected monitor batch request: '+input.op);
      }
      await route.fulfill({contentType:'application/json',body:JSON.stringify(response)});
    });
    await page.evaluate(() => {
      _currentUserId='ui-test';
      window.__fixtureSession.access_token='synthetic-batch-test';
      Object.defineProperty(navigator,'serviceWorker',{configurable:true,
        value:{getRegistration:async()=>null}});
      // Trigger intersection explicitly: browser test does not rely on scroll
      // position, which differs between mobile and desktop test runners.
      window.IntersectionObserver=class {
        constructor(callback){this.callback=callback;}
        observe(target){
          this.target=target;
          if(target.matches && target.matches('.monitor-load-more'))window.__batchObserver=this;
        }
        unobserve() {}
        takeRecords(){return [];}
        disconnect(){this.disconnected=true;}
        trigger(){this.callback([{isIntersecting:true,target:this.target}]);}
      };
      goToTab('monitors');
    });
    const root=page.locator('#p-monitors');
    const listings=root.locator('.monitor-listing');
    const count=()=>calls.filter(op=>op==='history').length;
    await page.waitForFunction(()=>document.querySelectorAll('#p-monitors .monitor-listing').length===20);
    assert.equal(await root.locator('.monitor-batch-size').inputValue(),'20');
    assert.match(await root.locator('.monitor-feed-note').textContent(),/Showing 20 of 50 loaded finds/);
    assert.equal(count(),1,'A 20-listing view uses the existing saved 50-row page, without scanning');
    assert.equal(await listings.count(),20);
    assert.equal(await listings.first().locator('img').getAttribute('loading'),'lazy');

    // A scroll reveal first uses 20 already fetched results with zero requests.
    await page.evaluate(()=>window.__batchObserver.trigger());
    await page.waitForFunction(()=>document.querySelectorAll('#p-monitors .monitor-listing').length===40);
    assert.equal(count(),1);
    // The next reveal transparently fetches the second saved page.
    await page.evaluate(()=>window.__batchObserver.trigger());
    await page.waitForFunction(()=>document.querySelectorAll('#p-monitors .monitor-listing').length===60);
    assert.equal(count(),2);
    assert.equal(await root.locator('.monitor-listing').first().getAttribute('data-listing'),'990000');

    // The button stays available for users with auto-loading disabled.
    await root.locator('[data-action="more"]').click();
    await page.waitForFunction(()=>document.querySelectorAll('#p-monitors .monitor-listing').length===80);
    assert.equal(count(),2,'Manual Show more uses already-loaded finds before asking the server');

    // Choosing 40 is immediate, saved on this device and still paginates.
    await root.locator('.monitor-batch-size').selectOption('40');
    assert.equal(await listings.count(),40);
    assert.equal(await page.evaluate(()=>localStorage.getItem('retrade:monitor-batch-size:v1:staging:ui-test')),'40');
    await page.evaluate(()=>{goToTab('summary');goToTab('monitors');});
    await page.waitForFunction(()=>document.querySelectorAll('#p-monitors .monitor-listing').length===40);
    assert.equal(await root.locator('.monitor-batch-size').inputValue(),'40','Batch choice survives remount');

    // Sixty needs a second 50-row history page; the preference fulfils it.
    await root.locator('.monitor-batch-size').selectOption('60');
    await page.waitForFunction(()=>document.querySelectorAll('#p-monitors .monitor-listing').length===60);
    assert.equal(await listings.count(),60);

    // Read and save must not collapse an expanded view or fetch another page.
    const beforeWrite=count();
    await root.locator('[data-action="save-item"]').first().click();
    await page.waitForFunction(()=>document.querySelector('#p-monitors .monitor-listing [data-action="save-item"]')?.textContent==='Saved');
    assert.equal(await listings.count(),60);
    assert.equal(count(),beforeWrite);
    assert.deepEqual(calls.filter(op=>!['bootstrap','status','history','itemState'].includes(op)),[]);
    assert.deepEqual(errors,[]);
    console.log('Monitor batch pagination '+(mobile?'mobile':'desktop')+
      ': 20 initial, scroll loads local then saved pages, 40/60 persisted, lazy images and state stability passed.');
  } finally {
    await context.close();
  }
};

if(require.main===module) (async()=>{
  const {chromium,webkit}=require('playwright');
  const useWebkit=process.argv.includes('--webkit');
  const browser=await (useWebkit?webkit:chromium).launch({headless:true,
    ...(!useWebkit && process.env.CHROMIUM_EXECUTABLE
      ? {executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),
    args:useWebkit?[]:['--no-sandbox','--disable-dev-shm-usage']});
  try {for(const mobile of [false,true])await module.exports(browser,mobile);}
  finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
