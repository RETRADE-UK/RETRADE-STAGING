/* Report packs use the real app and synthetic records. The startup harness
 * fulfils local assets and blocks all external requests, including Supabase. */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require('playwright');
const XLSX=require('../assets/vendor/sheetjs-0.20.3/xlsx.full.min.js');
const {open,settled}=require('./startup-browser.cjs');

async function financialCases(page){
  const checks=await page.evaluate(()=>{
    const checks=[],check=(name,actual,expected)=>checks.push({name,actual,expected,ok:typeof expected==='number'?Math.abs(actual-expected)<0.011:JSON.stringify(actual)===JSON.stringify(expected)});
    const item=(extra={})=>Object.assign({id:'sale',item:'Synthetic report camera',state:'sold',dateSourced:'2026-04-10',purchasePaidDate:'2026-04-10',dateListed:'2026-04-11',dateSold:'2026-05-20',salePrice:300,costPrice:100,postage:0,shippingCost:10,packagingCost:2,promoPercent:0,listingFee:0,defaultPlatform:'fb',salePlatform:'fb',parts:[],returnHistory:[],refreshHistory:[]},extra);
    const reset=(stock=[])=>{DB={'MAY-26':stock,trips:[],expenses:[],cashLedger:[],_taxYear:2026,_taxMethod:'actual_manual',_motorMethod:'mileage'};_accounts=[];};
    const pack=(from='2026-05-01',to='2026-05-31',options={})=>_buildReportPack(from,to,options);
    const amount=(report,key)=>(report.entryLines.find(line=>line.key===key)||{value:0}).value;
    const pnlArithmetic=(name,report)=>{
      const value=key=>amount(report,key),costKeys=['platform_fees','listing_fees','sale_shipping','partner_costs','return_postage','manual_selling'];
      check(name+' net revenue rows',value('gross_receipts')+value('customer_refunds'),value('net_revenue'));
      check(name+' gross profit rows',value('net_revenue')+value('cogs'),value('gross_profit'));
      check(name+' operating profit rows',value('gross_profit')+costKeys.reduce((sum,key)=>sum+value(key),0),value('operating_profit'));
      check(name+' net profit rows',value('operating_profit')+value('overheads'),value('net_profit'));
    };
    const fixture=()=>{
      reset([item(),item({id:'stock',item:'Synthetic unsold camera',state:'sourced',dateSourced:'2026-05-10',purchasePaidDate:null,dateListed:null,dateSold:null,salePrice:0,costPrice:40,shippingCost:0,packagingCost:0,parts:[{description:'Replacement cover',date:'2026-05-12',cost:5},{description:'Return postage',date:'2026-05-12',cost:3.4},{description:'Possibly Return postage',date:'2026-05-12',cost:2}]}),item({id:'refund',item:'Synthetic supplier return',state:'scrapped',dateSold:null,salePrice:0,costPrice:20,shippingCost:0,packagingCost:0,scrappedAt:'2026-05-13',scrapReason:'supplier_return',supplierRefund:20,supplierRefundDate:'2026-05-13'})]);
      DB.expenses=[{id:'software',date:'2026-05-13',category:'Software & subscriptions',amount:25},{id:'ad',date:'2026-05-14',category:'Advertising & marketing',amount:15},{id:'fee',date:'2026-05-14',category:'Platform & payment fees',amount:3},{id:'other',date:'2026-05-15',category:'Other',amount:4}];
      DB.trips=[{id:'trip',date:'2026-05-15',mileage:20,expenses:[]}];
    };
    fixture();const before=JSON.stringify([DB,_accounts]);let p=pack();
    check('Pack has all four named sheets',p.sheets.map(s=>s.name),['Universal Credit','HMRC','Profit and Loss','Checks']);
    check('Pack reconciles independently built engines',p.valid,true);
    check('Supplier refund is income outside sales',p.uc.incomeLines.find(l=>l.key==='supplier_refunds').value,20);
    check('Sales receipts remain separate',p.uc.incomeLines.find(l=>l.key==='sales_receipts').value,300);
    check('Total income includes supplier refund',p.uc.income,320);
    check('Paid unsold stock belongs in UC goods',amount(p.uc,'goods'),47);
    check('Software and exact Return postage move to office',amount(p.uc,'office'),40.4);
    check('Explicit marketing retains its category',amount(p.uc,'marketing'),15);
    check('Manual marketplace charges remain financial',amount(p.uc,'financial'),3);
    check('Other expenses remain visible',amount(p.uc,'other'),4);
    check('Category amounts conserve cash expenses',p.uc.entryLines.filter(l=>l.kind==='expense').reduce((s,l)=>s+l.value,0),109.4);
    check('UC calculated mileage is included once',p.uc.totalExpenses,118.4);
    check('UC cash-basis result',p.uc.reportableEarnings,201.6);
    check('HMRC mileage follows the tax year',p.hmrc.mileageCost,11);
    check('HMRC category amounts include its allowance once',p.hmrc.entryLines.reduce((s,l)=>s+l.value,0),120.4);
    check('HMRC cash-basis result',p.hmrc.profit,199.6);
    check('UC entry is miles with a nonmoney unit',p.uc.entryLines.find(l=>l.key==='business_miles').unit,'miles');
    check('UC allowance is not another entry expense',p.uc.entryLines.some(l=>l.key==='mileage_allowance'),false);
    check('UC deductions have separate named fields',p.uc.entryLines.filter(l=>l.kind==='deduction').map(l=>l.key),['tax_paid','ni_paid','pension_paid']);
    check('P&L matches only cost of stock sold',p.pnl.cogs,100);
    check('Conventional gross profit precedes selling costs',p.pnl.grossProfit,200);
    check('Management net remains unchanged',p.pnl.netProfit,141);
    pnlArithmetic('Standard P&L',p.pnl);
    check('Both bridges reconcile',Object.values(p.reconciliation).map(b=>b.difference),[0,0]);
    check('Review shows readable stock name',p.uc.reviewItems.some(r=>r.itemName==='Synthetic unsold camera'),true);
    check('Unconfirmed dates are disclosed',p.uc.notes.some(n=>n.includes('Assessment dates have not been confirmed')),true);
    check('Pack generation does not mutate business records',JSON.stringify([DB,_accounts]),before);
    check('Nested report snapshot is frozen',Object.isFrozen(p)&&Object.isFrozen(p.uc.entryLines)&&Object.isFrozen(p.sheets[0].rows),true);
    check('Legacy engine total remains authoritative',p.uc.totalExpenses,_buildPeriodReport('uc',p.from,p.to).totalExpenses);
    const paid=pack('2026-05-01','2026-05-31',{taxPaid:20,niPaid:5,pensionPaid:10,assessmentConfirmed:true});
    check('Paid deductions do not change business profit',paid.uc.profit,201.6);
    check('Paid deductions change UC working earnings',paid.uc.reportableEarnings,166.6);
    check('Paid deductions bridge reconciles',paid.reconciliation.uc.difference,0);
    check('Confirmed assessment state retained',paid.uc.assessmentConfirmed,true);
    check('Monthly HMRC sheet is labelled working figures',p.hmrc.scopeLabel.includes('working figures'),true);
    check('Current reference form year is explicit',p.hmrc.notes.some(n=>n.includes('2025/26')),true);
    for(const form of ['short','full']){
      const entries=p.hmrc.filingLines[form];
      check(form+' form has one entry per box',new Set(entries.map(l=>l.box)).size,entries.length);
      check(form+' form expenses conserve source total',entries.filter(l=>l.kind==='expense').reduce((sum,l)=>sum+l.value,0),p.hmrc.totalExpenses);
      check(form+' form income boxes remain separate',entries.filter(l=>l.kind==='income').map(l=>l.value),[300,20]);
    }
    check('Short form combines advertising and other in one box',p.hmrc.filingLines.short.find(l=>l.box==='19').value,19);
    check('Annual HMRC range is recognised',pack('2026-04-06','2027-04-05').hmrc.isTaxYear,true);
    const annual=pack('2026-04-06','2027-04-05');
    check('Annual pack remains available',annual.valid,true);
    check('Annual UC cannot aggregate assessment periods',annual.uc.valid,false);
    check('Annual UC sheet explains unavailability',annual.sheets[0].rows.some(r=>r[0]==='NOT AVAILABLE'),true);
    check('Reversed dates block the entire pack',pack('2026-06-01','2026-05-31').valid,false);

    // Verified fee credits must reverse the same category as their charge.
    const refund={id:'partial',saleNo:1,type:'partial_seller',loggedAt:'2026-05-22',refundAmount:20,returnPostage:2};
    reset([item({salePrice:100,costPrice:0,shippingCost:0,packagingCost:0,salePlatform:'ebay_biz',promoPercent:5,returnHistory:[refund],refreshHistory:[{type:'verified_sale_fees',orderId:'synthetic-order',saleNo:1,platform:'ebay_biz',price:100,postage:0,promoPercent:5,platformFee:10,promoFee:5,refunds:[{returnId:'partial',refundAmount:20,platformCredit:2,promoCredit:1}]}]})]);
    p=pack();
    check('Verified promotion credit reverses marketing',amount(p.uc,'marketing'),4);
    check('Verified platform credit reverses financial costs',amount(p.uc,'financial'),8);
    check('HMRC bundled marketplace charges use other selling costs',amount(p.hmrc,'marketplace'),8);
    check('HMRC does not infer a bank charge within marketplace fees',amount(p.hmrc,'financial'),0);
    check('HMRC full other-expense box groups marketplace and refund',p.hmrc.filingLines.full.find(l=>l.box==='30').value,28);
    check('HMRC short other-expense box also groups promotion',p.hmrc.filingLines.short.find(l=>l.box==='19').value,32);
    check('Bundled fee classification judgement is disclosed',p.hmrc.notes.some(n=>n.includes('Classification judgement: bundled marketplace')),true);
    check('UC does not claim a verified financial category',p.uc.notes.some(n=>n.includes('breakdown of financial costs')),false);
    check('Return postage belongs in office',amount(p.uc,'office'),2);
    check('Customer refund stays separate from supplier income',p.uc.incomeLines.some(l=>l.key==='supplier_refunds'),false);
    check('Customer refunds retained as cash expense',amount(p.uc,'other'),20);
    check('Credit and refund categories reconcile',p.valid,true);
    check('P&L uses net revenue after customer refunds',p.pnl.revenue,80);
    check('P&L result is preserved with refund categories',p.pnl.netProfit,_buildPnLSummary('2026-05-01','2026-05-31','').netProfit);
    pnlArithmetic('Partial return P&L',p.pnl);
    DB.expenses.push({id:'bank',date:'2026-05-21',category:'Platform & payment fees',description:'Separate card-processing charge',amount:3});
    const bankPack=pack(),legacyRows=_buildSA103Rows(_buildPnLSummary('2026-05-01','2026-05-31','Monthly management source'));
    check('Separately recorded financial charges remain F26',bankPack.hmrc.filingLines.full.find(l=>l.box==='26').value,3);
    check('Manual finance is not absorbed by marketplace selling fees',amount(bankPack.hmrc,'marketplace'),8);
    check('Legacy SA103 uses shared grouped marketplace box',legacyRows.find(r=>r[0]==='30')[2],28);
    check('Legacy SA103 uses shared promotion box',legacyRows.find(r=>r[0]==='24')[2],4);
    check('Legacy SA103 preserves separate financial box',legacyRows.find(r=>r[0]==='26')[2],3);
    check('Legacy SA103 retains signed unrounded book amounts',legacyRows.find(r=>r[1]==='TOTAL ALLOWABLE EXPENSES')[2],bankPack.hmrc.totalExpenses);
    check('Legacy SA103 does not invent final taxable profit box',legacyRows.some(r=>r[0]==='76 / S31'),false);
    check('Legacy SA103 omits premature whole-pound entry column',legacyRows[4].length,3);
    DB['MAY-26'][0].returnHistory[0].loggedAt='2026-06-02';p=pack('2026-06-01','2026-06-30');
    check('Signed promotion refund remains negative marketing cost',amount(p.uc,'marketing'),-1);
    check('Signed platform refund remains negative financial cost',amount(p.uc,'financial'),-2);
    check('Signed marketplace credit reverses the HMRC selling category',amount(p.hmrc,'marketplace'),-2);
    check('Fee-only credit period reconciles',p.valid,true);
    pnlArithmetic('Later refund P&L',p.pnl);
    reset([item({isReturned:true,returnHistory:[{id:'full',saleNo:1,type:'full_seller',loggedAt:'2026-06-02',refundAmount:300,returnPostage:2,_dateSoldAtReturn:'2026-05-20',_salePriceAtReturn:300,_postageAtReturn:0,_platformAtReturn:'fb'}]})]);
    p=pack('2026-06-01','2026-06-30');
    check('Returned inventory credits COGS on its return',p.pnl.cogs,-100);
    check('Full-refund month reconciles',p.valid,true);
    pnlArithmetic('Full return P&L',p.pnl);

    // Inject only the read-only public adjustment event source; the accounting
    // engines still resolve the credit and all displayed subtotals themselves.
    reset([item()]);const adjustmentSource=window.__rtPartnerAdjustmentsProfitEvents;
    try{
      window.__rtPartnerAdjustmentsProfitEvents=()=>[{id:'synthetic-credit',date:'2026-05-21',itemId:'sale',amount:7}];
      p=pack();check('Noncash account credit reduces partner cost',amount(p.pnl,'partner_costs'),7);
      check('Noncash credit does not become a cash receipt',p.uc.income,300);
      check('Account credit bridge reconciles',p.valid,true);pnlArithmetic('Account credit P&L',p.pnl);
    }finally{window.__rtPartnerAdjustmentsProfitEvents=adjustmentSource;}

    reset([item({state:'listed',dateSold:null,salePrice:0,costPrice:0,dateListed:'2026-05-01',listingFee:.36,defaultPlatform:'ebay_biz'})]);p=pack();
    check('Unsold listing fee belongs in HMRC other selling costs',amount(p.hmrc,'marketplace'),.36);
    check('UC listing fee amount remains unchanged',amount(p.uc,'financial'),.36);
    check('Annual expense helper retains listing fee amount',_hmrcReportingExpenses(_buildTaxCashSummary('2026-04-06','2027-04-05','')).total,.36);

    reset();DB.expenses=[{id:'fuel',date:'2026-05-20',category:'Motor, van & travel',amount:30},{id:'interest',date:'2026-05-21',category:'Loan interest',amount:60}];DB.trips=[{id:'m',date:'2026-05-20',mileage:10,expenses:[]}];DB._motorMethod='actual';
    p=pack();
    check('UC does not claim actual vehicle cost with mileage',amount(p.uc,'travel'),0);
    check('UC loan interest category has period cap',amount(p.uc,'interest'),41);
    check('UC interest and motor bridge reconciles',p.reconciliation.uc.difference,0);
    check('HMRC actual motor costs remain once',amount(p.hmrc,'travel'),30);
    check('HMRC actual mode excludes mileage',p.hmrc.mileageCost,0);
    check('HMRC actual mode category and totals reconcile',p.valid,true);
    check('Short form loss is a positive entry',p.hmrc.filingLines.short.find(l=>l.key==='loss').value,90);
    check('Full form unused profit box is zero',p.hmrc.filingLines.full.find(l=>l.key==='profit').value,0);
    DB._motorMethod='mileage';DB.expenses.push({id:'rail',date:'2026-05-21',category:'Public transport & parking',amount:5},{id:'bank',date:'2026-05-21',category:'Platform & payment fees',amount:2});p=pack();
    check('One short-form financial box combines interest and charges',p.hmrc.filingLines.short.filter(l=>l.box==='17').length,1);
    check('Combined financial box conserves both categories',p.hmrc.filingLines.short.find(l=>l.box==='17').value,62);
    check('One short-form travel box combines travel and mileage',p.hmrc.filingLines.short.filter(l=>l.box==='12').length,1);
    check('Combined travel box includes fares and mileage once',p.hmrc.filingLines.short.find(l=>l.box==='12').value,10.5);
    fixture();
    const monthlyLegacy=_buildSA103Rows(_buildPnLSummary('2026-05-01','2026-05-31','May'));
    check('Monthly legacy HMRC rows use cash timing rather than management COGS',monthlyLegacy.find(r=>r[1]==='TOTAL ALLOWABLE EXPENSES')[2],120.4);
    return checks;
  });
  assert.deepEqual(checks.filter(c=>!c.ok),[],'Report-pack financial regressions');
  return checks.length;
}

