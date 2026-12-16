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
