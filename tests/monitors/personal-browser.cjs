const assert = require("node:assert/strict");
const { chromium, webkit } = require("playwright");
const {open,settled} = require("../startup-browser.cjs");
const path = require("node:path");
const useWebkit = process.argv.includes("--webkit");
async function checkPersonal(browser,mobile) {
  const {monitorInput} = await import("../../worker/monitors/src/service-validation.mjs");
  const {page,context,errors} = await open(browser,{mobile,signedIn:true,secureOrigin:true});
  const monitors = [], calls = [];
  const sample = title => ({
    listing:{id:"640077311",title,condition:"very_good",brand:"Apple",itemPricePence:14500,currency:"GBP"},
    observed_at:new Date().toISOString(),result:{status:"match",warnings:[]}
  });
  const snap = async name => {
    if (!process.env.MONITOR_CAPTURE) return;
    await page.screenshot({path:path.join(process.env.MONITOR_CAPTURE,(mobile?"mobile":"desktop")+"-"+name+".png"),animations:"disabled"});
  };
  try {
    await settled(page);
    page.setDefaultTimeout(6500);
    await page.route("**/functions/v1/monitor-service",async route => {
      const body=route.request().postDataJSON(); calls.push(body);
      let payload;
      if (["bootstrap","status"].includes(body.op)) {
        // Simulate opening Edit immediately after adding an exclusion.
        if (monitors[0]?.revision === 3) await new Promise(resolve=>setTimeout(resolve,450));
        payload={source:{status:"ready",message:"Synthetic catalogue.",checkedAt:new Date().toISOString(),intervalSeconds:60,automatic:true},
          connection:{stored:true,state:"verified",automatic:true,scanStatus:"ready"},
          monitors,anonymous:false,devices:0,capabilities:{productSearches:true,publicCatalogue:true,automaticMonitoring:true}};
      } else if (body.op==="save") {
        const parsed=monitorInput(body);
        const previous=monitors.find(m=>m.id===body.id);
        if (previous) assert.equal(previous.revision,body.revision);
        const monitor={...parsed,id:body.id || String(monitors.length+1),revision:(previous?.revision || 0)+1,status:"ready"};
        if (previous) Object.assign(previous,monitor); else monitors.push(monitor);
        payload={monitor};
      } else if (body.op==="history") {
        payload={rows:[sample(body.id==="1"?"Apple iPhone 15 128GB":"Apple MacBook Air M1 256GB")],nextCursor:null};
      } else throw new Error("Unexpected operation "+body.op);
      await route.fulfill({json:payload});
    });
    await page.evaluate(()=>{
      _currentUserId="ui-test";
      window.__fixtureSession.user.is_anonymous=false;
      window.__fixtureSession.access_token="synthetic-monitor";
      const rows=allItems();
      _previewMode=false;
      [240,250,260].forEach((price,i)=>{
        const row=rows.find(item=>item.id==="audit-"+i);
        row.item="Apple iPhone 15 128GB"; row.salePrice=price;
      });
      goToTab("monitors");
    });
    const view=page.locator("#p-monitors"),form=view.locator(".monitor-editor");
    await view.locator(".monitor-starters").waitFor();
    await snap("start");
    await view.locator('[data-type="phone"]').click();
    assert.equal(await form.locator('[name="name"]').inputValue(),"iPhone 15");
    await snap("setup");
    await form.locator('[name="quality"]').selectOption("good_up");
    await form.locator('[name="goal"]').fill("50");
    await form.locator('[type="submit"]').click();
    await view.locator(".monitor-listing").waitFor();
    assert.equal(monitors[0].recipe.productType,"phone");
    assert.equal(monitors[0].notifications,false);
    assert.equal(monitors[0].enabled,true);
    assert.deepEqual(monitors[0].recipe.conditions,["new","very_good","good"]);
    assert(monitors[0].recipe.titleRejectTerms.includes("spares"));
    const suggestion=view.locator(".monitor-research .monitor-sale-line strong");
    await suggestion.waitFor();
    assert.equal(await suggestion.textContent(),"£250");
    await snap("matches");
    await view.locator(".monitor-listing").scrollIntoViewIfNeeded();
    await snap("price");
    const soldLink=new URL(await view.getByText("Check eBay sold listings",{exact:false}).getAttribute("href"));
    assert.equal(soldLink.hostname,"www.ebay.co.uk");
    assert.equal(soldLink.searchParams.get("LH_Sold"),"1");
    await view.locator(".monitor-sale-evidence > summary").click();
    await view.locator('[data-action="record-price"]').click();
    await form.locator('[name="reference"]').fill("https://www.ebay.co.uk/itm/999000111222");
    await form.locator('[name="sold"]').fill(new Date().toISOString().slice(0,10));
    await form.locator('[name="amount"]').fill("280");
    await form.locator('[type="submit"]').click();
    await form.locator("[data-remove]").waitFor();
    await form.locator("[data-close]").click();
    assert.equal(await suggestion.textContent(),"£255");
    await view.locator(".monitor-browse > summary").click();
    await view.locator(".monitor-brand-picker").selectOption("apple");
    await view.locator('[data-action="new"]').click();
    await form.locator('[name="productType"]').selectOption("computer");
    await form.locator(".monitor-specific > summary").click();
    await form.locator('[name="name"]').fill("Laptop deals");
    await form.locator('[type="submit"]').click();
    await view.getByText("Apple MacBook Air M1 256GB",{exact:true}).waitFor();
    assert.equal(monitors[1].recipe.productType,"computer");
    assert.equal(await view.locator(".monitor-brand-picker").inputValue(),"all");
    assert.equal(await suggestion.count(),0);
    await view.locator(".monitor-picker").selectOption("1");
    await suggestion.waitFor();
    assert.equal(await suggestion.textContent(),"£255");
    assert.equal(await view.locator(".monitor-brand-picker").inputValue(),"apple");
    await view.locator('[data-action="current-edit"]').click();
    await form.locator('[name="learn"]').uncheck();
    await form.locator('[type="submit"]').click();
    await form.waitFor({state:"detached"});
    await view.getByText("Apple iPhone 15 128GB",{exact:true}).waitFor();
    assert.equal(monitors[0].recipe.learnFromSales,false);
    await suggestion.waitFor({state:"detached"});
    if (!await view.locator(".monitor-sale-evidence").evaluate(el=>el.open))
      await view.locator(".monitor-sale-evidence > summary").click();
    await view.locator('[data-action="record-price"]').click();
    await form.locator("[data-remove]").click();
    await form.locator("[data-close]").click();
    assert(!JSON.stringify(calls).includes("999000111222"));
    await view.locator(".monitor-item-details > summary").click();
    await view.locator('[data-action="refine"]').click();
    await form.locator('[name="phrase"]').fill("wrong word");
    await form.locator('[type="submit"]').click();
    assert.match(await form.locator('[role="alert"]').innerText(),/complete word/);
    await form.locator('[name="phrase"]').fill("128GB");
    await form.locator('[type="submit"]').click();
    await form.waitFor({state:"detached"});
    assert(monitors[0].recipe.titleRejectTerms.includes("128GB"));
    assert(!monitors[1].recipe.titleRejectTerms.includes("128GB"));
    await view.locator('[data-action="current-edit"]').click();
    assert.match(await form.locator('[name="titleRejectTerms"]').inputValue(),/128GB/);
    await form.locator('[name="terms"]').fill("iPhone 16");
    assert.equal(await form.locator('[name="name"]').inputValue(),"iPhone 16");
    await form.locator('[type="submit"]').click();
    await form.waitFor({state:"detached"});
    assert.deepEqual(monitors[0].recipe.customModels,["iPhone 16"]);
    await view.locator('[data-action="new"]').click();
    await form.locator('[name="productType"]').selectOption("phone");
    await form.locator('[name="sourceMode"]').selectOption("url");
    assert.equal(await form.locator('[name="models"]').inputValue(),"");
    await form.locator('[name="sourceMode"]').selectOption("keywords");
    assert.equal(await form.locator('[name="models"]').inputValue(),"iPhone 15");
    await form.locator('[data-close]').click();
    for (const width of mobile?[320,390]:[768,1280]) {
      await page.setViewportSize({width,height:900});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,"overflow at "+width);
    }
    assert.deepEqual(errors,[]);
    console.log("Personal searches, pricing and switching passed",mobile?"mobile":"desktop");
  } catch (error) {
    console.error(errors,await page.locator("#p-monitors").innerText().then(s=>s.slice(0,1300)));
    await snap("error");
    throw error;
  } finally { await context.close(); }
}
module.exports=checkPersonal;
if (require.main===module) (async()=>{
  const browser=await (useWebkit?webkit:chromium).launch({headless:true});
  try { for(const mobile of [true,false]) await checkPersonal(browser,mobile); }
  finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
