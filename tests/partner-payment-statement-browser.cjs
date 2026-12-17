// The hosted app opens under /dashboard/. Exercise actual statement buttons,
// lazy imports and downloads with isolated data and local report libraries.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {webkit,chromium}=require('playwright');
const {open,settled}=require('./startup-browser.cjs');
const {assets}=require('../scripts/assets.cjs');

(async()=>{
  const safari=process.argv.includes('--webkit');
  const browser=await (safari?webkit:chromium).launch({headless:true,...(!safari&&process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})});
  try{
    const {page,context,errors,missingAssets}=await open(browser,{signedIn:true,mobile:true,partnerData:true,timezoneId:'Europe/London'});
    await settled(page);
    page.setDefaultTimeout(8000);
    const loaded=[];
    page.on('request',r=>loaded.push(new URL(r.url()).pathname));
    // A failed second module must be retryable without reloading the workspace.
    await page.route('**/src/features/partners/statements-accounting-v3.js?*',r=>r.abort(),{times:1});
    const baseline=await page.evaluate(()=>{
      history.replaceState(null,'','/dashboard/');
      const now=new Date(),date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/London'}).format(now);
      const items=[13.35,20,25.45,7.50,14.70].map((amount,i)=>({id:'i'+i,itemId:'i'+i,kind:'supplier',name:'Test gadget '+i,amount}));
      const tx={id:'pay-a',paid:true,note:'internal-only',partnerAmount:81,grossPartnerAmount:81,accountAdjustmentAmount:0,kind:'supplier',date,items};
      // Use fully initialised accounts so deferred bootstrap cannot add terms during export.
      _accounts=[{id:'test-account',name:'Example supplier',accountType:'supplier',arrangementModel:'fixed_cost',paymentTiming:'on_sale',paymentTerms:'on_sale',settlements:[
        tx,{...tx,id:'unpaid',paid:false,partnerAmount:811},{...tx,id:'other-date',date:'2021-02-03',partnerAmount:812},
        {...tx,id:'future',date:'2099-01-01',partnerAmount:813}
      ]},{id:'unrelated',name:'Other supplier',accountType:'supplier',arrangementModel:'fixed_cost',paymentTiming:'upfront',paymentTerms:'upfront',settlements:[{...tx,id:'excluded',partnerAmount:899}]}];
      DB={'JAN-21':items.map(a=>({id:a.id,item:'Changed name '+a.id,state:'sourced',accountId:'test-account',accountType:'supplier',costPrice:a.amount,dateSourced:'2021-01-01',accountSettled:true,parts:[],returnHistory:[]})),trips:[],expenses:[]};
      window.statementSaves=0;saveDB=()=>window.statementSaves++;
      openAccountPage('test-account');
      return {date,data:JSON.stringify([_accounts,DB])};
    });
    const download=async selector=>{
      const [d]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);
      assert.equal(await d.failure(),null);
      return {name:d.suggestedFilename(),data:fs.readFileSync(await d.path())};
    };
    const button=page.locator('.rt-partner-statement-btn');
    await button.click();
    await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('Could not open the statement'));
    assert.equal(await button.isEnabled(),true);
    assert.equal(await page.locator('#ps-export-pdf').count(),0);
    await page.locator('.rt-partner-statement-btn').click();
    await page.waitForSelector('#ps-paid-date');
    assert.equal(await page.locator('#ps-paid-date').inputValue(),baseline.date);
    assert.equal(await page.locator('#ps-mode-paid').getAttribute('aria-pressed'),'true');
    assert.match(await page.locator('#ps-preview').innerText(),/£81\.00 paid · 1 payment/);
    assert.equal(await page.evaluate(()=>['statements','statements-accounting-v3','account-adjustment-statements'].every(key=>[...document.scripts].some(s=>s.src.includes('/src/features/partners/'+key+'.js?')))),true);
    assert.equal(await page.locator('#toast.on.err').count(),0,'A successful retry clears the old error');
    if(process.env.RETRADE_CAPTURE){
      fs.mkdirSync(process.env.RETRADE_CAPTURE,{recursive:true});
      await page.locator('#ps-exports').scrollIntoViewIfNeeded();
      await page.screenshot({path:process.env.RETRADE_CAPTURE+'/paid.png'});
    }
    assert.equal(loaded.filter(p=>p.endsWith('/statements.js')).length,1);
    assert.equal(loaded.filter(p=>p.endsWith('/statements-accounting-v3.js')).length,2);
    const pdf=await download('#ps-export-pdf');
    assert(loaded.includes('/'+assets.reportLibraries.pdf));
    assert(pdf.name.endsWith('Payments_'+baseline.date+'.pdf'),pdf.name);
    const pdfText=pdf.data.toString('latin1');
    assert.match(pdfText,/PAYMENT STATEMENT/);
    assert.match(pdfText,/Total paid/);
    assert.match(pdfText,/£81\.00/);
    assert.equal((pdfText.match(/Test gadget/g)||[]).length,5);
    assert.doesNotMatch(pdfText,/Changed name|internal-only|RETRADE earned|Revenue|Margin before|other-date|future|unpaid|excluded/);
    assert.equal(await page.evaluate(()=>JSON.stringify([_accounts,DB])),baseline.data);
    await page.evaluate(()=>{
      const list=_accounts[0].settlements,tx=list[0];
      list.push({...tx},{...tx,id:'pay-b',partnerAmount:12.67,grossPartnerAmount:18.92,accountAdjustmentAmount:6.25,items:[{name:'Extra allocation',amount:18.92}]});
    });
    await page.locator('#ps-paid-date').fill('2021-02-01');
    assert(await page.locator('#ps-export-pdf').isDisabled());
    await page.locator('#ps-paid-date').fill(baseline.date);
    assert.match(await page.locator('#ps-preview').innerText(),/£93\.67 paid · 2 payments/);
    const csv=(await download('#ps-export-csv')).data.toString('utf8');
    assert.match(csv,/Total paid \(£\),93\.67/);
    assert.match(csv,/Credit applied \(£\),6\.25/);
    assert.equal((csv.match(/Test gadget/g)||[]).length,5);
    assert.equal((csv.match(/Extra allocation/g)||[]).length,1);
    assert.doesNotMatch(csv,/other-date|unpaid|future|excluded|internal-only|RETRADE earned|Revenue/);
    const excel=await download('#ps-export-excel');
    const workbook=await page.evaluate(bytes=>{
      const wb=XLSX.read(new Uint8Array(bytes),{type:'array',cellNF:true,cellStyles:true});
      if(wb.Sheets.Statement.A1.s.fgColor.rgb!=='0C1220'||wb.Sheets.Transactions.A1.s.fgColor.rgb!=='F2B33D')throw Error('Missing workbook colours');
      if(!wb.Sheets.Statement.B7.z.includes('£')||wb.Sheets.Statement.B4.z.includes('£'))throw Error('Expected currency and payment count formats');
      return wb.SheetNames.map(n=>[n,XLSX.utils.sheet_to_json(wb.Sheets[n],{header:1})]);
    },Array.from(excel.data));
    assert(loaded.includes('/'+assets.reportLibraries.excel));
    assert.deepEqual(workbook.map(([name])=>name),['Statement','Included Items','Transactions']);
    assert.equal(workbook[1][1].length,7);
    assert.deepEqual(workbook[2][1].slice(1).map(row=>row[4]),[81,12.67]);
    assert.equal(workbook[0][1].at(-1)[1],93.67);
    await page.evaluate(()=>_accounts[0].settlements.splice(4));
    await page.locator('#ps-mode-month').click();
    await page.locator('#ps-month').fill('2021-06');
    const monthly=(await download('#ps-export-csv')).data.toString('utf8');
    assert.match(monthly,/June 2021/);assert.match(monthly,/Revenue/);
    const monthPdf=await download('#ps-export-pdf');
    assert.match(monthPdf.data.toString('latin1'),/PARTNER STATEMENT/);
    assert.match(monthPdf.data.toString('latin1'),/June 2021/);
    await page.locator('#ps-mode-year').click();
    await page.locator('#ps-year').selectOption('2021');
    const yearly=await download('#ps-export-excel');
    const tabs=await page.evaluate(bytes=>XLSX.read(new Uint8Array(bytes),{type:'array'}).SheetNames,Array.from(yearly.data));
    assert.deepEqual(tabs,['Statement','Sold Items','Transactions']);
    await page.locator('#ps-mode-custom').click();
    await page.locator('#ps-from').fill('2099-01-02');
    assert(await page.locator('#ps-export-pdf').isDisabled());
    await page.locator('#ps-from').fill(baseline.date);await page.locator('#ps-to').fill(baseline.date);
    const custom=(await download('#ps-export-csv')).data.toString('utf8');
    assert.match(custom,/Paid in this period,81/);
    await page.evaluate(()=>_openSettlementDetail('test-account','pay-a'));
    const slip=(await download('#settlement-pdf')).data.toString('latin1');
    assert.match(slip,/SETTLEMENT SLIP/);assert.equal((slip.match(/Test gadget/g)||[]).length,5);
    assert.match(slip,/£81\.00/);
    await page.evaluate(()=>_openSettlementDetail('test-account','unpaid'));
    assert.equal(await page.locator('#settlement-pdf').count(),0);
    assert.equal(await page.evaluate(()=>window.statementSaves),0);
    assert.equal(await page.evaluate(()=>JSON.stringify([_accounts,DB])),baseline.data);
    assert.deepEqual(errors,[]);assert.deepEqual(missingAssets,[]);
    await context.close();
    console.log('PASS partner statement at /dashboard/, paid date, five allocations, credits, filtered payments, PDF, CSV, Excel, individual slip and unchanged data');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
