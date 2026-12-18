(function(){
  'use strict';
  const paths={
    down:'<path d="m6 9 6 6 6-6"/>',
    tick:'<path d="m4 12 5 5L20 6"/>',
    close:'<path d="m6 6 12 12M18 6 6 18"/>',
    calendar:'<rect x="3" y="5" width="18" height="16" rx="4"/><path d="M7.5 3v4M16.5 3v4M3 10.5h18"/>',
    bars:'<path d="M5 20v-8m7 8V4m7 16V9" stroke-width="3"/>',
    line:'<path d="m2 17 6-7 5 4 8-9"/>',
    right:'<path d="m9 6 6 6-6 6"/>',
    rise:'<path d="M5 17 17 5M6 5h11v11" stroke-width="2.3"/>',
    fall:'<path d="m5 6 12 12M6 18h11V7" stroke-width="2.3"/>'
  };
  function icon(name,size=18){
    return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round">${paths[name]}</svg>`;
  }
  function date(iso,year=false){
    return new Date(iso+'T12:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:year?'numeric':undefined,timeZone:'UTC'});
  }
  function rangeText({from,to}){
    if(!from||!to)return '';
    return (from.slice(0,7)===to.slice(0,7)?Number(from.slice(-2)):date(from,from.slice(0,4)!==to.slice(0,4)))+'–'+date(to,true);
  }
  let chart='bars',listMode='recent',share='revenue';
  const shortNames={'Computer Accessories & Parts':'Computer accessories','Digital Cameras & Lenses':'Cameras & lenses','Video Game Consoles':'Games consoles','TVs, Headphones & HiFi':'TV & audio','Laptops, Desktops & Tablets':'Computers & tablets','Mobile Phones & Smartphones':'Mobile phones'};
  const name=c=>esc(shortNames[c]||c);
  function delta(change,points=false,inverse=false){
    if(change==null||!Number.isFinite(change))return '';
    const flat=Math.abs(change)<.05,positive=change>0;
    const text=Math.abs(change).toFixed(points||Math.abs(change)<10?1:0)+(points?' pp':'%');
    const direction=flat?'':positive?'Up ':'Down ';
    return `<span class="rd-change ${flat?'':positive!==inverse?'rd-gain':'rd-loss'}" aria-label="${direction+text}">${flat?'':icon(positive?'rise':'fall',15)}${text}</span>`;
  }
  function periodDialog(trigger,model){
    const dialog=document.createElement('dialog');
    dialog.className='rd-period-sheet';
    dialog.setAttribute('aria-label','Reporting period');
    trigger.setAttribute('aria-expanded','true');
    dialog.innerHTML=model.periods.map(({key,label})=>`<button class="rd-period-option" value="${key}" aria-pressed="${key===model.period}" ${key===model.period?'autofocus':''}>${label.replace('FY','financial year')}${key===model.period?icon('tick',20):''}</button>`).join('');
    document.body.append(dialog);
    dialog.addEventListener('click',e=>{
      const button=e.target.closest('button');
      const box=dialog.getBoundingClientRect();
      if(!button&&e.clientX>=box.left&&e.clientX<=box.right&&e.clientY>=box.top&&e.clientY<=box.bottom)return;
      dialog.close();
      if(button?.value&&button.value!==model.period)setSummaryPeriod(button.value);
    });
    function place(){
      const b=trigger.getBoundingClientRect();
      const pad=12, below=innerHeight-b.bottom-6-pad, above=b.top-6-pad;
      const up=below<Math.min(340,dialog.scrollHeight)&&above>below;
      dialog.style.maxHeight=Math.max(44,up?above:below)+'px';
      dialog.style.right=Math.max(pad,Math.min(innerWidth-b.right,innerWidth-dialog.offsetWidth-pad))+'px';
      dialog.style.top=(up?b.top-dialog.offsetHeight-6:b.bottom+6)+'px';
      const active=dialog.querySelector('[aria-pressed=true]');
      if(active)dialog.scrollTop=active.offsetTop-(dialog.clientHeight-active.offsetHeight)/2;
    }
    dialog.addEventListener('close',()=>{
      window.removeEventListener('resize',place);
      dialog.remove();
      trigger.setAttribute('aria-expanded','false');
      trigger.focus({preventScroll:true});
    },{once:true});
    dialog.showModal();
    place();
    window.addEventListener('resize',place);
  }
  const headline=amount=>fmt(amount).replace(/([.][0-9]{2})$/,'<span class="rd-pence">$1</span>');
  const refundShare=s=>s.refundMoneyDenom>0?s.refundMoneyRate.toFixed(1)+'%':'—';
  function summary(model){
    const {grossStats:g,grossDeltas:d,deltas,stats}=model;
    const kpi=(key,label,value)=>`<button data-metric="${key}" class="rd-kpi"><span>${label}</span><strong class="${value.length>8?'rd-long-amount':''}">${value}</strong></button>`;
    return `<div class="rd-hero-head"><button data-metric="revenue" class="rd-primary">
        <span class="rd-caption">Gross revenue${icon('right',15)}</span>
        <strong class="${fmt(g.revenue).length>11?'rd-long-amount rd-extra-long':fmt(g.revenue).length>9?'rd-long-amount':''}">${headline(g.revenue)}</strong>
        <span class="rd-compare">${d?.revenue!=null?delta(d.revenue)+`<span>${esc((deltas?.label||'').replace('prev ','previous '))}</span>`:g.soldCount+' sales'}</span>
      </button>
      <div class="rd-hero-tools">
        <div class="rd-toggle" role="group" aria-label="Chart type">${['bars','line'].map(key=>`<button data-chart="${key}" title="${key==='line'?'Line chart':'Bar chart'}" aria-label="${key==='line'?'Line chart':'Bar chart'}" aria-pressed="${chart===key}">${icon(key,19)}</button>`).join('')}</div>
      </div></div>
      <div class="rd-chart-keys"><span><i class="rd-key rd-income"></i>Revenue</span><span><i class="rd-key rd-profit"></i>Profit</span>${model.refunds.some(v=>v>0)?'<span><i class="rd-key rd-refund"></i>Refunds</span>':''}</div>
      <div class="rd-chart" role="group" aria-label="Revenue, profit and refunds over time"></div>
      <div class="rd-kpis">
      ${kpi('profit','Gross profit',fmt(g.profit))}
      ${kpi('margin','Gross margin',g.revenue?g.margin.toFixed(1)+'%':'—')}
      ${kpi('refund','Refund rate',refundShare(stats))}
      </div>`;
  }
  const categoryKey=c=>share==='revenue'?c.totalRev:c.sold;
  function categories(el,model){
    const rows=model.stats.byCat.filter(c=>categoryKey(c)>0).sort((a,b)=>categoryKey(b)-categoryKey(a));
    const sum=rows.reduce((s,c)=>s+categoryKey(c),0);
    // Group small slices only when there are at least two. A real category
    // called Other still has its own entry and the same drill-down as any other.
    const small=rows.findIndex(c=>categoryKey(c)<sum*.04);
    const cut=small>0&&rows.length-small>=2?Math.min(5,small):rows.length>6?5:rows.length;
    const cats=rows.slice(0,cut);
    const rest=rows.slice(cut);
    if(rest.length)cats.push({
      cat:rest.length===1?'1 more category':rest.length+' more categories',rest:true,
      totalRev:rest.reduce((s,c)=>s+c.totalRev,0),sold:rest.reduce((s,c)=>s+c.sold,0)
    });
    let start=0,arcs='',legend='';
    cats.forEach((c,i)=>{
      const pct=categoryKey(c)/sum*100, gap=cats.length===1?0:Math.min(.9,pct*.35);
      const colour='var(--ring'+i+')';
      arcs+=`<circle data-wedge="${i}" cx="100" cy="100" r="82" pathLength="100" stroke="${colour}" stroke-width="12" fill="none" stroke-dasharray="${pct-gap} ${100-pct+gap}" stroke-dashoffset="${-start-gap/2}"/>`;
      legend+=`<button data-category="${i}"><i class="rd-key" style="background:${colour}"></i><span>${name(c.cat)}</span><b>${+pct.toFixed(1)}%</b></button>`;
      start+=pct;
    });
    const count=rows.reduce((n,c)=>n+c.sold,0);
    el.innerHTML=`<header><h2>Top categories</h2>
      <label class="rd-select">${share==='revenue'?'Revenue':'Units'}${icon('down',15)}
        <select aria-label="Group categories by"><option value="revenue">Revenue</option><option value="units" ${share==='units'?'selected':''}>Units sold</option></select>
      </label></header>
      <div class="rd-distribution"><div class="rd-donut">
        <svg viewBox="0 0 200 200" aria-hidden="true">${arcs||'<circle cx="100" cy="100" r="82" stroke="var(--rd-line)" stroke-width="12" fill="none"/>'}</svg>
        <div class="rd-centre"></div></div>
        <div class="rd-category-list">${legend||'<p>No sales this period</p>'}</div>
      </div>`;
    const detail=el.querySelector('.rd-centre');
    const show=i=>{
      const c=cats[i];
      el.querySelectorAll('[data-wedge]').forEach((arc,j)=>arc.classList.toggle('rd-muted',!!c&&i!==j));
      detail.innerHTML=c?`<b class="rd-subtotal">${share==='revenue'?fmt(c.totalRev):c.sold}</b><span>${name(c.cat)}</span>`:`<b>${count}</b><span>${count===1?'Sale':'Sales'}</span>`;
    };
    show(-1);
    function toCategory(i){
      const c=cats[i];
      if(c.rest){
        const lines=rest.map(row=>{
          const value=share==='revenue'?fmt(row.totalRev):row.sold;
          const pct=categoryKey(row)/sum*100;
          return `<button class="home-entry" data-category="${esc(row.cat)}" onclick="showCategoryItems(this.dataset.category)"><span>${esc(row.cat)}</span><strong>${value}<small>${pct<.1?'&lt;0.1':+pct.toFixed(1)}%</small></strong></button>`;
        }).join('');
        const total=share==='revenue'?fmt(c.totalRev):c.sold+' sold';
        openPanel(c.cat,`<div class="home-ledger"><div class="home-panel-total"><span>${rangeText(model.range)}</span><b>${total}</b></div>${lines}</div>`);
        return;
      }
      const group=model.sold.filter(item=>(item.category||'Uncategorised')===c.cat);
      const lines=group.map(s=>`<button class="home-entry" data-month="${esc(s.month)}" data-item="${esc(s.id)}" onclick="openItemDetail(this.dataset.month,this.dataset.item)"><span>${esc(s.item)}<small>${date(s.saleDate)} · ${esc(PLATFORMS[s.platform]?.short||s.platform)}</small></span><strong>${fmt(s.profit)}<small>Profit</small></strong></button>`).join('');
      openPanel(shortNames[c.cat]||c.cat,`<div class="home-ledger"><div class="home-panel-total"><span>${rangeText(model.range)} · ${c.sold} sold</span><b>${fmt(c.totalRev)}</b></div><div class="home-sum-row">Gross profit<strong>${fmt(c.totalProfit)}</strong></div>${lines}<button class="rd-all-category" data-cat="${esc(c.cat)}" onclick="showCategoryItems(this.dataset.cat)">View all stock and sales</button></div>`);
    }
    el.querySelectorAll('[data-category],[data-wedge]').forEach(node=>{
      const i=+(node.dataset.category??node.dataset.wedge);
      node.addEventListener('click',()=>toCategory(i));
      node.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse')show(i)});
      node.addEventListener('pointerleave',()=>show(-1));
      node.addEventListener('focus',()=>show(i));
      node.addEventListener('blur',()=>show(-1));
    });
    const sel=el.querySelector('select');
    sel.onchange=()=>{share=sel.value;categories(el,model);el.querySelector('select').focus({preventScroll:true})};
  }
  function salesList(el,model){
    const recent=listMode==='recent';
    const entries=recent?model.sold.slice().sort((a,b)=>b.saleDate.localeCompare(a.saleDate)):model.sold;
    el.innerHTML=`<header><div class="rd-list-tabs" role="group" aria-label="Sales order"><button data-sort="recent" aria-pressed="${recent}">Recent sales</button><button data-sort="top" aria-pressed="${!recent}">Top flips</button></div>
      <button class="rd-link" data-all>View all</button></header>
      ${entries.length?`<div class="rd-rows">${entries.slice(0,5).map((s,i)=>`<button class="rd-sale" data-row="${i}">
      <span class="rd-photo"></span><span class="rd-item"><b>${esc(s.item)}</b>
      <small>${esc(PLATFORMS[s.platform]?.short||s.platform)} · ${date(s.saleDate)}${s.saleNo>1?' · Sale '+s.saleNo:''}</small></span>
      <span class="rd-sale-price">${fmt(s.amount)}<small>Sale price</small></span>
      <span class="rd-earned ${s.profit<0?'rd-loss':'rd-gain'}">${s.profit>0?'+':''}${fmt(s.profit)}<small>${s.margin!=null?Number(s.margin).toFixed(1)+'% margin':'Profit'}</small></span>${icon('right',16)}
      </button>`).join('')}</div>`:'<p>No sales in this period.</p>'}`;
    el.querySelectorAll('[data-row]').forEach((row,i)=>{
      const s=entries[i],item=s.sourceItem||s;
      const box=row.querySelector('.rd-photo');
      box.dataset.photoId=s.id;
      if(window.itemPhoto?.visual)box.append(window.itemPhoto.visual(item));
      row.onclick=()=>openItemDetail(s.month,s.id);
    });
    el.querySelectorAll('[data-sort]').forEach(b=>b.onclick=()=>{
      listMode=b.dataset.sort;salesList(el,model);
      el.querySelector('[aria-pressed=true]').focus({preventScroll:true});
    });
    el.querySelector('[data-all]').onclick=()=>openPanel(recent?'Recent sales':'Top flips',`<div class="home-ledger"><div class="home-panel-total"><span>${rangeText(model.range)} · Gross profit</span><b>${fmt(model.grossStats.profit)}</b></div>`+
      entries.map(s=>`<button class="home-entry" data-month="${esc(s.month)}" data-item="${esc(s.id)}" onclick="openItemDetail(this.dataset.month,this.dataset.item)"><span>${esc(s.item)}<small>${date(s.saleDate,true)} · ${esc(PLATFORMS[s.platform]?.short||s.platform)}</small></span><strong>${fmt(s.profit)}<small>${s.margin==null?'Profit':Number(s.margin).toFixed(1)+'% margin'}</small></strong></button>`).join('')+(entries.length?'':'<p>No sales in this period.</p>')+'</div>');
  }
  function stock(m){
    const counts=m.sumAgeBuckets;
    const rows=[['fresh','0–30 days'],['maturing','31–60 days'],['slow','61–89 days'],['stale','90+ days']];
    const total=Object.values(counts).reduce((a,b)=>a+b,0);
    return `<header><h2>Stock overview</h2><button class="rd-link" onclick="openDashboardStock('all')">View stock</button></header>
      <div class="rd-stock-price"><button onclick="openDashboardStock('listed')"><span>Listed value</span><strong>${fmt(m.activeStockVal)}</strong></button><button onclick="openDashboardStock('all')"><span>On hand</span><strong>${m.activeStockCount}</strong></button></div>
      <button class="rd-added" onclick="showListedInPeriodItems()"><span>New listings this period</span><b>${m.listedInPeriod}</b>${icon('right',15)}</button>
      <h3>Listing age</h3>
      <div class="rd-age-bar" aria-hidden="true">${rows.map(([key],i)=>counts[key]?`<span style="flex:${counts[key]};background:var(--age${i})"></span>`:'').join('')}</div>
      ${total?`<div class="rd-age-list">${rows.map(([key,label],i)=>`<button onclick="openDashboardStock('${key}')"><i class="rd-key" style="background:var(--age${i})"></i>${label}<b>${counts[key]}</b></button>`).join('')}</div>`:'<p>No active listings.</p>'}`;
  }
  const expanded=new Set();
  function more(m){
    const s=m.stats;
    const field=(label,val,action)=>`<button onclick="${action}()"><span>${label}</span><b>${val}</b>${icon('right',15)}</button>`;
    const week=m.period==='7d';
    return `<details class="rd-card rd-more" data-details="per-sale" ${expanded.has('per-sale')?'open':''}><summary>Per sale${icon('down')}</summary>
    ${field('Average sale price',fmt(s.avgSale||0),'showAvgSaleBreakdown')}
    ${field('Average buy price',fmt(s.avgCostPrice||0),'showAvgBuyBreakdown')}
    ${field('Average gross profit',fmt(s.avgProfit||0),'showAvgProfitBreakdown')}
    <button data-metric="roi"><span>Average ROI</span><b>${s.soldCount?Math.round(s.avgROI)+'%':'—'}</b>${icon('right',15)}</button>
    </details><details class="rd-card rd-more" data-details="velocity" ${expanded.has('velocity')?'open':''}><summary>Sales velocity${icon('down')}</summary>
    ${field('Average time to sell',s.avgDays==null?'—':s.avgDays+' days','showAvgDaysBreakdown')}
    ${field(week?'Sold within 14 days':'Sell-through',week?(s.eligible14Count?Math.round(s.sellThrough14)+'%':'—'):Math.round(s.sellThrough)+'%','showSellThroughBreakdown')}
    ${s.byCat.length?`<button onclick="showAllCategoriesModal(window.__summaryByCat)"><span>By category</span>${icon('right',15)}</button>`:''}
    </details>`;
  }
  function rateSheet(key,m){
    const s=m.stats,refund=key==='refund';
    const events=getSaleEventsInRange(m.range.from,m.range.to);
    // The amount and the chart use the refund date. The affected-sales count
    // instead follows sales made in the selected period, including later returns.
    const rows=events.filter(ev=>refund?ev.isReturnAdjustment&&ev.salePrice<0:
      !ev.isReturnAdjustment&&ev.roi!=null&&Number.isFinite(+ev.roi)).map(ev=>{
      const sale=Number(refund?ev.returnEntry?.saleNo:ev.sale)||1;
      const caption=[date(ev.saleDate),sale>1?'Sale '+sale:'',refund?'Refund':''].filter(Boolean).join(' · ');
      const value=refund?fmt(-ev.salePrice):Number(ev.roi).toFixed(1)+'%';
      return `<button class="home-entry" data-month="${esc(ev.month)}" data-item="${esc(ev.item.id)}" onclick="openItemDetail(this.dataset.month,this.dataset.item)"><span>${esc(ev.item.item)}<small>${esc(caption)}</small></span><strong>${value}</strong></button>`;
    }).join('');
    const label=refund?'Refund rate':'Average ROI';
    const figure=refund?refundShare(s):(rows?s.avgROI.toFixed(1)+'%':'—');
    const sub=refund?`<div class="home-sum-row"><span>Refunds paid</span><strong>${fmt(s.refundMoneyTotal)}</strong></div>
      <div class="home-sum-row"><span>Gross revenue</span><strong>${fmt(s.refundMoneyDenom)}</strong></div>
      <p>Refunds paid during this period divided by gross revenue for the same dates. Refunds can relate to earlier sales.</p>
      <div class="home-sum-row"><span>Sales made this period with a refund</span><strong>${s.refundedItemCount} of ${s.refundDenom}</strong></div>`:'';
    const link=refund?'<button class="rd-all-category" onclick="showReturnedItems()">View refund history</button>':'';
    const empty=refund?'No refunds paid in this period.':'No matching sales in this period.';
    openPanel(label,`<div class="home-ledger"><div class="home-panel-total"><span>${rangeText(m.range)}</span><b>${figure}</b></div>${sub}${rows||'<p>'+empty+'</p>'}${link}</div>`);
  }
  document.addEventListener('itemphotochange',e=>{
    const item=e.detail?.item;
    if(!item)return;
    for(const holder of document.querySelectorAll('.rd-photo')){
      if(holder.dataset.photoId!==item.id)continue;
      if(window.itemPhoto?.visual)holder.replaceChildren(window.itemPhoto.visual(item));
    }
  });
  window.renderRetradeHome=function(el,m){
    el.querySelector('.rd-plot')?._stop?.();
    // Keep the reporting-period control mounted as the figures change.
    const periodName=m.periods.find(p=>p.key===m.period)?.label||'Reporting period';
    if(!el.querySelector('.rd-dash')){
      el.innerHTML=`<div class="rd-dash">
        <div class="rd-top">
          <div class="rd-heading"><h1>Dashboard</h1><span aria-live="polite"></span></div>
          <button class="rd-period" aria-haspopup="dialog" aria-expanded="false"></button>
        </div>
        <div class="rd-grid"></div></div>`;
    }
    const period=el.querySelector('.rd-period');
    el.querySelector('.rd-heading span').textContent=rangeText(m.range);
    period.setAttribute('aria-label','Reporting period, '+periodName);
    period.value=m.period;
    period.innerHTML=icon('calendar',17)+esc(periodName)+icon('down',16);
    period.onclick=()=>periodDialog(period,m);
    el.querySelector('.rd-grid').innerHTML=`
      <section class="rd-card rd-hero" aria-label="Sales performance">${summary(m)}</section>
      <section class="rd-card rd-cats"></section>
      <section class="rd-card rd-sales"></section>
      <section class="rd-card rd-stock">${stock(m)}</section>
      ${more(m)}`;
    el.querySelectorAll('[data-details]').forEach(section=>section.ontoggle=()=>{
      if(section.isConnected)expanded[section.open?'add':'delete'](section.dataset.details);
    });
    el.querySelectorAll('[data-metric]').forEach(btn=>btn.onclick=()=>{
      const key=btn.dataset.metric;
      if(key==='refund'||key==='roi')rateSheet(key,m);else window.openDashboardMetric(key,m);
    });
    const chartHost=el.querySelector('.rd-chart');
    const daily=m.period==='30d' && window.retradeDaily30?.();
    const trend=daily ? {...m,labels:daily.labels,revenue:daily.rev,profit:daily.profit,
      refunds:daily.refunds,returnCounts:daily.counts,actions:daily.handlers} : m;
    window.__chartClickHandlers=trend.actions;
    const draw=()=>{
      chartHost.querySelector('.rd-plot')?._stop?.();
      window.paintRevenueChart(chartHost,trend,chart);
    };
    el.querySelectorAll('[data-chart]').forEach(b=>b.onclick=()=>{
      if(chart===b.dataset.chart)return;
      chart=b.dataset.chart;
      el.querySelectorAll('[data-chart]').forEach(t=>t.setAttribute('aria-pressed',String(t===b)));
      draw();
    });
    draw();
    categories(el.querySelector('.rd-cats'),m);
    salesList(el.querySelector('.rd-sales'),m);
  };
})();
