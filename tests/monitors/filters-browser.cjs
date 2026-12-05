/* Listing view filters use synthetic saved history only. The startup harness
 * blocks external traffic; no collector, device, or business records are used. */
const assert = require('node:assert/strict');
const {open, settled} = require('../startup-browser.cjs');

async function checkView(browser, mobile, demo) {
  const {preset} = await import('../../worker/monitors/src/service-validation.mjs');
  const {page, context, errors} = await open(browser, {signedIn:true, mobile});
  const calls = [], unexpected = [];
  const pendingGates = [];
  let holdHead = null;
  const monitor = {...preset(), id:'11111111-1111-4111-8111-111111111111',
    name:'Synthetic camera search', revision:1, enabled:true, notifications:false,
    status:'ready', baseline_at:new Date(Date.now() - 3 * 86400000).toISOString()};
  const makeRow = (id, title, brand, price, condition, minutes) => ({
    listing:{id:String(id), title, brand, itemPricePence:price, currency:'GBP', condition},
    result:{status:'match', warnings:[]}, baseline:false, saved:id === 550012 || id === 550010,
    observed_at:new Date(Date.now() - minutes * 60000).toISOString(),
    confirmed_at:new Date().toISOString(),
  });
  const rows = [
    makeRow(550012, 'Canon EOS 700D body', 'Canon', 15000, 'good', 5),
    makeRow(550011, 'Sony Alpha A5100', 'Sony', 10000, 'very_good', 10),
    makeRow(550010, 'Nikon D3500 kit', 'Nikon', 20000, 'good', 15),
    makeRow(550009, 'Canon EOS 600D camera', 'Canon', 10001, 'satisfactory', 20),
    makeRow(550008, 'Canon EOS 80D camera', 'Canon', 35000, 'very_good', 25),
    makeRow(550007, 'Sony Alpha A6000', 'Sony', 35001, 'good', 30),
    makeRow(550006, 'Camera awaiting brand details', null, 0, null, 35),
    makeRow(550005, 'Canon EOS 1100D camera', 'Canon', 10000, 'good', 40),
    makeRow(550004, 'Canon EOS 70D camera', 'Canon', 20001, 'new', 45),
    makeRow(550002, 'Canon EOS 800D awaiting price', 'Canon', null, 'good', 50),
    makeRow(550003, 'Olympus OM10 camera', 'Olympus', 4200, 'good', 2880),
  ];
  const unchanged = JSON.stringify({monitor, rows});
  const countHistory = () => calls.filter(call => ['history','demoHistory'].includes(call.op)).length;
  try {
    await settled(page);
    await page.route('**/functions/v1/monitor-service', async route => {
      const input = route.request().postDataJSON(); calls.push(input);
      let response;
      if (input.op === 'bootstrap' || input.op === 'status') {
        const source = {status:'ready',message:'Synthetic saved collection.',checkedAt:new Date().toISOString()};
        response = demo
          ? {demoFeed:{enabled:true,readOnly:true}, monitors:[], anonymous:true, source}
          : {monitors:[monitor], capabilities:{publicCatalogue:true}, anonymous:false, source,
            connection:{state:'verified',stored:true,automatic:false,canStart:true},
            canonModels:preset().recipe.models, devices:0, pushDevices:[], pushKey:'A'.repeat(87)};
      } else if (input.op === (demo ? 'demoHistory' : 'history')) {
        assert.deepEqual(Object.keys(input).sort(), demo ? ['cursor','op','query'] : ['cursor','filter','id','op','query'],
          'View filters never become collector or API parameters');
        if (!demo) assert.equal(input.id, monitor.id);
        const matching = rows.filter(row => (input.filter !== 'saved' || row.saved) &&
          (!input.query || (row.listing.title + ' ' + row.listing.id).toLowerCase().includes(input.query.toLowerCase())));
        const start = input.cursor ? matching.findIndex(row => row.listing.id === input.cursor.id) + 1 : 0;
        const pageRows = matching.slice(start, start + 4), last = pageRows.at(-1);
        response = {rows:pageRows, nextCursor:matching.length > start + 4 && last ? {at:last.observed_at,id:last.listing.id} : null};
        if (!input.cursor && holdHead) {
          const gate = holdHead; holdHead = null;
          gate.reached(); await gate.promise;
        }
      } else {
        unexpected.push(input.op); response = {error:'Unexpected filter operation: ' + input.op};
      }
      await route.fulfill({status:response.error ? 400 : 200,contentType:'application/json',body:JSON.stringify(response)});
    });
    await page.evaluate(isDemo => {
      _currentUserId = 'ui-test';
      window.__fixtureSession.user.is_anonymous = isDemo;
      window.__fixtureSession.access_token = 'synthetic-filter-test';
      Object.defineProperty(navigator, 'serviceWorker', {configurable:true,value:{getRegistration:async () => null}});
      const original = window.setInterval;
      window.setInterval = function(fn, ms, ...args) {
        if (ms === 30000) {window.__filterPoll = fn;return original(() => {},ms);}
        return original(fn,ms,...args);
      };
      goToTab('monitors');
    }, demo);
    const root = page.locator('#p-monitors');
    const brand = root.getByRole('combobox', {name:'Brand',exact:true});
    const form = root.locator('.monitor-view-filter-form');
    const search = root.getByLabel('Search history', {exact:true});
    const ids = () => root.locator('.monitor-listing').evaluateAll(elements => elements.map(element => element.dataset.listing));
    const expectIds = async expected => {
      const values = expected.map(String);
      await page.waitForFunction(wanted => JSON.stringify(Array.from(document.querySelectorAll('#p-monitors .monitor-listing'),element => element.dataset.listing)) === JSON.stringify(wanted), values);
      assert.deepEqual(await ids(),values);
    };
    const act = async action => {
      const response = page.waitForResponse(r => r.url().includes('monitor-service') &&
        ['history','demoHistory'].includes(r.request().postDataJSON().op));
      await root.locator('[data-action="' + action + '"]').click();
      await response;
      await page.evaluate(name => window.__filterActions[name],action);
    };
    const apply = () => form.getByRole('button', {name:'Apply filters',exact:true}).click();
    const field = name => form.locator('[name="' + name + '"]');
    const clear = () => root.locator('[data-action="clear-filters"]').click();
    await expectIds([550012,550011,550010,550009]);
    await page.evaluate(() => {
      const root = document.querySelector('#p-monitors'), click = root.onclick;
      window.__filterActions = {};
      root.onclick = function(event) {
        const result = click.call(this,event), action = event.target.closest('[data-action]')?.dataset.action;
        if (action) window.__filterActions[action] = result;
        return result;
      };
    });
    assert.equal(await search.isVisible(),true,'Search is directly available on desktop and phones');
    const capture = require('node:path').join(require('node:os').tmpdir(), 'monitors-filters-' +
      (demo ? 'shared' : 'personal') + '-' + (mobile ? 'mobile' : 'desktop'));
    await root.screenshot({path:capture + '-quick.png'});
    const beforeFilter = countHistory();
    await brand.selectOption('canon'); await expectIds([550012,550009]);
    await root.locator('[data-price="under100"]').click(); await expectIds([]);
    assert.match(await root.locator('.monitor-empty').textContent(), /No loaded finds match/i);
    assert.equal(await root.getByRole('button', {name:'Load older finds',exact:true}).isVisible(),true,
      'A filtered first page must still allow older matching finds to be loaded');
    assert.equal(countHistory(),beforeFilter,'Quick display controls reuse the loaded saved history');
    await act('more'); await expectIds([550005]);
    assert.match(await root.locator('.monitor-feed-note').textContent(), /Showing 1 of 8 loaded finds/);
    await brand.selectOption('all'); await expectIds([550011,550006,550005]);
    await act('more'); await expectIds([550011,550006,550005,550003]);
    assert.match(await root.locator('.monitor-feed-note').textContent(), /Showing 4 of 11 loaded finds/);

    // Adjacent price bands have no gaps or overlap; explicit £0 remains valid.
    for (const [band, expected] of [
      ['100to200',[550012,550010,550009]], ['200to350',[550008,550004]],
      ['over350',[550007]], ['under100',[550011,550006,550005,550003]],
    ]) {
      await root.locator('[data-price="' + band + '"]').click(); await expectIds(expected);
      assert.equal(await root.locator('[data-price="' + band + '"]').getAttribute('aria-pressed'),'true');
    }
    await root.locator('[data-price="all"]').click();
    await expectIds(rows.map(row => row.listing.id));
    assert.equal(await root.getByRole('button', {name:'Load older finds',exact:true}).isVisible(),false);
    const beforeDetails = countHistory();
    await root.locator('.monitor-more-filters > summary').click();
    await field('sort').selectOption('price-asc'); await apply();
    await expectIds([550006,550003,550011,550005,550009,550012,550010,550004,550008,550007,550002]);
    await field('sort').selectOption('price-desc'); await apply();
    await expectIds([550007,550008,550004,550010,550012,550009,550011,550005,550003,550006,550002]);
    await field('sort').selectOption('newest'); await field('foundWithin').selectOption('24h'); await apply();
    await expectIds(rows.filter(row => row.listing.id !== '550003').map(row => row.listing.id));
    await field('condition').selectOption('unknown'); await apply(); await expectIds([550006]);
    await field('condition').selectOption('all'); await field('foundWithin').selectOption('all'); await apply();
    await brand.selectOption('canon');
    await field('minPrice').fill('100'); await field('maxPrice').fill('200');
    await field('condition').selectOption('good'); await field('foundWithin').selectOption('24h');
    await field('sort').selectOption('price-asc'); await apply();
    await expectIds([550005,550012]);
    assert.equal(countHistory(),beforeDetails,'Detailed filters and sorting do not ask the collector to run');
    assert.match(await root.locator('.monitor-feed-note').textContent(),/Showing 2 of 11 loaded finds/);
    await field('minPrice').fill('201'); await apply();
    assert.equal(await root.locator('.monitor-view-filter-error').isVisible(),true,
      'An inverted price range reports a useful error without silently changing the view');
    await expectIds([550005,550012]);

    // Brand changes retain an unfinished detailed form. A price shortcut
    // changes only the price draft, preserving the other unfinished fields.
    await field('minPrice').fill('160'); await field('maxPrice').fill('175');
    await field('condition').selectOption('satisfactory'); await field('sort').selectOption('oldest');
    await brand.selectOption('sony'); await expectIds([]);
    assert.equal(await field('minPrice').inputValue(),'160');
    assert.equal(await field('maxPrice').inputValue(),'175');
    assert.equal(await field('condition').inputValue(),'satisfactory');
    await root.locator('[data-price="under100"]').click();
    assert.equal(await field('minPrice').inputValue(),'');
    assert.equal(await field('maxPrice').inputValue(),'100.00');
    assert.equal(await field('condition').inputValue(),'satisfactory');
    assert.equal(await field('sort').inputValue(),'oldest');
    await brand.selectOption('canon');
    await field('minPrice').fill('100'); await field('maxPrice').fill('200');
    await field('condition').selectOption('good'); await field('sort').selectOption('price-asc');
    await apply(); await expectIds([550005,550012]);

    // A saved-result poll and explicit refresh preserve draft controls and do
    // not apply unfinished edits or move focus out of the active form.
    await field('minPrice').fill('160'); await field('maxPrice').fill('175');
    await field('minPrice').focus(); await page.evaluate(() => window.__filterPoll());
    assert.equal(await field('minPrice').inputValue(),'160');
    assert.equal(await field('maxPrice').inputValue(),'175');
    assert.equal(await field('minPrice').evaluate(element => element === document.activeElement),true);
    await expectIds([550005,550012]);
    await act('refresh'); await expectIds([550012]);
    assert.equal(await brand.inputValue(),'canon','Manual refresh preserves the applied brand');
    assert.equal(await field('minPrice').inputValue(),'160','Manual refresh preserves unapplied draft values');
    await clear(); await expectIds([550012,550011,550010,550009]);
    assert.equal(await brand.inputValue(),'all');
    assert.equal(await field('minPrice').inputValue(),'');
    assert.equal(await field('maxPrice').inputValue(),'');
    assert.equal(await field('condition').inputValue(),'all');
    assert.equal(await field('foundWithin').inputValue(),'all');
    assert.equal(await field('sort').inputValue(),'newest');

    // Search still reads the complete server history. Reset removes the query
    // as well as the local controls, including personal saved-only state.
    await search.fill('Nikon');
    await root.locator('.monitor-search-form').getByRole('button', {name:'Search',exact:true}).click();
    await expectIds([550010]);
    await brand.selectOption('unknown'); await expectIds([]);
    await clear(); await expectIds([550012,550011,550010,550009]);
    assert.equal(await search.inputValue(),'');

    // Changing the visible brand while an older history response is pending
    // cannot restore the previous view or move keyboard focus to the cards.
    await brand.selectOption('canon'); await expectIds([550012,550009]);
    let resolveReached, release;
    const reached = new Promise(resolve => {resolveReached = resolve;});
    const promise = new Promise(resolve => {release = resolve;});
    holdHead = {reached:resolveReached,promise,release}; pendingGates.push(holdHead);
    const refreshing = act('refresh');
    let timeout;
    try {
      await Promise.race([reached,new Promise((_,reject) => {
        timeout = setTimeout(() => reject(new Error('Expected held filter history request')),15000);
      })]);
    } finally {clearTimeout(timeout);}
    await brand.selectOption('sony'); await expectIds([550011]); await brand.focus();
    release(); await refreshing; await expectIds([550011]);
    assert.equal(await brand.inputValue(),'sony');
    assert.equal(await brand.evaluate(element => element === document.activeElement),true);
    await clear(); await expectIds([550012,550011,550010,550009]);
    if (!demo) {
      await root.locator('[data-filter="saved"]').click(); await expectIds([550012,550010]);
      await brand.selectOption('canon'); await expectIds([550012]);
      await clear(); await expectIds([550012,550011,550010,550009]);
      assert.equal(await root.locator('[data-filter="all"]').getAttribute('aria-pressed'),'true');
    }

    // Preferences survive a remount without retaining listing payloads, and
    // another account starts with its own default view.
    await brand.selectOption('sony');
    await root.locator('[data-price="under100"]').click(); await expectIds([550011]);
    await page.evaluate(() => RETRADE_MONITORS.mount({root:document.querySelector('#p-monitors'),client:_sb,userId:'ui-test'}));
    await expectIds([550011]);
    assert.equal(await brand.inputValue(),'sony');
    assert.equal(await root.locator('[data-price="under100"]').getAttribute('aria-pressed'),'true');
    const savedPreference = await page.evaluate(() => localStorage.getItem('retrade:monitor-view-filters:v1:staging:ui-test'));
    assert(savedPreference,'Only view preferences are persisted for this staging user');
    assert.doesNotMatch(savedPreference,/5500|Nikon|observed_at|listing|query/);
    await page.evaluate(() => {
      window.__fixtureSession.user.id = 'another-filter-user'; _currentUserId = 'another-filter-user';
      RETRADE_MONITORS.mount({root:document.querySelector('#p-monitors'),client:_sb,userId:'another-filter-user'});
    });
    await expectIds([550012,550011,550010,550009]);
    assert.equal(await brand.inputValue(),'all','Filter preferences do not cross accounts');
    await page.evaluate(() => {
      window.__fixtureSession.user.id = 'ui-test'; _currentUserId = 'ui-test';
      RETRADE_MONITORS.mount({root:document.querySelector('#p-monitors'),client:_sb,userId:'ui-test'});
    });
    await expectIds([550011]);
    await root.locator('.monitor-more-filters > summary').click();
    for (const width of mobile ? [320,390] : [1024,1440]) {
      await page.setViewportSize({width,height:900});
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),false,
        'Open listing filters fit width ' + width);
      assert.equal(await search.isVisible(),true);
      assert.equal(await brand.isVisible(),true);
      assert.equal(await form.getByRole('button', {name:'Apply filters',exact:true}).isVisible(),true);
    }
    assert.equal(JSON.stringify({monitor, rows}),unchanged,'Browsing never changes monitor definitions or listing state');
    await root.screenshot({path:capture + '-details.png'});
    assert.deepEqual(unexpected,[],'No collector, notification, or item-state writes are made');
    assert.deepEqual(errors,[]);
    console.log('Monitor filters ' + (demo ? 'shared' : 'personal') + ' ' + (mobile ? 'mobile' : 'desktop') +
      ': quick bands, older-page hits, detailed intersection, ordering, loaded scope, draft/refresh/reset, account preferences and responsive controls passed.');
  } finally { pendingGates.forEach(gate => gate.release()); await context.close(); }
}

module.exports = async function checkFilters(browser, mobile) {
  for (const demo of [true,false]) await checkView(browser,mobile,demo);
};

if (require.main === module) (async () => {
  const {chromium, webkit} = require('playwright'), useWebkit = process.argv.includes('--webkit');
  const browser = await (useWebkit ? webkit : chromium).launch({headless:true,
    ...(!useWebkit && process.env.CHROMIUM_EXECUTABLE ? {executablePath:process.env.CHROMIUM_EXECUTABLE} : {}),
    args:useWebkit ? [] : ['--no-sandbox','--disable-dev-shm-usage']});
  try {for (const mobile of [false,true]) await module.exports(browser,mobile);}
  finally {await browser.close();}
})().catch(error => {console.error(error);process.exitCode = 1;});
