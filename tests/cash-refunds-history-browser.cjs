/* Synthetic regression only. The shared browser harness blocks external I/O. */
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {open,settled}=require('./startup-browser.cjs');

async function personalSaleChecks(page){
  await page.clock.setFixedTime(new Date('2026-07-20T12:00:00Z'));
  await page.evaluate(()=>{
    _accounts=[];_jobLots=[];_jobLotItems=[];_saleReconciliations=[];_activeSourcingRun=null;
    const base={month:'JUL-26',date_sourced:'2026-07-01',purchase_paid_date:'2026-07-01',date_listed:'2026-07-02',default_platform:'fb'};
    DB={'JUL-26':[
      _rowToItem({...base,id:'trade',item:'Example camera sold',cost_price:40,sale_price:120,state:'sold',sold_on_platform:'fb',date_sold:'2026-07-03'}),
      _rowToItem({...base,id:'spare',item:'Example camera listed',cost_price:25,sale_price:80,state:'listed'})
    ],trips:[],expenses:[],cashLedger:[]};
    goToTab('stock',null,{stockState:'all'});renderStock();
  });
  // Compare each step with the same business ledger without the personal item.
  const totals=()=>page.evaluate(()=>{
    const c=calcCashSummary(),stats=calcYearlyStats('all'),pack=_buildReportPack('2026-07-01','2026-07-31');
    if(!pack.valid)throw new Error(pack.errors.join(' '));
    return {
      held:c.cashAvailable,tied:c.stockTied,committed:c.unpaidLiabilities.total,
      events:c.events.concat(c.futureEvents).map(e=>[e.id,e.date,e.direction,e.amount]),
      sales:[stats.totalRev,stats.soldCount,stats.netProfit,stats.refundMoneyTotal],
      listed:[stats.stockValue,stats.unrealisedProfit],pnl:pack.pnl.netProfit,
      tax:[pack.hmrc,pack.uc].map(r=>[r.income,r.totalExpenses,r.profit,r.saleCount,r.reviewItems])
    };
  });
  const trade=await totals();
  assert.deepEqual([trade.held,trade.tied,trade.pnl,trade.sales],[55,25,80,[120,1,80,0]]);
  assert.deepEqual(trade.tax.map(t=>t.slice(0,4)),[[120,65,55,1],[120,65,55,1]]);
  const stockCards=()=>page.locator('#p-stock .stock-kpis .kpi-value').allTextContents();
  const cards=await stockCards();
  await page.evaluate(()=>{
    const item=_rowToItem({id:'private',month:'JUL-26',item:'Example camera private',state:'listed',
      date_sourced:'2026-07-01',date_listed:'2026-07-02',cost_price:200,sale_price:300,
      default_platform:'ebay_biz',listing_fee:.36,shipping_cost:4,packaging_cost:1,promo_percent:.02,
      refresh_history:JSON.stringify([{type:'acquisition_funding',source:'already_owned',date:'2026-07-02'}])
    },[{id:'battery',date:'2026-07-02',cost:10},{id:'credit',date:'2026-07-03',cost:-1}]);
    DB['JUL-26'].push(item);openItemPage('JUL-26',item.id,'p-stock');
  });
  const change=async source=>{
    await page.locator('#ip-acquisition').selectOption(source);
    await page.locator('#ip-costs button[type=submit]').click();
    assert.equal(await page.locator('#ip-acquisition').inputValue(),source);
  };
  assert.equal((await totals()).held,45.64,'Already owned includes the fee, part and supplier credit');
  await change('personal_sale');
  assert.deepEqual(await totals(),trade,'Personal stock excludes its purchase, part and listing fee');
  await change('already_owned');assert.equal((await totals()).held,45.64);
  await change('personal_sale');
  assert.deepEqual(await page.evaluate(()=>{
    const rows=DB['JUL-26'],i=rows[2],copy=_rowToItem(_itemToRow(i,'JUL-26'),i.parts);
    if([ {accountId:'partner'}, {purchasePaidDate:'2026-07-01'}, {purchaseGroupId:'payment'} ]
      .some(evidence=>_isPersonalSale({...copy,...evidence})))throw new Error('A personal flag must not hide recorded payments');
    rows[2]=copy;
    goToTab('stock',null,{stockState:'all'});renderStock();
    return [_isPersonalSale(copy),copy.costPrice,copy.listingFee,copy.parts[0].cost,
      purchaseCanSplit(copy),_canAddToJobLot(copy),_businessItems(rows).map(x=>x.id)];
  }),[true,200,.36,10,false,false,['trade','spare']]);
  assert.deepEqual(await stockCards(),cards,'Stock values exclude personal listings');
  await page.locator('#p-stock .item-row').filter({hasText:'Example camera private'}).first().click();
  await page.locator('#p-item button[onclick^="markSold"]').click();
  await page.locator('#modal-date').fill('2026-07-05');
  await page.locator('#sold-modal button[onclick="confirmSold()"]').click();
  assert.deepEqual(await page.evaluate(()=>{
    const i=DB['JUL-26'][2];return [i.dateSold,i.salePrice,calcNetProfit(i)>0];
  }),['2026-07-05',300,true],'The item keeps its own sale and margin');
  assert.deepEqual(await totals(),trade,'Private receipts, fees and postage do not enter business reports');
  await page.evaluate(()=>openSearchPage('Example camera'));
  assert.equal(await page.getByTestId('search-total-revenue').innerText(),'£120.00');
  await page.locator('#p-search .item-row').filter({hasText:'Example camera private'}).click();
  await page.locator('#p-item button[onclick^="openReturn"]').click();
  await page.locator('#rtn-date').fill('2026-07-06');
  await page.locator('#rtn-postage').fill('3.50');
  await page.locator('#panel-content').getByRole('button',{name:'Log Return',exact:true}).click();
  await page.locator('#p-item button[onclick^="openRelist"]').click();
  assert.deepEqual(await totals(),trade,'Private refund and return postage stay outside business cash');
  await page.locator('#relist-price').fill('285');
  await page.locator('#relist-date').fill('2026-07-07');
  await page.locator('button[onclick^="confirmRelist"]').click();
  await page.locator('#p-item button[onclick^="markSold"]').click();
  await page.locator('#resale-date').fill('2026-07-08');
  await page.locator('#resale-modal button[onclick="confirmResale()"]').click();
  assert.deepEqual(await page.evaluate(()=>{
    const i=DB['JUL-26'][2];return [_isPersonalSale(i),i.returnHistory[0].refundAmount,i.resaleSalePrice,i.resaleDateSold];
  }),[true,300,285,'2026-07-08']);
  assert.deepEqual(await totals(),trade,'Relist history cannot reset the personal setting');
  await page.evaluate(()=>{goToTab('monthly');SELECTED_MONTH='JUL-26';renderMonth();});
  const privateSales=page.locator('#p-monthly .personal-sales');
  await privateSales.locator('summary').click();
  const history=privateSales.locator('[data-item-id="private"]');
  assert.equal(await history.count(),3,'Two personal sales and one refund remain accessible');
  assert.equal(await page.locator('#month-list .item-row').count(),1,'Only business sales are selectable');
  await history.first().click();
  assert.equal(await page.locator('#ip-acquisition').inputValue(),'personal_sale');

  for(const listed of [false,true]){
    const name=listed?'Private listing':'Private unlisted';
    await page.evaluate(listed=>listed?openQuickAdd():openStockQuickAdd(),listed);
    await page.locator('#qa-partner').selectOption('personal_sale');
    await page.locator(listed?'#qa-item':'#sqa-title').fill(name);
    await page.locator(listed?'#qa-cost':'#sqa-cost').fill('35');
    if(listed)await page.locator('#qa-price').fill('60');
    else{
      await page.locator('#sqa-category').selectOption('Books, Comics & Magazines');
      await page.locator('#sqa-location').fill('Shelf 2');
    }
    await page.locator(listed?'#qa-submit-btn':'#sqa-submit-btn').click();
    assert.deepEqual(await page.evaluate(name=>{
      const found=searchAllItems(name).find(i=>i.item===name);
      return [found.state,_isPersonalSale(found),found.costPrice,!!found.accountId,_canAddToJobLot(found),purchaseCanSplit(found)];
    },name),[listed?'listed':'sourced',true,35,false,false,false]);
    assert.deepEqual(await totals(),trade,'Personal Quick Add leaves business balances intact');
  }
}

