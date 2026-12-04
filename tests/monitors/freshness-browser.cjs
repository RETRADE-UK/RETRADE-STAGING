/* Native monitor freshness checks. Requests are synthetic and isolated by the
 * startup fixture; no catalogue, push provider or real account is contacted. */
const assert = require('node:assert/strict');
const { open, settled } = require('../startup-browser.cjs');

const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
};
async function waitForGate(gate) {
  let timeout;
  try {
    await Promise.race([gate.reached.promise, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Expected refresh request did not arrive')), 15000);
    })]);
  } finally { clearTimeout(timeout); }
}

module.exports = async function checkFreshness(browser, mobile) {
  const { preset } = await import('../../worker/monitors/src/service-validation.mjs');
  const {page, context, errors} = await open(browser, {signedIn:true, mobile});
  const firstId = '11111111-1111-4111-8111-111111111111';
  const secondId = '22222222-2222-4222-8222-222222222222';
  const monitors = [firstId, secondId].map((id, i) => ({
    ...preset(), id, name:i ? 'Second camera search' : 'First camera search', revision:1,
    enabled:true, notifications:false, status:'ready', baseline_at:'2026-12-04T08:00:00Z',
  }));
  const row = (id, title) => ({
    listing:{id, title, itemPricePence:8000, currency:'GBP'},
    result:{status:'match', warnings:[]}, baseline:false,
    observed_at:'2026-12-04T09:00:00Z', confirmed_at:'2026-12-04T09:00:00Z',
  });
  const rows = new Map([
    [firstId, [row('880003','Camera three'), row('880002','Camera two'), row('880001','Camera one')]],
    [secondId, [row('990001','Second search camera')]],
  ]);
  const counts = {status:0, history:0};
  const gates = [];
  let holdStatus = null, holdHead = null, holdOlder = null;
  try {
    await settled(page);
    await page.route('**/functions/v1/monitor-service', async route => {
      const input = route.request().postDataJSON();
      let response;
      if (input.op === 'bootstrap' || input.op === 'status') {
        if (input.op === 'status') counts.status++;
        response = {
          monitors, capabilities:{publicCatalogue:true, savedSearchUrls:true},
          connection:{state:'verified', stored:true, automatic:false, canStart:true},
          cameraPolicy:{highSpendThresholdPence:30000, highSpendMinProfitPence:10000},
          canonModels:preset().recipe.models, anonymous:false, devices:0, pushDevices:[], pushKey:'A'.repeat(87),
          source:{status:'paused', message:'Searches paused.', checkedAt:'2026-12-04T09:00:00Z'},
        };
        if (holdStatus) {
          const held = holdStatus; holdStatus = null;
          held.reached.resolve(); await held.release.promise;
        }
      } else if (input.op === 'history') {
        counts.history++;
        const filtered = (rows.get(input.id) || []).filter(item =>
          (input.filter !== 'saved' || item.saved) &&
          (!input.query || (item.listing.title + ' ' + item.listing.id).toLowerCase().includes(input.query.toLowerCase())));
        const start = input.cursor ? filtered.findIndex(item => item.listing.id === input.cursor.id) + 1 : 0;
        const pageRows = filtered.slice(start, start + 2);
        const last = pageRows.at(-1);
        response = {rows:pageRows, nextCursor:filtered.length > start + 2 && last ? {at:last.observed_at, id:last.listing.id} : null};
        if (!input.cursor && holdHead) {
          const held = holdHead; holdHead = null;
          held.reached.resolve(); await held.release.promise;
        }
        if (input.cursor && holdOlder) {
          const held = holdOlder; holdOlder = null;
          held.reached.resolve(); await held.release.promise;
        }
      } else if (input.op === 'feed') {
        response = {matches:[], comparison:{rows:[], observedDiscordIds:0, pairedIds:0, discordOnly:0, retradeOnly:0}, baselineExclusions:0};
      } else {
        throw new Error('Unexpected freshness operation: ' + input.op);
      }
      await route.fulfill({contentType:'application/json', body:JSON.stringify(response)});
    });
    await page.evaluate(() => {
      _currentUserId = 'ui-test'; window.__fixtureSession.access_token = 'synthetic-test';
      window.__monitorHidden = false;
      Object.defineProperty(document, 'hidden', {configurable:true, get:() => window.__monitorHidden});
      Object.defineProperty(navigator, 'serviceWorker', {configurable:true, value:{getRegistration:async () => null}});
      const original = window.setInterval;
      window.setInterval = function (fn, ms, ...args) {
        if (ms === 30000) {
          window.__monitorPoll = fn;
          // Invoke deliberately below, so host speed never changes the race.
          return original(() => {}, ms);
        }
        return original(fn, ms, ...args);
      };
      goToTab('monitors');
    });
    await page.getByText('Camera three', {exact:true}).waitFor();
    await page.evaluate(() => {
      const root = document.querySelector('#p-monitors'), handleClick = root.onclick;
      window.__monitorActionPromises = {};
      root.onclick = function (event) {
        const result = handleClick.call(this, event);
        const action = event.target.closest('[data-action]')?.dataset.action;
        if (action) window.__monitorActionPromises[action] = result;
        if (action === 'new-finds') window.__newFindsAction = result;
        return result;
      };
    });
    await page.getByText('Listings kept for 7 days.', {exact:true}).waitFor();
    assert.equal(await page.getByRole('button', {name:'Show new finds', exact:true}).isVisible(), false);

    // Hidden polling is idle. Resuming checks once immediately, even if the
    // browser emits both lifecycle events while the same request is in flight.
    const beforeHidden = {...counts};
    await page.evaluate(async () => {
      window.__monitorHidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      await window.__monitorPoll();
    });
    assert.deepEqual(counts, beforeHidden);
    rows.get(firstId).unshift(row('880004', 'Fresh after returning'));
    const statusGate = {reached:deferred(), release:deferred()}; holdStatus = statusGate; gates.push(statusGate);
    await page.evaluate(() => {
      window.__monitorHidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
      window.__monitorPoll();
    });
    await waitForGate(statusGate);
    await page.waitForTimeout(200);
    assert.equal(counts.status, beforeHidden.status + 1, 'Resume events and poll share one active refresh');
    statusGate.release.resolve();
    await page.getByText('Fresh after returning', {exact:true}).waitFor();

    // New head data is detected while paginated, without replacing the cards,
    // moving the reading position, or stealing keyboard focus.
    for (const olderFinishesFirst of [false, true]) {
      if (olderFinishesFirst) {
        await page.getByRole('button', {name:'Refresh', exact:true}).click();
        await page.evaluate(() => window.__monitorActionPromises.refresh);
        await page.getByRole('button', {name:'Load older finds', exact:true}).waitFor();
      }
      const slowStatus = {reached:deferred(), release:deferred()}; holdStatus = slowStatus; gates.push(slowStatus);
      await page.evaluate(() => { window.__pendingMonitorRefresh = window.__monitorPoll(); });
      await waitForGate(slowStatus);
      const historyBeforeOlder = counts.history;
      const olderGate = {reached:deferred(), release:deferred()}; gates.push(olderGate);
      if (!olderFinishesFirst) holdOlder = olderGate;
      await page.getByRole('button', {name:'Load older finds', exact:true}).click();
      if (olderFinishesFirst) await page.getByText('Camera one', {exact:true}).waitFor();
      else await waitForGate(olderGate);
      slowStatus.release.resolve();
      await page.evaluate(() => window.__pendingMonitorRefresh);
      assert.equal(counts.history, historyBeforeOlder + 1, 'Status cannot supersede a user history action, whether pending or already committed');
      if (!olderFinishesFirst) olderGate.release.resolve();
      await page.evaluate(() => window.__monitorActionPromises.more);
      await page.getByText('Camera one', {exact:true}).waitFor();
      assert.equal(await page.locator('.monitor-listing').count(), 4, 'All paginated rows survive the delayed status response');
    }
    const focused = page.locator('[data-action="read-item"][data-listing="880001"]');
    await focused.scrollIntoViewIfNeeded();
    await focused.focus();
    const beforeNotice = await page.evaluate(() => ({
      html:document.querySelector('.monitor-feed').innerHTML,
      scroll:scrollY, focus:document.activeElement.dataset.listing,
      top:document.querySelector('[data-action="read-item"][data-listing="880001"]').getBoundingClientRect().top,
    }));
    rows.get(firstId).unshift(row('880005', 'New while reading older finds'));
    await page.evaluate(() => window.__monitorPoll());
    await page.getByRole('button', {name:'Show new finds', exact:true}).waitFor();
    const afterNotice = await page.evaluate(() => ({
      html:document.querySelector('.monitor-feed').innerHTML,
      scroll:scrollY, focus:document.activeElement.dataset.listing,
      top:document.querySelector('[data-action="read-item"][data-listing="880001"]').getBoundingClientRect().top,
    }));
    assert.deepEqual(afterNotice, beforeNotice, 'A new-find notice preserves expanded cards, scroll and focus');
    assert.equal(await page.getByText('New while reading older finds', {exact:true}).count(), 0);
    await page.getByRole('button', {name:'Show new finds', exact:true}).click();
    await page.evaluate(() => window.__newFindsAction);
    await page.getByText('New while reading older finds', {exact:true}).waitFor();
    assert.equal(await page.getByText('Camera one', {exact:true}).count(), 0, 'Explicit action returns to the first page');
    assert.equal(await page.getByRole('button', {name:'Show new finds', exact:true}).isVisible(), false);
    assert.equal(await page.locator('.monitor-feed').evaluate(element => element === document.activeElement), true);

    // Same-monitor search submission and away/back selection do not advance the
    // delegated click serial. A discarded Show new finds response must still
    // leave their focus alone after it finishes.
    for (const change of ['search', 'selection']) {
      await page.getByRole('button', {name:'Load older finds', exact:true}).click();
      await page.evaluate(() => window.__monitorActionPromises.more);
      const nextRow = change === 'search'
        ? row('880006', 'New before search race') : row('880007', 'New before selection race');
      rows.get(firstId).unshift(nextRow);
      await page.evaluate(() => window.__monitorPoll());
      await page.getByRole('button', {name:'Show new finds', exact:true}).waitFor();
      if (change === 'search' && !(await page.locator('.monitor-search-form').isVisible()))
        await page.locator('[data-action="search-toggle"]').click();
      const showGate = {reached:deferred(), release:deferred()}; holdHead = showGate; gates.push(showGate);
      await page.getByRole('button', {name:'Show new finds', exact:true}).click();
      await waitForGate(showGate);
      if (change === 'search') {
        await page.getByLabel('Search history', {exact:true}).fill('Camera one');
        await page.locator('.monitor-search-form').getByRole('button', {name:'Search', exact:true}).click();
        await page.getByText('Camera one', {exact:true}).waitFor();
        await page.getByLabel('Search history', {exact:true}).focus();
      } else {
        await page.getByRole('combobox', {name:'Choose monitor', exact:true}).selectOption(secondId);
        await page.getByText('Second search camera', {exact:true}).waitFor();
        await page.getByRole('combobox', {name:'Choose monitor', exact:true}).selectOption(firstId);
        await page.getByText(nextRow.listing.title, {exact:true}).waitFor();
        await page.getByRole('combobox', {name:'Choose monitor', exact:true}).focus();
      }
      showGate.release.resolve();
      await page.evaluate(() => window.__newFindsAction);
      const focusTarget = change === 'search' ? page.getByLabel('Search history', {exact:true}) : page.getByRole('combobox', {name:'Choose monitor', exact:true});
      assert.equal(await focusTarget.evaluate(element => element === document.activeElement), true, 'Discarded Show new finds must not steal ' + change + ' focus');
      if (change === 'search') {
        assert.equal(await page.getByText('New before search race', {exact:true}).count(), 0, 'Discarded response cannot replace filtered results');
        await page.getByLabel('Search history', {exact:true}).fill('');
        await page.locator('.monitor-search-form').getByRole('button', {name:'Search', exact:true}).click();
        await page.getByText(nextRow.listing.title, {exact:true}).waitFor();
      }
    }

    // A delayed head response cannot put the previous monitor's notice into a
    // newly selected view. It also cannot overwrite that view's loaded rows.
    await page.getByRole('button', {name:'Load older finds', exact:true}).click();
    await page.evaluate(() => window.__monitorActionPromises.more);
    rows.get(firstId).unshift(row('880008', 'Late response from first search'));
    const headGate = {reached:deferred(), release:deferred()}; holdHead = headGate; gates.push(headGate);
    await page.evaluate(() => { window.__pendingHeadRefresh = window.__monitorPoll(); });
    await waitForGate(headGate);
    await page.getByRole('combobox', {name:'Choose monitor', exact:true}).selectOption(secondId);
    await page.getByText('Second search camera', {exact:true}).waitFor();
    headGate.release.resolve();
    await page.evaluate(() => window.__pendingHeadRefresh);
    assert.equal(await page.getByRole('button', {name:'Show new finds', exact:true}).isVisible(), false);
    assert.equal(await page.getByText('Late response from first search', {exact:true}).count(), 0);
    assert.equal(await page.getByText('Second search camera', {exact:true}).count(), 1);

    // Background refresh never interrupts an editor or replaces example cards.
    await page.getByRole('button', {name:'+ New monitor', exact:true}).click();
    await page.locator('.monitor-dialog').waitFor();
    const beforeEditor = {...counts};
    await page.evaluate(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
      await window.__monitorPoll();
    });
    assert.deepEqual(counts, beforeEditor);
    await page.getByRole('button', {name:'Close builder', exact:true}).click();
    await page.getByLabel('Monitor workspace').getByRole('button', {name:'Settings', exact:true}).click();
    await page.locator('.monitor-tools > summary').click();
    await page.getByRole('button', {name:'Preview example cards', exact:true}).click();
    await page.getByText('Canon EOS 600D with kit lens', {exact:true}).waitFor();
    const beforePreview = {...counts};
    await page.evaluate(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
      await window.__monitorPoll();
    });
    assert.deepEqual(counts, beforePreview);
    await page.getByText('Canon EOS 600D with kit lens', {exact:true}).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);

    await page.evaluate(() => goToTab('summary'));
    const beforeDisposed = {...counts};
    await page.evaluate(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
      await window.__monitorPoll();
    });
    await page.waitForTimeout(200);
    assert.deepEqual(counts, beforeDisposed, 'Disposed monitor views release lifecycle and polling callbacks');
    assert.equal(await page.locator('#p-monitors').textContent(), '');
    assert.deepEqual(errors, []);
    console.log('Monitor freshness ' + (mobile ? 'mobile' : 'desktop') + ': resume coalescing, hidden/editor/preview guards, pagination/status races, paginated notice, scroll/focus, search/selection races and disposal passed.');
  } finally {
    gates.forEach(gate => gate.release.resolve());
    await context.close();
  }
};

if (require.main === module) (async () => {
  const {chromium, webkit} = require('playwright');
  const useWebkit = process.argv.includes('--webkit');
  const browser = await (useWebkit ? webkit : chromium).launch({
    headless:true,
    ...(!useWebkit && process.env.CHROMIUM_EXECUTABLE ? {executablePath:process.env.CHROMIUM_EXECUTABLE} : {}),
    args:useWebkit ? [] : ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    for (const mobile of [false, true]) await module.exports(browser, mobile);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
