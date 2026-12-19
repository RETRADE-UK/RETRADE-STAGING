(function(){
  'use strict';
  const paths={
    down:'<path d="m6 9 6 6 6-6"/>',
    tick:'<path d="m4 12 5 5L20 6"/>',
    calendar:'<rect x="3" y="5" width="18" height="16" rx="4"/><path d="M7.5 3v4M16.5 3v4M3 10.5h18"/>',
    bars:'<path d="M5 20v-8m7 8V4m7 16V9" stroke-width="3"/>',
    line:'<path d="m2 17 6-7 5 4 8-9"/>',
    right:'<path d="m9 6 6 6-6 6"/>',
    nested:'<path d="M3 19V9h7v10M14 19V4h7v15" stroke-width="1.6"/><path d="M6.5 19v-5m11 5v-8" stroke-width="3"/>'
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
  window.rdChartSwitch=function(mode,nested=false){
    const buttons=[["bars",nested?"Nested bars":"Bar chart"],["line","Line chart"]];
    return `<div class="rd-toggle" role="group" aria-label="Chart type">${buttons.map(([key,title])=>
      `<button type="button" data-chart="${key}" title="${title}" aria-label="${title}" aria-pressed="${mode===key}">${icon(nested&&key==="bars"?"nested":key,nested?20:19)}</button>`).join("")}</div>`;
  };
  const shortNames={'Computer Accessories & Parts':'Computer accessories','Digital Cameras & Lenses':'Cameras & lenses','Video Game Consoles':'Games consoles','TVs, Headphones & HiFi':'TV & audio','Laptops, Desktops & Tablets':'Computers & tablets','Mobile Phones & Smartphones':'Mobile phones'};
  const name=c=>esc(shortNames[c]||c);
  let closePeriod=null;
  function periodDialog(trigger,model){
    if(closePeriod){closePeriod(true);return}
    const menu=document.createElement('div');
    menu.className='rd-period-menu';
    menu.id='rd-period-menu';
    menu.setAttribute('role','menu');
    menu.setAttribute('aria-label','Reporting period');
    menu.innerHTML=model.periods.map(({key,label})=>{
      const current=key===model.period;
      return `<button type="button" role="menuitemradio" tabindex="-1" class="rd-period-option" value="${esc(key)}" aria-checked="${current}">${esc(label.replace('FY','financial year'))}${current?icon('tick',18):''}</button>`;
    }).join('');
    const items=Array.from(menu.children);
    const selected=menu.querySelector('[aria-checked=true]')||items[0];
    const ctl=new AbortController();
    const watch=(el,type,fn,capture=false)=>el?.addEventListener(type,fn,{signal:ctl.signal,capture});
    trigger.setAttribute('aria-haspopup','menu');
    trigger.setAttribute('aria-controls',menu.id);
    trigger.setAttribute('aria-expanded','true');
    // Use the top layer where possible, without a modal backdrop or a focus trap.
    document.body.append(menu);
    if(menu.showPopover){menu.setAttribute('popover','manual');menu.showPopover()}
    function close(restore){
      ctl.abort();
      closePeriod=null;
      menu.remove();
      trigger.setAttribute('aria-expanded','false');
      trigger.removeAttribute('aria-controls');
      if(restore&&trigger.isConnected)trigger.focus({preventScroll:true});
    }
    closePeriod=close;
    function place(){
      const r=trigger.getBoundingClientRect(),pad=10,gap=4;
      const vv=window.visualViewport;
      const x=vv?.offsetLeft||0,y=vv?.offsetTop||0;
      const width=Math.min(vv?.width||innerWidth,document.documentElement.clientWidth);
      const height=vv?.height||innerHeight;
      if(!trigger.isConnected||r.height===0||r.bottom<=y||r.top>=y+height){close(false);return}
      const below=y+height-r.bottom-gap-pad,above=r.top-y-pad-gap;
      const up=below<Math.min(210,menu.scrollHeight)&&above>below;
      menu.dataset.placement=up?'above':'below';
      menu.style.maxHeight=Math.max(48,up?above:below)+'px';
      menu.style.maxWidth=width-2*pad+'px';
      menu.style.left=Math.max(x+pad,Math.min(r.right-menu.offsetWidth,x+width-pad-menu.offsetWidth))+'px';
      menu.style.top=(up?r.top-gap-menu.offsetHeight:r.bottom+gap)+'px';
    }
    function focusAt(item){
      item.focus({preventScroll:true});
      const edge=item.offsetTop;
      if(edge<menu.scrollTop+6)menu.scrollTop=edge-6;
      else if(edge+item.offsetHeight+6>menu.scrollTop+menu.clientHeight)menu.scrollTop=edge+item.offsetHeight+6-menu.clientHeight;
    }
    function outside(e){
      if(!trigger.contains(e.target)&&!menu.contains(e.target))close(false);
    }
    watch(document,'pointerdown',outside,true);
    watch(document,'focusin',outside,true);
    watch(document,'keydown',e=>{
      if(e.key==='Tab'){close(true);return}
      if(e.key==='Escape'){
        e.stopPropagation();e.preventDefault();close(true);return;
      }
      const index=items.indexOf(document.activeElement);
      const next={ArrowDown:index+1,ArrowUp:index-1,Home:0,End:items.length-1}[e.key];
      if(typeof next!=='number')return;
      e.preventDefault();
      focusAt(items[(next+items.length)%items.length]);
    },true);
    watch(menu,'click',e=>{
      const option=e.target.closest('.rd-period-option');
      if(!option)return;
      close(true);
      if(option.value!==model.period)setSummaryPeriod(option.value);
    });
    watch(window,'pagehide',()=>close(false));
    watch(window,'popstate',()=>close(false));
    watch(window,'resize',place);
    watch(window,'scroll',e=>{if(!menu.contains(e.target))place()},true);
    watch(window.visualViewport,'resize',place);
    watch(window.visualViewport,'scroll',place);
    place();
    if(menu.isConnected&&selected)focusAt(selected);
  }

  const headline=amount=>fmt(amount).replace(/([.][0-9]{2})$/,'<span class="rd-pence">$1</span>');
  const refundShare=s=>s.refundMoneyDenom>0?s.refundMoneyRate.toFixed(1)+'%':'—';
  function summary(model){
    const g=model.grossStats;
    const metric=(id,label,amount,colour)=>`<button class="rd-readout rd-${id==='revenue'?'primary':'kpi'}" data-metric="${id}" aria-label="Gross ${label.toLowerCase()}, ${fmt(amount)}. Open details" aria-haspopup="dialog" title="Gross ${label.toLowerCase()} before refunds"><span><i class="rd-key rd-${colour}"></i>Gross ${label.toLowerCase()}</span><strong>${headline(amount)}</strong></button>`;
    const totals=`<div class="rd-totals ${Math.max(fmt(g.revenue).length,fmt(g.profit).length)>10?'rd-huge':''}">${metric('revenue','Revenue',g.revenue,'income')}${metric('profit','Profit',g.profit,'profit')}</div>`;
    const hasRefunds=model.refunds.some(n=>n>0);
    return totals+`<div class="rd-chart" role="group" aria-label="Gross revenue, gross profit and refunds over time"></div>
      <div class="rd-walk"><button class="rd-rates-toggle" aria-haspopup="dialog">${hasRefunds?'<i class="rd-key rd-refund"></i>':''}<span>Refunds</span>${icon('right',16)}</button>${window.rdChartSwitch(chart,true)}</div>`;
  }

  const categoryKey=c=>share==='revenue'?c.totalRev:c.sold;
  function categories(el,model){
    const rows=model.stats.byCat.filter(c=>categoryKey(c)>0).sort((a,b)=>categoryKey(b)-categoryKey(a));
    const sum=rows.reduce((s,c)=>s+categoryKey(c),0);
    // Group small slices only when there are at least two. A real category
    // called Other still has its own entry and the same drill-down as any other.
    const small=rows.findIndex(c=>categoryKey(c)<sum*.04);
    const cut=small>0&&rows.length-small>=2?Math.min(4,small):rows.length>5?4:rows.length;
    const cats=rows.slice(0,cut);
    const rest=rows.slice(cut);
    if(rest.length)cats.push({
      cat:rest.length===1?'1 more category':rest.length+' more categories',rest:true,
      totalRev:rest.reduce((s,c)=>s+c.totalRev,0),sold:rest.reduce((s,c)=>s+c.sold,0)
    });
    // Avoid two identical labels if a genuine Other category is also visible.
    const groupedLabel=cats.some(c=>!c.rest&&c.cat==='Other')?null:'Other';
    const categoryLabel=c=>c.rest&&groupedLabel?groupedLabel:name(c.cat);
    let start=0,arcs='',legend='';
    cats.forEach((c,i)=>{
      const pct=categoryKey(c)/sum*100, gap=cats.length===1?0:Math.min(.9,pct*.35);
      const colour='var(--ring'+(c.rest?5:i)+')';
      arcs+=`<circle data-wedge="${i}" cx="100" cy="100" r="82" pathLength="100" stroke="${colour}" stroke-width="12" fill="none" stroke-dasharray="${pct-gap} ${100-pct+gap}" stroke-dashoffset="${-start-gap/2}"/>`;
      legend+=`<button data-category="${i}" title="${c.rest?'Show '+c.cat:'Open '+name(c.cat)}"><i class="rd-key" style="background:${colour}"></i><span>${categoryLabel(c)}</span><b>${+pct.toFixed(1)}%</b></button>`;
      start+=pct;
    });
    const count=model.stats.byCat.reduce((n,c)=>n+c.sold,0);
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
      detail.innerHTML=c?`<b class="rd-subtotal">${share==='revenue'?fmt(c.totalRev):c.sold}</b><span>${categoryLabel(c)}</span>`:`<b>${count}</b><span>${count===1?'Sale':'Sales'}</span>`;
    };
    show(-1);
    // Grouped slices use the same period and sale cycles as individual ones.
    function openPeriodCategory(c,fromGroup=false){
      const lines=model.sold.filter(s=>(s.category||'Uncategorised')===c.cat)
        .sort((a,b)=>b.saleDate.localeCompare(a.saleDate))
        .map(s=>{
          const caption=[date(s.saleDate),s.platform,s.saleNo>1?'Sale '+s.saleNo:'',s.returned?'Returned':''].filter(Boolean).join(' · ');
          return `<button class="home-entry" data-month="${esc(s.month)}" data-item="${esc(s.id)}" onclick="openItemDetail(this.dataset.month,this.dataset.item)"><span>${esc(s.item)}<small>${esc(caption)}</small></span><strong>${fmt(s.grossRevenue)}<small>${fmt(s.profit)} profit</small></strong></button>`;
        }).join('');
      openPanel(shortNames[c.cat]||c.cat,`<div class="home-ledger"><div class="home-panel-total"><span>${rangeText(model.range)} · ${c.sold} sold</span><b>${fmt(c.totalRev)}</b></div><div class="home-sum-row">Gross profit<strong>${fmt(c.totalProfit)}</strong></div>${lines}<button class="rd-all-category" data-cat="${esc(c.cat)}" onclick="showCategoryItems(this.dataset.cat)">View all stock and sales</button></div>`,fromGroup);
    }
    function toCategory(i){
      const c=cats[i];
      if(c.rest){
        const lines=rest.map((row,index)=>{
          const value=share==='revenue'?fmt(row.totalRev):row.sold;
          const pct=categoryKey(row)/sum*100;
          return `<button class="home-entry" data-category="${esc(row.cat)}" onclick="this.closest('#slide-panel')._panelMeta.openGroupRow(${index})"><span>${esc(row.cat)}</span><strong>${value}<small>${pct<.1?'&lt;0.1':+pct.toFixed(1)}%</small></strong></button>`;
        }).join('');
        const total=share==='revenue'?fmt(c.totalRev):c.sold+' sold';
        openPanel(c.cat,`<div class="home-ledger"><div class="home-panel-total"><span>${rangeText(model.range)}</span><b>${total}</b></div>${lines}</div>`,false,
          {openGroupRow:index=>openPeriodCategory(rest[index],true)});
        return;
      }
      openPeriodCategory(c);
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
      ${entries.length?`<div class="rd-rows">${entries.slice(0,4).map((s,i)=>`<button class="rd-sale" data-row="${i}">
      <span class="rd-photo"></span><span class="rd-item"><b>${esc(s.item)}</b>
      <small>${esc(PLATFORMS[s.platform]?.short||s.platform)} · ${date(s.saleDate)}${s.saleNo>1?' · Sale '+s.saleNo:''}</small></span>
      <span class="rd-sale-price" title="Sale price">${fmt(s.amount)}</span>
      <span title="Gross profit" class="rd-earned ${s.profit<0?'rd-loss':'rd-gain'}">${s.profit>0?'+':''}${fmt(s.profit)}</span>${icon('right',16)}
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
      <button class="rd-added" onclick="showListedInPeriodItems()"><span>New listings</span><b>${m.listedInPeriod}</b>${icon('right',15)}</button>
      <div class="rt-age"><h3>Listing age<span>${total} listed</span></h3>
      <div class="rd-age-bar" aria-hidden="true">${rows.map(([key],i)=>counts[key]?`<span style="flex:${counts[key]};background:var(--age${i})"></span>`:'').join('')}</div>
      ${total?`<details class="rd-details" data-extra="age" ${expanded.has("age")?"open":""}><summary><span class="closed">Show age groups</span><span class="opened">Hide age groups</span>${icon("down",16)}</summary><div class="rd-age-list">${rows.map(([key,label],i)=>`<button onclick="openDashboardStock('${key}')"><i class="rd-key" style="background:var(--age${i})"></i>${label}<b>${counts[key]}</b></button>`).join('')}</div></details>`:'<p>No active listings.</p>'}</div>`;
  }
  const salesText=n=>n+(n===1?' sale':' sales');
  const daysText=n=>n+(n===1?' day':' days');
  function averageTime(rows,styled=false){
    if(!rows.length)return '—';
    const days=Math.round(rows.reduce((sum,ev)=>sum+ev.daysToSell,0)/rows.length);
    return styled?days+' <small>'+(days===1?'day':'days')+'</small>':daysText(days);
  }
  const within14=rows=>rows.filter(ev=>ev.daysToSell<=14).length;
  function velocityModel(m){
    const sales=m.saleEvents.filter(ev=>!ev.isReturnAdjustment);
    // Only real, chronological listing-to-sale intervals belong on the timeline.
    // A return may lack a recorded sale date, and daysBetween uses absolute time.
    const dated=sales.filter(ev=>!ev.dateEstimated&&Number.isInteger(ev.daysToSell)&&ev.daysToSell>=0&&
      Date.parse(ev.snapshot?.listedDate)<=Date.parse(ev.saleDate));
    const fast=within14(dated),speed=dated.length?Math.round(100*fast/dated.length)+'%':'—';
    // Short spans show each recorded selling time. Use fixed ranges when
    // an outlier would otherwise create hundreds of empty time bands.
    const lo=dated.reduce((n,ev)=>Math.min(n,ev.daysToSell),Infinity);
    const hi=dated.reduce((n,ev)=>Math.max(n,ev.daysToSell),-1);
    const ranges=!dated.length?[]:hi-lo<=6&&hi<1000?
      Array.from({length:hi-lo+1},(_,i)=>[lo+i,lo+i]):
      [[0,7],[8,14],[15,30],[31,60],[61,89],[90,Infinity]];
    const bands=ranges.map(([a,b])=>({
      label:a===b?a+'d':(b===Infinity?a+'+':a+'–'+b)+'d',
      rows:dated.filter(ev=>ev.daysToSell>=a&&ev.daysToSell<=b)
    }));
    return {sales,dated,speed,fast,bands};
  }
  function saleCards(m,v){
    const s=m.stats,g=m.grossStats,amount=n=>v.sales.length?fmt(n):'—';
    const roi=v.sales.some(ev=>ev.roi!=null&&Number.isFinite(+ev.roi))?s.avgROI.toFixed(1)+'%':'—';
    const row=(key,label,value)=>`<button data-sale-detail="${key}" aria-haspopup="dialog"><span>${label}</span><b>${value}</b>${icon('right',15)}</button>`;
    const heading=(text,key,link)=>`<header><h2>${text}</h2><button data-sale-detail="${key}" aria-haspopup="dialog">${link}${icon('right',15)}</button></header>`;
    const detail=(key,content)=>`<details class="rd-details" data-extra="${key}" ${expanded.has(key)?'open':''}><summary><span class="closed">Show details</span><span class="opened">Hide details</span>${icon('down',16)}</summary>${content}</details>`;
    const timeline=v.bands.map(({label,rows},i)=>rows.length?
      `<button data-days="${i}" aria-haspopup="dialog"><span>${label.slice(0,-1).replace('-', '–')}${label==='1d'?' day':' days'}</span><b>${salesText(rows.length)}</b>${icon('right',15)}</button>`:'').join('');
    const main=(key,value,caption)=>`<button class="rd-figure" data-sale-detail="${key}" aria-haspopup="dialog"><b>${value}</b><span>${caption}</span></button>`;
    const share=(key,label,percent,display)=>{
      const valid=Number.isFinite(percent);
      const length=valid?Math.min(100,Math.abs(percent)):0;
      return `<button class="rd-share${percent<0?' negative':''}" ${key==='margin'?'data-metric="margin"':'data-sale-detail="fast"'} aria-haspopup="dialog">
        <span>${label}</span><b>${valid?display:'—'}</b>
        <span class="rd-measure" aria-hidden="true"><i style="width:${length}%"></i></span>
      </button>`;
    };
    return `<div class="rd-sale-stats">
      <section class="rd-per-sale">
        ${heading('Per sale','sales',salesText(v.sales.length))}
        ${main('profit',amount(s.avgProfit),'Average gross profit')}
        ${share('margin','Gross margin',g.revenue?g.margin:null,g.margin?.toFixed(1)+'%')}
        ${detail('unit',row('price','Average sale price',amount(s.avgSale))+row('cost','Average buy price',amount(s.avgCostPrice))+row('roi','Average ROI',roi))}
      </section>
      <section class="rd-velocity">
        ${heading('Sales velocity','categories','By category')}
        ${main('days',averageTime(v.dated,true),'Average time to sell')}
        ${share('fast','Sold within 14 days',v.dated.length?100*v.fast/v.dated.length:null,v.speed)}
        ${detail('velocity',timeline||'<p>No recorded selling times in this period.</p>')}
      </section>
    </div>`;
  }
  const expanded=new Set();
  function bindDetails(el){
    el.querySelectorAll('details[data-extra]').forEach(d=>d.ontoggle=()=>{if(!d.isConnected)return; if(d.open)expanded.add(d.dataset.extra);else expanded.delete(d.dataset.extra)});
  }

  function saleSheet(key,m,v,band){
    const {sales,dated,speed,fast}=v,s=m.stats;
    const titles={sales:'Per sale',price:'Average sale price',cost:'Average buy price',profit:'Average gross profit',
      categories:'Sales velocity',days:'Average time to sell',fast:'Sold within 14 days'};
    const title=band?'Time to sell · '+band.label:titles[key];
    const time=band||key==='days'||key==='fast'||key==='categories';
    const rows=band?band.rows:key==='fast'?dated.filter(e=>e.daysToSell<=14):time?dated:sales;
    const average={price:s.avgSale,cost:s.avgCostPrice,profit:s.avgProfit};
    const total=band?salesText(rows.length):key==='fast'?speed:time?averageTime(dated):key==='sales'?salesText(sales.length):sales.length?fmt(average[key]):'—';
    const sum=(label,value)=>`<div class="home-sum-row"><span>${label}</span><strong>${value}</strong></div>`;
    const heading=`<div class="home-panel-total"><span>${rangeText(m.range)}</span><b>${total}</b></div>`;
    let body='';
    if(time&&!band){
      body+=sum('Sold within 14 days',fast+' of '+dated.length);
      if(sales.length!==dated.length)body+='<p>Only sales with both dates recorded are included.</p>';
    }
    if(key==='categories'){
      const groups=new Map();
      for(const ev of dated){
        const cat=ev.item.category||'Uncategorised';
        if(!groups.has(cat))groups.set(cat,[]);
        groups.get(cat).push(ev);
      }
      const cats=Array.from(groups).sort((a,b)=>b[1].length-a[1].length);
      body+=cats.map(([cat,entries],i)=>`<button class="home-entry" onclick="this.closest('#slide-panel')._panelMeta.group(${i})"><span>${name(cat)}<small>${salesText(entries.length)}</small></span><strong>${averageTime(entries)}<small>${within14(entries)} of ${entries.length} within 14d</small></strong></button>`).join('');
      if(!dated.length)body+='<p>No recorded selling times.</p>';
      if(m.period!=='7d')body+=`<button class="home-entry" onclick="showSellThroughBreakdown()"><span>Sell-through<small>Sales and new unsold listings</small></span><strong>${Math.round(s.sellThrough)}%</strong></button>`;
      openPanel(title,`<div class="home-ledger">${heading}${body}</div>`,false,{
        group:i=>saleSheet('group',m,v,{label:cats[i][0],rows:cats[i][1]})
      });
      return;
    }
    const amount=ev=>key==='cost'?Number(ev.item.costPrice)||0:key==='price'?ev.salePrice:ev.profit;
    const ordered=rows.slice().sort((a,b)=>time?a.daysToSell-b.daysToSell:key==='sales'?b.saleDate.localeCompare(a.saleDate):amount(b)-amount(a));
    body+=ordered.map(ev=>{
      const caption=[time?date(ev.snapshot.listedDate)+' – '+date(ev.saleDate,true):date(ev.saleDate,true),
        ev.sale>1?'Sale '+ev.sale:'',ev.snapshot?.isReturned?'Returned':''].filter(Boolean).join(' · ');
      const figure=time?daysText(ev.daysToSell):fmt(amount(ev));
      const note=time?'Sold for '+fmt(ev.salePrice):key==='sales'?'Gross profit':key==='profit'?'Sold for '+fmt(ev.salePrice):fmt(ev.profit)+' profit';
      return `<button class="home-entry" data-month="${esc(ev.month)}" data-item="${esc(ev.item.id)}" onclick="openItemDetail(this.dataset.month,this.dataset.item)"><span>${esc(ev.item.item)}<small>${esc(caption)}${key==='sales'?' · '+fmt(ev.salePrice):''}</small></span><strong>${figure}<small>${note}</small></strong></button>`;
    }).join('');
    openPanel(title,`<div class="home-ledger">${heading}${body}${rows.length?'':'<p>No matching sales in this period.</p>'}</div>`,key==='group');
  }
  function rateSheet(key,m){
    const s=m.stats,refund=key==='refund';
    const events=m.saleEvents;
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
    openPanel(label,`<div class="home-ledger"><div class="home-panel-total"><span>${rangeText(m.range)}</span><b>${figure}</b></div>${sub}${rows||'<p>'+empty+'</p>'}${link}</div>`,false);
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
    const previous=el.querySelector('.rd-plot');
    // A refresh may replace the plot while a keyboard user is reading a value.
    // Restore only an open readout for the same period, never a dismissed tip.
    const active=document.activeElement;
    const focusedPoint=previous?.dataset.period===m.period && previous.contains(active) &&
      active.matches('.rd-hit') && previous.querySelector('.rd-tooltip:not([hidden])')
      ? Number(active.dataset.index) : -1;
    previous?._stop?.();
    // Keep the reporting-period control mounted as the figures change.
    const periodName=m.periods.find(p=>p.key===m.period)?.label||'Reporting period';
    if(!el.querySelector('.rd-dash')){
      el.innerHTML=`<div class="rd-dash">
        <div class="rd-top">
          <div class="rd-heading"><h1>Dashboard</h1><span aria-live="polite"></span></div>
          <button class="rd-period" aria-haspopup="menu" aria-expanded="false"></button>
        </div>
        <div class="rd-grid"></div></div>`;
    }
    const period=el.querySelector('.rd-period');
    const span=rangeText(m.range);
    const label=m.period.endsWith('_fy')||!span?periodName:span.replace(/ \d{4}/g,'');
    el.querySelector('.rd-heading span').textContent=span;
    period.setAttribute('aria-label','Reporting period, '+periodName+(span?', '+span:''));
    period.value=m.period;
    period.innerHTML=icon('calendar',17)+esc(label)+icon('down',16);
    period.onclick=()=>periodDialog(period,m);
    period.onkeydown=e=>{
      if(!closePeriod&&!e.defaultPrevented&&['ArrowDown','ArrowUp'].includes(e.key)){
        e.preventDefault();periodDialog(period,m);
      }
    };
    const velocity=velocityModel(m);
    el.querySelector('.rd-grid').innerHTML=`
      <section class="rd-card rd-hero" aria-label="Sales performance">${summary(m)}</section>
      <section class="rd-card rd-cats"></section>
      <section class="rd-card rd-sales"></section>
      <section class="rd-card rd-stock">${stock(m)}</section>
      ${saleCards(m,velocity)}`;
    bindDetails(el);
    el.querySelector('.rd-rates-toggle').onclick=()=>rateSheet('refund',m);
    el.querySelectorAll('[data-sale-detail]').forEach(btn=>btn.onclick=()=>{
      const key=btn.dataset.saleDetail;
      if(key==='roi')rateSheet(key,m);else saleSheet(key,m,velocity);
    });
    el.querySelectorAll('[data-days]').forEach(btn=>btn.onclick=()=>saleSheet('band',m,velocity,velocity.bands[btn.dataset.days]));
    el.querySelectorAll('[data-metric]').forEach(btn=>btn.onclick=()=>window.openDashboardMetric(btn.dataset.metric,m));
    const chartHost=el.querySelector('.rd-chart');
    const daily=m.period==='30d' && window.retradeDaily30?.();
    const trend=daily ? {...m,labels:daily.labels,revenue:daily.rev,profit:daily.profit,
      refunds:daily.refunds,returnCounts:daily.counts,actions:daily.handlers} : m;
    window.__chartClickHandlers=trend.actions;
    const draw=()=>{
      chartHost.querySelector('.rd-plot')?._stop?.();
      window.paintNestedRevenueChart(chartHost,trend,chart);
      window.revealTrend?.(el,m.period,chart);
    };
    el.querySelectorAll('[data-chart]').forEach(b=>b.onclick=()=>{
      if(chart===b.dataset.chart)return;
      chart=b.dataset.chart;
      el.querySelectorAll('[data-chart]').forEach(t=>t.setAttribute('aria-pressed',String(t===b)));
      draw();
    });
    categories(el.querySelector('.rd-cats'),m);
    salesList(el.querySelector('.rd-sales'),m);
    draw();
    if(focusedPoint>=0)chartHost.querySelectorAll('.rd-hit')[focusedPoint]?.focus({preventScroll:true});
  };
})();
