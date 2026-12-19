// Synthetic listings only. The startup harness replaces authentication and network.
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {open,settled}=require('./startup-browser.cjs');
(async()=>{
 const safari=process.argv.includes('--webkit');
 const browser=await (safari?webkit:chromium).launch({executablePath:safari?undefined:process.env.CHROMIUM_EXECUTABLE});
 try{
  const {page,context,errors,missingAssets}=await open(browser,{signedIn:true,mobile:true,reduced:true});
  await settled(page);
  page.setDefaultTimeout(7000);
  const seed=await page.evaluate(()=>{
   const item=(id,name,state)=>({id,item:name,state,category:'Digital Cameras & Lenses',costPrice:20,salePrice:80,
    dateSourced:'2026-09-01',dateListed:state==='sourced'?null:'2026-09-02',dateSold:state==='sold'?'2026-09-20':null,
    platform:'fb',defaultPlatform:'fb',salePlatform:'fb',parts:[],refreshHistory:[],returnHistory:[]});
   const title='Canon EOS 700D';
   const listed=Array.from({length:75},(_,n)=>item('list-'+n,title+' camera '+n,'listed'));
   const sales=Array.from({length:43},(_,n)=>item('sale-'+n,title+' sold '+n,'sold'));
   const uploaded=item('photo','Original photograph','sourced');
   uploaded.photo=document.createElement('canvas').toDataURL();
   DB={'SEP-26':[...listed,...sales,uploaded],trips:[],expenses:[]};
   _accounts=[];_jobLots=[];_jobLotItems=[];
   STOCK_FILTER=STOCK_SOURCED_FILTER=STOCK_STATE_FILTER='all';STOCK_GROUPED=false;STOCK_SEARCH='';STOCK_SELECTION_MODE=false;
   goToTab('stock',null,{stockState:'all'});renderStock();
   return uploaded.photo;
  });
  const rows=page.locator('#p-stock [data-stock-item]');
  await rows.first().locator('.rt-item-thumb img').waitFor();
  assert.equal(await rows.count(),76);
  assert(await rows.locator('.rt-item-thumb img').count()<76,'Do not build the entire offscreen stock list');
  await page.evaluate(()=>_liveStockSearch('Original photograph'));
  assert.equal(await rows.locator('.rt-item-thumb .ip-photo-img').getAttribute('src'),seed);
  await page.evaluate(()=>_liveStockSearch('camera 72'));
  const matched=rows.locator('.rt-item-thumb img.rd-product');
  await matched.evaluate(img=>img.decode());
  assert.match(await matched.getAttribute('src'),/\/studio\/dslr\.webp$/);
  await page.locator('#p-stock .select-toggle').click();
  await rows.first().locator('input[type="checkbox"]').waitFor();
  assert.equal(await rows.locator('.rt-item-thumb').count(),0);
  await page.evaluate(()=>{STOCK_SELECTION_MODE=false;showSearchDropdown('camera 72');});
  await page.locator('#search-dropdown .rt-item-thumb img.rd-product').first().waitFor({state:'attached'});
  await page.evaluate(()=>openSearchPage('camera 72'));
  await page.locator('#p-search .rt-item-thumb img.rd-product').first().waitFor();
  await page.evaluate(()=>openItemPage('SEP-26','list-72'));
  await page.locator('#p-item .rt-item-preview img.rd-product').waitFor();
  await page.evaluate(()=>openItemPage('SEP-26','photo'));
  assert.equal(await page.locator('#p-item .rt-item-preview img.ip-photo-img').getAttribute('src'),seed);
  await page.evaluate(()=>{
   SELECTED_MONTH='SEP-26';MONTHLY_VIEW='detail';MONTH_FILTER='all';MONTH_SEARCH='';SELECTION_MODE=false;
   goToTab('monthly');SELECTED_MONTH='SEP-26';renderMonth();
  });
  const sales=page.locator('#month-list [data-sale-key]');
  await sales.first().locator('.rt-item-thumb img.rd-product').waitFor();
  assert.equal(await sales.count(),40);
  await page.evaluate(()=>_changeMonthListPage(1));
  assert.equal(await sales.locator('.rt-item-thumb img.rd-product').count(),3);
  await page.evaluate(()=>_liveMonthSearch('sold 42'));
  assert.equal(await sales.locator('.rt-item-thumb img.rd-product').count(),1);
  assert(await page.evaluate(()=>DB['SEP-26'].every(i=>!i.photoPath&&(!i.photo||i.id==='photo'))),'Examples never become photos');
  assert.deepEqual(errors,[]);assert.deepEqual(missingAssets,[]);
  await context.close();
  console.log('PASS studio thumbnails, uploaded photos, lazy stock, selection, search, detail and Sales paging');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