async function chooseReportFormat(page,label,context,consoleErrors){
  console.log('EXPORT',context,label);
  const dialog=page.locator('#tax-export-dialog');
  try{
    await dialog.waitFor({state:'visible'});
    const [download]=await Promise.all([page.waitForEvent('download'),dialog.getByRole('button',{name:new RegExp('^'+label)}).click()]);
    // close() removes the open state before its queued close event removes the
    // node. The next programmatic legacy opener must await the real cleanup.
    await dialog.waitFor({state:'detached'});
    return download;
  }catch(error){throw new Error(context+' '+label+' download failed: '+error.message+'; browser console: '+JSON.stringify(consoleErrors));}
}

async function bytes(download,page){
  const failure=await download.failure();
  if(!failure)return fs.readFileSync(await download.path());
  assert.equal(process.env.RETRADE_CAPTURE_BLOBS,'1','Browser download failed: '+failure);
  return Buffer.from(await page.evaluate(async()=>Array.from(new Uint8Array(await window.__packBlob.arrayBuffer()))));
}
// Re-open the downloaded bytes. SheetJS on its own discards in-memory cell colours.
function workbook(buffer){
  const book=XLSX.read(buffer,{type:'buffer',cellNF:true,cellStyles:true});
  assert.equal(book.Props.Author,'RETRADE');
  assert(book.Styles.Fonts.some(font=>font.name==='Inter'&&font.color?.rgb==='F2B33D'));
  for(const name of book.SheetNames){
    const headerOnly=['Items','Notes'].includes(name);
    assert.equal(book.Sheets[name].A1.s?.fgColor?.rgb,headerOnly?'F2B33D':'0C1220',name+' first row');
  }
  return book;
}
function rows(book,name){return XLSX.utils.sheet_to_json(book.Sheets[name],{header:1});}
function reportValue(book,name,label){return rows(book,name).find(r=>r[0]===label)?.[1];}
function assertSheets(book){for(const name of ['Universal Credit','HMRC','Profit and Loss','Checks'])assert(book.SheetNames.includes(name),'Missing '+name+' worksheet');}

