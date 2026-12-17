/* Fourteen-day dashboard: real period selection, daily totals, sparse/negative
   data, adjoining comparison windows and responsive hit/label geometry.
   Uses the isolated startup harness; no business services are contacted. */
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {open,settled}=require('./startup-browser.cjs');
const engine=process.argv.includes('--webkit')?webkit:chromium;
(async()=>{
 const browser=await engine.launch({headless:true,...(engine===chromium?{args:['--no-sandbox'],...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})}:{})});
 try{
  for(const width of [320,390,768,1440]){
   const {page,context,errors}=await open(browser,{signedIn:true,mobile:width<560,timezoneId:'Europe/London'});
   await settled(page);await page.setViewportSize({width,height:1000});await page.waitForTimeout(250);
   await page.clock.setFixedTime(new Date('2026-10-16T12:00:00Z'));
   const expected=await page.evaluate(()=>{
    _accounts=[];DB={'OCT-26':[],trips:[],expenses:[]};
    for(let i=-1;i<=14;i++){
     if(i===4)continue; // one real zero-sales day must retain its slot
     const day=new Date(Date.UTC(2026,9,3+i)).toISOString().slice(0,10),price=20+Math.max(0,i),cost=i===7?70:10;
     DB['OCT-26'].push({id:'fortnight-'+i,item:'Synthetic daily sale '+i,state:'sold',category:'Other',dateSourced:day,dateListed:day,dateSold:day,salePrice:price,costPrice:cost,postage:0,shippingCost:0,packagingCost:0,promoPercent:0,listingFee:0,salePlatform:'fb',defaultPlatform:'fb',returnHistory:[],parts:[]});
    }
    renderSummary();
    return Array.from({length:14},(_,i)=>i===4?0:20+i);
   });
   const periodButton=page.getByRole('button',{name:/^Reporting period,/});
   const choosePeriod=async key=>{
    await periodButton.click();
    const options=page.getByRole('dialog',{name:'Reporting period'}).locator('.rd-period-option');
    assert.deepEqual(await options.evaluateAll(els=>els.slice(0,3).map(e=>e.value)),['7d','14d','30d']);
    const anchor=await periodButton.boundingBox(),menu=await page.locator('.rd-period-sheet').boundingBox();
    assert(Math.abs(menu.y-anchor.y-anchor.height-6)<2 && menu.x>=10 && menu.x+menu.width<=width-9,
      'The period menu opens just below its button and fits the viewport');
    await page.locator('.rd-period-option[value="'+key+'"]').click();
   };
   const plot=page.locator('#p-summary .rd-plot.rd-columns');
   const days=plot.locator('.rd-hit');
   const tip=plot.locator('.rd-tooltip');
   const readPeriod=async (period,count)=>{
    await choosePeriod(period);
    await page.waitForFunction(({period,count})=>{
     const root=document.getElementById('p-summary');
     const chart=root.querySelector('.rd-columns');
     return !root.hasAttribute('data-rt-period-pending')&&chart?.dataset.period===period&&
       chart.querySelectorAll('.rd-hit').length===count&&chart.querySelector('.rd-dates span')!==null;
    },{period,count});
    return plot.evaluate(el=>{
     const groups=Array.from(el.querySelectorAll('.rd-hit'));
     const box=e=>e.getBoundingClientRect();
     const bands=groups.map(box);
     const readSeries=key=>{
      const amounts=groups.map(()=>0);
      const elements=Array.from(el.querySelectorAll('.rd-bar.'+key));
      for(const bar of elements)amounts[Number(bar.dataset.index)]=Number(bar.dataset.value);
      return {amounts,elements};
     };
     const income=readSeries('rd-income'),profit=readSeries('rd-profit');
     const ticks=Array.from(el.querySelectorAll('.rd-dates span'));
     const labels=ticks.map(box);
     const separate=(rects,gap)=>rects.every((r,i)=>!i||r.left>=rects[i-1].right+gap);
     const revenueBars=income.elements.map(box);
     const paired=profit.elements.every(p=>{
      const r=income.elements.find(b=>b.dataset.index===p.dataset.index);
      const slot=bands[Number(p.dataset.index)];
      return r&&box(r).width>0&&box(p).width>0&&slot.left<=box(r).left&&
        box(r).right<box(p).left&&box(p).right<=slot.right;
     });
     const zero=box(el.querySelector('.rd-zero')).top;
     const losses=profit.elements.filter(p=>p.classList.contains('rd-negative'));
     return {
      lossDays:losses.filter(p=>box(p).height>0&&Math.abs(box(p).top-zero)<1).map(p=>Number(p.dataset.index)),
      days:groups.map(e=>e.getAttribute('aria-label').split(',')[0]),
      rev:income.amounts,profit:profit.amounts,gross:calcSummaryGrossStats().revenue,
      slots:bands.map(b=>b.width),paired,barCount:revenueBars.length,
      barsFit:separate(revenueBars,1)&&revenueBars.every(b=>b.width<=38.1),
      ticks:ticks.map(e=>e.textContent),
      datesFit:separate(labels,3)&&labels.every(b=>b.left>=0&&b.right<=innerWidth+.5),
      overflow:document.documentElement.scrollWidth>innerWidth+1,
      forecast:el.querySelectorAll('.rd-projection').length
     };
    });
   };
   assert.equal(await page.getByRole('button',{name:'Bar chart',exact:true}).getAttribute('aria-pressed'),'true');
   const state=await readPeriod('14d',14);
   const summary=await page.evaluate(()=>({
    range:getSummaryDateRange(),previous:_prevPeriodRange(_prevPeriodKey('14d')),
    comparison:calcSummaryDeltas().label,period:SUMMARY_PERIOD
   }));
   assert.deepEqual(summary.range,{from:'2026-10-03',to:'2026-10-16'});
   assert.deepEqual(summary.previous,{from:'2026-09-19',to:'2026-10-02'});
   assert.equal(summary.comparison,'vs prev 14 days');assert.equal(summary.period,'14d');
   assert.deepEqual(state.days,expected.map((_,i)=>(i+3)+' Oct'));
   assert.deepEqual(state.rev,expected,'The boundary days count once. Earlier and future sales stay outside the chart');
   assert.deepEqual(state.profit,expected.map((v,i)=>v?v-(i===7?70:10):0));
   assert.equal(state.gross,expected.reduce((s,v)=>s+v,0),'Chart and revenue KPI reconcile');
   assert.deepEqual(state.lossDays,[7],'A loss starts at zero and extends below it');
   assert.equal(state.barCount,13);
   assert(state.barsFit&&state.paired,'Each date has side-by-side revenue and profit bars');
   assert(state.slots.every(v=>Math.abs(v-state.slots[0])<.2),'Every day has equal space');
   assert(state.ticks.length>=2&&state.ticks.length<=14);
   assert.equal(state.ticks[0],state.days[0]);assert.equal(state.ticks.at(-1),state.days.at(-1));
   assert(state.datesFit&&!state.overflow,'Dates fit without overlapping at '+width+'px');
   assert.equal(state.forecast,0);
   await plot.scrollIntoViewIfNeeded();
   await days.nth(4).hover();
   assert(await tip.isVisible(),'Zero-day readout is visible');
   assert.equal(await tip.locator('strong').textContent(),state.days[4],'Zero day remains readable');
   await days.last().hover();
   assert.equal(await tip.locator('strong').textContent(),state.days[13]);
   await page.evaluate(()=>{showRangeSnapshot=(...args)=>{window.__selectedDailyRange=args;};});
   await days.first().click();
   assert.deepEqual((await page.evaluate(()=>window.__selectedDailyRange)).slice(1),['2026-10-03','2026-10-03']);
   await days.last().click();
   assert.deepEqual((await page.evaluate(()=>window.__selectedDailyRange)).slice(1),['2026-10-16','2026-10-16']);
   assert.equal(await plot.locator('.rd-hit[tabindex="0"]').count(),1);
   await days.last().focus();await page.keyboard.press('ArrowLeft');
   assert.equal(await plot.locator('.rd-hit:focus').getAttribute('data-index'),'12');
   assert.equal(await tip.locator('strong').textContent(),'15 Oct');
   await page.keyboard.press('Enter');
   assert.deepEqual((await page.evaluate(()=>window.__selectedDailyRange)).slice(1),['2026-10-15','2026-10-15']);
   await days.nth(4).focus();await page.keyboard.press('Space');
   assert.equal(await days.nth(4).getAttribute('aria-disabled'),'true');
   assert.equal(await page.evaluate(()=>window.__selectedDailyRange[1]),'2026-10-15');
   await page.keyboard.press('Home');assert.equal(await tip.locator('strong').textContent(),'3 Oct');
   await page.keyboard.press('End');assert.equal(await tip.locator('strong').textContent(),'16 Oct');
   await page.keyboard.press('Escape');assert(!(await tip.isVisible()));
   for(const [period,amounts,first] of [['7d',expected.slice(-7),'10 Oct'],['30d',[...Array(15).fill(0),20,...expected],'17 Sep'],['14d',expected,'3 Oct']]){
    const chart=await readPeriod(period,amounts.length);
    assert.deepEqual(chart.rev,amounts,'Daily totals for '+period);
    assert.equal(chart.gross,amounts.reduce((sum,v)=>sum+v,0));
    assert.equal(chart.days[0],first);assert.equal(chart.days.at(-1),'16 Oct');
    const short=period==='7d'&&chart.ticks[0]==='Sat';
    assert.equal(chart.ticks[0],short?'Sat':first);
    assert.equal(chart.ticks.at(-1),short?'Fri':'16 Oct');
    assert(chart.datesFit&&chart.barsFit&&chart.paired&&!chart.overflow,period+' bars and UK dates should fit at '+width+'px '+JSON.stringify(chart));
   }
   // Calendar boundaries, leap day and the UK clock change must retain 14 dates.
   for(const [today,from,priorTo] of [['2026-03-05','2026-02-20','2026-02-19'],['2024-03-05','2024-02-21','2024-02-20'],['2026-10-27','2026-10-14','2026-10-13']]){
    await page.clock.setFixedTime(new Date(today+'T12:00:00Z'));
    assert.deepEqual(await page.evaluate(()=>[_periodDateRange('14d').from,_periodDateRange('14d').to,_prevPeriodRange('_prev14d').to]),[from,today,priorTo]);
   }
   // Render the chart itself across the spring time change. Checking only
   // the range does not catch a repeated day inside the date iteration.
   await page.clock.setFixedTime(new Date('2026-04-01T12:00:00Z'));
   await page.evaluate(()=>{
    const date='2026-04-01';
    DB['APR-26']=[{...DB['OCT-26'][0],id:'spring-sale',dateSourced:date,dateListed:date,dateSold:date}];
   });
   const spring=await readPeriod('7d',7);
   assert.deepEqual(spring.days,['26 Mar','27 Mar','28 Mar','29 Mar','30 Mar','31 Mar','1 Apr']);
   assert.deepEqual(spring.rev,[0,0,0,0,0,0,20]);
   assert.deepEqual(errors,[]);await context.close();console.log('PASS rolling dashboard '+width+'px');
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
