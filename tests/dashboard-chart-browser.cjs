const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const engine=process.argv.includes('--webkit')?webkit:chromium;
const {open,settled}=require('./startup-browser.cjs');
(async()=>{
 const browser=await engine.launch({headless:true,...(engine===chromium?{args:['--no-sandbox'],...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})}:{})});
 try{
  for(const width of [320,390,498,768,944,1440,1920]){
   const mobile=width<560;
   const {page,context,errors}=await open(browser,{signedIn:true,mobile,timezoneId:'UTC'});await settled(page);
   await page.setViewportSize({width,height:mobile?844:1000});
   // Let the 150ms KPI breakpoint redraw finish before injecting chart fixtures.
   await page.waitForTimeout(250);
   const line=page.getByRole('button',{name:'Line chart',exact:true});
   const bars=page.getByRole('button',{name:'Nested bars',exact:true});
   const chart=page.locator('#p-summary .rd-chart');
   const summaries=()=>chart.locator('.rd-hit').evaluateAll(xs=>xs.map(x=>x.getAttribute('aria-label')));
   const totals=page.locator('#p-summary .rd-totals');
   const figures=()=>totals.locator('.rd-readout strong').allTextContents();
   assert.deepEqual(await totals.locator('.rd-readout > span').allTextContents(),['Gross revenue','Gross profit']);
   assert.deepEqual(await page.locator('#p-summary [data-chart]').evaluateAll(xs=>xs.map(x=>x.dataset.chart)),['bars','line']);
   const kpis=await figures(),labels=await summaries();
   assert(labels.length>0);
   assert.equal(await bars.getAttribute('aria-pressed'),'true');
   assert.equal(await line.getAttribute('aria-pressed'),'false');
   assert(await chart.locator('.rc-bars [data-series=r]').first().isVisible());
   assert(await chart.locator('.rc-bars [data-series=p]').first().isVisible());
   assert.equal(await chart.locator('.rc-line').count(),0);
   // Theme switches should update keys, plots and tooltips without a redraw.
   const palettes={
    light:['rgb(80, 92, 156)','rgb(0, 130, 97)','rgb(206, 63, 77)'],
    dark:['rgb(152, 167, 233)','rgb(71, 207, 163)','rgb(254, 128, 133)']
   };
   const colours=async()=>{
    for(const [theme,[revenue,profit]] of Object.entries(palettes)){
     const actual=await page.evaluate(theme=>{
      _applyResolvedTheme(theme);
      const hero=document.querySelector('#p-summary .rd-hero');
      const ink=selector=>getComputedStyle(hero.querySelector(selector)).color;
      return ['income','profit'].flatMap((k,i)=>{
       const series='[data-series='+(i?'p':'r')+']';
       return [ink('.rd-totals .rd-'+k),ink('.rc-line'+series+',.rc-bar'+series+':not(.rc-negative)')];
      });
     },theme);
     assert.deepEqual(actual,[revenue,revenue,profit,profit],theme+' legend and plot');
    }
   };
   await colours();
   await line.click();
   assert.equal(await line.getAttribute('aria-pressed'),'true');
   assert.equal(await bars.getAttribute('aria-pressed'),'false');
   assert.equal(await chart.locator('.rc-line').count(),2);
   await colours();
   assert.equal(await chart.locator('.rc-bar').count(),0);
   assert.deepEqual(await figures(),kpis);
   assert.deepEqual(await summaries(),labels,'Line view retains the same amounts and dates');
   await bars.click();
   assert.equal(await bars.getAttribute('aria-pressed'),'true');
   assert.equal(await chart.locator('.rc-line').count(),0);
   assert(await chart.locator('.rc-bars [data-series=r]').first().isVisible());
   assert.deepEqual(await figures(),kpis);
   assert.deepEqual(await summaries(),labels);
   await colours();

   // A longer figure and a taller neighbouring list cannot shift the plot.
   const positions=await page.evaluate(()=>{
    const home=window.renderRetradeHome, result=[];
    try{
     for(const count of [1,5]){
      const byCat=Array.from({length:count},(_,i)=>({cat:'Type '+i,sold:1,totalRev:100,totalProfit:40}));
      const revenue=count===1?1615.89:100000.99;
      window.renderRetradeHome=(el,m)=>home(el,{...m,stats:{...m.stats,byCat},grossStats:{...m.grossStats,revenue}});
      renderSummary();
      const rect=document.querySelector('#p-summary .rd-chart').getBoundingClientRect();
      result.push([rect.top,rect.height]);
     }
    }finally{window.renderRetradeHome=home;renderSummary();}
    return result;
   });
   assert(positions[0].every((v,i)=>Math.abs(v-positions[1][i])<1),'Stable chart bounds at '+width+'px '+JSON.stringify(positions));

   // The top four can include a genuine Other alongside the remaining categories.
   if([320,390,944,1440].includes(width)){
    const result=await page.evaluate(()=>{
     const draw=window.renderRetradeHome;
     const byCat=[36,20,10,9,4,3,2].map((v,i)=>({
      cat:i===3?'Other':'Category '+i,sold:v,totalRev:v,totalProfit:v/2
     }));
     window.renderRetradeHome=(el,m)=>draw(el,{...m,stats:{...m.stats,byCat}});
     try{renderSummary();}finally{window.renderRetradeHome=draw;}
     const cats=document.querySelector('.rd-cats');
     const labels=()=>Array.from(cats.querySelectorAll('[data-category] span'),el=>el.textContent);
     const rev=labels(),select=cats.querySelector('select');
     select.value='units';select.dispatchEvent(new Event('change'));
     const original=window.openPanel;
     let members;
     try{
      window.openPanel=(_,html)=>{
       const content=document.createElement('div');content.innerHTML=html;
       members=Array.from(content.querySelectorAll('.home-entry'),b=>[b.dataset.category,b.querySelector('small').textContent]);
      };
      cats.querySelector('[data-category="4"]').click();
     }finally{window.openPanel=original;}
     return [rev.slice(-2),labels().slice(-2),members];
    });
    assert.deepEqual(result,[['Other','3 more categories'],['Other','3 more categories'],[['Category 4','4.8%'],['Category 5','3.6%'],['Category 6','2.4%']]]);
    await page.selectOption('#p-summary .rd-cats select','revenue');
   }
   if(width===390||width===1440){
    const detail=await page.evaluate(()=>{
     const draw=window.renderRetradeHome;
     const byCat=[90,6,3,1].map((sold,i)=>({cat:'Group '+i,sold,totalRev:sold,totalProfit:sold/2}));
     let text='',money=100;
     try{
      window.renderRetradeHome=(el,m)=>draw(el,{...m,stats:{...m.stats,byCat,
       refundMoneyTotal:5,refundMoneyDenom:money,refundMoneyRate:5,refundDenom:2,refundedItemCount:1,refundItemRate:50}});

      renderSummary();
      const read=sel=>document.querySelector('#p-summary '+sel);
      const rate=()=>document.querySelector('#panel-content .home-panel-total b');
      read('.rd-rates-toggle').click();
      const value=rate().textContent;
      text=document.querySelector('#panel-content').textContent;
      closePanel();
      const category=read('.rd-category-list button:last-child span').textContent;
      const centre=sel=>{const b=read(sel).getBoundingClientRect();return b.top+b.height/2;};
      const aligned=Math.abs(centre('.rd-donut')-centre('.rd-category-list'))<2;
      const section=read('[data-extra="unit"]');
      const collapsed=!section.open;
      section.querySelector('summary').click();
      const expanded=section.open;
      money=0;renderSummary();
      read('.rd-rates-toggle').click();
      const empty=rate().textContent;
      closePanel();
      return {value,text,category,aligned,empty,collapsed,expanded};
     }finally{window.renderRetradeHome=draw;renderSummary();}
    });
    assert.equal(detail.value,'5.0%');assert.equal(detail.empty,'—');
    assert.match(detail.text,/1 of 2/);assert.match(detail.text,/£5.00/);assert.match(detail.text,/£100.00/);
    assert.equal(detail.category,'Other');
    assert(detail.collapsed&&detail.expanded);
    if(width===390)assert(detail.aligned,'Mobile legend and ring align vertically');
   }
   const fy=await chart.evaluate(host=>{
    const labels=['Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const values=labels.map((_,i)=>i+1), empty=labels.map(()=>0);
    const model={period:'current_fy',labels,revenue:values,profit:values,refunds:empty,returnCounts:empty,
     actions:labels.map(label=>({fn:'showMonthSnapshot',args:[label]}))};
    return ['bars','line'].map(mode=>{
     host.querySelector('.rd-plot')._stop();
     paintNestedRevenueChart(host,model,mode);
     const ticks=Array.from(host.querySelectorAll('.rc-dates text'));
     const boxes=ticks.map(el=>el.getBoundingClientRect());
     return {labels:ticks.map(el=>el.textContent),fits:boxes.every((b,i)=>!i||boxes[i-1].right+3<=b.left)};
    });
   });
   for(const view of fy){
    assert(view.fits,'Month labels have space at '+width);
    if(width>=498)assert.deepEqual(view.labels,['Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']);
   }

   // Include a loss, a refund alongside a sale and a day without activity.
   const layout=await chart.evaluate(host=>{
    host.querySelector('.rd-plot')._stop();
    const labels=['1 Mar','2 Mar','3 Mar','4 Mar'];
    const actions=labels.map((label,i)=>{
     const day='2026-03-0'+(i+1);
     return i===2?null:{fn:'showRangeSnapshot',args:[label,day,day]};
    });
    paintNestedRevenueChart(host,{labels,actions,period:'14d',range:{from:'2026-03-01',to:'2026-03-04'},
     revenue:[1000,80,0,20],profit:[-10,40,0,8],refunds:[0,20,0,0],returnCounts:[0,1,0,0]},'bars');
    const rect=el=>el.getBoundingClientRect();
    const boxes=selector=>[...host.querySelectorAll(selector)].map(rect);
    const columns=boxes('.rd-hit'),income=boxes('.rc-bars [data-series=r]'),profit=boxes('.rc-bars [data-series=p]'),refund=boxes('.rc-refunds circle[data-series=f]');
    const zero=rect(host.querySelector('.rd-zero')).top;
    const all=[...income,...profit,...refund];
    const center=r=>r.left+r.width/2;
    return {counts:[columns.length,income.length,profit.length,refund.length],
     separated:all.every(r=>r.width>0&&r.height>0)&&income.every((r,i)=>!i||r.left>income[i-1].right),
     nested:profit.every((p,i)=>income[i].left<p.left&&p.right<income[i].right&&Math.abs(center(p)-center(income[i]))<.5),
     scale:Math.abs(income[1].height-2*profit[1].height)<.5&&Math.abs(profit[1].bottom-zero)<.5,
     marker:Math.abs(center(refund[0])-center(income[1]))<.5&&Math.abs(zero-refund[0].top-refund[0].height/2-income[1].height/4)<.5,
     loss:Math.abs(profit[0].top-zero)<1&&profit[0].bottom>zero&&Math.abs(income[0].bottom-zero)<1&&
      Math.abs(profit[0].height-income[0].height/100)<.2&&columns[0].bottom-zero<34,
     blank:all.every(r=>r.right<=columns[2].left||r.left>=columns[2].right)};
   });
   assert.deepEqual(layout,{counts:[4,3,3,1],separated:true,nested:true,scale:true,marker:true,loss:true,blank:true});
   const targets=chart.locator('.rd-hit'),tip=chart.locator('.rd-tooltip');
   await targets.nth(1).hover();
   assert(await tip.isVisible());
   for(const [theme,palette] of Object.entries(palettes)){
    const actual=await chart.evaluate((host,theme)=>{
     _applyResolvedTheme(theme);
     const ink=el=>getComputedStyle(el).color;
     return [...Array.from(host.querySelectorAll('.rd-tooltip .rd-key'),ink),
       ink(host.querySelector('.rc-refunds circle[data-series=f]')),ink(host.querySelector('.rc-bar.rc-negative'))];
    },theme);
    assert.deepEqual(actual,[...palette,palette[2],palette[2]],theme+' refund and loss colours');
   }
   assert.deepEqual(await tip.locator('b').allTextContents(),['£80.00','£40.00','-£20.00']);
   assert(await tip.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1;}));
   await targets.first().focus();
   assert.deepEqual(await tip.locator('b').allTextContents(),['£1,000.00','-£10.00']);
   assert.equal(await tip.locator('.rd-key[data-series=p]').evaluate(el=>getComputedStyle(el).color),palettes.dark[2]);
   await page.keyboard.press('ArrowRight');
   assert.equal(await tip.locator('strong').textContent(),'2 Mar');
   await page.keyboard.press('Escape');
   assert(!(await tip.isVisible()));
   await page.evaluate(()=>{window.__originalRange=showRangeSnapshot;showRangeSnapshot=(...args)=>{window.__openedRange=args};});
   if(mobile)await targets.nth(1).tap();else await targets.nth(1).click();
   assert.deepEqual(await page.evaluate(()=>window.__openedRange.slice(1)),['2026-03-02','2026-03-02']);
   const projected=await chart.evaluate(host=>{
    const saved=window.retradeMonthForecast;
    const model={labels:['May','Jun'],actions:[null,{fn:'showMonthSnapshot',args:['Jun']}],period:'current_fy',
     partialLast:true,revenue:[150,200],profit:[50,-40],refunds:[0,0]};
    const result=[];
    try{
     window.retradeMonthForecast=()=>({rev:300,profit:-45});
     for(const view of ['bars','line']){
      host.querySelector('.rd-plot')._stop();
      paintNestedRevenueChart(host,model,view);
      const selector=view==='bars'?'.rc-projection':'.rc-now';
      result.push(...Array.from(host.querySelectorAll(selector),el=>getComputedStyle(el).color));
     }
     result.push(getComputedStyle(host.querySelector('linearGradient[id$="-signed-p"] stop:last-child')).stopColor);
     const tails=Array.from(host.querySelectorAll('.rd-forecast-line'));
     const last=host.querySelector('.rd-hit:last-of-type');
     last.focus();
     const tooltip=host.querySelector('.rd-tooltip').textContent;
     const label=last.getAttribute('aria-label');
     const original=window.showMonthSnapshot;
     let opened;
     try{
      window.showMonthSnapshot=month=>{opened=month};
      const box=host.querySelector('.rd-plot').getBoundingClientRect();
      document.elementFromPoint(box.right-2,box.top+box.height/2).click();
     }finally{window.showMonthSnapshot=original;}
     const right=host.querySelector('.rc-image').viewBox.baseVal.width-4;
     const dashed=tails.map(path=>path.getAttribute('stroke-dasharray')==='5 5'&&path.getBBox().width>0&&
       Math.abs(path.getPointAtLength(path.getTotalLength()).x-right)<.1);
     host.querySelector('.rd-plot')._stop();
     paintNestedRevenueChart(host,{...model,partialLast:false},'line');
     return {result,dashed,label,tooltip,opened,stale:host.querySelectorAll('.rd-forecast-line,[aria-label*="Month forecast"]').length};
    }finally{window.retradeMonthForecast=saved;}
   });
   const [income,,loss]=palettes.dark;
   assert.deepEqual(projected.dashed,[true,true],'Dashed revenue and profit reach month end');
   assert.match(projected.label,/Month forecast, gross revenue £300.00, gross profit -£45.00/);
   assert.match(projected.tooltip,/Month forecastGross revenue£300.00Gross profit-£45.00/);
   assert.equal(projected.opened,'Jun','Forecast taps open the actual month');
   assert.equal(projected.stale,0,'No forecast after a completed period redraw');
   assert.deepEqual(projected.result,[income,loss,income,loss,loss],'Forecast, line endpoint and below-zero stroke');
   console.log('PASS default nested bars, line switch, signed values, refund and drill-down '+width+'px');

   // The public sandbox still uses the original SVG renderer. Exercise that
   // branch independently so forecast and scale regressions remain covered.
   await page.evaluate(()=>{
    showRangeSnapshot=window.__originalRange;
    document.querySelector('#p-summary .rd-plot')._stop();
    delete document.documentElement.dataset.home;
    renderSummary();
   });
   await page.waitForFunction(()=>Array.from(document.querySelectorAll('#p-summary svg')).some(s=>s.getClientRects().length&&s.__rtPolishedSnapshot));
   for(const [peak,ceiling] of [[70,75],[1950,2100],[2000,2100],[2000.01,2200],[1900,2000],[95,100],[1050,1150],[1000100,1050200]]){
    const actual=await page.evaluate(({peak})=>{
     const svg=Array.from(document.querySelectorAll('#p-summary svg')).find(s=>s.getClientRects().length&&s.__rtPolishedSnapshot);
     const options=Object.assign({},svg.__rtPolishedSnapshot.opts,{partialLast:false,drawKey:'axis-regression-'+peak,tertiaryData:[0,0,0,0],tertiaryCounts:[0,0,0,0]});
     _renderChartInto(svg,['1/1','1/2','1/3','1/4'],[5,20,peak,15],[1,5,10,3],[],options);
     const axis=svg.querySelector('.rt-polished-axis');
     const ys=Array.from(axis.querySelectorAll('line'),el=>Number(el.getAttribute('y1')));
     const bars=Array.from(svg.querySelectorAll('.rt-chart-primary-bar:not(.rt-chart-profit-bar)'));
     const heights=bars.map(el=>Number(el.getAttribute('height')));
     const top=svg.id.endsWith('-mobile')?14:16,bottom=Math.max(...ys);
     const regular=ys.slice(1).every((v,i)=>i===0||Math.abs((ys[i]-v)-(ys[i-1]-ys[i]))<.2);
     const labelsFit=Array.from(axis.querySelectorAll('text')).every(el=>el.getBBox().x>=1);
     const hitStart=Number(svg.querySelector('.rt-chart-col rect').getAttribute('x'));
     const gridStart=Number(axis.querySelector('line').getAttribute('x1'));
     return {regular,maximum:Number(svg.dataset.scaleMax),labelsFit,hitStart,gridStart,labels:Array.from(axis.querySelectorAll('text'),el=>el.textContent),height:Math.max(...heights),plotHeight:bottom-top,barCount:bars.length,gap:Math.min(...bars.map(el=>Number(el.getAttribute('y'))))-top};
    },{peak});
    assert.equal(actual.maximum,ceiling,'Correct independent padded domain');
    assert(actual.regular,'Uniform grid spacing all the way to the final tick');
    if(peak===70)assert.deepEqual(actual.labels,['£0','£25','£50','£75'],'Screenshot axis is clean and uniform');
    assert.equal(actual.barCount,4);
    assert(actual.labelsFit,'Money labels fit inside the SVG at '+width+'px');
    assert(Math.abs(actual.hitStart-actual.gridStart)<.1,'Hit columns stay aligned with the adjusted gutter');
    assert(Math.abs(actual.height/actual.plotHeight-peak/ceiling)<.002,'Bars use the same scale as the axis');
    assert(actual.gap/actual.plotHeight>=.047,'Visible breathing room above the tallest bar');
    assert(actual.gap/actual.plotHeight<=.092,'No excessive empty space from coarse rounding');
   }
   for(const profit of [-10,-250,10]){
    const chart=await page.evaluate(profit=>{
     const svg=Array.from(document.querySelectorAll('#p-summary svg')).find(s=>s.getClientRects().length&&s.__rtPolishedSnapshot);
     const opts={...svg.__rtPolishedSnapshot.opts,partialLast:false,drawKey:'loss-'+profit,tertiaryData:[0,0],tertiaryCounts:[0,0]};
     _renderChartInto(svg,['1/1','1/2'],[1000,50],[profit,4],[],opts);
     const axisLabels=Array.from(svg.querySelectorAll('.rt-polished-axis text'));
     const zeroLabel=axisLabels.find(el=>el.textContent==='£0');
     const zero=Number(zeroLabel.previousElementSibling.getAttribute('y1'));
     const boxes=axisLabels.map(el=>el.getBBox()).sort((a,b)=>a.y-b.y);
     const mobileHost=svg.id.endsWith('-mobile');
     const top=mobileHost?14:16,bottom=svg.viewBox.baseVal.height-(mobileHost?32:40);
     const bar=svg.querySelector('.rt-chart-profit-bar');
     return {min:Number(svg.dataset.scaleMin),max:Number(svg.dataset.scaleMax),zero,top,bottom,
      barY:Number(bar.getAttribute('y')),barHeight:Number(bar.getAttribute('height')),
      labelsFit:boxes.every((box,i)=>box.x>=0&&(!i||box.y>=boxes[i-1].y+boxes[i-1].height))};
    },profit);
    const plotHeight=chart.bottom-chart.top,pixelsPerPound=plotHeight/(chart.max-chart.min);
    assert.equal(chart.max,1100,'The same £1,000 sale keeps the same upper limit');
    assert(chart.labelsFit,'Axis labels fit without overlap at '+width+'px');
    assert(Math.abs(chart.bottom-chart.zero+chart.min*pixelsPerPound)<.2,'Zero aligns to the independent bounds');
    if(profit<0){
     assert(chart.min<=profit&&chart.min>=profit*1.10-.01,'Only the size of the loss determines the lower bound');
     assert(Math.abs(chart.barY-chart.zero)<.2,'Loss bar starts at zero');
     assert(Math.abs(chart.barHeight-Math.abs(profit)*pixelsPerPound)<=1.5,'Loss bar uses the common money scale down to the minimum visible mark');
    }else assert.equal(chart.min,0,'Switching to a period with gains clears the loss range');
   }
   const sparse=await page.evaluate(()=>{
    const svg=Array.from(document.querySelectorAll('#p-summary svg')).find(s=>s.getClientRects().length&&s.__rtPolishedSnapshot);
    const options=Object.assign({},svg.__rtPolishedSnapshot.opts,{partialLast:true,drawKey:'current_fy',tertiaryData:[0,0,0,0],tertiaryCounts:[0,0,0,0]});
    SUMMARY_PERIOD='current_fy';
    _renderChartInto(svg,['Apr','May','Jun','Jul'],[0,80,0,45],[0,0,0,15],[],options);
    const index=el=>Number(el.style.getPropertyValue('--bar-i'));
    const top=svg.id.endsWith('-mobile')?14:16;
    const shells=Array.from(svg.querySelectorAll('.rt-chart-forecast-shell'));
    return {forecastIndices:shells.map(index),actualIndices:Array.from(svg.querySelectorAll('.rt-chart-actual-overlay'),index),withinScale:shells.every(el=>Number(el.getAttribute('y'))>top)};
   });
   assert.deepEqual(sparse.forecastIndices,[3,3],'Empty earlier buckets must not hide the current-month forecast');
   assert.deepEqual(sparse.actualIndices,[3,3],'Keep actual overlays on the same final bucket');
   assert(sparse.withinScale,'Visible forecasts also have headroom');
   await page.clock.setFixedTime(new Date('2026-10-14T12:00:00Z'));
   const svgId=await page.evaluate(()=>{
    const svg=Array.from(document.querySelectorAll('#p-summary svg')).find(s=>s.getClientRects().length&&s.__rtPolishedSnapshot);
    const opts=Object.assign({},svg.__rtPolishedSnapshot.opts,{drawKey:'current_fy',tertiaryData:[0,0,0,20],tertiaryCounts:[0,0,0,1]});
    const savedEvents=getSaleEventsInRange,savedBreakdown=_saleBreakdown;
    try{
     // £100 revenue / £20 profit per day: 17.5 remaining days = £1,750 / £350.
     getSaleEventsInRange=()=>Array.from({length:14},(_,i)=>({saleDate:new Date(Date.UTC(2026,9,13-i)).toISOString().slice(0,10)}));
     _saleBreakdown=()=>({salePrice:100,postage:0,netProfit:20});
     SUMMARY_PERIOD='current_fy';
     _renderChartInto(svg,['Jul','Aug','Sep','Oct'],[1900,2200,3600,2611],[300,600,800,397],[],opts);
    }finally{getSaleEventsInRange=savedEvents;_saleBreakdown=savedBreakdown;}
    return svg.id;
   });
   const svg=page.locator('#'+svgId),column=svg.locator('.rt-chart-col').last();
   await svg.scrollIntoViewIfNeeded();
   await column.hover();
   // Tooltip is parent-owned and can precede the SVG after a resize.
   const values=(id=svgId)=>page.evaluate(id=>{
    const svg=document.getElementById(id),tip=svg.parentElement.querySelector('.rt-chart-scrub-tip');
    const r=svg.getBoundingClientRect(),t=tip.getBoundingClientRect();
    const fc=tip.querySelector('.tip-forecast');
    const textBoxes=Array.from(tip.querySelectorAll('strong')).map(el=>el.getBoundingClientRect());
    const clipping=[];for(let el=tip.parentElement;el;el=el.parentElement){
     const cs=getComputedStyle(el);if(/hidden|clip|auto|scroll/.test(cs.overflowX+' '+cs.overflowY)){
      const b=el.getBoundingClientRect();if(t.left<b.left-1||t.right>b.right+1||t.top<b.top-1||t.bottom>b.bottom+1)clipping.push(el.className);
     }
    }
    return {visible:getComputedStyle(tip).display!=='none',text:tip.textContent,actual:Array.from(tip.children).filter(el=>el.classList.contains('tip-row')).map(el=>el.querySelector('strong').textContent),forecast:fc?Array.from(fc.querySelectorAll('strong'),el=>el.textContent):[],bounds:{plot:{x:r.x,y:r.y,w:r.width,h:r.height},tip:{x:t.x,y:t.y,w:t.width,h:t.height}},contained:t.left>=r.left&&t.right<=r.right&&t.top>=r.top&&t.bottom<=r.bottom,clipping,textFits:textBoxes.every(b=>b.left>=t.left&&b.right<=t.right),oldLabels:svg.querySelectorAll('.rt-dashboard-hover-forecast,.rt-chart-forecast-label,.rt-chart-col title,.rt-sales-hover-forecast,.rt-sales-forecast-label,.rt-sales-range-label,.rt-sales-forecast-layer title').length};
   },id);
   let readout=await values();
   assert(readout.visible,'One readout is visible at '+width);
   assert.deepEqual(readout.actual,['£2,611','£397','−£20']);
   assert.deepEqual(readout.forecast,['£4,361','£747']);
   assert(readout.text.includes('Actual so far')&&readout.text.includes('Forecast · month end'));
   assert(readout.contained,'Readout fits inside plot at '+width+': '+JSON.stringify(readout));
   assert(readout.textFits,'Complete amounts fit at '+width);
   assert.deepEqual(readout.clipping,[],'No clipping ancestor at '+width);
   assert.equal(readout.oldLabels,0,'No competing SVG/native forecast tooltip');
   if(process.env.CHART_CAPTURE_DIR){
    require('node:fs').mkdirSync(process.env.CHART_CAPTURE_DIR,{recursive:true});
    await page.screenshot({path:process.env.CHART_CAPTURE_DIR+'/forecast-'+width+'.png'});
   }
   await svg.locator('.rt-chart-col').nth(1).hover();
   assert.deepEqual((await values()).forecast,[],'Historical months have no forecast');
   if(mobile){
    const box=await column.boundingBox();
    await column.dispatchEvent('pointerdown',{pointerType:'touch',pointerId:7,clientX:box.x+box.width/2,clientY:box.y+box.height/2,buttons:1});
    assert.deepEqual((await values()).forecast,['£4,361','£747'],'Touch immediately includes forecast');
    await page.clock.setFixedTime(new Date('2026-10-14T12:00:00.300Z'));
    await column.dispatchEvent('pointerup',{pointerType:'touch',pointerId:7,clientX:box.x+box.width/2,clientY:box.y+box.height/2,buttons:0});
    assert(await svg.evaluate(el=>el.__wasScrub()),'Holding must not open the month');
   }
   await page.evaluate(id=>{
    const svg=document.getElementById(id);SUMMARY_PERIOD='30d';
    _renderChartInto(svg,['1','2','3'],[10,20,30],[2,4,6],[],Object.assign({},svg.__rtPolishedSnapshot.opts,{drawKey:'30d',partialLast:false}));
   },svgId);
   await svg.locator('.rt-chart-col').last().hover();
   assert.deepEqual((await values()).forecast,[],'Period changes cannot retain a stale forecast');
   // Yearly Sales uses the same readout, with actual values separate from its projected markers.
   await page.clock.setFixedTime(new Date('2026-10-16T12:00:00Z'));
   await page.evaluate(()=>{goToTab('monthly');MONTHLY_VIEW='grid';MONTHLY_PERIOD='fy:2026';renderMonthlyPage();});
   const sales=page.locator('#monthly-profitability-svg');
   await page.waitForFunction(()=>document.querySelector('#monthly-profitability-svg .rt-chart-col')&&!document.querySelector('#p-monthly').hasAttribute('aria-busy'));
   await page.waitForTimeout(250);
   const drawSales=async(partial=true,actualRev=2611,actualProfit=397)=>page.evaluate(({partial,actualRev,actualProfit})=>{
    const svg=document.getElementById('monthly-profitability-svg'),box=svg.getBoundingClientRect();
    const opts={W:Math.max(320,Math.round(box.width)),H:Math.max(200,Math.round(box.height)),pad:{t:18,r:16,b:44,l:60},fontSize:13,yTicks:4,primaryLabel:'Net Revenue',secondaryLabel:'Net Profit',primaryColor:'var(--state-listed)',secondaryColor:'var(--profit)',extraTooltipData:[450,700,900,480],extraTooltipLabel:'Gross Profit',tertiaryData:[0,0,0,20],tertiaryCounts:[0,0,0,1],tertiaryLabel:'Refunds',tertiaryColor:'var(--red)',partialLast:partial,drawKey:'sales-hover-'+partial+'-'+actualRev+'-'+actualProfit};
    const saved=getSaleEventsInRange;
    try{getSaleEventsInRange=()=>[];_renderChartInto(svg,['Jul','Aug','Sep','Oct'],[1900,2200,3600,actualRev],[300,600,800,actualProfit],[],opts);}finally{getSaleEventsInRange=saved;}
   },{partial,actualRev,actualProfit});
   await drawSales();await sales.scrollIntoViewIfNeeded();
   const salesColumn=sales.locator('.rt-chart-col').last();await salesColumn.hover();
   let salesReadout=await values('monthly-profitability-svg');
   if(process.env.CHART_CAPTURE_DIR)await page.screenshot({path:process.env.CHART_CAPTURE_DIR+'/sales-forecast-'+width+'.png'});
   assert(salesReadout.visible);
   assert.deepEqual(salesReadout.actual,['£2,611','£397','£480','−£20'],'Sales card shows actuals, not projected values labelled as actuals');
   // Mid-month fallback: prior weighted revenue 2850 / profit 650, live pace weighted at .39.
   assert.deepEqual(salesReadout.forecast,['£3,775','£706']);
   assert(salesReadout.text.includes('Actual so far')&&salesReadout.text.includes('Forecast · month end')&&salesReadout.text.includes('Likely revenue'));
   assert(salesReadout.contained&&salesReadout.textFits,'Sales readout fits at '+width+': '+JSON.stringify(salesReadout));
   assert.deepEqual(salesReadout.clipping,[]);
   assert.equal(salesReadout.oldLabels,0);
   assert.equal(await page.locator('#p-monthly .rt-sales-forecast-popover').count(),0,'No second forecast card');
   assert(await sales.evaluate(el=>['rev','prof'].every((key,i)=>Math.abs(Number(el.querySelector('.rt-scrub-'+key).getAttribute('cy'))-Number(el.querySelectorAll('.rt-sales-forecast-ring')[i].getAttribute('cy')))<.2)),'Scrub markers remain on the projected endpoints');
   await sales.locator('.rt-chart-col').nth(1).hover();
   assert.deepEqual((await values('monthly-profitability-svg')).forecast,[],'Sales history is actual-only');
   if(mobile){
    const box=await salesColumn.boundingBox();
    const event={pointerType:'touch',pointerId:9,clientX:box.x+box.width/2,clientY:box.y+box.height/2,buttons:1};
    await salesColumn.dispatchEvent('pointerdown',event);
    assert.deepEqual((await values('monthly-profitability-svg')).forecast,['£3,775','£706'],'Sales press/hold includes both projections immediately');
    await page.clock.setFixedTime(new Date('2026-10-16T12:00:00.300Z'));
    await salesColumn.dispatchEvent('pointerup',{...event,buttons:0});
    assert(await sales.evaluate(el=>el.__wasScrub()),'Holding Sales chart must not drill');
   }
   await drawSales(false);await sales.locator('.rt-chart-col').last().hover();
   assert.deepEqual((await values('monthly-profitability-svg')).forecast,[],'Completed periods cannot retain a stale Sales forecast');
   assert.equal(await sales.locator('.rt-sales-forecast-ring').count(),0);
   await drawSales(true,0,0);await sales.locator('.rt-chart-col').last().hover();
   assert.deepEqual((await values('monthly-profitability-svg')).actual.slice(0,2),['£0','£0'],'Zero actuals must not fall back to forecast values');
   assert.equal(await page.locator('#p-monthly .rt-chart-scrub-tip').count(),1,'Rerenders reuse one card');
   console.log('PASS combined Home and Sales forecast readout '+width+'px');
   assert.deepEqual(errors,[]);await context.close();
  }
  console.log('PASS dashboard scales and unified Home/Sales forecast readouts: seven widths, complete amounts, containment, touch and period changes');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