async function main(){
  const useWebkit=process.argv.includes('--webkit');
  const browser=await (useWebkit?webkit:chromium).launch({headless:true,...(!useWebkit&&process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),...(!useWebkit?{args:['--no-sandbox','--disable-dev-shm-usage']}:{})});
  try{
    const {page,context,errors}=await open(browser,{signedIn:true,mobile:true,timezoneId:'Europe/London'});await settled(page);await page.evaluate(()=>window.__rtEnsureView('tax'));
    const exportConsoleErrors=[];page.on('console',message=>{if(message.type()==='error')exportConsoleErrors.push(message.text());});
    console.log('PASS report-pack calculations',await financialCases(page));
    assert.equal(await page.evaluate(async()=>{try{await exportPeriodReport('csv',_buildReportPack('2026-06-01','2026-05-31'));return false;}catch(_){return true;}}),true,'Invalid pack cannot reach an export');
    await page.evaluate(()=>{window.dispatchEvent(new Event('retrade:data-ready'));goToTab('tax');renderTax();setTaxWorkspaceView('reports');setTaxReportSelection('month','2026-05');});
    if(process.env.RETRADE_CAPTURE_BLOBS==='1')await page.evaluate(()=>{const create=URL.createObjectURL.bind(URL);URL.createObjectURL=function(blob){window.__packBlob=blob;return create(blob);};});
    const sourceBefore=await page.evaluate(()=>JSON.stringify([DB,_accounts]));
    const button=page.getByRole('button',{name:'Download report pack',exact:true});
    assert(await button.isEnabled(),'Draft pack can be downloaded before UC dates are confirmed');
    assert.equal(await page.locator('#tax-assessment-confirmed').isChecked(),false);
    for(const [label,extension] of [['PDF','pdf'],['CSV','csv'],['Excel','xlsx']]){
      await button.click();
      const download=await chooseReportFormat(page,label,(useWebkit?'WebKit':'Chromium')+' pack',exportConsoleErrors),buffer=await bytes(download,page);
      assert(download.suggestedFilename().includes('Report_Pack_2026-05-01_to_2026-05-31'));assert(download.suggestedFilename().endsWith('.'+extension));
      if(extension==='xlsx'){
        const book=workbook(buffer);assertSheets(book);
        const header=rows(book,'Universal Credit').findIndex(row=>row[0]==='Category');
        assert.equal(book.Sheets['Universal Credit']['A'+(header+1)].s.fgColor.rgb,'F2B33D');
        assert.equal(reportValue(book,'Universal Credit','Income less expenses and paid deductions'),201.6);
        assert.equal(reportValue(book,'HMRC','Business profit / (loss)'),199.6);
        assert.equal(reportValue(book,'Profit and Loss','Net profit before tax'),141);
        const index=rows(book,'Universal Credit').findIndex(r=>r[0]==='Business miles'),cell=book.Sheets['Universal Credit']['B'+(index+1)];
        assert.equal(cell.t,'n');assert.equal(cell.v,20);assert.equal(cell.z,'0.##','Miles must not be currency-formatted');
        assert(rows(book,'Universal Credit').some(r=>String(r[0]).includes('Assessment dates have not been confirmed')));
      }else if(extension==='csv'){
        const text=buffer.toString('utf8');for(const title of ['UNIVERSAL CREDIT','HMRC','GENERAL PROFIT AND LOSS','REPORT CHECKS'])assert(text.includes(title));
        for(const result of ['201.6','199.6','141'])assert(text.includes(result));
      }else{
        assert.equal(buffer.subarray(0,5).toString(),'%PDF-');
        const text=buffer.toString('latin1');for(const title of ['UNIVERSAL CREDIT','HMRC WORKING FIGURES','GENERAL PROFIT AND LOSS','CHECKS AND RECONCILIATION'])assert(text.includes(title),'PDF has '+title);
        for(const result of ['201.60','199.60','141.00'])assert(text.includes(result));
        assert([...text.matchAll(/\/Type \/Page\b/g)].length>=4,'Every report starts on a separate page');
        assert(text.includes('Assessment dates have not been confirmed'));
      }
      if(process.env.RETRADE_CAPTURE){fs.mkdirSync(process.env.RETRADE_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.RETRADE_CAPTURE,'report-pack.'+extension),buffer);}
    }
    assert.equal(await page.evaluate(()=>JSON.stringify([DB,_accounts])),sourceBefore,'Reports and downloads are read only');
    await button.click();await page.evaluate(()=>{window._taxReportPack={...window._taxReportPack,from:'2099-01-01',to:'2099-01-31',rows:[['Changed',999999]]};});
    let pending;const snapshot=await chooseReportFormat(page,'CSV','Pack snapshot',exportConsoleErrors);assert(snapshot.suggestedFilename().includes('2026-05-01'));assert(!(await bytes(snapshot,page)).toString('utf8').includes('999999'),'Chooser retains captured source');

    // Existing financial workbook entrypoints keep their detail sheets and add
    // the same named pack sheets; stock-only exports are outside this feature.
    for(const entry of ['monthly','annual','range']){
      pending=page.waitForEvent('download');
      await page.evaluate(kind=>{if(kind==='monthly')downloadMonthlyExcel('MAY-26');else if(kind==='annual')downloadAnnualExcel(2026);else downloadRangeExcel('2026-05-01','2026-06-30');},entry);
      const book=workbook(await bytes(await pending,page));assertSheets(book);
      const summary=rows(book,'P&L Summary');
      const format=label=>book.Sheets['P&L Summary']['B'+(summary.findIndex(row=>row[0]?.trim()===label)+1)].z;
      assert(format('Returns & refunds').includes('£'),'Refund amounts retain pence');
      assert.equal(format('Returns'),'0','The count stays an integer');
      assert.equal(format('Net margin %'),'0.0"%"');
      assert(book.SheetNames.includes(entry==='annual'?'Sales Detail':'Sales'),'Legacy sales detail remains');
      if(entry==='monthly')assert.equal(reportValue(book,'Universal Credit','Income less expenses and paid deductions'),201.6);
      else assert(rows(book,'Universal Credit').some(r=>r[0]==='NOT AVAILABLE'),'Long range does not aggregate UC');
      if(entry==='annual'){
        assert.equal(reportValue(book,'HMRC','Period start'),'2026-04-06');assert.equal(reportValue(book,'HMRC','Period end (inclusive)'),'2027-04-05');
        assert(book.SheetNames.includes('Apr-Mar Sales Rollup'));assert(rows(book,'Apr-Mar Sales Rollup')[0][0].includes('2026-04-01 to 2027-03-31'),'Calendar-month rollup describes its own dates');
      }
    }
    // Keep the importable Items schema on the very first row.
    for(const entry of ['stock','items','template']){
      pending=page.waitForEvent('download');
      await page.evaluate(kind=>{
        if(kind==='stock')downloadStockExcel();
        else if(kind==='items')exportItemsAsExcel();
        else downloadExcelTemplate();
      },entry);
      const book=workbook(await bytes(await pending,page));
      if(entry==='stock'){
        assert.equal(book.Sheets.Stock.A4.s.fgColor.rgb,'F2B33D');
        assert.equal(book.Sheets.Stock.D5.t,'n');
      }else{
        assert.deepEqual(rows(book,'Items')[0],await page.evaluate(()=>_retradeExcelColumns()));
        assert.equal(book.Sheets.Items.G2.t,'n');
      }
    }
    await page.evaluate(()=>{setTaxReportSelection('mode','custom');setTaxReportSelection('from','2026-05-01');setTaxReportSelection('to','2026-06-30');});
    assert(await button.isEnabled(),'Long ranges can still export HMRC and P&L');
    assert(await page.locator('#tax-report-panel-pnl').isVisible(),'Long ranges keep Profit & Loss selected');
    await page.locator('#tax-report-tab-uc').click();
    assert(await page.getByRole('heading',{name:'Choose one UC assessment period',exact:true}).isVisible());
    await page.evaluate(()=>setTaxReportSelection('from','2026-07-01'));
    assert(await button.isDisabled(),'Reversed dates block report pack');
    assert.equal(await page.evaluate(()=>JSON.stringify([DB,_accounts])),sourceBefore,'Date changes preserve business data');
    assert.deepEqual(errors,[]);await context.close();
    console.log('PASS report-pack real PDF/CSV/Excel downloads, legacy workbooks, snapshot and date guards',useWebkit?'WebKit':'Chromium');
  }finally{await browser.close();}
}
module.exports={financialCases};
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1;});
