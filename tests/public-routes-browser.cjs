/* Exercise the Pages artifact and the app's real auth controls with isolated fixtures. */
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const {chromium, webkit} = require('playwright');
const {mockAuth, fixture} = require('./startup-browser.cjs');
const root = path.resolve(__dirname, '..');
const site = path.join(root, '_site');
const origin = 'http://retrade.test';
const types = {'.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.webp':'image/webp', '.png':'image/png', '.svg':'image/svg+xml', '.woff2':'font/woff2', '.webmanifest':'application/manifest+json'};

(async function () {
  execFileSync(process.execPath, ['scripts/build-site.cjs'], {cwd: root});
  const isWebKit = process.argv.includes('--webkit');
  const browser = await (isWebKit ? webkit : chromium).launch({
    headless:true, executablePath:isWebKit ? undefined : process.env.CHROMIUM_EXECUTABLE
  });
  try {
    const context = await browser.newContext({viewport:{width:1370,height:850}, reducedMotion:'reduce', serviceWorkers:'block'});
    const missing = [];
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.pathname.includes('/supabase-js@')) {
        return route.fulfill({contentType:'text/javascript',body:'('+mockAuth.toString()+')(null);'});
      }
      if (url.origin !== origin) return route.abort();
      const file = path.join(site,url.pathname + (url.pathname.endsWith('/') ? 'index.html' : ''));
      if (!fs.existsSync(file)) {
        missing.push(url.pathname);
        return route.fulfill({status:404,body:'Missing asset'});
      }
      const ext = path.extname(file);
      let body = fs.readFileSync(file);
      if (ext === '.html') body = body.toString().replace(/ integrity="[^"]*"/g,'');
      if (url.pathname === '/src/core/application.js') body = body.toString() + fixture;
      return route.fulfill({contentType:types[ext],body});
    });
    const page = await context.newPage();
    page.on('pageerror', error => console.error('Page error:', error.message));
    await page.goto(origin + '/');
    async function readBrand(selector) {
      return page.locator(selector).evaluate(async logo => {
        await document.fonts.ready;
        const shield = logo.querySelector('.rt-brand-shield');
        const word = logo.querySelector('.rt-brand-word');
        const type = getComputedStyle(word);
        const bounds = shield.getBoundingClientRect();
        return {
          shield: [bounds.width, bounds.height], gap: getComputedStyle(logo).columnGap,
          family: type.fontFamily, size: type.fontSize, weight: type.fontWeight,
          skew: type.transform, accent: getComputedStyle(word.querySelector('span')).color
        };
      });
    }
    const publicBrand = await readBrand('.site-header .logo');
    assert.deepEqual(publicBrand.shield, [24, 27]);
    assert.equal(publicBrand.size, '17px');
    assert.equal(publicBrand.weight, '900');
    assert.equal(publicBrand.accent, 'rgb(242, 179, 61)');
    assert.deepEqual(await readBrand('.site-footer .logo'), publicBrand);
    const mainNav = page.getByRole('navigation', {name: 'Main navigation', exact: true});
    await mainNav.getByRole('link', {name: 'Our story'}).click();
    await page.waitForURL('**/about/');
    await page.setViewportSize({width:320,height:568});
    const menu = page.locator('details.compact-menu');
    const toggle = menu.locator('summary');
    await toggle.click();
    await page.keyboard.press('Escape');
    assert.equal(await menu.getAttribute('open'), null);
    assert(await toggle.evaluate(el => el === document.activeElement));
    await toggle.click();
    await menu.getByRole('link', {name:'Help', exact:true}).click();
    await page.waitForURL('**/help/');
    const question = page.locator('summary').filter({hasText:'Can I try RETRADE before signing up?'});
    await question.click();
    await page.getByRole('link', {name:'Open the interactive demo'}).click();
    await page.waitForURL('**/#demo');
    assert(await page.locator('#demo').isVisible());
    await page.setViewportSize({width:1370,height:850});
    const signupLink = page.getByRole('link', { name: 'Sign up free', exact: true });
    assert.equal(await signupLink.getAttribute('href'), '/signup/');
    await signupLink.click();
    await page.waitForURL('**/signup/');
    const signup=page.locator('#auth-screen-signup');
    await signup.waitFor({state:'visible'});
    assert(await page.locator('#auth-overlay > .auth-home').isHidden());
    await page.reload();
    await signup.waitFor({state:'visible'});
    await page.setViewportSize({width:320,height:568});
    async function checkContact(container) {
      const contact = container.getByRole('link',{name:'Email us about privacy or account closure'});
      assert.equal(await contact.getAttribute('href'),'mailto:general007store@gmail.com');
      await contact.scrollIntoViewIfNeeded();
      await contact.focus();
      assert(await contact.evaluate(el => {
        const box = el.getBoundingClientRect();
        return el === document.activeElement && box.left >= 0 && box.right <= innerWidth + 1 &&
          box.height >= 44 && box.top >= 0 && box.bottom <= innerHeight + 1;
      }), 'Privacy contact is focusable and fits the narrow viewport');
    }
    await checkContact(signup);
    for (const [name, path] of [['Privacy notice', '/privacy/'], ['Terms of use', '/terms/']]) {
      const policy = signup.getByRole('link', {name, exact: true});
      assert.equal(await policy.getAttribute('href'), path);
      await policy.click();
      await page.waitForURL(origin + path);
      await page.getByRole('main').getByRole('heading', {level: 1}).waitFor({state:'visible'});
      await page.goBack();
      await signup.waitFor({state:'visible'});
    }
    await signup.getByRole('button',{name:'Back to sign in'}).click();
    await page.waitForURL('**/login/');
    await page.goBack();
    await signup.waitFor({state:'visible'});
    await page.goto(origin+'/dashboard/');
    await page.waitForURL('**/login/');
    await page.evaluate(() => { localStorage.setItem('_rt_last_active', String(Date.now())); localStorage.setItem('_rt_sum_p', '90d'); });
    await page.locator('#auth-btn').waitFor({state:'visible'});
    assert.equal(await page.locator('#auth-btn').evaluate(el => getComputedStyle(el).backgroundColor), publicBrand.accent);
    await page.locator('#auth-email').fill('ui@example.test');
    await page.locator('#auth-pass').fill('test-password');
    await page.locator('#auth-btn').click();
    await page.waitForURL('**/dashboard/');
    await page.locator('#p-summary.on').waitFor({state:'visible'});
    await page.locator('.mtb-brand').waitFor({state:'visible'});
    async function checkTheme(theme, expectedInk) {
      await page.evaluate(value => setThemePref(value), theme);
      await page.waitForFunction(({theme, expectedInk}) =>
        document.documentElement.dataset.theme === theme &&
        getComputedStyle(document.querySelector('.mtb-brand .rt-brand-word')).color === expectedInk,
        {theme, expectedInk}, {timeout: 3000});
      assert.equal(await page.locator('.mtb-brand .rt-brand-shield').evaluate(el =>
        getComputedStyle(el).getPropertyValue('--brand').trim().toLowerCase()), '#f2b33d');
      assert.deepEqual(await readBrand('.mtb-brand'), publicBrand, 'Website and app keep the same gold in ' + theme);
    }
    await checkTheme('dark', 'rgb(242, 242, 238)');
    await checkTheme('light', 'rgb(26, 29, 36)');
    await page.evaluate(() => setThemePref('system'));
    const period = page.getByRole('button', {name:/^Reporting period,/});
    await period.waitFor();
    assert.equal(await period.getAttribute('value'), '7d', 'Signing in resets a previous dashboard range');
    await period.click();
    const ranges = page.getByRole('menu',{name:'Reporting period'});
    await ranges.getByRole('menuitemradio',{name:'Last 14 days'}).click();
    await ranges.waitFor({state:'hidden'});
    await page.waitForFunction(() => !document.querySelector('[data-rt-period-pending]'));
    assert.equal(await period.getAttribute('value'), '14d', 'The chosen range remains usable during the session');
    // Login updates the URL before the workspace finishes its first data load.
    // Open the real mobile menu so the browser respects the startup controls.
    await page.locator('#bnt-more').click();
    await page.locator('#more-sheet').getByRole('button',{name:'Reports & Data',exact:true}).click();
    const reports = page.locator('#p-data.on');
    await reports.getByRole('button',{name:'Download backup',exact:true}).waitFor({state:'visible'});
    await checkContact(reports);
    assert.equal(await reports.getByRole('link', {name:'Privacy notice', exact:true}).getAttribute('href'), '/privacy/');
    // Sign out with the local auth fixture. History may point back to the workspace.
    await page.evaluate(async () => {
      _previewMode = false;
      _sb.auth.signOut = async () => { window.__fixtureSession = null; return {error:null}; };
      await doSignOut();
    });
    const home = page.getByRole('link', {name:'Back to website',exact:true});
    await home.waitFor({state:'visible'});
    assert.equal(await home.getAttribute('href'), '/');
    async function checkCorner() {
      const bounds = await home.boundingBox();
      const card = await page.locator('#auth-screen-login').boundingBox();
      assert(bounds.x >= 0 && bounds.x <= 24 && bounds.y >= 0 && bounds.y <= 16);
      assert(bounds.height >= 44 && bounds.y + bounds.height < card.y, 'Home link clears the login card');
    }
    await checkCorner();
    await home.click();
    await page.waitForURL(origin+'/');
    await page.setViewportSize({width:1280,height:800});
    await page.goto(origin+'/login/');
    await home.waitFor({state:'visible'});
    await checkCorner();
    await home.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(origin+'/');
    await page.goto(origin+'/?code=synthetic-callback');
    await page.waitForURL('**/login/?code=synthetic-callback');
    await page.goto(origin+'/landing2/?code=retired-path-callback');
    await page.waitForURL('**/login/?code=retired-path-callback');
    await page.goto(origin+'/start/?utm_source=review#stock');
    await page.waitForURL('**/?utm_source=review#stock');
    assert.deepEqual(missing,[]);
    await context.close();
    console.log('PASS public homepage, sign-up history, dashboard guard, sign-in and legacy links');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});
