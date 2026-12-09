/* Search revenue: synthetic sales, return/re-sale, bundle allocations and live refresh.
 * The startup harness isolates network, authentication and personal data. */
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {open,settled}=require('./startup-browser.cjs');

(async()=>{
 const browser=await chromium.launch({
  headless:true,
  ...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),
  args:['--no-sandbox','--disable-dev-shm-usage']
 });
 try{
  for(const width of [320,390,1440]){
   const {page,context,errors}=await open(browser,{signedIn:true,mobile:width<600});
   await settled(page);
   await page.setViewportSize({width,height:900});
   const result=await page.evaluate(()=>{
    const mk=(id,item,salePrice,extra={})=>Object.assign({
     id,gid:'R-TEST-'+id,item,category:'Other',
     dateSourced:'2026-10-01',dateListed:'2026-10-02',dateSold:'2026-10-10',
     salePrice,costPrice:0,state:'sold',isReturned:false,
     salePlatform:'fb',defaultPlatform:'fb',soldOnPlatform:'fb',
     postage:0,shippingCost:0,packagingCost:0,promoPercent:0,listingFee:0,
     parts:[],returnHistory:[]
    },extra);
    DB={'OCT-26':[
     mk('a','Camera First',100),
     mk('b','Camera Second',75),
     mk('listed','Camera Asking Only',999,{dateSold:null,state:'listed'}),
     mk('returned','Camera Fully Returned',500,{isReturned:true,state:'returned'}),
     mk('resold','Camera Returned and Resold',25,{
      dateSold:null,resaleSalePrice:50,resaleDateSold:'2026-10-20',resalePlatform:'fb',
      returnHistory:[{
       type:'full_seller',saleNo:1,loggedAt:'2026-10-11',refundAmount:25,
       _salePriceAtReturn:25,_dateSoldAtReturn:'2026-10-10',
       _platformAtReturn:'fb',_relistedAt:'2026-10-12'
      }]
     }),
     mk('bundle1','Camera Bundle Part A',12.5,{bundleId:'batch',bundleRef:'B-1',bundleTotal:40}),
     mk('bundle2','Camera Bundle Part B',27.5,{bundleId:'batch',bundleRef:'B-1',bundleTotal:40}),
     mk('lens','Lens Unsold',200,{dateSold:null,state:'listed'}),
     mk('other','Laptop Sold',800)
    ],trips:[],expenses:[]};
    _accounts=[];_jobLots=[];_jobLotItems=[];
    openSearchPage('camera');
    const read=()=>({
     summary:document.querySelector('[data-testid="search-results-summary"]')?.textContent.replace(/\s+/g,' ').trim(),
     revenue:document.querySelector('[data-testid="search-total-revenue"]')?.textContent,
     overflow:document.documentElement.scrollWidth>innerWidth+1
    });
    const initial=read();
    renderSearchResults('lens');
    const unsold=read();
    DB['OCT-26'].find(i=>i.id==='listed').dateSold='2026-10-22';
    renderSearchResults('camera');
    const updated=read();
    return {initial,unsold,updated};
   });
   assert.equal(result.initial.revenue,'£265.00','Revenue is actual sold allocations, not listing prices or returned receipts');
   assert.match(result.initial.summary,/7 items matching.*5 sold/);
   assert.match(result.initial.summary,/Total revenue: £265\.00/);
   assert.match(result.initial.summary,/Total profit:/);
   assert.equal(result.unsold.revenue,undefined,'Unsold-only query has no booked revenue');
   assert.equal(result.updated.revenue,'£1,264.00','Re-query reflects a newly recorded sale');
   assert.match(result.updated.summary,/6 sold/);
   assert.equal(result.initial.overflow,false,'Search summary must fit '+width+'px viewport');
   assert.equal(result.updated.overflow,false,'Updated summary must fit '+width+'px viewport');
   // Listed Job Lots own the listing status of their sourced child records.
   // Search must show the relationship rather than mislabel the child as unlisted.
   const searchUX=await page.evaluate(()=>{
     const item=(id,name,dateSourced)=>({
       id,gid:'R-UX-'+id,item:name,category:'Cameras',state:'sourced',
       dateSourced,dateListed:null,dateSold:null,salePrice:80,costPrice:20,
       parts:[],returnHistory:[],postage:0,shippingCost:0,packagingCost:0
     });
     DB['OCT-26'].push(
       item('lot-camera','Starter camera body','2026-11-01'),
       item('lot-lens','Starter zoom lens','2026-11-01'),
       item('fresh','Camera Fresh Arrival','2026-12-09'),
       item('exact','Camera','2026-01-01')
     );
     _jobLots=[{id:'jl-starter',name:'Starter Kit',status:'listed',
       dateListed:'2026-12-05',dateCreated:'2026-11-01',salePrice:160,priceMode:'fixed'}];
     _jobLotItems=[
       {id:'m1',jobLotId:'jl-starter',itemId:'lot-camera',removedAt:null},
       {id:'m2',jobLotId:'jl-starter',itemId:'lot-lens',removedAt:null}
     ];
     const members=searchAllItems('starter kit');
     const listed=searchAllItems('starter kit',{status:'listed'}).length;
     const unlisted=searchAllItems('starter kit',{status:'sourced'}).length;
     const recent=searchAllItems('camera',{sort:'recent'})[0]?.id;
     const relevant=searchAllItems('camera')[0]?.id;
     const saleBundles=searchAllItems('camera',{status:'bundle'}).filter(i=>i.bundleId==='batch');
     openSearchPage('starter kit');
     const initialRows=document.querySelectorAll('#p-search .item-row').length;
     const rowText=document.querySelector('#p-search .item-row')?.textContent||'';
     const groupLink=document.querySelector('#p-search .search-group-link')?.getAttribute('onclick')||'';
     const select=(id,value)=>{
       const el=document.getElementById(id);
       el.value=value;
       el.dispatchEvent(new Event('change',{bubbles:true}));
     };
     select('search-status-filter','sourced');
     const excluded=document.querySelectorAll('#p-search .item-row').length===0 &&
       !!document.querySelector('#p-search .rt-search-filter-empty');
     select('search-status-filter','bundle');
     const groupedRows=document.querySelectorAll('#p-search .item-row').length;
     select('search-sort','recent');
     const sortSelected=document.getElementById('search-sort').value;
     handleMobileSearchInput('starter kit');
     const mobile=document.getElementById('mobile-search-results')?.textContent||'';
     openSearchPage('camera');
     const reset={status:document.getElementById('search-status-filter').value,
       sort:document.getElementById('search-sort').value};
     return {members:members.map(i=>({id:i.id,status:i._searchStatus,lot:i._searchLot?.id})),
       listed,unlisted,recent,relevant,saleBundles:saleBundles.length,
       initialRows,rowText,groupLink,excluded,groupedRows,sortSelected,mobile,reset,
       overflow:document.documentElement.scrollWidth>innerWidth+1};
   });
   assert.deepEqual(searchUX.members,[
     {id:'lot-camera',status:'listed',lot:'jl-starter'},
     {id:'lot-lens',status:'listed',lot:'jl-starter'}
   ],'All child matches inherit the listed Job Lot and show its membership');
   assert.equal(searchUX.listed,2);
   assert.equal(searchUX.unlisted,0,'Listed lot members must not appear as standalone unlisted stock');
   assert.equal(searchUX.recent,'fresh','Newest first uses current lifecycle activity');
   assert.equal(searchUX.relevant,'exact','Exact item name outranks a newer partial match');
   assert.equal(searchUX.saleBundles,2,'Historical sale bundles remain searchable as grouped sales');
   assert.equal(searchUX.initialRows,2);
   assert.match(searchUX.rowText,/Listed/);
   assert.match(searchUX.rowText,/Job lot: Starter Kit/);
   assert.match(searchUX.groupLink,/openJobLotPage/);
   assert(searchUX.excluded,'Unlisted filter excludes active listed lot members');
   assert.equal(searchUX.groupedRows,2,'Bundle filter includes active job-lot members');
   assert.equal(searchUX.sortSelected,'recent');
   assert.match(searchUX.mobile,/Starter Kit/,'Mobile quick results also show the Job Lot');
   assert.deepEqual(searchUX.reset,{status:'all',sort:'relevance'},'A new query starts with useful defaults');
   assert.equal(searchUX.overflow,false,'Search controls must fit '+width+'px viewport');
   assert.deepEqual(errors,[],'No browser errors');
   console.log('PASS search revenue, sales/resales/bundles, '+width+'px');
   await context.close();
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
