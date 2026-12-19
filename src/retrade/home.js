// Dashboard presentation only. All values and chart datasets come from renderSummary.
(function(){
  const date=(iso,withYear=false)=>new Date(iso+'T12:00:00Z').toLocaleDateString('en-GB',{
    day:'numeric',month:'short',year:withYear?'numeric':undefined,timeZone:'UTC'
  });
  function periodText({from,to}){
    if(!from||!to)return '';
    if(from.slice(0,4)!==to.slice(0,4)){
      return date(from,true).replace(/ 20(\d\d)$/, ' $1')+'–'+date(to,true).replace(/ 20(\d\d)$/, ' $1');
    }
    const start=from.slice(0,7)===to.slice(0,7)?Number(from.slice(8)):date(from,from.slice(0,4)!==to.slice(0,4));
    return start+'–'+date(to,true);
  }
  // Show the figure that was tapped first. Keep returns as separate dated
  // entries and use the same post-refund totals as the original panels.
  function inspectMetric(key,{range,stats,grossStats:g,grossDeltas,deltas}){
    const revenue=key==='revenue',margin=key==='margin';
    const title=revenue?'Gross revenue':margin?'Gross margin':'Gross profit';
    const events=getSaleEventsInRange(range.from,range.to).slice().sort((a,b)=>b.saleDate.localeCompare(a.saleDate));
    const gross=revenue?g.revenue:g.profit;
    const adjusted=revenue?stats.totalRev:stats.grossProfit;
    const line=(label,value)=>'<div class="home-sum-row"><span>'+label+'</span><strong>'+value+'</strong></div>';
    const change=Math.round((adjusted-gross)*100)/100;
    const total=margin?(g.revenue?g.margin.toFixed(1)+'%':'—'):fmt(gross);
    let details='';
    if(margin){
      details=line('Gross profit',fmt(g.profit))+line('Gross revenue',fmt(g.revenue))+
        '<p>Gross profit divided by gross revenue, before refunds and overheads. Larger sales carry more weight.</p>';
    }else if(change||events.some(e=>e.isReturnAdjustment)){
      details=line(revenue?'Refunds':'Returns and adjustments',fmt(change))+
        line(revenue?'Net revenue':'Profit after adjustments',fmt(adjusted));
    }
    if(revenue)details+='<p>Gross revenue includes any postage you receive. Refunds appear separately on the date you paid them.</p>';
    else if(!margin)details+='<p>Gross profit deducts item and parts costs, selling fees, packing, delivery and any partner share from revenue. It excludes refunds and overheads.</p>';
    const delta=grossDeltas?.[key];
    if(Number.isFinite(delta)&&(!margin||g.revenue)){
      details+=line(esc(deltas?.label?.replace('prev ','previous ')||'Change from previous period'),(delta>0?'+':'')+delta.toFixed(1)+(margin?' pp':'%'));
    }
    const rows=events.filter(ev=>!margin||!ev.isReturnAdjustment).map(ev=>{
      const refund=ev.isReturnAdjustment,breakdown=_saleBreakdown(ev);
      const sale=Number(breakdown.salePrice||0)+Number(breakdown.postage||0);
      const profit=Number(breakdown.netProfit||0);
      const amount=margin?(sale?profit/sale*100:null):revenue?(refund?Number(ev.salePrice||0):sale):profit;
      const saleNo=refund?ev.returnEntry?.saleNo:ev.sale;
      const platform=PLATFORMS[breakdown.platform]?.short||breakdown.platform;
      const caption=[date(ev.saleDate),platform,refund?'Refund':saleNo>1?'Sale '+saleNo:''].filter(Boolean).join(' · ');
      const value=amount===null?'—':margin?amount.toFixed(1)+'%':fmt(amount);
      const more=margin?'<small>'+fmt(profit)+' / '+fmt(sale)+'</small>':'';
      return '<button type="button" class="home-entry" data-month="'+esc(ev.month)+'" data-item="'+esc(ev.item.id)+'" onclick="openItemDetail(this.dataset.month,this.dataset.item)">'+
        '<span>'+esc(ev.item.item)+'<small>'+esc(caption)+'</small></span>'+
        '<strong class="'+(amount<0?'negative':'')+'">'+value+more+'</strong></button>';
    }).join('');
    const body='<div class="home-ledger"><div class="home-panel-total"><span>'+periodText(range)+'</span><b>'+total+'</b></div>'+
      details+(rows||'<p>No sales in this period.</p>')+'</div>';
    openPanel(title,body);
  }
  window.openDashboardMetric=inspectMetric;
})();
