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
   const menu=page.getByRole('menu',{name:'Reporting period'});
   const options=menu.getByRole('menuitemradio');
   await periodButton.press('ArrowDown');
   assert(await menu.isVisible());
   assert.equal(await menu.locator(':focus').getAttribute('aria-checked'),'true');
   await page.keyboard.press('Home');
   assert.equal(await menu.locator(':focus').getAttribute('value'),'7d');
   await page.keyboard.press('ArrowDown');
   assert.equal(await menu.locator(':focus').getAttribute('value'),'14d');
   await page.keyboard.press('Escape');
   assert(await menu.isHidden()&&await periodButton.evaluate(el=>el===document.activeElement));
   const choosePeriod=async key=>{
    await periodButton.click();
    assert.equal(await periodButton.getAttribute('aria-expanded'),'true');
    assert.deepEqual(await options.evaluateAll(els=>els.slice(0,3).map(e=>e.value)),['7d','14d','30d']);
    assert.equal(await menu.locator('[aria-checked=true]').getAttribute('value'),await periodButton.getAttribute('value'));
    await menu.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
    const anchor=await periodButton.boundingBox(),box=await menu.boundingBox();
    assert(Math.abs(box.y-anchor.y-anchor.height-4)<2&&Math.abs(box.x+box.width-anchor.x-anchor.width)<2&&
      box.x>=9&&box.x+box.width<=width-9,'The period menu opens from the button at '+width+'px');
    await menu.locator('.rd-period-option[value="'+key+'"]').click();
    assert(await menu.isHidden());
    assert.equal(await periodButton.getAttribute('aria-expanded'),'false');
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
       chart.querySelectorAll('.rd-hit').length===count&&chart.querySelector('.rc-dates text')!==null;
    },{period,count});
    return plot.evaluate(el=>{
     const groups=Array.from(el.querySelectorAll('.rd-hit'));
     const box=e=>e.getBoundingClientRect();
     const bands=groups.map(box);
     const readSeries=key=>{
      const amounts=groups.map(()=>0);
      const elements=Array.from(el.querySelectorAll('.rc-bars [data-series='+key+']'));
      for(const bar of elements)amounts[Number(bar.dataset.index)]=Number(bar.dataset.value);
      return {amounts,elements};
     };
     const income=readSeries('r'),profit=readSeries('p');
     const ticks=Array.from(el.querySelectorAll('.rc-dates text'));
     const labels=ticks.map(box);
     const separate=(rects,gap)=>rects.every((r,i)=>!i||r.left>=rects[i-1].right+gap);
     const revenueBars=income.elements.map(box);
     const paired=profit.elements.every(p=>{
      const r=income.elements.find(b=>b.dataset.index===p.dataset.index);
      const slot=bands[Number(p.dataset.index)];
      return r&&box(r).width>0&&box(p).width>0&&slot.left<=box(r).left&&
        box(r).left<box(p).left&&box(p).right<box(r).right&&box(r).right<=slot.right&&
        Math.abs(box(r).left+box(r).right-box(p).left-box(p).right)<1;
     });
     const zero=box(el.querySelector('.rd-zero')).top;
     const losses=profit.elements.filter(p=>p.classList.contains('rc-negative'));
     return {
      lossDays:losses.filter(p=>box(p).height>0&&Math.abs(box(p).top-zero)<1).map(p=>Number(p.dataset.index)),
      days:groups.map(e=>e.getAttribute('aria-label').split(',')[0]),
      rev:income.amounts,profit:profit.amounts,gross:calcSummaryGrossStats().revenue,
      // The final tap target also covers the 4px gutter to the right of the plot.
      slots:bands.map((b,i)=>b.width-(i===bands.length-1?4:0)),paired,barCount:revenueBars.length,
      barsFit:separate(revenueBars,1)&&revenueBars.every(b=>b.width<=46.1),
      ticks:ticks.map(e=>e.textContent),
      datesFit:separate(labels,3)&&labels.every(b=>b.left>=0&&b.right<=innerWidth+.5),
      overflow:document.documentElement.scrollWidth>innerWidth+1,
      forecast:el.querySelectorAll('.rc-projection').length
     };
    });
   };
   assert.equal(await page.getByRole('button',{name:'Nested bars',exact:true}).getAttribute('aria-pressed'),'true');
   const rates=page.locator('#p-summary .rd-rates-toggle');
   const margin=page.locator('#p-summary [data-metric=margin]');
   const refund=page.locator('#slide-panel.on .home-panel-total');
   assert.equal(await rates.getAttribute('aria-haspopup'),'dialog');
   assert(await page.locator('.rd-kpi[data-metric="profit"]').isVisible()&&await refund.isHidden());
   assert((await rates.boundingBox()).height>=44);
   const state=await readPeriod('14d',14);
   await rates.press('Enter');
   assert(await refund.isVisible());
   assert.equal(await page.locator('#panel-title').textContent(),'Refund rate');
   assert(await refund.evaluate(button=>button.scrollWidth<=button.clientWidth+1));
   await page.keyboard.press('Escape');
   assert(await refund.isHidden());
   await margin.click();
   assert.equal(await page.locator('#panel-title').textContent(),'Gross margin');
   assert.match(await page.locator('#panel-content').innerText(),/Gross profit divided by gross revenue/);
   await page.keyboard.press('Escape');
   await page.locator('#slide-panel.on').waitFor({state:'hidden'});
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
   assert(state.barsFit&&state.paired,'Each date has nested revenue and profit bars');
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
   // Switch out of a real forecast and examine both the graphic and the
   // accessible tooltip. The actual last point should take the full width.
   const home=page.locator('#p-summary');
   await home.locator('[data-chart="line"]').click();
   for(const key of ['current_fy','7d','30d','60d','90d','14d']){
    await choosePeriod(key);
    const view=home.locator('.rd-plot[data-period="'+key+'"]');
    const end=view.locator('.rd-hit').last();
    await end.focus();
    const hasForecast=key==='current_fy';
    assert.equal(await view.locator('.rd-forecast-line').count()>0,hasForecast,key+' dashed extension');
    assert.equal(/forecast|end of today/i.test(await view.locator('.rd-tooltip').innerText()),hasForecast,key+' readout');
    assert.equal(/forecast|end of today/i.test(await end.getAttribute('aria-label')),hasForecast,key+' accessible name');
    assert.equal(await end.getAttribute('aria-description'),null);
    if(!hasForecast)assert(await view.locator('.rc-traces circle[data-series=r]').evaluate(dot=>{
      const distance=dot.ownerSVGElement.viewBox.baseVal.width-dot.cx.baseVal.value;
      return distance>=0&&distance<=12.1;
    }),'The final actual uses the space reserved for a forecast');
   }
   await home.locator('[data-chart="bars"]').click();
   // Exercise the actual accounting model, including a returned sale and
   // another sale in the same category outside the selected fortnight.
   await page.evaluate(()=>{
    const sale=(id,category,price,day='2026-10-10')=>({...DB['OCT-26'][0],id,item:id,category,
     dateSourced:day,dateListed:day,dateSold:day,salePrice:price,costPrice:0});
    const returned=sale('Current strap','Straps',3);
    returned.isReturned=true;
    returned.returnHistory=[{type:'full_seller',saleNo:1,loggedAt:'2026-10-12T12:00:00Z',
     refundAmount:3,_dateSoldAtReturn:'2026-10-10',_salePriceAtReturn:3,_postageAtReturn:0,_platformAtReturn:'fb'}];
    DB={...DB,'OCT-26':[sale('Camera','Cameras',90),sale('Lens','Lenses',6),returned,
     sale('Case','Cases',1),sale('Older strap','Straps',99,'2026-10-01')]};
    renderSummary();
   });
   const ring=await page.locator('.rd-donut').boundingBox();
   const legend=await page.locator('.rd-category-list').boundingBox();
   const centre=b=>width<=860?b.y+b.height/2:b.x+b.width/2;
   assert(Math.abs(centre(ring)-centre(legend))<2,'Category ring and legend align at '+width+'px');
   await rates.click();
   assert.equal(await refund.locator('b').textContent(),'3.0%','Refunds use pounds paid divided by gross revenue');
   const panel=page.locator('#panel-content');
   assert.match(await panel.textContent(),/£3[.]00.*£100[.]00.*1 of 4/s,'Affected sale count is separate');
   await page.getByRole('button',{name:'Close panel'}).click();
   await page.locator('.rd-category-list button').filter({hasText:'Other'}).click();
   await panel.locator('[data-category="Straps"]').click();
   assert.equal(await page.locator('#panel-title').textContent(),'Straps');
   assert.equal(await panel.locator('.home-entry').count(),1,'Grouped categories stay in this period');
   assert.match(await panel.locator('.home-entry').textContent(),/Current strap.*Returned.*£3[.]00/);
   await page.locator('#panel-back-btn').click();
   await panel.locator('[data-category="Cases"]').click();
   assert.equal(await page.locator('#panel-title').textContent(),'Cases');
   await page.getByRole('button',{name:'Close panel'}).click();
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
    DB['APR-26']=[{...DB['OCT-26'][0],id:'spring-sale',salePrice:20,dateSourced:date,dateListed:date,dateSold:date}];
   });
   const spring=await readPeriod('7d',7);
   assert.deepEqual(spring.days,['26 Mar','27 Mar','28 Mar','29 Mar','30 Mar','31 Mar','1 Apr']);
   assert.deepEqual(spring.rev,[0,0,0,0,0,0,20]);
   assert.deepEqual(errors,[]);await context.close();console.log('PASS rolling dashboard '+width+'px');
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
