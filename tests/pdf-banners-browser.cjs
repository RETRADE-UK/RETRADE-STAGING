/* Audit every current PDF exporter with real jsPDF and isolated synthetic data. */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require('playwright');
const {open,settled}=require('./startup-browser.cjs');
(async()=>{
 const safari=process.argv.includes('--webkit');
 const browser=await (safari?webkit:chromium).launch({headless:true,...(!safari&&process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})});
 try{
  // Keep the period reports in a fresh browser context. Chromium can throttle
  // the eleventh consecutive automatic download from a single page in CI.
  const audit=[...await auditGroup('documents'),...await auditGroup('periods')];
  assert.equal(audit.length,11);
  checkBanners(audit);
  console.log('PASS RETRADE PDF formats with identical shield and wordmark on every page:',audit.map(p=>({name:p.name,pages:p.pages})));
 }finally{await browser.close();}

 async function auditGroup(group){
  const {page,context,errors}=await open(browser,{signedIn:true});await settled(page);await page.evaluate(()=>window.__rtEnsureView('tax'));
  await page.evaluate(()=>loadReportLibrary('pdf'));
  // The Statement action loads these in this order before exposing its PDF button.
  for(const file of ['statements.js','statements-accounting-v3.js','account-adjustment-statements.js'])await page.addScriptTag({url:'http://retrade.test/src/features/partners/'+file});
  await page.evaluate(()=>{
   goToTab('tax');renderTax();
   const Original=window.jspdf.jsPDF;window.__pdfAudit=[];
   window.jspdf.jsPDF=function(...args){
    const doc=new Original(...args),images=[],text=[],addImage=doc.addImage,write=doc.text,save=doc.save;
    doc.addImage=function(image,type,x,y,w,h,...rest){images.push({page:doc.getCurrentPageInfo().pageNumber,x,y,w,h});return addImage.call(this,image,type,x,y,w,h,...rest);};
    doc.text=function(value,x,y,...rest){if(y<38)text.push({page:doc.getCurrentPageInfo().pageNumber,value,x,y,size:doc.getFontSize()});return write.call(this,value,x,y,...rest);};
    doc.save=function(name){window.__pdfAudit.push({name,pages:doc.getNumberOfPages(),images,text});return save.call(this,name);};return doc;
   };
   const month=currentMonthKey();window.__pdfMonth=month;
   DB[month].push({id:'pdf-audit-sale',item:'Sample camera',salePrice:120,dateSold:'2026-09-01',soldOnPlatform:'ebay_biz',postage:5,returnHistory:[{type:'refund',date:'2026-09-02',amount:20}]});
   const items=Array.from({length:35},(_,i)=>({item:'Sample item '+(i+1),amount:10}));
   _accounts.push({id:'pdf-audit-account',name:'Sample partner',settlements:[{id:'pdf-audit-payment',date:'2021-09-03',partnerAmount:350,paid:true,items}]});
   _bundleItems=()=>items;_bundleMemberCycle=()=>({price:10,postage:0,date:'2026-09-01',bundleRef:'PDF-AUDIT',platform:'ebay_biz'});
   window.__rtPartnerStatementActiveAccountId='pdf-audit-account';
   window.__rtPartnerAdjustmentsEnsureLoaded=async()=>{};
   window.__rtBuildPartnerStatementV3Adjusted=()=>({account:{name:'Sample partner'},period:{label:'September 2026',slug:'2026-09'},totals:{revenue:700,preDistribution:500,grossPartnerEarned:350,partnerAdjustment:0,partnerEarned:350,retradeEarned:150,reconciliationDifference:0},paidInPeriod:350,due:0,sales:items.map(i=>({...i,date:'2026-09-01',saleNo:1,partnerAmount:10,retrade:5})),payments:[],adjustments:[],accountAdjustments:[]});
  });
  const alignment=await page.evaluate(async()=>{
   const image=new Image();image.src=await RETRADE_DOCUMENTS.logoDataUrl();await image.decode();
   const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
   const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
   function bounds(left,right){
    let top=canvas.height,last=-1,gold=0,white=0;
    for(let y=0;y<canvas.height;y++)for(let x=left;x<right;x++){
     const i=(y*canvas.width+x)*4;
     if(pixels[i+3]<245)continue;
     top=Math.min(top,y);last=Math.max(last,y);
     if(pixels[i]===242&&pixels[i+1]===179&&pixels[i+2]===61)gold++;
     if(pixels[i]===255&&pixels[i+1]===255&&pixels[i+2]===255)white++;
    }
    return {centre:(top+last)/2,height:last-top+1,gold,white};
   }
   return {shield:bounds(0,270),text:bounds(270,canvas.width),colors:RETRADE_DOCUMENTS.colors};
  });
  assert.deepEqual(alignment.colors.navy,[12,18,32]);assert.deepEqual(alignment.colors.gold,[242,179,61]);
  for(const part of [alignment.shield,alignment.text]){
   assert(part.gold>1000&&part.white>1000,'Both the shield and the wordmark use RETRADE gold and white');
   assert(Math.abs(part.centre-140)<5,'Entire artwork vertically centred '+JSON.stringify(part));
  }
  assert(alignment.shield.height>263&&alignment.shield.height<=270,'Complete original shield visible');
  assert(alignment.text.height>100&&alignment.text.height<145,'Single-line wordmark visible');
  const exports=group==='documents' ? [['tax',()=>generateRetradeTaxSummary(_taxExportData)],['receipt',()=>generateRetradeSalesReceipt(__pdfMonth,'pdf-audit-sale')],['order',()=>generateRetradeOrderSummary('pdf-audit-order')],['credit',()=>generateRetradeCreditNote(__pdfMonth,'pdf-audit-sale')],['annual',()=>generateRetradeAnnualStatement(2026)],['settlement',()=>generateRetradeSettlementSlip('pdf-audit-account','pdf-audit-payment')],['partner',()=>_partnerStatementPdf()],
   ['paid',()=>{
     openPartnerStatement('pdf-audit-account');
     document.getElementById('ps-mode-paid').click();
     const date=document.getElementById('ps-paid-date');
     date.value='2021-09-03';date.dispatchEvent(new Event('input'));
     document.getElementById('ps-export-pdf').click();
   }]] : [
   ['pack',()=>generateRetradePeriodReport(_buildReportPack('2026-09-01','2026-09-30'))],
   ['uc',()=>generateRetradePeriodReport(_buildPeriodReport('uc','2026-09-01','2026-09-30'))],
   ['hmrc',()=>generateRetradePeriodReport(_buildPeriodReport('hmrc','2026-09-01','2026-09-30'))]];
  for(const [label,generate] of exports){
   console.log('Downloading PDF',label);
   const [download]=await Promise.all([page.waitForEvent('download'),page.evaluate(generate)]);
   assert.equal(await download.failure(),null,label+' PDF download completed');
   assert(download.suggestedFilename().endsWith('.pdf'));
   if(label==='paid'){
    const text=fs.readFileSync(await download.path()).toString('latin1');
    assert(text.includes('PAYMENT STATEMENT')&&text.includes('£350.00')&&text.includes('Sample item 35'),'Dated statement includes all allocated items');
    assert(!text.includes('RETRADE earned'),'Dated payment statements omit trading figures');
   }
   if(label==='annual'){
    const text=fs.readFileSync(await download.path()).toString('latin1');
    assert(text.includes('NET PROFIT BEFORE TAX')&&text.includes('Unsold items sourced in period'),'The complete annual summary is visible');
   }
   if(process.env.RETRADE_CAPTURE)await download.saveAs(path.join(process.env.RETRADE_CAPTURE,label+'.pdf'));
  }
  const audit=await page.evaluate(()=>window.__pdfAudit);assert.equal(audit.length,exports.length);
  const fallback=await page.evaluate(()=>{
   const doc=new window.jspdf.jsPDF();
   RETRADE_DOCUMENTS.brandBanner(doc,null);
   return doc.output().includes('(TRADE)');
  });
  assert(fallback,'A blocked canvas still produces a RETRADE wordmark');
  assert.deepEqual(errors,[]);
  await context.close();
  return audit;
 }

 function checkBanners(audit){
  let reference;
  for(const pdf of audit){
   assert.equal(pdf.images.length,pdf.pages,pdf.name+' has the approved logo on every page');
   for(let pageNo=1;pageNo<=pdf.pages;pageNo++){
    const logo=pdf.images.find(i=>i.page===pageNo),words=pdf.text.filter(t=>t.page===pageNo);
    assert(!words.some(t=>t.value==='RE'||t.value==="THE RESELLER'S BACK POCKET"),'Do not reconstruct or duplicate the supplied artwork');
    assert(words.some(t=>t.value==='retrade-uk.com'));
    assert(Math.abs(logo.w/logo.h-115/28)<.005,'Approved artwork keeps its aspect ratio');
    assert(Math.abs(logo.y+logo.h/2-24.5)<.01,'Complete logo centred within banner');
    const signature=JSON.stringify({logo:{...logo,page:0},words:words.map(t=>({...t,page:0}))});
    reference??=signature;assert.equal(signature,reference,'Identical banner on '+pdf.name+' page '+pageNo);
   }
  }
  assert(audit.filter(p=>p.pages>1).length>=3,'Audit includes continuation pages');
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
