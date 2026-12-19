/* The startup harness serves only the local app, mocked auth and synthetic stock. */
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {open,settled}=require('./startup-browser.cjs');
const engine=process.argv.includes('--webkit')?webkit:chromium;

async function check(browser){
  const {page,context,errors,missingAssets}=await open(browser,{reduced:true});
  try{
    await settled(page,'auth');
    const picker=page.locator('dialog.ds-picker');
    const style=()=>page.locator('html').getAttribute('data-dashboard-style');
    const saved=()=>page.evaluate(()=>localStorage.getItem(_ownedPreferenceKey('rt-dashboard-style')));
    assert.equal(await picker.count(),0);

    // Keep the same mock client and DB. Exercise the signed-in lifecycle,
    // holding profile hydration until the rest of the dashboard is ready.
    await page.evaluate(()=>{
      const seed=loadFromSupabase;
      loadFromSupabase=async options=>{await seed(options);_previewMode=false;};
      _syncUserSettingsToCloud=()=>{};
      _hydrateUserSettings=()=>new Promise(resolve=>{window.releaseProfile=resolve;});
      window.__fixtureSession={user:{id:'appearance-a',email:'a@example.test'}};
      window.firstSignIn=window.__rtAuthHandoff(window.__fixtureSession);
    });
    await page.waitForFunction(()=>window.releaseProfile&&!_realLayoutLoading);
    assert.equal(await picker.count(),0);
    await page.evaluate(()=>{window.releaseProfile();return window.firstSignIn;});
    await picker.waitFor();
    assert.deepEqual(await picker.locator('.ds-name').allTextContents(),['Tint','Fade','Plain']);
    assert.equal(await picker.locator('input:checked').getAttribute('value'),'tint');
    assert.equal(await picker.locator('.rd-hit').count(),30);
    assert.match(await picker.innerText(),/Sample data/);
    assert.equal(await saved(),null);
    await picker.locator('.ds-fade').click();
    assert.equal(await picker.getAttribute('data-style'),'fade');
    assert.equal(await style(),'tint','Previewing must not commit a choice');
    await picker.locator('.ds-submit').click();
    await picker.waitFor({state:'detached'});
    assert.equal(await saved(),'fade');

    for(const [width,height,trigger,panel] of [
      [1366,820,'#side-nav-user-btn','#side-user-settings'],
      [768,1024,'#user-menu-btn','#user-menu-dropdown'],
      [390,844,'#bnt-more','#more-sheet-settings']
    ]){
      await page.setViewportSize({width,height});
      await page.locator(trigger).click();
      if(width===390)await page.locator('#more-sheet-settings-trigger').click();
      const controls=page.locator(panel+' .ap-controls');
      await controls.waitFor();
      assert.equal(await controls.locator('button').count(),6);
      assert(await controls.evaluate(el=>Array.from(el.querySelectorAll('button')).every(b=>
        b.scrollWidth<=b.clientWidth+1&&b.getBoundingClientRect().right<=innerWidth+1)));
      await controls.locator('[data-theme-pref="dark"]').click();
      assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
      await controls.locator('[data-theme-pref="system"]').click();
      assert.equal(await page.evaluate(()=>getThemePref()),'system');
      await controls.locator('[data-ap-style="fade"]').click();
      await controls.locator('[data-ap-style="fade"]').press('ArrowRight');
      assert.equal(await style(),'plain');
      assert.equal(await saved(),'plain');
      assert.equal(await page.locator('[data-ap-style="plain"][aria-pressed="true"]').count(),3);
      if(width===390)await page.locator(panel+' .ap-done').click();
      else await page.keyboard.press('Escape');
      await controls.waitFor({state:'hidden'});
    }

    // Reenter each owner's appearance boundary without switching the fixture DB.
    async function enter(id,preview=false){
      await page.evaluate(({id,preview})=>{
        retradeDashboardStyle.reset();
        _currentUserId=id;
        _previewMode=preview;
        retradeDashboardStyle.begin(id,true);
        retradeDashboardStyle.ready(id,'profile');
        retradeDashboardStyle.ready(id,'layout');
      },{id,preview});
    }
    await enter('appearance-a');
    assert.equal(await style(),'plain');
    assert.equal(await picker.count(),0);
    await enter('appearance-b');
    await picker.waitFor();
    assert.equal(await style(),'tint');
    await page.keyboard.press('Escape');
    await picker.waitFor({state:'detached'});
    assert.equal(await saved(),'tint');
    await enter('appearance-a',true);
    assert.equal(await picker.count(),0);
    await page.evaluate(()=>{
      document.querySelector('[data-ap-style="fade"]').click();
      document.querySelector('.ap-controls [data-theme-pref="dark"]').click();
    });
    assert.equal(await style(),'fade');
    assert.equal(await saved(),'plain','Preview must not overwrite the user preference');
    assert.equal(await page.evaluate(()=>getThemePref()),'system');
    assert.deepEqual(errors,[]);
    assert.deepEqual(missingAssets,[]);
  }finally{await context.close();}
}

(async()=>{
  const browser=await engine.launch({headless:true,...(engine===chromium?{
    args:['--no-sandbox'],...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})
  }:{})});
  try{await check(browser);console.log('Dashboard appearance passed in '+engine.name());}
  finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
