/* Isolated phone navigation with synthetic authentication and stock. */
const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright');
const {open, settled} = require('./startup-browser.cjs');

async function check(browser) {
  const {page, context, errors, missingAssets} = await open(browser, {mobile:true, signedIn:true});
  try {
    await settled(page);
    const nav = page.locator('#bottom-nav');
    const more = nav.locator('#bnt-more');
    const marker = nav.locator('.bnt-indicator');
    const duration = () => marker.evaluate(el => getComputedStyle(el).transitionDuration);
    async function expectTab(tab, expanded = false) {
      const active = nav.locator('.bnt.on');
      assert.equal(await active.count(), 1);
      assert.equal(await active.evaluate(el => el.dataset.tab || el.id), tab);
      assert.equal(await more.getAttribute('aria-expanded'), String(expanded));
      assert.equal((await more.innerText()).trim(), expanded ? 'Close' : 'More');
      // Compare centres after the marker travels, including the gap for Add.
      await page.waitForFunction(() => {
        const center = el => { const rect = el.getBoundingClientRect(); return rect.x + rect.width / 2; };
        return Math.abs(center(document.querySelector('#bottom-nav .bnt.on')) -
          center(document.querySelector('#bottom-nav .bnt-indicator'))) < 1;
      });
    }
    await nav.locator('[data-tab="stock"]').tap();
    await page.locator('#p-stock.on').waitFor();
    await expectTab('stock');
    assert.equal(await duration(), '0.2s');
    await more.tap();
    await expectTab('bnt-more', true);
    assert.equal(await page.locator('#more-sheet [aria-current="page"]').count(), 0);
    await more.tap();
    await expectTab('stock');
    assert.equal(await page.locator('#p-stock.on').isVisible(), true);

    await more.tap();
    await page.locator('[data-sheet-tab="expenses"]').tap();
    await page.locator('#p-expenses.on').waitFor();
    await expectTab('bnt-more');
    await more.tap();
    await expectTab('bnt-more', true);
    const row = page.locator('#more-sheet [aria-current="page"]');
    assert.equal(await row.getAttribute('data-sheet-tab'), 'expenses');
    assert.equal(await row.locator('svg').evaluate(el => getComputedStyle(el).color), 'rgb(242, 179, 61)');
    assert.notEqual(await row.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');

    await page.emulateMedia({reducedMotion:'reduce'});
    await nav.locator('[data-tab="summary"]').tap();
    await page.locator('#p-summary.on').waitFor();
    await expectTab('summary');
    assert.ok(parseFloat(await duration()) < 0.001, 'Reduced motion must settle in under 1ms');
    // Simulate the desktop sidebar's inline style surviving until the resize event.
    await page.setViewportSize({width:320,height:700});
    assert.equal(await page.locator('#side-nav').evaluate(side => {
      const previous = side.style.display;
      side.style.display = 'flex';
      const hidden = getComputedStyle(side).display === 'none';
      side.style.display = previous;
      return hidden;
    }), true);
    // The saved iPhone app reserves the device inset once, while retaining full touch targets.
    const header = page.locator('#mobile-top-bar');
    const measure = () => header.evaluate(bar => {
      const bounds = bar.getBoundingClientRect();
      const inset = parseFloat(getComputedStyle(bar).paddingTop);
      const buttons = [...bar.querySelectorAll('button')].map(button => {
        const r = button.getBoundingClientRect();
        return r.width >= 44 && r.height >= 44 && r.top >= inset && r.bottom <= bounds.bottom &&
          button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      });
      return {inset, row:bounds.height - inset, content:parseFloat(getComputedStyle(document.body).paddingTop),
        height:bounds.height, buttons};
    });
    const ordinary = await measure();
    assert.equal(ordinary.row, 56, 'Browser header stays unchanged');
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', {value:true, configurable:true}));
    await page.reload({waitUntil:'domcontentloaded'});
    await settled(page);
    const installed = await measure();
    assert.equal(installed.inset, ordinary.inset, 'No extra buffer above the system inset');
    assert.equal(installed.row, 52, 'Compact installed header');
    assert.equal(await page.locator('meta[name="apple-mobile-web-app-status-bar-style"]').getAttribute('content'), 'default');
    await page.evaluate(() => document.documentElement.style.setProperty('--m-top-inset', '47px'));
    await page.waitForFunction(() => document.getElementById('mobile-top-bar').offsetHeight === 99);
    assert.deepEqual(await measure(), {inset:47, row:52, content:99, height:99, buttons:[true,true,true]});
    await header.getByRole('button', {name:'Search items'}).tap();
    await page.locator('#nav-search-expand.open').waitFor({state:'visible'});
    assert.deepEqual(errors, []);
    assert.deepEqual(missingAssets, []);
    console.log('PASS single bottom navigation indicator', browser.browserType().name());
  } finally { await context.close(); }
}

(async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch(engine === chromium && process.env.CHROMIUM_EXECUTABLE
      ? {executablePath:process.env.CHROMIUM_EXECUTABLE} : {});
    try { await check(browser); } finally { await browser.close(); }
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
