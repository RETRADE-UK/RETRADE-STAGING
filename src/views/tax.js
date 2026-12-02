/* tax view implementations. Shared state and stable public functions live in core. */
// Report navigation changes only presentation and the session's chosen dates.
window._rtSetTaxReportSheet=function(basis){
  if(!['uc','hmrc','pnl'].includes(basis))basis='uc';
  window._taxReportSheet=basis;
  const host=document.getElementById('tax-period-reports');if(!host)return;
  host.querySelectorAll('[data-tax-report-tab]').forEach(function(button){
    const selected=button.dataset.taxReportTab===basis;
    button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;
  });
  host.querySelectorAll('[data-report-basis]').forEach(function(panel){panel.hidden=panel.dataset.reportBasis!==basis;});
};
window._rtTaxReportTabKey=function(event){
  const keys=['uc','hmrc','pnl'],current=keys.indexOf(event.currentTarget.dataset.taxReportTab);
  let next=current;
  if(event.key==='ArrowRight')next=(current+1)%keys.length;
  else if(event.key==='ArrowLeft')next=(current+keys.length-1)%keys.length;
  else if(event.key==='Home')next=0;
  else if(event.key==='End')next=keys.length-1;
  else return;
  event.preventDefault();window._rtSetTaxReportSheet(keys[next]);
  const button=document.getElementById('tax-report-tab-'+keys[next]);if(button)button.focus({preventScroll:true});
};
window._rtUseReportTaxYear=function(){
  const state=_taxReportState(),date=_reportDateValid(state.from)?state.from:new Date().toISOString().slice(0,10);
  const year=Number(date.slice(0,4))-(date.slice(5)<'04-06'?1:0);
  state.mode='custom';state.from=year+'-04-06';state.to=(year+1)+'-04-05';
  state.taxPaid=0;state.niPaid=0;state.pensionPaid=0;state.assessmentConfirmed=false;
  window._taxReportSheet='hmrc';renderTaxPeriodReports();
  const button=document.getElementById('tax-report-tab-hmrc');if(button)button.focus({preventScroll:true});
};
window._rtSetHmrcForm=function(form){
  window._taxReportHmrcForm=form==='full'?'full':'short';
  renderTaxPeriodReports();
  const button=document.getElementById('tax-hmrc-form-'+window._taxReportHmrcForm);if(button)button.focus({preventScroll:true});
};
window.__rtRegisterView("tax", {
"renderTax": function(){
  const page=document.getElementById('p-tax');
  const previousSettings=page.querySelector('#tax-estimate-settings');
  const desktopSettingsOpen=previousSettings&&(previousSettings.dataset.desktopMode==='true'?previousSettings.open:previousSettings.dataset.desktopOpen==='true');
  const focusedSetting=page.contains(document.activeElement)&&/^(tax-region|tax-other-income|tax-motor)$/.test(document.activeElement.id)?document.activeElement.id:null;
  const openSections=new Set(Array.from(page.querySelectorAll('details[open]:not([data-mobile-open="false"])')).map(function(el){return el.id;}));
  const now=new Date(),currentYear=(now.getMonth()>3||(now.getMonth()===3&&now.getDate()>=6))?now.getFullYear():now.getFullYear()-1;
  const year=Number(DB._taxYear)||currentYear,label=year+'/'+String(year+1).slice(2);
  const from=year+'-04-06',to=(year+1)+'-04-05';
  const pnl=_buildTaxCashSummary(from,to,'FY '+label),management=_buildPnLSummary(from,to,'FY '+label);
  const cash=pnl.cashDetail;
  const events=getSaleEventsInRange(year+'-04-01',(year+1)+'-03-31'),byMonth=new Map();
  events.forEach(function(e){const key=_monthKeyFromDate(e.saleDate);if(!byMonth.has(key))byMonth.set(key,[]);byMonth.get(key).push(e);});
  const context={eventsByMonth:byMonth,tieredTrips:calcTieredTrips(DB.trips||[])};
  const sales=_fyKeys(year).map(function(k){return calcMonthStatsBySale(k,context);});
  const round=function(v){return +v.toFixed(2);};
  const salesGross=round(sales.reduce(function(s,m){return s+m.grossProfit;},0));
  const salesNet=round(sales.reduce(function(s,m){return s+m.netProfit;},0));
  const income=pnl.totalBusinessIncome,expenses=round(income-pnl.netProfit);
  // This workspace prepares actual-expense accounts. Old saved allowance
  // preferences must not silently change its figures or the exported totals.
  const allowance=0,usingTA=false,profit=pnl.netProfit,deduction=expenses;
  const rates=_taxRateConfig(year),otherIncome=_taxOtherIncome(),region=_taxRegion(),taxable=Math.max(0,profit);
  const incomeTax=_selfEmploymentIncomeTax(taxable,otherIncome,year,region);
  const class2=rates.c2mandatory&&taxable>(rates.c2chargeAt||rates.c2spt)?round(rates.c2weekly*52):0;
  const c4base=Math.max(0,taxable-rates.pa);
  const class4=round(Math.min(c4base,rates.c4upper-rates.pa)*rates.c4low)+round(Math.max(0,taxable-rates.c4upper)*rates.c4high);
  const totalTax=round(incomeTax+class2+class4),effectivePA=_personalAllowanceForIncome(otherIncome+taxable,rates);
  const reportingExpenses=_hmrcReportingExpenses(pnl);
  const expenseLines=reportingExpenses.lines.map(function(line){return [Number(line.fullBox),line.label,line.value,Number(line.shortBox)];});
  const money=function(n){return (n<0?'−':'')+fmt(Math.abs(n));};
  const signed=function(n){return (n>0?'+':'')+money(n);};
  const row=function(name,value,note,cls){return '<div class="tax-bridge-row '+(cls||'')+'"><span>'+name+(note?'<small>'+note+'</small>':'')+'</span><strong>'+value+'</strong></div>';};
  const details=function(id,title,body){return '<details class="tax-card tax-details" id="'+id+'"'+(openSections.has(id)?' open':'')+'><summary>'+title+'</summary><div class="tax-details-body">'+body+'</div></details>';};
  const kpi=function(name,value,note,accent){return '<div class="tax-kpi'+(accent?' tax-kpi-primary':'')+'"><span>'+name+'</span><strong>'+value+'</strong><small>'+note+'</small></div>';};
  const periods=_taxYearPeriods(year);
  const monthly=periods.map(function(p){
    const x=_buildTaxCashSummary(p.from,p.to,'');
    return {label:['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][p.month]+' '+String(p.year).slice(2),
      range:p.from+' → '+p.to,income:x.totalBusinessIncome,costs:round(x.totalBusinessIncome-x.netProfit),profit:x.netProfit};
  }).filter(function(x){return x.income!==0||x.costs!==0;});
  const monthlyProfit=round(monthly.reduce(function(s,m){return s+m.profit;},0));
  if(Math.abs(monthlyProfit-pnl.netProfit)>0.01)console.warn('[RETRADE] Tax monthly reconciliation mismatch');
  const sumPositive=monthly.reduce(function(s,m){return s+Math.max(0,m.profit);},0);
  let allocatedPence=0,cumulativePositive=0;
  monthly.forEach(function(m){
    cumulativePositive+=Math.max(0,m.profit);
    const cumulativePence=sumPositive?Math.round(totalTax*100*cumulativePositive/sumPositive):0;
    m.setAside=(cumulativePence-allocatedPence)/100;allocatedPence=cumulativePence;
  });
  let options='';
  for(let y=Math.max(currentYear,year);y>=Math.min(currentYear-2,year);y--)options+='<option value="'+y+'"'+(y===year?' selected':'')+'>'+y+'/'+String(y+1).slice(2)+'</option>';
  let html='<div class="tax-workspace"><header class="tax-header"><div><h1>Reports & tax</h1><p>UC entries, HMRC figures and business profit, clearly explained.</p></div>'
    +'<label class="tax-year-control"><span class="tax-year-caption">Tax year<small>6 Apr '+year+' – 5 Apr '+(year+1)+'</small></span><select id="tax-year" class="tax-year-select" onchange="DB._taxYear=Number(this.value);DB._taxMethod=null;saveDB();renderTax()">'+options+'</select></label></header>'
    +'<div class="tax-kpis tax-mobile-only">'+kpi(profit<0?'Business loss':'Taxable profit',money(profit),usingTA?'Trading allowance selected':'After allowable expenses',true)
    +kpi('Estimated tax & NI',money(totalTax),'Other income: '+money(otherIncome))+kpi('Yearly Sales net profit',money(salesNet),'April–March · after overheads')+'</div>'
    +'<div class="tax-kpis tax-desktop-only">'+kpi('Business income',money(income),'Cash received')+kpi('Allowable expenses',money(expenses),'Recorded deductions')+kpi(profit<0?'Business loss':'Business profit',money(profit),'After allowable expenses',true)+kpi('Estimated tax & NI',money(totalTax),'Based on income entered')+'</div>'
    +'<div class="tax-view-switch" role="group" aria-label="Tax sections"><button type="button" data-tax-view="reports" onclick="setTaxWorkspaceView(\'reports\')">Reports</button><button type="button" data-tax-view="overview" onclick="setTaxWorkspaceView(\'overview\')">Annual overview</button><button type="button" data-tax-view="filing" onclick="setTaxWorkspaceView(\'filing\')">Filing guide</button><button type="button" data-tax-view="monthly" onclick="setTaxWorkspaceView(\'monthly\')">Monthly breakdown</button></div>'
    +'<div class="tax-layout"><div class="tax-main"><section id="tax-period-reports" aria-label="Monthly and custom date reports"></section>';

  // Show the actual reasons for the difference instead of making two accounting
  // bases artificially equal. Calendar, motor rules and write-offs are separate.
  const dateAdjustment=round(management.netProfit+(management.archiveLoss||0)-(management.motorExcluded||0)-salesNet);
  const grossRow=row('Yearly Sales gross profit',money(salesGross),'April–March · after item costs and partner shares');
  const netRow=row('Yearly Sales net profit',money(salesNet),'After trips and logged overheads','tax-bridge-total');
  const adjustment=function(name,value,note){return value?row(name,signed(value),note):'';};
  const dateRows=adjustment('Tax-year dates',dateAdjustment,'Replace 1–5 April '+year+' with 1–5 April '+(year+1))
    +adjustment('Motor costs excluded',management.motorExcluded||0,'One motor expense method; no duplicate deduction')
    +adjustment('Removed stock / write-offs',-(management.archiveLoss||0),'Management profit adjustment');
  const cashRows=adjustment('Mileage allowance',-(pnl.motorMethod==='mileage'?pnl.mileage.cost:0),'HMRC deduction only; excluded from Sales profit')
    +adjustment('Actual vehicle costs excluded',pnl.motorMethod==='mileage'?pnl.motorActual:0,'Running costs are covered by the mileage allowance')
    +adjustment('Stock purchase timing',round(management.cogs-pnl.cashGoodsPaid),'Sale-matched stock and parts: '+money(management.cogs)+'; purchases paid: '+money(pnl.cashGoodsPaid))
    +adjustment('Partner payment timing',round(management.selling.partner-pnl.cashPartnerPaid),'Share recognised on sales: '+money(management.selling.partner)+'; paid: '+money(pnl.cashPartnerPaid))
    +adjustment('Write-off timing',management.archiveLoss||0,'Paid stock is already deducted when purchased')
    +adjustment('Supplier refunds received',pnl.otherBusinessIncome||0,'Recovery recorded on the removal / refund date');
  const profitRow=row('Profit on cash basis · actual expenses',money(pnl.netProfit),'Income received less allowable costs paid','tax-bridge-total');
  const bridge=grossRow+netRow+dateRows+row('Sales-basis profit · 6 Apr–5 Apr',money(management.netProfit),'Same tax-year dates','tax-bridge-total')+cashRows+profitRow;
  // Desktop uses the same adjustments once; mobile retains the full original bridge.
  const desktopBridge=netRow+dateRows+cashRows+profitRow;
  html+='<section class="tax-card" id="tax-comparison"><div class="tax-section-heading"><h2><span class="tax-mobile-only">How your profit compares</span><span class="tax-desktop-only">Why this differs from Sales</span></h2><p class="tax-mobile-only">Sales matches costs to sales. Tax uses payment timing and tax-year dates.</p></div>'
    +'<div class="tax-profit-bridge tax-mobile-only">'+row('Yearly Sales net profit',money(salesNet),'1 Apr '+year+' – 31 Mar '+(year+1))
    +row('Cash-basis profit',money(pnl.netProfit),'6 Apr '+year+' – 5 Apr '+(year+1),'tax-bridge-total')+'</div>'
    +details('tax-reconciliation','See the full reconciliation',bridge).replace('tax-card tax-details','tax-card tax-details tax-mobile-only')
    +'<div class="tax-desktop-only tax-desktop-reconciliation">'+desktopBridge+'</div>'
    +'<details id="tax-explain-adjustments" class="tax-desktop-only tax-explanation"'+(openSections.has('tax-explain-adjustments')?' open':'')+'><summary>Explain these adjustments</summary><p class="tax-note">Sales matches costs to the items sold. Tax uses the tax-year dates and the recorded timing of payments. The notes above explain each adjustment.</p></details></section>';
  const filingForm=window._taxFilingForm==='full'?'full':'short';
  const filingGroups=new Map();
  expenseLines.forEach(function(r){const box=filingForm==='full'?r[0]:r[3];if(!filingGroups.has(box))filingGroups.set(box,{amount:0,labels:[]});const g=filingGroups.get(box);g.amount+=r[2];g.labels.push(r[1]);});
  const filingRow=function(box,name,amount,note){return '<div class="tax-filing-row"><span><b>Box '+box+'</b> · '+name+'</span><strong>'+money(amount)+'</strong><small>'+note+'</small></div>';};
  const filingRows=filingRow(filingForm==='full'?15:9,'Turnover',pnl.revenue,'Sales receipts, including buyer-paid postage')
    +filingRow(filingForm==='full'?16:10,'Other business income',pnl.otherBusinessIncome||0,'Recorded supplier refunds and other business income')
    +Array.from(filingGroups.entries()).sort((a,b)=>a[0]-b[0]).map(function(entry){const [box,g]=entry;return filingRow(box,'Allowable costs',+g.amount.toFixed(2),g.labels.join(' + '));}).join('')
    +filingRow(filingForm==='full'?31:20,'Total allowable expenses',expenses,'Total of the expense boxes above; not an additional expense')
    +filingRow(filingForm==='full'?(profit<0?48:47):(profit<0?22:21),profit<0?'Net loss':'Net profit',Math.abs(profit),'Bookkeeping result before capital allowances, losses and other tax adjustments');
  html+='<section class="tax-card" id="tax-filing-guide"><div class="tax-section-heading"><h2>Prepare your tax return</h2><p>Actual expenses · cash basis. Match these recorded costs to your self-employment form.</p></div>'
    +'<label class="tax-filing-form" for="tax-filing-form">Your self-employment form<select id="tax-filing-form" onchange="window._taxFilingForm=this.value;renderTax();document.getElementById(\'tax-filing-form\').focus({preventScroll:true})"><option value="short"'+(filingForm==='short'?' selected':'')+'>Short · SA103S</option><option value="full"'+(filingForm==='full'?' selected':'')+'>Full · SA103F</option></select></label>'
    +'<p class="tax-note">Use the amount on the right for the matching box. Costs sharing a box are combined below. These are the boxes supported by your RETRADE records; complete any other applicable sections using your own records.</p>'
    +'<div class="tax-filing-lines">'+filingRows+'</div>'
    +reportingExpenses.notes.map(function(note){return '<p class="tax-note">'+esc(note)+'</p>';}).join('')
    +'<p class="tax-note">Amounts sharing a box must be added together; do not claim the total again alongside its individual lines. Review category assignments and business-only use before filing. Partner means a stock supplier / consignor here, not a legal business partnership.</p>'
    +'<p class="tax-note">Box references use the published 2025/26 forms. Confirm the form for '+label+'. These are bookkeeping totals, before any capital allowances, losses or other tax adjustments. The Personal Allowance remains part of your tax estimate.</p>'
    +'<p class="tax-note"><a href="https://www.gov.uk/government/publications/self-assessment-self-employment-short-sa103s" target="_blank" rel="noopener">HMRC short form &amp; notes</a> · <a href="https://www.gov.uk/government/publications/self-assessment-self-employment-full-sa103f" target="_blank" rel="noopener">HMRC full form &amp; notes</a></p></section>';
  let breakdown=row('Sales receipts',money(pnl.revenue),'Short box 9 · Full box 15 · includes buyer-paid postage')
    +(pnl.otherBusinessIncome?row('Supplier refunds',money(pnl.otherBusinessIncome),'Short box 10 · Full box 16'):'')
    +row('Total business income',money(income),'','tax-bridge-total');
  if(usingTA)breakdown+=row('Trading allowance','−'+money(allowance));
  else breakdown+=expenseLines.map(function(r){return row(r[1],signed(-r[2]),'Short box '+r[3]+' · Full box '+r[0],'tax-exp-row');}).join('');
  breakdown+=row('Total deduction','−'+money(deduction),'Short box 20 · Full box 31','tax-bridge-total')+row(profit<0?'Business loss':'<span class="tax-mobile-only">Taxable profit</span><span class="tax-desktop-only">Business profit</span>',money(profit),profit<0?'Short box 22 · Full box 48 · before tax adjustments':'Short box 21 · Full box 47 · before tax adjustments','tax-bridge-total')
    +'<p class="tax-note">Box numbers: Short = SA103S · Full = SA103F. <button class="tax-inline-action" onclick="setTaxWorkspaceView(\'filing\')">See what to enter in each box →</button></p>';
  html+=details('tax-income-expenses','Income & deductions',breakdown);
  const paidDetail=row('Own / upfront stock purchases',money(cash.ownStockPaid))+row('Supplier purchases paid',money(cash.supplierStockPaid))
    +row('Parts & repairs paid',money(cash.partsPaid))+row('Partner shares paid',money(cash.partnerPaid))
    +'<p class="tax-note">Own and upfront stock uses its stock payment date, falling back to the sourced date as an estimate when the payment date is unverified. Parts use their recorded date, falling back to the source date. Supplier and partner payments use paid allocations.</p>'
    +(cash.assumptions.length?'<details class="tax-note tax-notice"><summary>'+cash.assumptions.length+' record(s) need review before filing</summary><ul>'+cash.assumptions.map(function(record){return '<li>'+esc(record.reason)+' '+esc(money(record.amount))+' &middot; '+esc(String(record.itemId||''))+'</li>';}).join('')+'</ul></details>':'');
  html+=details('tax-purchases','Stock & partner payment detail',paidDetail);
  if(monthly.length){
    html+='<section class="tax-card" id="tax-monthly-summary"><div class="tax-section-heading"><h2>Monthly cash-basis profit</h2><p>Actual expenses · includes 1–5 April '+(year+1)+'. Set-aside shares add up to the annual estimate.</p></div><div class="tax-months">';
    html+='<div class="tax-month-head"><span>Period</span><span>Income</span><span>Costs</span><span>Profit</span><span>Set aside</span></div>';
    monthly.forEach(function(m){html+='<div class="tax-month"><div class="tax-month-name"><strong>'+m.label+'</strong><small>'+m.range+'</small></div>'
      +'<div data-label="Income">'+money(m.income)+'</div><div data-label="Costs">'+money(m.costs)+'</div><div data-label="Profit" class="tax-month-profit">'+money(m.profit)+'</div><div data-label="Set aside">'+money(m.setAside)+'</div></div>';});
    html+='<div class="tax-month tax-month-total"><strong>Tax year total</strong><div data-label="Income">'+money(income)+'</div><div data-label="Costs">'+money(expenses)+'</div><div data-label="Profit">'+money(pnl.netProfit)+'</div><div data-label="Set aside">'+money(totalTax)+'</div></div></div></section>';
  }
  if(!monthly.length)html+='<section class="tax-card" id="tax-monthly-summary"><h2>Monthly cash-basis profit</h2><p>No activity recorded in this tax year.</p></section>';
  html+='</div><aside class="tax-aside"><details class="tax-card tax-details" id="tax-estimate"'+(openSections.has('tax-estimate')?' open':'')+'><summary><span class="tax-mobile-only">Tax settings & estimate</span><span class="tax-desktop-only">Estimate breakdown</span></summary><div class="tax-details-body"><details id="tax-estimate-settings" class="tax-settings-disclosure" data-desktop-open="'+Boolean(desktopSettingsOpen)+'" open><summary class="tax-desktop-only">Edit estimate settings</summary><div class="tax-section-heading"><p>Other income affects your tax band.</p></div><div class="tax-settings">'
    +'<label for="tax-region">Tax region<select id="tax-region" onchange="setTaxRegion(this.value)"><option value="rUK"'+(region==='rUK'?' selected':'')+'>England, Wales & Northern Ireland</option><option value="scotland"'+(region==='scotland'?' selected':'')+'>Scotland</option></select></label>'
    +'<label for="tax-other-income">Other taxable income (£)<small>Salary, pension etc. before Personal Allowance</small><input id="tax-other-income" type="number" inputmode="decimal" min="0" step="0.01" value="'+otherIncome+'" onchange="setTaxOtherIncome(this.value)"></label></div></details>'
    +'<div class="tax-estimate-values">'+row('Income Tax',money(incomeTax))+row('Class 2 NI',money(class2))+row('Class 4 NI',money(class4))+row('Estimated total',money(totalTax),'','tax-bridge-total')+'</div>'
    +'<div class="tax-desktop-only tax-estimate-basis"><strong>Other income · '+money(otherIncome)+'</strong><span>'+esc(region==='scotland'?'Scotland':'England, Wales & Northern Ireland')+'</span></div>'
    +'<p class="tax-note">'+(totalTax===0?'No estimated tax or self-employed NI on this profit at the figures entered.':'Payments on account may apply. This estimate is the extra tax on your business profit.')+'</p>';
  if(pnl.motorDoubleClaim)html+='<div class="tax-note"><label for="tax-motor">Motor deduction<select id="tax-motor" onchange="DB._motorMethod=this.value;saveDB();renderTax()"><option value="mileage"'+(pnl.motorMethod==='mileage'?' selected':'')+'>Simplified mileage</option><option value="actual"'+(pnl.motorMethod==='actual'?' selected':'')+'>Actual motor costs</option></select></label><p>'+money(pnl.motorExcluded)+' of '+esc(pnl.motorExcludedLabel)+' excluded to avoid claiming both.</p></div>';
  html+='</div></details>';
  const references=row('Turnover',money(pnl.revenue),'SA103F 15 / SA103S 9')
    +(pnl.otherBusinessIncome?row('Other business income',money(pnl.otherBusinessIncome),'SA103F 16 / SA103S 10'):'')
    +row(usingTA?'Trading allowance':'Allowable expenses',money(deduction),usingTA?'SA103F 16.1 / SA103S 10.1':'SA103F 31 / SA103S 20')
    +row(profit<0?'Net business loss':'Net business profit',money(Math.abs(profit)),profit<0?'SA103F 48 / SA103S 22 · before tax adjustments':'SA103F 47 / SA103S 21 · before tax adjustments');
  html+=details('tax-filing','Filing references',references+'<p class="tax-note">Latest published SA103 layout; confirm the form for '+label+' before filing.</p>');
  html+=details('tax-assumptions','How this estimate works','<p class="tax-note">Recorded sale dates stand in for receipt dates; expense dates stand in for payment dates. Keep these aligned with your records. Supplier refunds use the recorded removal / refund date. This is a working estimate; verify it before filing.</p>'
    +'<p class="tax-note">This workspace uses actual expenses, not the trading allowance. Sales and Tax can differ because of dates, unsold stock, unpaid partner costs and motor deductions.</p>');
  html+='</aside></div><button type="button" class="btn btn-primary tax-export-bottom" aria-haspopup="dialog" onclick="openTaxSummaryDownload()">Download tax summary</button></div>';
  window._taxExportData={year:label,method:usingTA?'Trading allowance (£1,000)':'Actual expenses',income:income,turnover:pnl.revenue,
    otherBusinessIncome:pnl.otherBusinessIncome||0,saleCount:pnl.events.filter(function(e){return !e.isReturnAdjustment;}).length,
    expenseLines:usingTA?[['Trading allowance',allowance]]:expenseLines.map(function(r){return [r[1],r[2]];}),sa103Rows:_buildSA103Rows(pnl),
    filingLines:expenseLines.map(function(r){return {label:r[1],amount:r[2],shortBox:r[3],fullBox:r[0]};}),reportingNotes:reportingExpenses.notes.slice(),
    totalExpenses:expenses,tradingAllowanceUsed:allowance,box15:pnl.revenue,box16:deduction,box23:profit,
    mileageMiles:pnl.mileage.miles,motorDoubleClaim:pnl.motorDoubleClaim,incomeTax:incomeTax,class2:class2,class4:class4,totalTax:totalTax,
    otherIncome:otherIncome,taxRegion:region,effectivePA:effectivePA};
  page.innerHTML=html;
  renderTaxPeriodReports();
  setTaxWorkspaceView(window._taxWorkspaceView||'reports');
  _syncTaxDesktopDetails();
  if(focusedSetting&&window.matchMedia('(min-width:1281px)').matches){const field=document.getElementById(focusedSetting);if(field)field.focus({preventScroll:true});}
},

"renderTaxPeriodReports": function(){
  const host=document.getElementById('tax-period-reports');if(!host)return;
  const state=_taxReportState(),openIds=new Set(Array.from(host.querySelectorAll('details[open]')).map(el=>el.id));
  const options={taxPaid:state.taxPaid,niPaid:state.niPaid,pensionPaid:state.pensionPaid,assessmentConfirmed:state.assessmentConfirmed};
  const pack=_buildReportPack(state.from,state.to,options),hmrc=pack.hmrc,uc=pack.uc,pnl=pack.pnl;
  window._taxPeriodReports={hmrc:hmrc,uc:uc,pnl:pnl,pack:pack};window._taxReportPack=pack;
  const money=n=>(Number(n)<0?'-':'')+fmt(Math.abs(Number(n)||0));
  const amount=n=>Number(n||0).toLocaleString('en-GB',{maximumFractionDigits:2});
  const range=_taxReportDateLabel(state.from)+' – '+_taxReportDateLabel(state.to);
  const selected=['uc','hmrc','pnl'].includes(window._taxReportSheet)?window._taxReportSheet:'uc';
  const errors=[...new Set(pack.errors||hmrc.errors||[])];
  const value=line=>line.unit==='miles'?amount(line.value)+' miles':money(line.value);
  const row=function(label,formatted,note,cls,numberKey){
    return '<div class="tax-report-line '+(cls||'')+'"><span>'+esc(label)+(note?'<small>'+esc(note)+'</small>':'')+'</span><strong'+(numberKey?' data-report-number="'+numberKey+'"':'')+'>'+formatted+'</strong></div>';
  };
  const details=(id,title,body)=>'<details class="tax-report-details" id="'+id+'"'+(openIds.has(id)?' open':'')+'><summary>'+title+'</summary><div>'+body+'</div></details>';
  const entryRow=function(line,boxes){
    const refs=boxes?[line.shortBox?'Short box '+line.shortBox:'',line.fullBox?'Full box '+line.fullBox:''].filter(Boolean).join(' · '):'';
    return row(line.label,value(line),refs,line.total?'tax-entry-total':'');
  };
  const categoryGuide=function(report,basis){
    const lines=(report.entryLines||[]).filter(function(line){return line.kind==='expense'&&line.note;});
    return lines.length?details('tax-report-'+basis+'-category-guide','What is included in each category?','<ul>'+lines.map(function(line){return '<li><strong>'+esc(line.label)+':</strong> '+esc(line.note)+'</li>';}).join('')+'</ul>'):'';
  };
  const incomeRows=function(report,boxes){
    return (report.incomeLines||[]).map(function(line){
      const refs=boxes?[line.shortBox?'Short box '+line.shortBox:'',line.fullBox?'Full box '+line.fullBox:''].filter(Boolean).join(' · '):'';
      return row(line.label,value(line),[line.total?'':line.note,refs].filter(Boolean).join(' '),line.total?'tax-entry-total':'',line.key==='business_income'?'income':'');
    }).join('');
  };
  const result=function(report,basis){
    const isUC=basis==='uc',number=isUC?report.reportableEarnings:report.profit;
    return '<div class="tax-report-result"><span>'+(isUC?'Income after deductions':number<0?'Business loss':'Business profit')+'</span><strong data-report-number="profit">'+(report.valid?money(number):'—')+'</strong><small>'+(isUC?'Calculated from the entries on this sheet. UC works out your benefit payment separately.':'Bookkeeping result for these dates, before any further tax adjustments.')+'</small></div>';
  };
  const reconciliation=function(basis){
    const bridge=pack.reconciliation&&pack.reconciliation[basis];if(!bridge||!Array.isArray(bridge.lines))return '';
    const rows=bridge.lines.filter(function(line,index){return index===0||index===bridge.lines.length-1||Math.abs(Number(line.value)||0)>.004;}).map(function(line,index,array){
      const signed=index>0&&index<array.length-1&&Number(line.value)>0?'+':'';
      return row(line.label,signed+money(line.value),line.note||'',index===array.length-1?'tax-entry-total':'');
    }).join('');
    return details('tax-report-'+basis+'-reconciliation','Why this differs from Sales','<p>Sales matches stock costs to the items sold. This report uses the dates money was received or paid, plus its mileage rules.</p>'+rows);
  };
  const notes=function(report,basis){
    return report.notes&&report.notes.length?details('tax-report-'+basis+'-notes','How these figures are prepared','<ul>'+report.notes.map(note=>'<li>'+esc(note)+'</li>').join('')+'</ul>'):'';
  };
  const panelStart=function(basis,title,subtitle,badge){
    return '<article id="tax-report-panel-'+basis+'" class="tax-report-card tax-entry-card" role="tabpanel" aria-labelledby="tax-report-tab-'+basis+'" data-report-basis="'+basis+'"'+(selected!==basis?' hidden':'')+'><header><div><h2>'+title+'</h2><p>'+subtitle+'</p></div>'+(badge?'<span class="tax-report-badge">'+esc(badge)+'</span>':'')+'</header>';
  };
  const monthFields='<div class="tax-report-month-picker"><button type="button" id="tax-report-previous" class="btn btn-secondary" aria-label="Previous month" onclick="shiftTaxReportMonth(-1)">&#8592;</button><label for="tax-report-month">Calendar month<input id="tax-report-month" type="month" value="'+esc(state.month)+'" onchange="setTaxReportSelection(\'month\',this.value)"></label><button type="button" id="tax-report-next" class="btn btn-secondary" aria-label="Next month" onclick="shiftTaxReportMonth(1)">&#8594;</button></div>';
  const customFields='<div class="tax-report-custom"><label for="tax-report-from">From<input id="tax-report-from" type="date" value="'+esc(state.from)+'" onchange="setTaxReportSelection(\'from\',this.value)"></label><label for="tax-report-to">To<input id="tax-report-to" type="date" value="'+esc(state.to)+'" onchange="setTaxReportSelection(\'to\',this.value)"></label></div>';
  let html='<section class="tax-period-toolbar" aria-label="Report period"><div class="tax-period-heading"><div><h2>Choose your dates</h2><p>Every sheet uses the same reporting period.</p></div><div class="tax-period-switch" role="group" aria-label="Choose period type"><button type="button" id="tax-report-mode-month" aria-pressed="'+(state.mode==='month')+'" onclick="setTaxReportSelection(\'mode\',\'month\')">Monthly</button><button type="button" id="tax-report-mode-custom" aria-pressed="'+(state.mode==='custom')+'" onclick="setTaxReportSelection(\'mode\',\'custom\')">Custom dates</button></div></div>'
    +'<div class="tax-period-controls">'+(state.mode==='month'?monthFields:customFields)+'<div class="tax-period-caption"><strong>'+esc(hmrc.valid?range:'Choose valid dates')+'</strong><span>Both dates are included</span></div></div>'
    +(errors.length?'<p class="tax-report-error" role="alert">'+errors.map(esc).join(' ')+'</p>':'')+'</section>';
  html+='<section class="tax-pack-download"><div><h2>One complete report pack</h2><p>UC, HMRC and Profit &amp; Loss, with the checks behind your figures.</p></div><button type="button" class="btn btn-primary tax-report-download" aria-haspopup="dialog" onclick="openTaxPeriodDownload(\'pack\')"'+(pack.valid?'':' disabled')+'>Download report pack</button><small>Excel has separate sheets. PDF and CSV include the same sections.</small></section>';
  // Both cash reports share the source-record checks. Keep repeated charges:
  // matching amounts on one item may be distinct payments to review.
  const reviews=(hmrc.reviewItems||uc.reviewItems||[]).slice();
  if(reviews.length){
    const names=new Map(allItems().map(function(item){return [String(item.id),item.item||'Saved stock record'];}));
    const missing=reviews.filter(function(item){return item.kind==='purchase_payment_date';});
    const estimated=reviews.filter(function(item){return item.kind==='listing_fee_estimate';});
    const summary=[];
    if(missing.length)summary.push(missing.length+' purchase date'+(missing.length===1?' uses':'s use')+' the sourcing date');
    if(estimated.length)summary.push(estimated.length+' listing charge'+(estimated.length===1?' is':'s are')+' estimated ('+money(estimated.reduce(function(sum,item){return sum+(Number(item.amount)||0);},0))+')');
    if(reviews.length>missing.length+estimated.length)summary.push((reviews.length-missing.length-estimated.length)+' other record'+(reviews.length-missing.length-estimated.length===1?'':'s')+' to check');
    html+='<details id="tax-report-review" class="tax-report-review"'+(openIds.has('tax-report-review')?' open':'')+'><summary><strong>'+reviews.length+' '+(reviews.length===1?'entry':'entries')+' to check before reporting</strong><span>'+esc(summary.join(' · '))+'</span></summary><div><p>These working figures include the assumptions below. Check the payment dates and charges against your records.</p><ul>'+reviews.map(function(item){const name=item.itemName&&item.itemName!==String(item.itemId)?item.itemName:names.get(String(item.itemId))||'Saved payment record';return '<li><div><strong>'+esc(name)+'</strong><span>'+money(item.amount)+'</span></div><p>'+esc(item.reason||'Review this record.')+'</p></li>';}).join('')+'</ul></div></details>';
  }
  html+='<div class="tax-report-tabs" role="tablist" aria-label="Report sheets">'+[['uc','Universal Credit'],['hmrc','HMRC'],['pnl','Profit & loss']].map(function(tab){return '<button type="button" role="tab" id="tax-report-tab-'+tab[0]+'" data-tax-report-tab="'+tab[0]+'" aria-controls="tax-report-panel-'+tab[0]+'" aria-selected="'+(selected===tab[0])+'" tabindex="'+(selected===tab[0]?'0':'-1')+'" onclick="_rtSetTaxReportSheet(\''+tab[0]+'\')" onkeydown="_rtTaxReportTabKey(event)">'+tab[1]+'</button>';}).join('')+'</div>';

  html+=panelStart('uc','Figures for your UC report','Income and expenses for one assessment period.',state.assessmentConfirmed?'Assessment dates confirmed':'Check assessment dates');
  const ucDateRangeValid=_reportDateValid(state.from)&&_reportDateValid(state.to)&&state.from<=state.to&&(Date.parse(state.to)-Date.parse(state.from))/86400000<31;
  const deductions=(Number(uc.taxPaid)||0)+(Number(uc.niPaid)||0)+(Number(uc.pensionPaid)||0);
  const paidInputs=[['taxPaid','Income Tax paid'],['niPaid','National Insurance paid'],['pensionPaid','Pension contributions paid']].map(function(pair){
    return '<label for="tax-report-'+pair[0]+'">'+pair[1]+' (£)<input id="tax-report-'+pair[0]+'" type="number" inputmode="decimal" min="0" step="0.01" value="'+esc(String(state[pair[0]]))+'" onchange="setTaxReportSelection(\''+pair[0]+'\',this.value)"></label>';
  }).join('');
  const paidDetails=function(){return details('tax-report-uc-paid','Tax, NI &amp; pension actually paid<strong>'+(uc.valid?money(deductions):'Check entries')+'</strong>','<p>Enter eligible payments made during these dates. Leave zero where none were paid. These entries stay in this session.</p><div class="tax-report-paid-fields">'+paidInputs+'</div>');};
  if(uc.valid){
    const expenses=(uc.entryLines||[]).filter(function(line){return line.kind==='expense';});
    html+='<label class="tax-assessment-check" for="tax-assessment-confirmed"><input id="tax-assessment-confirmed" type="checkbox"'+(state.assessmentConfirmed?' checked':'')+' onchange="setTaxReportSelection(\'assessmentConfirmed\',this.checked)"><span>'+esc(range)+' are my exact UC assessment dates.<small>Use the dates shown in your UC account. Choose Custom dates above if they differ.</small></span></label>';
    html+='<div class="tax-entry-layout"><div class="tax-entry-main"><section class="tax-entry-section"><h3>Income to report</h3>'+incomeRows(uc,false)+'</section>'
      +'<section id="tax-report-uc-expenses" class="tax-entry-section"><h3>Business expenses</h3><p>Costs paid in this period, including stock bought for resale that is not yet sold.</p>'+expenses.map(function(line){return entryRow(line,false);}).join('')
      +(expenses.length?'':'<p>No cash business expenses recorded for these dates.</p>')
      +row('Cash expenses before mileage',money(uc.expensesBeforeMileage),'Subtotal of the categories above.','tax-entry-total')+categoryGuide(uc,'uc')+'</section>'
      +'<section class="tax-entry-section tax-mileage-entry"><h3>Business miles to enter</h3><strong data-entry-unit="miles">'+amount(uc.mileageMiles)+' <span>miles</span></strong><p>Enter the miles once. UC calculates the '+money(uc.mileageCost)+' allowance, which is already included in the result below.</p></section>'
      +paidDetails()
      +'</div><aside class="tax-entry-calculation"><h3>Your calculation</h3>'
      +row('Business income',money(uc.income))
      +row('Cash expenses',money(uc.expensesBeforeMileage))
      +row('Calculated mileage allowance',money(uc.mileageCost))
      +row('Total business expenses',money(uc.totalExpenses),'Includes the mileage allowance.','tax-entry-total','expenses')
      +(deductions?row('Tax, NI & pension paid',money(deductions)):'')
      +result(uc,'uc')+reconciliation('uc')+notes(uc,'uc')+'</aside></div>';
  }else if(ucDateRangeValid){
    openIds.add('tax-report-uc-paid');
    html+='<div class="tax-report-unavailable" role="alert"><h3>Review these UC entries</h3><p>'+esc((uc.errors||['Check your income and expense entries.']).join(' '))+'</p></div>'+paidDetails();
  }else html+='<div class="tax-report-unavailable"><h3>Choose one UC assessment period</h3><p>'+esc((uc.errors||['UC reporting needs the exact dates from your account.']).join(' '))+'</p><p>Your HMRC and Profit &amp; Loss sheets remain available for longer periods.</p></div>';
  html+='</article>';

  const annual=/^\d{4}-04-06$/.test(state.from||'')&&state.to===(Number(state.from.slice(0,4))+1)+'-04-05';
  html+=panelStart('hmrc',annual?'HMRC tax-year figures':'HMRC working figures',annual?'Cash-basis accounts for the full tax year.':'A working sheet for these dates. Use the full tax year when preparing Self Assessment.',annual?'Full tax year':'Selected period');
  if(!annual)html+='<div class="tax-year-prompt"><span>Self Assessment normally covers 6 April to 5 April.</span><button type="button" class="btn btn-secondary" onclick="_rtUseReportTaxYear()">Use full tax year</button></div>';
  if(hmrc.valid){
    const form=window._taxReportHmrcForm==='full'?'full':'short';
    const filingLines=hmrc.filingLines&&hmrc.filingLines[form]||[];
    const filingRow=function(line){return row(line.label,value(line),'Box '+line.box,line.total||line.kind==='result'?'tax-entry-total':'',line.key==='total_expenses'?'expenses':'');};
    const filingSection=function(title,lines,id){return '<section'+(id?' id="'+id+'"':'')+' class="tax-entry-section"><h3>'+title+'</h3>'+lines.map(filingRow).join('')+'</section>';};
    const breakdown=(hmrc.entryLines||[]).map(function(line){const box=form==='full'?line.fullBox:line.shortBox;return row(line.label,value(line),['Included in box '+box,line.note].filter(Boolean).join('. '));}).join('');
    html+='<fieldset class="tax-filing-controls"><legend>Choose your self-employment form</legend><div class="tax-filing-switch" role="group" aria-label="HMRC self-employment form">'
      +[['short','Short form','SA103S'],['full','Full form','SA103F']].map(function(option){return '<button type="button" id="tax-hmrc-form-'+option[0]+'" aria-pressed="'+(form===option[0])+'" onclick="_rtSetHmrcForm(\''+option[0]+'\')"><span>'+option[1]+'</span><small>'+option[2]+'</small></button>';}).join('')
      +'</div><p class="tax-filing-reference">Box references use the published <strong>2025/26</strong> forms. Check the form for the tax year you are filing.</p></fieldset>'
      +'<div class="tax-entry-layout"><div class="tax-entry-main"><p class="tax-report-context tax-filing-intro">Each box below has one combined amount. Categories that share a box have already been added together.</p>'
      +filingSection('Income',filingLines.filter(function(line){return line.kind==='income';}))
      +filingSection('Expenses',filingLines.filter(function(line){return line.kind==='expense';}),'tax-report-hmrc-expenses')
      +filingSection('Totals',filingLines.filter(function(line){return line.kind==='total'||line.kind==='result';}))
      +details('tax-report-hmrc-categories','See the categories behind these totals','<p>These are the costs already included in the form boxes above.</p>'+breakdown)
      +'</div><aside class="tax-entry-calculation"><h3>Your calculation</h3>'
      +row('Business income',money(hmrc.income),'Turnover plus other business income.','','income')+row('Allowable expenses',money(hmrc.totalExpenses))+result(hmrc,'hmrc')
      +'<p class="tax-report-context">The mileage deduction is '+money(hmrc.mileageCost)+' for '+amount(hmrc.mileageMiles)+' business miles. HMRC and UC use different mileage rules.</p>'
      +reconciliation('hmrc')+notes(hmrc,'hmrc')+'</aside></div>';
  }else html+='<p class="tax-report-error" role="status">'+(hmrc.errors||['Choose valid dates.']).map(esc).join(' ')+'</p>';
  html+='</article>';

  html+=panelStart('pnl','Profit & loss','How the business performed: income from sales, the cost of those items and your running expenses.','Sales basis');
  if(pnl&&pnl.valid){
    html+='<div class="tax-entry-layout"><div class="tax-entry-main"><section class="tax-entry-section"><h3>Trading statement</h3>'
      +(pnl.entryLines||[]).filter(function(line){return line.value!==0||line.total;}).map(function(line){return entryRow(line,false);}).join('')
      +'</section></div><aside class="tax-entry-calculation"><h3>Net trading result</h3><div class="tax-report-result"><span>'+(Number(pnl.netProfit)<0?'Net loss':'Net profit')+'</span><strong data-report-number="profit">'+money(pnl.netProfit)+'</strong><small>After the costs of sold items and the expenses recorded in this period.</small></div>'
      +'<p class="tax-report-context">Unsold stock stays in inventory here. UC and HMRC cash-basis sheets deduct purchases when paid. Mileage allowances belong to those reporting sheets.</p>'
      +notes(pnl,'pnl')+'</aside></div>';
  }else html+='<p class="tax-report-error" role="status">Choose valid start and end dates to prepare your profit and loss.</p>';
  html+='</article><p class="tax-report-footnote">Figures come from your RETRADE records. Downloads prepare your information; they do not submit a return or calculate a UC award.</p>';
  host.innerHTML=html;
}
});