(async()=>{
 const useWebkit=process.argv.includes('--webkit');
 const browser=await (useWebkit?webkit:chromium).launch({headless:true,...(!useWebkit?{args:['--no-sandbox'],...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})}:{})});
 try{
  const {page,context,errors}=await open(browser,{signedIn:true});await settled(page);
  await page.evaluate(()=>{
   const date='2026-10-10';
   window.__cashFixtureDate=date;
   window.__cashFixtureWrites=0;saveDB=()=>{window.__cashFixtureWrites++;};
   _accounts=[{id:'supplier',name:'Synthetic supplier',accountType:'supplier',arrangementModel:'fixed_cost',settlements:[
    {id:'historical',date,paid:true,historicalReconstruction:true,partnerAmount:40,items:[{id:'paid-stock',amount:40,kind:'supplier'}]},
    {id:'ordinary',date,paid:true,partnerAmount:20,grossPartnerAmount:30,accountAdjustmentAmount:10,items:[]},
    {id:'unpaid-history',date,paid:false,historicalReconstruction:true,partnerAmount:60,items:[]}
   ]}];
   const stock=(id,cost,sale,paid)=>({id,item:'Synthetic '+id,accountId:'supplier',accountType:'supplier',partnerAgreedAmount:cost,arrangementModelOverride:'fixed_cost',costPrice:cost,state:'sold',dateSourced:date,dateListed:date,dateSold:date,salePrice:sale,salePlatform:'fb',soldOnPlatform:'fb',defaultPlatform:'fb',listingFee:0,postage:0,shippingCost:0,packagingCost:0,promoPercent:0,accountSettled:paid,parts:[],returnHistory:[],refreshHistory:[]});
   DB={'OCT-26':[stock('paid-stock',40,100,true),stock('unpaid-stock',60,150,false)],
    expenses:[
     {id:'purchase',date,amount:100,description:'Synthetic equipment'},
     {id:'refund',date:'2026-10-12',amount:-30,description:'Synthetic equipment refund'},
     {id:'refund-text',date:'2026-10-13',amount:'-10',description:'Synthetic partial refund'},
     {id:'zero',date,amount:0},{id:'empty',date,amount:null}
    ],
    trips:[{id:'trip',date,mileage:200,expenses:[{amount:12,description:'Synthetic parking'},{date:'2026-10-15',amount:-3,description:'Synthetic parking refund'},{amount:0}]}],
    cashLedger:[
     {id:'opening',date,type:'opening_balance',amount:1000,direction:'in'},
     {id:'history-mirror',date,type:'partner_settlement',amount:40,direction:'out',systemEvent:true},
     {id:'normal-mirror',date,type:'partner_settlement',amount:20,direction:'out',systemEvent:true}
    ]};
   _jobLots=[];_jobLotItems=[];_saleReconciliations=[];
  });
  const get=()=>page.evaluate(()=>{
   const c=calcCashSummary();
   return {cash:c.cashAvailable,overheads:c.cashOverheads,liabilities:c.unpaidLiabilities.total,profit:calcYearlyStats('all').realisedProfit,
    expenses:c.events.filter(e=>e.source==='expense').map(e=>({id:e.id,date:e.date,direction:e.direction,amount:e.amount,type:e.type})),
    settlements:c.events.filter(e=>e.type==='partner_settlement').map(e=>({id:e.id,amount:e.amount})),stockPurchases:c.events.filter(e=>e.type==='stock_purchase').length,
    reconstruction:_rtCashHistoricalReconstructionTotal(),writes:__cashFixtureWrites};
  });
  const before=await page.evaluate(()=>JSON.stringify({DB,accounts:_accounts}));
  const actual=await get();
  assert.equal(actual.cash,1121,'Refunds are inflows and the historical paid payment is counted once');
  assert.equal(actual.overheads,69,'Cash overheads net positive and negative real expenses, excluding mileage');
  assert.equal(actual.liabilities,60,'Unpaid supplier debt remains reserved and is not a cash payment');
  assert.equal(actual.profit,150,'Supplier cost is recognised once in profit independently of payment timing');
  assert.equal(actual.stockPurchases,0,'Supplier acquisition must not also count as a paid purchase');
  assert.equal(actual.reconstruction,40,'Diagnostic total includes only paid reconstructed transactions');
  assert.deepEqual(actual.settlements,[{id:'settlement:historical',amount:40},{id:'settlement:ordinary',amount:20}],'Mirrors and gross pre-credit allocation do not create second cash movements');
  assert.deepEqual(actual.expenses,[
   {id:'expense:purchase',date:'2026-10-10',direction:'out',amount:100,type:'expense'},
   {id:'tripexp:trip:0',date:'2026-10-10',direction:'out',amount:12,type:'trip_expense'},
   {id:'expense:refund',date:'2026-10-12',direction:'in',amount:30,type:'expense'},
   {id:'expense:refund-text',date:'2026-10-13',direction:'in',amount:10,type:'expense'},
   {id:'tripexp:trip:1',date:'2026-10-15',direction:'in',amount:3,type:'trip_expense'}
  ],'Refunds retain source IDs/types for edit navigation and actual refund dates');
  assert.equal(await page.evaluate(()=>JSON.stringify({DB,accounts:_accounts})),before,'Reading cash totals cannot mutate history');
  assert.equal(actual.writes,0);
  await page.evaluate(()=>{_accounts[0].settlements[0].historicalReconstruction=false;});
  const ordinary=await get();assert.equal(ordinary.cash,actual.cash);assert.equal(ordinary.profit,actual.profit);assert.equal(ordinary.liabilities,actual.liabilities,'Provenance does not alter accounting');
  await page.evaluate(()=>{_accounts[0].settlements[0].paid=false;DB['OCT-26'][0].accountSettled=false;});
  const reversed=await get();assert.equal(reversed.cash,1161,'Unpaid/reversed settlement restores its cash');assert.equal(reversed.liabilities,100);assert.equal(reversed.profit,150);
  await page.evaluate(()=>{_accounts[0].settlements[0].paid=true;_accounts[0].settlements[0].historicalReconstruction=true;DB['OCT-26'][0].accountSettled=true;DB.cashLedger=DB.cashLedger.filter(x=>x.type!=='partner_settlement');});
  const noMirrors=await get();assert.equal(noMirrors.cash,1121,'Canonical payments count identically with or without ledger display mirrors');
  // A documented personal acquisition is separate from a missing paid date.
  // Exercise the real editor, mapper, current ledger, date boundary and reports.
  await page.clock.setFixedTime(new Date('2026-07-12T12:00:00Z'));
  await page.evaluate(()=>{
   _accounts=[];
   const stock=(id,cost,extra={})=>_rowToItem({id,item:'Example '+id,month:'JUL-26',state:'listed',cost_price:cost,default_platform:'fb',sale_price:500,date_sourced:'2026-07-10',date_listed:'2026-07-11',...extra},[],[]);
   const own=stock('owned',350,{notes:'Personal sale',listing_fee:.36});
   own.parts=[{id:'part',date:'2026-07-11',cost:6}];
   own.refreshHistory=[{type:'refresh',date:'2026-07-11'}];
   DB={'JUL-26':[own,stock('plain',50),stock('dated',12,{purchase_paid_date:'2026-07-13',listing_fee:.36,date_listed:'2026-07-13'})],
    expenses:[{id:'later',date:'2026-07-13',amount:-7}],trips:[],cashLedger:[{id:'start',date:'2026-07-10',type:'opening_balance',amount:500,direction:'in'}]};
   openItemPage('JUL-26','owned','p-stock');
  });
  const snapshot=()=>page.evaluate(()=>{
   const c=calcCashSummary(),i=DB['JUL-26'][0],paid=_taxCashStockAndPartner('2026-07-01','2026-07-31');
   return {held:c.cashAvailable,stock:c.stockTied,later:c.futureEvents.length,paid:paid.ownStockPaid,
    recorded:i.costPrice,estimated:c.events.filter(e=>e.type==='stock_purchase'&&e.dateEstimated).length,
    history:i.refreshHistory.map(h=>h.type),saved:_alreadyOwned(_rowToItem(_itemToRow(i,'JUL-26'))),
    signed:+c.events.reduce((s,e)=>s+(e.direction==='in'?e.amount:-e.amount),0).toFixed(2)};
  });
  const normal=await snapshot();
  assert.equal(normal.held,93.64,'Notes alone never alter funding');
  assert.equal(normal.estimated,2);assert.equal(normal.later,3);
  await page.locator('#ip-acquisition').selectOption('already_owned');
  assert.deepEqual(await snapshot(),normal,'Preview must not persist');
  const save=()=>page.locator('#ip-costs button[type=submit]').click();
  await save();
  const corrected=await snapshot();
  assert.deepEqual(corrected,{held:443.64,stock:56,later:3,paid:62,recorded:350,estimated:1,
   history:['refresh','acquisition_funding'],saved:true,signed:443.64});
  assert.equal(await page.evaluate(()=>_unsoldStockCostInRange('2026-07-01','2026-07-31').cost),68);
  await save();assert.deepEqual(await snapshot(),corrected,'No new entry on repeated saves');
  assert.equal(await page.evaluate(()=>purchaseCanSplit(DB['JUL-26'][0])),false);
  await page.evaluate(()=>{goToTab('cash');});
  await page.locator('.rt-cash-more summary').click();
  assert.equal(await page.locator('.rt-cash-future').count(),3);
  await page.locator('.rt-cash-future').filter({hasText:'Listing fee'}).click();
  assert.match(await page.locator('#panel-content').innerText(),/Excluded until/);
  await page.locator('#cash-transaction-close').click();
  await page.locator('#cashflow-search').fill('plain');
  await page.waitForFunction(()=>document.querySelector('.rt-cash-ledger .rt-cash-desc')?.textContent.includes('plain'));
  assert.equal(await page.locator('.rt-cash-future').count(),3);
  await page.locator('.rt-cash-ledger [data-cash-event="stock:plain"]:visible').click();
  assert.match(await page.locator('#panel-content').innerText(),/Estimated from date sourced/);
  await page.locator('#cash-transaction-close').click();
  await page.clock.setFixedTime(new Date('2026-07-12T23:05:00Z')); // UK midnight
  const nextDay=await snapshot();
  assert.equal(nextDay.later,0);assert.equal(nextDay.held,438.28);assert.equal(nextDay.stock,68);
  assert.equal(await page.evaluate(()=>{
   renderCash();
   const before=JSON.stringify(DB.cashLedger);
   openReconcile();document.getElementById('rec-date').value='2026-07-14';
   document.getElementById('rec-bank').value='100';applyReconcile();closePanel();
   return before===JSON.stringify(DB.cashLedger)&&_cashflowMatchesRange({date:'2026-07-13'},'30');
  }),true,'A future reconciliation cannot displace a valid current balance');
  await page.evaluate(()=>openItemPage('JUL-26','owned','p-cash'));
  await page.locator('#ip-acquisition').selectOption('business');await save();
  assert.equal((await snapshot()).held,88.28,'Business funding restores just the purchase');
  // A bundle keeps its full margin basis while capital reflects only money spent.
  const bundle=await page.evaluate(()=>{
   _jobLots=[];_jobLotItems=[];_jobLotSchemaAvailable=true;
   const [a,b]=DB['JUL-26'];a.state=b.state='sourced';a.dateListed=b.dateListed=null;
   a.refreshHistory.push({type:'acquisition_funding',date:_cashToday(),source:'already_owned'});
   const lot=_createJobLot('Example kit',[a.id,b.id]);
   goToTab('stock',null,{stockState:'all'});renderStock();
   return {basis:_jobLotCost(lot.id),held:calcCashSummary().stockTied,expected:fmtK(68)};
  });
  assert.equal(bundle.basis,406);assert.equal(bundle.held,68);
  assert.equal(await page.locator('#p-stock .stock-kpis .kpi-value').first().innerText(),bundle.expected);
  await personalSaleChecks(page);
  assert.deepEqual(errors,[]);await context.close();
  console.log('PASS cash refunds, reconstructed payments, reversals, liabilities, personal sale lifecycle, reports and Quick Add');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
