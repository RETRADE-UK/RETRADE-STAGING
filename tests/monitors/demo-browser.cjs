/* Read-only shared staging feed. All accounts, listings and requests below are
 * synthetic; the startup harness blocks external traffic. */
const assert = require('node:assert/strict');
const {open, settled} = require('../startup-browser.cjs');

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}
async function reached(gate) {
  let timeout;
  try {
    await Promise.race([gate.reached.promise, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Expected demo request did not arrive')), 15000);
    })]);
  } finally { clearTimeout(timeout); }
}

module.exports = async function checkDemo(browser, mobile) {
  const {page, context, errors} = await open(browser, {signedIn:true, mobile});
  const calls = [], unexpected = [], gates = [];
  const gate = () => { const value = {reached:deferred(), release:deferred()}; gates.push(value); return value; };
  let holdBootstrap = gate(), holdStatus = null, holdHead = null, holdOlder = null;
  let failHistory = false, emptyHead = false;
  const checkedAt = new Date(Date.now() - 30000).toISOString();
  let source = {status:'ready', message:'Public listing collection is running.', checkedAt, retryAt:null};
  const row = (id, title) => ({
    observed_at:'2026-12-04T10:00:00Z',
    listing:{id, title, url:'https://untrusted.invalid/not-the-listing', brand:'Canon', currency:'GBP',
      itemPricePence:8000, condition:'good', imageUrls:['https://unsafe.invalid/photo.jpg']},
    result:{status:'match', reason:'public_preview', warnings:[],
      opportunity:{economicStatus:'unknown', estimatedProfitPence:null, eligibleForProfitAlert:false}},
  });
  const rows = [row('770004','Camera four'), row('770003','Camera three'), row('770002','Camera two'), row('770001','Camera one')];
  const count = op => calls.filter(call => call.op === op).length;
  try {
    await settled(page);
    await context.route('https://www.vinted.co.uk/items/**', route => route.fulfill({contentType:'text/html', body:'<p>Synthetic external listing</p>'}));
    await page.route('**/functions/v1/monitor-service', async route => {
      const input = route.request().postDataJSON(); calls.push(input);
      let response, status = 200, held = null;
      if (input.op === 'bootstrap' || input.op === 'status') {
        // Deliberately omit personal connection/device/capability fields.
        response = {demoFeed:{enabled:true,readOnly:true}, monitors:[], anonymous:true, source:{...source}};
        if (input.op === 'bootstrap' && holdBootstrap) { held = holdBootstrap; holdBootstrap = null; }
        else if (holdStatus) { held = holdStatus; holdStatus = null; }
      } else if (input.op === 'demoHistory') {
        assert.deepEqual(Object.keys(input).sort(), ['cursor','op','query'], 'Demo reads send no owner, monitor or account-state filter');
        if (failHistory) { failHistory = false; status = 503; response = {error:'Shared feed temporarily unavailable'}; }
        else if (emptyHead && !input.cursor) response = {rows:[], nextCursor:{at:rows[0].observed_at,id:'777777'}};
        else if (emptyHead && input.cursor?.id === '777777') response = {rows:[rows.at(-1)], nextCursor:null};
        else {
          const filtered = rows.filter(item => !input.query || (item.listing.title + ' ' + item.listing.id).toLowerCase().includes(input.query.toLowerCase()));
          const start = input.cursor ? filtered.findIndex(item => item.listing.id === input.cursor.id) + 1 : 0;
          const pageRows = filtered.slice(start, start + 2), last = pageRows.at(-1);
          response = {rows:pageRows, nextCursor:filtered.length > start + 2 && last ? {at:last.observed_at,id:last.listing.id} : null};
        }
        if (input.cursor && holdOlder) { held = holdOlder; holdOlder = null; }
        else if (!input.cursor && holdHead) { held = holdHead; holdHead = null; }
      } else {
        unexpected.push(input.op); status = 400; response = {error:'Unexpected demo operation: ' + input.op};
      }
      if (held) { held.reached.resolve(); await held.release.promise; }
      await route.fulfill({status, contentType:'application/json', body:JSON.stringify(response)});
    });
    await page.evaluate(() => {
      _currentUserId = 'ui-test';
      window.__fixtureSession.user.is_anonymous = true;
      window.__fixtureSession.access_token = 'synthetic-demo';
      window.__demoHidden = false; window.__demoDeviceProbes = 0; window.__demoUnsubscribed = 0;
      Object.defineProperty(document, 'hidden', {configurable:true,get:() => window.__demoHidden});
      Object.defineProperty(navigator, 'serviceWorker', {configurable:true,value:{getRegistration:async () => {window.__demoDeviceProbes++; return null;}}});
      const subscribe = _sb.auth.onAuthStateChange;
      _sb.auth.onAuthStateChange = function(listener) {
        window.__demoAuthListener = listener;
        const original = subscribe.call(this, listener);
        return {data:{subscription:{unsubscribe() { window.__demoUnsubscribed++; original.data.subscription.unsubscribe(); }}}};
      };
      const interval = window.setInterval;
      window.setInterval = function(fn, ms, ...args) {
        if (ms === 30000) {window.__demoPoll = fn; return interval(() => {}, ms);}
        if (ms === 1000) window.__demoConnectionTick = fn;
        return interval(fn, ms, ...args);
      };
      goToTab('monitors');
    });
    const opening = gates[0]; await reached(opening);
    assert.equal(await page.locator('[data-action="new"]').isDisabled(), true, 'No draft mutation before the account mode is known');
    await page.evaluate(async () => {
      const root = document.querySelector('#p-monitors');
      await root.onclick({target:root.querySelector('[data-action="new"]'),preventDefault(){}});
      await root.querySelector('[data-connection="automatic"]').onclick();
      await root.querySelector('.monitor-compare-form').onsubmit({preventDefault(){}});
    });
    assert.deepEqual(calls.map(call => call.op), ['bootstrap']);
    opening.release.resolve();
    await page.getByText('Camera four', {exact:true}).waitFor();
    await page.evaluate(() => {
      const root = document.querySelector('#p-monitors'), click = root.onclick;
      window.__demoActions = {};
      root.onclick = function(event) {
        const promise = click.call(this, event), action = event.target.closest('[data-action]')?.dataset.action;
        if (action) window.__demoActions[action] = promise;
        return promise;
      };
    });
    const root = page.locator('#p-monitors');
    await root.getByRole('heading', {name:'Live camera finds',exact:true}).waitFor();
    await root.getByText('Listings kept for 7 days.', {exact:true}).waitFor();
    assert.match(await root.locator('.monitor-header p').textContent(), /Read-only shared staging feed/);
    assert.match(await root.locator('.monitor-health').textContent(), /Last successful collection:/);
    assert.equal(await root.locator('.monitor-health').getAttribute('data-state'), 'ready');
    assert.equal(await root.locator('.monitor-picker').isVisible(), false);
    assert.equal(await root.locator('[data-action="new"]').isVisible(), false);
    assert.equal(await root.locator('[data-section="manage"]').isVisible(), false);
    assert.equal(await root.locator('[data-section="settings"]').isVisible(), false);
    assert.equal(await root.locator('[data-filter="saved"]').isVisible(), false);
    assert.equal(await root.locator('[data-filter="new"]').isVisible(), false);
    assert.equal(await root.locator('[data-action="save-item"],[data-action="read-item"],[data-action="view-item"]').count(), 0);
    assert.equal(await root.locator('.monitor-listing img').count(), 0, 'Unapproved image hosts are omitted');
    assert.doesNotMatch(await root.locator('.monitor-feed-note').textContent(), /current tier rules|saved to your account/);
    assert.doesNotMatch(await root.locator('.monitor-feed').textContent(), /Unread match|Initial baseline|Seller unknown/);
    assert.equal(await page.evaluate(() => window.__demoDeviceProbes), 0, 'Demo never inspects push subscriptions');

    // Hidden controls remain inert even when a caller bypasses native clicks.
    const beforeHiddenActions = calls.length;
    await page.evaluate(async () => {
      const root = document.querySelector('#p-monitors');
      for (const action of ['new','edit','duplicate','toggle','archive','alerts-toggle','save-item','read-item','view-item','preview','export','export-settings','import-settings','camera-presets','push','test','test-all','test-local','unpush','session-finds']) {
        const button = document.createElement('button'); button.dataset.action = action;
        button.dataset.id = 'foreign-monitor'; button.dataset.listing = '770004'; root.appendChild(button);
        await root.onclick({target:button,preventDefault(){}}); button.remove();
      }
      for (const selector of ['[data-section="manage"]','[data-section="settings"]','[data-filter="new"]','[data-filter="saved"]'])
        await root.onclick({target:root.querySelector(selector),preventDefault(){}});
      for (const button of root.querySelectorAll('[data-connection]')) await button.onclick();
      await root.querySelector('.monitor-compare-form').onsubmit({preventDefault(){}});
      await root.querySelector('.monitor-picker').onchange({target:{value:'foreign-monitor'}});
      await root.querySelector('.monitor-session-form').elements.monitor.onchange({target:{value:'foreign-monitor'}});
      await root.querySelector('.monitor-settings-files input').onchange({target:{files:[{size:1,text(){throw Error('Demo must not read settings files');}}]}});
      root.querySelector('.monitor-tools').open = true;
      root.querySelector('.monitor-tools').ontoggle();
      window.__demoConnectionTick();
    });
    assert.equal(calls.length, beforeHiddenActions, 'No hidden action can read or mutate personal monitor state');
    assert.equal(await root.locator('dialog').count(), 0);
    assert.equal(await root.locator('[data-panel="finds"]').isVisible(), true);
    assert.equal(await root.locator('[data-panel="settings"]').isVisible(), false);
    assert.equal(await page.evaluate(() => window.__demoDeviceProbes), 0);

    const link = root.locator('.monitor-listing a').first();
    assert.equal(await link.getAttribute('href'), 'https://www.vinted.co.uk/items/770004');
    assert.equal(await link.getAttribute('data-action'), null);
    const beforeViewWrites = count('itemState');
    const [popup] = await Promise.all([page.waitForEvent('popup'), link.click()]);
    await popup.waitForLoadState('domcontentloaded');
    assert.equal(popup.url(), 'https://www.vinted.co.uk/items/770004');
    await popup.close();
    assert.equal(count('itemState'), beforeViewWrites, 'Viewing a public listing performs no read-state write');

    // Source age comes from collection, and paused/stale collection retains an
    // honest view of existing listings instead of pretending to scan this user.
    source = {status:'ready',message:'Collection is delayed.',checkedAt:new Date(Date.now() - 600000).toISOString(),retryAt:null};
    await root.getByRole('button', {name:'Refresh',exact:true}).click(); await page.evaluate(() => window.__demoActions.refresh);
    assert.equal(await root.locator('.monitor-health').getAttribute('data-state'), 'degraded');
    assert.match(await root.locator('.monitor-health').textContent(), /Shared updates are delayed[\s\S]*10 min ago/);
    source.status = 'paused'; source.message = 'Shared collection is paused.';
    await page.evaluate(() => window.__demoPoll());
    await root.getByText('Shared collection is paused.', {exact:true}).waitFor();
    assert.equal(await root.locator('.monitor-listing').count(), 2);
    source = {status:'ready',message:'Public listing collection is running.',checkedAt:new Date().toISOString(),retryAt:null};

    const beforeHiddenPoll = calls.length;
    await page.evaluate(async () => {window.__demoHidden = true;document.dispatchEvent(new Event('visibilitychange'));await window.__demoPoll();});
    assert.equal(calls.length, beforeHiddenPoll);
    rows.unshift(row('770005','Fresh after returning'));
    const resume = gate(); holdStatus = resume; const beforeResume = count('status');
    await page.evaluate(() => {window.__demoHidden=false;document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('pageshow'));window.__demoPoll();});
    await reached(resume); await page.waitForTimeout(200);
    assert.equal(count('status'), beforeResume + 1, 'Visibility, pageshow and timer share one refresh');
    resume.release.resolve();
    await root.getByText('Fresh after returning', {exact:true}).waitFor();

    const delayedStatus = gate(); holdStatus = delayedStatus;
    await page.evaluate(() => {window.__demoPendingRefresh = window.__demoPoll();});
    await reached(delayedStatus);
    const older = gate(); holdOlder = older; const beforeOlder = count('demoHistory');
    await root.getByRole('button', {name:'Load older finds',exact:true}).click(); await reached(older);
    delayedStatus.release.resolve(); await page.evaluate(() => window.__demoPendingRefresh);
    assert.equal(count('demoHistory'), beforeOlder + 1, 'A late status response cannot replace pending pagination');
    older.release.resolve(); await page.evaluate(() => window.__demoActions.more);
    assert.equal(await root.locator('.monitor-listing').count(), 4);
    const olderLink = root.locator('a[data-listing="770002"]');
    await olderLink.scrollIntoViewIfNeeded(); await olderLink.focus();
    const beforeNotice = await page.evaluate(() => ({
      html:document.querySelector('.monitor-feed').innerHTML,scroll:scrollY,focus:document.activeElement.href,
      top:document.querySelector('a[data-listing="770002"]').getBoundingClientRect().top,
    }));
    rows.unshift(row('770006','New while reading older finds'));
    await page.evaluate(() => window.__demoPoll());
    await root.getByRole('button', {name:'Show new finds',exact:true}).waitFor();
    const afterNotice = await page.evaluate(() => ({
      html:document.querySelector('.monitor-feed').innerHTML,scroll:scrollY,focus:document.activeElement.href,
      top:document.querySelector('a[data-listing="770002"]').getBoundingClientRect().top,
    }));
    assert.deepEqual(afterNotice, beforeNotice, 'Shared-feed notice preserves paging, cards, scroll and plain-link focus');
    await root.getByRole('button', {name:'Show new finds',exact:true}).click(); await page.evaluate(() => window.__demoActions['new-finds']);
    await root.getByText('New while reading older finds', {exact:true}).waitFor();
    assert.equal(await root.locator('.monitor-feed').evaluate(element => element === document.activeElement), true);

    // A completed search owns the view even when an earlier Show new finds
    // response arrives afterwards. The stale action cannot take search focus.
    await root.getByRole('button', {name:'Load older finds',exact:true}).click(); await page.evaluate(() => window.__demoActions.more);
    rows.unshift(row('770007','New before the search race')); await page.evaluate(() => window.__demoPoll());
    await root.getByRole('button', {name:'Show new finds',exact:true}).waitFor();
    if (!(await root.locator('.monitor-search-form').isVisible())) await root.locator('[data-action="search-toggle"]').click();
    const staleShow = gate(); holdHead = staleShow;
    await root.getByRole('button', {name:'Show new finds',exact:true}).click(); await reached(staleShow);
    const search = root.getByLabel('Search history', {exact:true});
    await search.fill('Camera one'); await root.locator('.monitor-search-form').getByRole('button', {name:'Search',exact:true}).click();
    await root.getByText('Camera one', {exact:true}).waitFor(); await search.focus();
    staleShow.release.resolve(); await page.evaluate(() => window.__demoActions['new-finds']);
    assert.equal(await search.evaluate(element => element === document.activeElement), true);
    assert.equal(await root.locator('.monitor-listing').count(), 1);
    await page.evaluate(() => window.__demoPoll());
    assert.equal(await search.inputValue(), 'Camera one', 'A status poll preserves the shared-feed search');
    assert.equal(await root.locator('.monitor-listing').count(), 1);
    await search.fill(''); await root.locator('.monitor-search-form').getByRole('button', {name:'Search',exact:true}).click();
    await root.getByText('New before the search race', {exact:true}).waitFor();
    const focusedLink = root.locator('a[data-listing="770007"]'); await focusedLink.focus();
    rows[0].listing.title = 'Updated public camera title'; await page.evaluate(() => window.__demoPoll());
    await root.getByText('Updated public camera title', {exact:true}).waitFor();
    assert.equal(await focusedLink.evaluate(element => element === document.activeElement), true, 'Card refresh restores plain external-link focus');

    emptyHead = true;
    await root.getByRole('button', {name:'Refresh',exact:true}).click(); await page.evaluate(() => window.__demoActions.refresh);
    await root.getByText('No eligible camera listings on this page. Load older finds to continue through the shared feed.', {exact:true}).waitFor();
    assert.equal(await root.getByRole('button', {name:'Load older finds',exact:true}).isVisible(), true);
    await root.getByRole('button', {name:'Load older finds',exact:true}).click(); await page.evaluate(() => window.__demoActions.more);
    await root.getByText('Camera one', {exact:true}).waitFor();
    emptyHead = false;
    const retained = rows.splice(0); source = {status:'blocked',message:'No successful shared collection is available.',checkedAt:null,retryAt:null};
    await root.getByRole('button', {name:'Refresh',exact:true}).click(); await page.evaluate(() => window.__demoActions.refresh);
    await root.getByText('No recent listings are available in the shared staging feed. The source status above shows when collection last succeeded.', {exact:true}).waitFor();
    assert.match(await root.locator('.monitor-health').textContent(), /Last successful collection: Not yet/);
    assert.equal(await root.locator('.monitor-listing').count(), 0, 'An empty shared source never becomes fictional cards');
    rows.push(...retained); failHistory = true;
    await root.getByRole('button', {name:'Refresh',exact:true}).click(); await page.evaluate(() => window.__demoActions.refresh);
    await root.getByText('Shared feed temporarily unavailable', {exact:true}).waitFor();
    await root.getByText('Could not load live camera finds. Use Refresh to try again.', {exact:true}).waitFor();
    source = {status:'ready',message:'Public listing collection is running.',checkedAt:new Date().toISOString(),retryAt:null};
    await root.getByRole('button', {name:'Refresh',exact:true}).click(); await page.evaluate(() => window.__demoActions.refresh);
    await root.getByText('Updated public camera title', {exact:true}).waitFor();

    for (const width of mobile ? [320,390] : [1024,1440]) {
      await page.setViewportSize({width,height:900});
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Shared preview fits width ' + width);
    }
    const beforeWrongSession = calls.length;
    await page.evaluate(async () => {window.__fixtureSession.user.id='another-user';await window.__demoPoll();});
    assert.equal(calls.length, beforeWrongSession, 'Session mismatch cannot send even a demo request');
    await root.getByText('Sign in again to use monitors', {exact:true}).waitFor();
    await page.evaluate(() => {window.__fixtureSession.user.id='ui-test';});
    const closing = gate(); holdHead = closing;
    await page.evaluate(() => {window.__demoClosingRefresh = window.__demoPoll();}); await reached(closing);
    await page.evaluate(() => window.__demoAuthListener('SIGNED_OUT', null));
    closing.release.resolve(); await page.evaluate(() => window.__demoClosingRefresh);
    assert.equal(await root.textContent(), '', 'Sign-out clears public cards and ignores the pending response');
    assert.equal(await page.evaluate(() => window.__demoUnsubscribed), 1);
    const beforeDisposed = calls.length;
    await page.evaluate(async () => {document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('pageshow'));await window.__demoPoll();});
    await page.waitForTimeout(200); assert.equal(calls.length, beforeDisposed);

    await page.evaluate(() => RETRADE_MONITORS.mount({root:document.querySelector('#p-monitors'),client:_sb,userId:'ui-test'}));
    await root.getByText('Updated public camera title', {exact:true}).waitFor();
    await page.evaluate(() => window.__demoAuthListener('SIGNED_IN', {user:{id:'another-user'}}));
    assert.equal(await root.textContent(), '', 'Account switching also disposes the shared preview');
    assert.equal(await page.evaluate(() => window.__demoUnsubscribed), 2);
    assert.equal(await page.evaluate(() => window.__demoDeviceProbes), 0);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    console.log('Monitor shared demo ' + (mobile ? 'mobile' : 'desktop') + ': read-only controls, safe links, no owner writes, source age, paging/search races, plain-link focus, empty/error states and auth cleanup passed.');
  } finally {
    gates.forEach(value => value.release.resolve());
    await context.close();
  }
};

if (require.main === module) (async () => {
  const {chromium, webkit} = require('playwright'), useWebkit = process.argv.includes('--webkit');
  const browser = await (useWebkit ? webkit : chromium).launch({
    headless:true,
    ...(!useWebkit && process.env.CHROMIUM_EXECUTABLE ? {executablePath:process.env.CHROMIUM_EXECUTABLE} : {}),
    args:useWebkit ? [] : ['--no-sandbox','--disable-dev-shm-usage'],
  });
  try { for (const mobile of [false,true]) await module.exports(browser,mobile); }
  finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
