/* Isolated navigation with synthetic authentication and stock. */
const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright');
const {open, settled} = require('./startup-browser.cjs');

async function check(browser) {
  const {page, context, errors, missingAssets} = await open(browser, {mobile:true, signedIn:true});
  try {
    await settled(page);
    const nav = page.locator('#bottom-nav');
    const more = nav.locator('#bnt-more');
    const addButton = page.locator('#fab-dial .fab-main');
    const plus = addButton.locator('.rt-action-plus');
    const duration = () => plus.evaluate(el => parseFloat(getComputedStyle(el).transitionDuration));
    async function expectTab(tab, expanded = false) {
      const active = nav.locator('.bnt.on');
      assert.equal(await active.count(), 1);
      assert.equal(await active.evaluate(el => el.dataset.tab || el.id), tab);
      assert.equal(await more.getAttribute('aria-expanded'), String(expanded));
      assert.equal((await more.innerText()).trim(), expanded ? 'Close' : 'More');
      // The new indicator belongs to the active button. It stays centred without
      // sliding across Add or briefly highlighting two destinations.
      const indicators = await nav.locator('.bnt').evaluateAll(buttons => buttons.flatMap(button => {
        const style = getComputedStyle(button, '::after');
        if (style.display === 'none' || style.backgroundColor === 'rgba(0, 0, 0, 0)' || style.position !== 'absolute') return [];
        const center = parseFloat(style.left) + parseFloat(style.width) / 2 + new DOMMatrix(style.transform).m41;
        return [{tab:button.dataset.tab || button.id, centred:Math.abs(center-button.clientWidth/2)<1,
          height:parseFloat(style.height), colour:style.backgroundColor}];
      }));
      assert.deepEqual(indicators, [{tab, centred:true, height:2, colour:'rgb(242, 179, 61)'}]);
    }
    await expectTab('summary');
    assert.equal(await page.locator('#p-summary [onclick*="openStartRunModal"],#p-summary .rd-run').count(),0);
    const circle = addButton.locator('.rt-add-circle');
    for(const theme of ['light','dark']){
      await page.evaluate(theme => _applyResolvedTheme(theme), theme);
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.rt-add-circle')).backgroundColor === 'rgb(242, 179, 61)');
      assert.deepEqual(await circle.evaluate(el => {
        const box=el.getBoundingClientRect();
        return [box.width,box.height,getComputedStyle(el).borderRadius,getComputedStyle(el.querySelector('path')).fill];
      }), [46,46,'50%','rgb(12, 18, 32)']);
    }
    const target = await addButton.boundingBox();
    const bar = await nav.boundingBox();
    assert(target.width >= 44 && target.height >= 44);
    assert(target.y < bar.y && target.y + target.height < bar.y + bar.height);
    assert(Math.abs(target.x + target.width/2 - (bar.x + bar.width/2)) < 1);
    const caption = () => addButton.evaluate(el => getComputedStyle(el, '::before').content.replace(/["']/g, ''));
    assert.equal(await caption(), 'Add');
    assert((await duration()) > 0, 'The plus rotates when motion is enabled');
    // The caption and the raised circle share the same button and focus target.
    await addButton.tap({position:{x:target.width/2, y:target.height-7}});
    assert.equal(await caption(), 'Close');
    assert.equal(await addButton.getAttribute('aria-expanded'),'true');
    assert.equal(await addButton.getAttribute('aria-label'),'Close menu');
    assert.equal(await page.locator('#fab-option-sourcerun').innerText(),'Start sourcing run');
    await addButton.tap({position:{x:target.width/2, y:7}});
    assert.equal(await caption(), 'Add');
    assert.equal(await addButton.getAttribute('aria-expanded'),'false');
    assert(await page.locator('#fab-dial-options').evaluate(el => el.inert));
    // Shrink the viewport to exercise the space available above a phone keyboard.
    for (const [action, field] of [['list','qa-item'],['sourced','sqa-title']]) {
      await addButton.tap();
      await page.locator('#fab-option-'+action).tap();
      assert.equal(await page.evaluate(()=>document.activeElement.id),field,'The opening tap focuses the name immediately');
      await page.setViewportSize({width:390,height:360});
      await page.waitForFunction(() => innerHeight===360);
      // WebKit updates the visual viewport and sticky header on the next frame.
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert(await page.evaluate(id=>{
        const panel=document.getElementById('slide-panel');
        const name=document.getElementById(id);
        const bounds=name.getBoundingClientRect();
        return document.activeElement===name && panel.scrollTop===0 &&
          document.querySelector('#panel-content input, #panel-content select')===name &&
          panel.getBoundingClientRect().top>=0 && bounds.bottom<=innerHeight &&
          bounds.left>=0 && bounds.right<=innerWidth &&
          !panel.getAnimations().some(a=>a.transitionProperty==='transform') &&
          bounds.top>=panel.querySelector('.panel-header').getBoundingClientRect().bottom;
      },field), action+' opens at the top with the item name ready for typing');
      await page.keyboard.type('Camera');
      assert.equal(await page.locator('#'+field).inputValue(),'Camera');
      await page.setViewportSize({width:390,height:844});
      await page.locator('#slide-panel [aria-label="Close panel"]').tap();
      await page.waitForFunction(()=>!document.querySelector('#slide-panel.on'));
    }
    // A virtual click may open More without moving focus away from Add.
    await addButton.tap();
    await more.evaluate(button => button.click());
    await expectTab('bnt-more', true);
    assert.equal(await addButton.getAttribute('aria-expanded'), 'false');
    assert(await page.locator('#fab-dial-options').evaluate(el => el.inert));
    await more.tap();
    await nav.locator('[data-tab="stock"]').tap();
    await page.locator('#p-stock.on').waitFor();
    await expectTab('stock');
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
    const checkEdge = async () => {
      const edge = await nav.evaluate(el => [
        getComputedStyle(el,'::before').backgroundImage,
        getComputedStyle(el).boxShadow
      ]);
      assert.deepEqual(edge, ['none','none'], 'No gradient or shadow over the bottom of the page');
    };
    await checkEdge();
    const ordinary = await measure();
    assert.equal(ordinary.row, 56, 'Browser header stays unchanged');
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', {value:true, configurable:true}));
    await page.reload({waitUntil:'domcontentloaded'});
    await settled(page);
    const installed = await measure();
    assert.equal(installed.inset, ordinary.inset, 'No extra space on a zero-inset device');
    assert.equal(installed.row, 52, 'Compact installed header');
    assert.equal(await page.locator('meta[name="apple-mobile-web-app-status-bar-style"]').getAttribute('content'), 'default');
    await page.setViewportSize({width:402,height:874});
    await page.evaluate(() => {
      const style=document.documentElement.style;
      style.setProperty('--m-device-top','62px');
      style.setProperty('--m-device-bottom','34px');
    });
    await page.waitForFunction(() => document.getElementById('mobile-top-bar').offsetHeight === 134);
    assert.deepEqual(await measure(), {inset:90, row:44, content:134, height:134, buttons:[true,true,true]});
    const shieldTop=await header.locator('.mtb-brand svg').first().evaluate(svg=>svg.getBoundingClientRect().top);
    assert(shieldTop>=98 && shieldTop<=99,'Installed logo sits just below the shaded iPhone edge');
    await checkEdge();
    const footer = await nav.boundingBox();
    assert.equal(footer.height,88,'54px row plus the 34px home indicator');
    await page.waitForFunction(() => {
      const add = document.querySelector('#fab-dial .fab-main').getBoundingClientRect();
      return Math.abs(innerHeight - add.bottom - 34) < 0.5;
    });
    const targets = await page.locator('#bottom-nav .bnt, #fab-dial .fab-main').evaluateAll(buttons =>
      buttons.map(button => {
        const r = button.getBoundingClientRect();
        return r.width >= 44 && r.height >= 44 && Math.abs(innerHeight - r.bottom - 34) < 0.5 &&
          button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }));
    assert.deepEqual(targets,Array(5).fill(true),'All five targets stop at the gesture area');
    await more.tap();
    await page.waitForFunction(y => Math.abs(document.getElementById('more-sheet').getBoundingClientRect().bottom - y) < 1,footer.y);
    await more.tap();
    await header.getByRole('button', {name:'Search items'}).tap();
    await page.locator('#nav-search-expand.open').waitFor({state:'visible'});
    await page.waitForFunction(() => {
      const r=document.getElementById('global-search-mobile').getBoundingClientRect();
      return r.top>=98 && r.height>=44;
    });
    await page.evaluate(() => {
      toggleNavSearch();
      // Return from the simulated installed phone to a desktop browser.
      const root=document.documentElement;
      root.style.removeProperty('--m-device-top');
      root.style.removeProperty('--m-device-bottom');
      delete root.dataset.appleInstalled;
    });
    // Reduced motion must update the heading and figures with the background.
    for(const theme of ['light','dark']){
      const inks=await page.evaluate(theme=>{
        _applyResolvedTheme(theme);
        const colour=selector=>getComputedStyle(document.querySelector(selector)).color;
        return ['.rd-dash','.rd-heading h1','.rd-kpi strong'].map(colour);
      },theme);
      assert.deepEqual(inks,Array(3).fill(theme==='light'?'rgb(32, 32, 30)':'rgb(246, 247, 250)'));
    }
    for (const [width,height] of [[601,700],[730,888],[991,1324],[768,390],[1024,800],[1440,900],[1920,1080]]) {
      await page.setViewportSize({width,height});
      await page.waitForFunction(w => innerWidth===w && document.querySelector('#bottom-nav').offsetHeight === 0, width);
      await page.evaluate(async()=>{
        await document.fonts.ready;
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      });
      const floating = await addButton.boundingBox();
      assert.equal(await addButton.evaluate(el => !!el.closest('#nav,#side-nav')), false);
      assert.equal(await page.locator('#fab-dial').evaluate(el => getComputedStyle(el).position),'fixed');
      // A reserved scrollbar can occupy part of innerWidth, including on WebKit.
      // Measure the same fixed containing block that the floating button uses.
      const viewportEdge=await page.evaluate(()=>{
        const edge=document.createElement('div');
        edge.style.cssText='position:fixed;right:0;top:0;width:0;height:0;';
        document.body.append(edge);
        const right=edge.getBoundingClientRect().right;
        edge.remove();
        return right;
      });
      const right=viewportEdge-floating.x-floating.width,bottom=height-floating.y-floating.height;
      assert(Math.abs(right-36)<1 && Math.abs(bottom-24)<1,'Fixed Add at '+width+'px, right='+right+' bottom='+bottom);
      assert(floating.width >= 44 && floating.width === floating.height);
      // Measure inside the page so the desktop sidebar and scrollbar are excluded.
      const layout=await page.evaluate(()=>{
        const host=document.getElementById('p-summary').getBoundingClientRect();
        const dash=document.querySelector('#p-summary .rd-dash').getBoundingClientRect();
        return {left:dash.left-host.left,right:host.right-dash.right,
          width:dash.width,edge:dash.right,foot:host.bottom-dash.bottom};
      });
      assert(layout.width>0 && Math.abs(layout.left-layout.right)<1,'Uneven dashboard gutters at '+width+'px '+JSON.stringify(layout));
      if(width<1600)assert(layout.edge>floating.x,'Add must float over the page at '+width+'px');
      assert(layout.foot>=height-floating.y,'The last row must scroll above Add at '+width+'px');

      const scrolled=await page.evaluate(async()=>{
        // Keep a real scroll range even on tall tablets with a short dashboard.
        const page=document.getElementById('p-summary'),original=page.style.minHeight;
        const start=scrollY;
        if(document.documentElement.scrollHeight<=innerHeight){
          page.style.minHeight=(innerHeight+140)+'px';
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        }
        const add=document.querySelector('#fab-dial .fab-main'),before=add.getBoundingClientRect();
        scrollTo({top:start?0:120,behavior:'instant'});
        await new Promise(requestAnimationFrame);
        const r=add.getBoundingClientRect();
        const result={moved:scrollY!==start,visible:add.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),dx:r.x-before.x,dy:r.y-before.y};
        page.style.minHeight=original;
        scrollTo({top:start,behavior:'instant'});
        return result;
      });
      assert(scrolled.moved&&scrolled.visible&&Math.abs(scrolled.dx)<1&&Math.abs(scrolled.dy)<1,
        'The dashboard scrolls under Add at '+width+'px '+JSON.stringify({floating,scrolled}));
      await addButton.tap();
      const menu = await page.locator('#fab-dial-options').boundingBox();
      const headerBottom = await page.locator('#nav').evaluate(el => el.getBoundingClientRect().bottom);
      assert(menu.y >= headerBottom && menu.y + menu.height < floating.y);
      await page.keyboard.press('Escape');
      assert.equal(await addButton.getAttribute('aria-expanded'), 'false');
      await addButton.focus();
      await page.keyboard.press('Enter');
      assert.equal(await addButton.getAttribute('aria-expanded'), 'true');
      await page.keyboard.press('Tab');
      assert.equal(await addButton.getAttribute('aria-expanded'), 'false');
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(missingAssets, []);
    console.log('PASS navigation indicator and floating Add', browser.browserType().name());
  } finally { await context.close(); }
}

(async () => {
  for (const engine of process.argv.includes('--webkit') ? [webkit] : [chromium, webkit]) {
    const browser = await engine.launch(engine === chromium && process.env.CHROMIUM_EXECUTABLE
      ? {executablePath:process.env.CHROMIUM_EXECUTABLE} : {});
    try { await check(browser); } finally { await browser.close(); }
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
