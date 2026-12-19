(() => {
  'use strict';
  const pound = new Intl.NumberFormat('en-GB', {style:'currency',currency:'GBP'});
  const money = n => pound.format(n);
  const text = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const clamp = (v,lo,hi) => Math.max(lo,Math.min(hi,v));
  const clean = v => Number.isFinite(+v) ? +v : 0;
  const tick = value => {
    const a = Math.abs(value);
    const unit = a >= 1e6 ? 1e6 : a >= 1000 ? 1000 : 1;
    return (value<0?'−':'') + '£' + +(a/unit).toFixed(2) + (unit===1e6?'m':unit===1e3?'k':'');
  };
  // Prefer a readable step size and leave as little blank headroom as possible.
  function scale(hi,lo,compact) {
    let result, best=Infinity;
    const span=Math.max(.01,hi-lo);
    const target=compact?3:4;
    const base=10**Math.floor(Math.log10(span/target));
    for(const factor of [1,1.5,2,2.5,3,4,5,6,8,10,15,20]) {
      const step=Math.max(.01,Math.round(factor*base*100)/100);
      const up=Math.ceil(hi/step-1e-9), down=Math.ceil(-lo/step-1e-9);
      const count=up+down;
      if(count>target+1)continue;
      const score=(count*step-span)/span+.105*Math.abs(count-target);
      if(score<best){result={step,up,down};best=score}
    }
    return result;
  }
  // Monotone cubic interpolation. Do not draw a profit or loss beyond the actual samples.
  function path(pts){
    const slopes=pts.slice(1).map((p,i)=>p[1]-pts[i][1]);
    const tangent=pts.map((_,i)=>{
      if(!i)return slopes[0]||0;
      if(i===slopes.length)return slopes[i-1];
      const a=slopes[i-1], b=slopes[i];
      return a*b>0 ? 2*a*b/(a+b) : 0;
    });
    return pts.reduce((d,[x,y],i)=>{
      if(!i)return `M`+x+' '+y;
      const [l,t]=pts[i-1], k=(x-l)/3;
      return d+` C${l+k} ${t+tangent[i-1]/3} ${x-k} ${y-tangent[i]/3} ${x} ${y}`;
    },'');
  }
  // The dashboard grid is replaced on sync. Keep a single reveal timeline on
  // the page so a redraw continues the current animation without replaying it.
  const reveals=new WeakMap();
  function reveal(plot,svg,baseline){
    const owner=plot.closest('#p-summary')||plot;
    if(owner!==plot&&!owner.classList.contains('on'))return;
    const key=[window.__rtViewNavigationEpoch,plot.dataset.period,plot.dataset.plotMode].join('|');
    const now=performance.now();
    const previous=reveals.get(owner);
    const start=previous?.key===key?previous.start:now;
    reveals.set(owner,{key,start});
    if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    function animate(selector,frames,duration,delay=0){
      const el=svg.querySelector(selector);
      if(!el?.animate||!el.firstElementChild||now-start>=duration+delay)return;
      const animation=el.animate(frames,{id:'retrade-trend',duration,delay,fill:'backwards',easing:'cubic-bezier(.2,.75,.28,1)'});
      animation.startTime=start;
    }
    const full='inset(-6px -6px -6px -6px)';
    animate('.rc-bars',[{clipPath:`inset(${baseline}% -6px ${100-baseline}% -6px)`},{clipPath:full}],360);
    animate('.rc-traces',[{clipPath:'inset(-6px 101% -6px -6px)'},{clipPath:full}],440);
    animate('.rc-refunds',[{opacity:0},{opacity:1}],200,210);
    animate('.rc-forecasts',[{opacity:0},{opacity:1}],200,560);
  }
  let uid=0;
  window.paintNestedRevenueChart=function(host,trend,chart='bars'){
    host.querySelector('.rd-plot')?._stop?.();
    const labels=trend.labels||[],n=labels.length;
    const rev=labels.map((_,i)=>clean(trend.revenue?.[i]));
    const profit=labels.map((_,i)=>clean(trend.profit?.[i]));
    const refund=labels.map((_,i)=>Math.abs(clean(trend.refunds?.[i])));
    const supplied=trend.actions||[];
    const forecast=trend.period==='current_fy'&&trend.partialLast?window.retradeMonthForecast?.(rev,profit):null;
    const full=i=>{
      if(trend.fullLabels?.[i])return trend.fullLabels[i];
      const a=supplied[i];
      if(a?.fn!=='showRangeSnapshot'||a.args[1]===a.args[2])return labels[i];
      const f=new Date(a.args[1]+'T12:00Z'),t=new Date(a.args[2]+'T12:00Z');
      const opt={month:'short',day:'numeric',timeZone:'UTC'};
      return (f.getUTCMonth()===t.getUTCMonth()?f.getUTCDate():f.toLocaleDateString('en-GB',opt))+'–'+t.toLocaleDateString('en-GB',opt);
    };
    const actions=supplied.map((a,i)=>{
      if(typeof a==='function')return a;
      if(a?.fn==='showRangeSnapshot')return ()=>showRangeSnapshot(full(i),a.args[1],a.args[2]);
      if(a?.fn==='showMonthSnapshot')return ()=>showMonthSnapshot(...a.args);
      if(a?.fn==='goToMonth')return ()=>{goToMonth(...a.args);window.scrollTo(0,0)};
    });
    const projR=forecast?.rev, projP=forecast?.profit;
    const changed=(actual,estimate)=>Math.abs(actual-estimate)>.009;
    const predict=Number.isFinite(projR)&&Number.isFinite(projP) && (changed(rev[n-1],projR)||changed(profit[n-1],projP));
    const line=chart==='line';
    const ink={r:'var(--rc-r)',p:'var(--rc-p)',f:'var(--rc-f)'};
    const colour=(key,value)=>value<0?ink.f:ink[key];
    const signed=value=>value<0?' rc-negative':'';
    const id='rc-'+(++uid);
    const plot=document.createElement('div');
    plot.className='rd-plot rt-series'+(line?'':' rd-columns');
    plot.dataset.period=trend.period||'';
    plot.dataset.plotMode=chart;
    host.replaceChildren(plot);
    const hi=Math.max(0,...rev,...profit,...refund,predict?projR:0,predict?projP:0);
    const lo=Math.min(0,...rev,...profit,predict?projR:0,predict?projP:0);
    if(!n||(!hi&&!lo)){
      plot.innerHTML='<div class="rc-empty">No sales or refunds in this period</div>';
      plot._stop=()=>{};
      return;
    }
    let active=-1;
    const buttons=labels.map((_,i)=>{
      let label=[full(i),'Gross revenue '+money(rev[i]),'Gross profit '+money(profit[i])];
      if(refund[i])label.push('Refunds '+money(-refund[i]));
      if(predict&&i===n-1)label.push('Month forecast','gross revenue '+money(projR),'gross profit '+money(projP));
      const enabled=typeof actions[i]==='function';
      if(enabled)active=i;
      return `<button class="rd-hit" type="button" data-index="${i}" tabindex="-1" aria-disabled="${!enabled}" aria-label="${text(label.join(", "))}"></button>`;
    }).join('');
    plot.innerHTML=`<svg class="rc-image" aria-hidden="true" width="100%" height="100%"></svg>${buttons}<div hidden class="rd-tooltip"></div>`;
    const svg=plot.firstElementChild, tip=plot.lastElementChild;
    const targets=plot.querySelectorAll('.rd-hit');
    if(active<0)active=n-1;
    targets[active].tabIndex=0;
    const measure=document.createElement('canvas').getContext('2d');
    let w=0,h=0,positions=[],bounds=[],cross,index=-1,top,base,y,step;
    function draw(){
      const width=plot.clientWidth, height=plot.clientHeight;
      if(!width||!height||(width===w&&height===h))return;
      w=width;h=height;
      const compact=h<215||w<390;
      const font=w<295?11:w<440?11.5:12.5;
      measure.font='450 '+font+'px '+getComputedStyle(plot).fontFamily;
      const size=s=>Math.ceil(measure.measureText(s).width);
      const scaleY=scale(hi,lo,compact);
      const count=scaleY.up+scaleY.down;
      const ticks=Array.from({length:count+1},(_,i)=>tick((scaleY.up-i)*scaleY.step));
      const left=Math.max(...ticks.map(size))+(compact?10:14);
      const right=w-4;
      top=Math.ceil(font*.6)+2;
      const bottom=h-(compact?26:31);
      const dy=(bottom-top)/count;
      base=top+scaleY.up*dy;
      y=v=>base-v/scaleY.step*dy;
      const tail=predict&&line ? Math.min((right-left)*.135,(right-left)/n) : 0;
      step=(right-left-tail)/n;
      const inset=line && n>1?Math.min(step/2,8):step/2;
      const dx=n>1?(right-left-tail-2*inset)/(n-1):0;
      positions=labels.map((_,i)=>left+inset+i*dx);
      bounds=positions.map((x,i)=>i?x-dx/2:left);
      bounds.push(w);
      let grid='',shapes='',projections='',dates='';
      for(let k=0;k<ticks.length;k++){
        const gy=top+k*dy;
        grid+=`<path class="${k===scaleY.up?'rd-zero':''}" d="M${left} ${gy}H${right}" stroke="var(--rd-line,#283143)" stroke-width="1" opacity="${k===scaleY.up?1:.68}"/><text x="${left-(compact?8:12)}" y="${gy+font*.34}" text-anchor="end">${ticks[k]}</text>`;
      }
      const short=labels.map((label,i)=>{
        if(trend.period==='7d'&&w<470&&trend.range?.from)
          return new Date(Date.parse(trend.range.from)+i*86400000).toLocaleDateString('en-GB',{weekday:'short',timeZone:'UTC'});
        return String(label).replace(/\s+20\d\d$/,'').replace(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/i,d=>d.slice(0,3));
      });
      const labelWidths=short.map(size);
      const centre=i=>clamp(positions[i],labelWidths[i]/2+3,w-labelWidths[i]/2-3);
      const gap=short.every(s=>s.length<=4)?6:compact?9:16;
      let chosen=[0];
      const maxLabels=n===7?7:n<=12&&short.every(s=>s.length<=4)?12:w<400?5:w<560?6:w<800?7:9;
      for(let t=Math.min(n,maxLabels);t>1;t--){
        const ids=Array.from({length:t},(_,k)=>Math.round(k*(n-1)/(t-1)));
        if(ids.slice(1).every((i,j)=>centre(i)-centre(ids[j])>=(labelWidths[i]+labelWidths[ids[j]])/2+gap)){
          chosen=ids;break;
        }
      }
      for(const i of chosen)dates+=`<text x="${centre(i)}" y="${h-4}" text-anchor="middle">${text(short[i])}</text>`;
      if(line){
        for(const [key,values,projected] of [['r',rev,projR],['p',profit,projP]]){
          const pts=values.map((v,i)=>[positions[i],y(v)]);
          const d=path(pts), color=ink[key], last=pts[n-1];
          // A trace crosses from profit to loss at the actual zero axis.
          const split=values.some(v=>v<0)||(predict&&projected<0);
          const axis=`gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${top}" y2="${bottom}"`;
          const zero=clamp((base-top)/(bottom-top),0,1);
          const stroke=split?`url(#${id}-signed-${key})`:color;
          shapes+=`<defs>
          ${split?`<linearGradient id="${id}-signed-${key}" ${axis}>
            <stop offset="${zero}" stop-color="${color}"/><stop offset="${zero}" stop-color="${ink.f}"/>
          </linearGradient>`:''}
          <linearGradient id="${id+key}" ${axis}>
            <stop stop-color="${color}" stop-opacity=".18"/><stop offset="${zero}" stop-color="${color}" stop-opacity=".008"/>
            ${split?`<stop offset="${zero}" stop-color="${ink.f}" stop-opacity=".008"/><stop offset="1" stop-color="${ink.f}" stop-opacity=".14"/>`:''}
          </linearGradient></defs>
          <path fill="url(#${id+key})" d="${d}L${last[0]} ${base}H${pts[0][0]}Z"/>
          <path class="rc-line" data-series="${key}" d="${d}" color="${color}" fill="none" stroke="${stroke}" stroke-width="${compact?2:2.4}" stroke-linecap="round" stroke-linejoin="round"/>`;
          if(predict&&changed(values[n-1],projected)){
            projections+=`<path class="rd-forecast-line${signed(projected)}" data-series="${key}" d="M${last.join(' ')}L${right} ${y(projected)}" color="${colour(key,projected)}" stroke="${stroke}" fill="none" stroke-width="2" stroke-linecap="round" stroke-dasharray="5 5"/>`;
          }
          shapes+=`<circle class="rc-now${signed(values[n-1])}" data-series="${key}" cx="${last[0]}" cy="${last[1]}" r="4" color="${colour(key,values[n-1])}" fill="currentColor" stroke="var(--rc-bg)" stroke-width="1.4"/>`;
        }
      }else{
        // Both series share zero. The narrower inset always expresses the actual profit,
        // never a second value stacked on the revenue.
        const bar=(cx,bw,v,series,i,alpha=1)=>{
          if(!v)return '';
          const end=y(v),sign=v>0?1:-1;
          const r=Math.min(bw*.33,Math.abs(base-end)*.5,compact?3:4);
          const x0=cx-bw/2,x1=x0+bw;
          return `<path class="rc-bar${signed(v)}" data-index="${i}" data-series="${series}" data-value="${v}" opacity="${alpha}" color="${colour(series,v)}" fill="currentColor" d="M${x0} ${base}V${end+r*sign}Q${x0} ${end} ${x0+r} ${end}H${x1-r}Q${x1} ${end} ${x1} ${end+r*sign}V${base}Z"/>`;
        };
        positions.forEach((cx,i)=>{
          const width=Math.min(step*(step<16?.81:step<30?.73:.63),46);
          const prWidth=width*.57;
          if(predict&&i===n-1){
            for(const [bw,v,actual,key] of [[width,projR,rev[i],'r'],[prWidth,projP,profit[i],'p']]){
              if(!changed(actual,v))continue;
              // A falling projection can sit inside its actual bar. A thin
              // contrasting backing keeps the dashed boundary legible there.
              const d=`M${cx-bw/2} ${y(actual)}V${y(v)}h${bw}V${y(actual)}`;
              projections+=`<path d="${d}" stroke="var(--rc-bg)" stroke-width="2.6" opacity=".7" fill="none"/>
                <path class="rc-projection${signed(v)}" data-series="${key}" d="${d}" color="${colour(key,v)}" stroke="currentColor" stroke-width="1.4" stroke-dasharray="4 3" fill="none"/>`;
            }
          }
          shapes+=bar(cx,width,rev[i],'r',i,.97);
          shapes+=bar(cx,prWidth,profit[i],'p',i);
        });
      }
      const markers=refund.map((v,i)=>v?
        `<circle data-index="${i}" data-series="f" data-value="${v}" cx="${positions[i]}" cy="${y(v)}" r="${compact?3.8:4.9}" color="${ink.f}" fill="currentColor" stroke="var(--rc-bg)" stroke-width="1.5"/>`:'').join('');
      svg.setAttribute('viewBox',`0 0 ${w} ${h}`);
      svg.innerHTML=`<g class="rc-grid" font-size="${font}">${grid}</g>
        <g class="rc-dates" font-size="${font}">${dates}</g>
        <g class="${line?"rc-traces":"rc-bars"}">${shapes}</g>
        <g class="rc-forecasts">${projections}</g>
        <g class="rc-refunds">${markers}</g>
        <g class="rc-cross" hidden></g>`;
      cross=svg.lastElementChild;
      targets.forEach((el,i)=>Object.assign(el.style,{top:'0',left:bounds[i]+'px',width:(bounds[i+1]-bounds[i])+'px',height:'100%'}));
      if(index>=0)show(index,true);
      if(!waiting)startReveal();
    }
    function show(i,force=false) {
      if(!w||i<0||i>=n||(!force&&i===index))return;
      index=i;
      const x=positions[i];
      const row=(name,v,key)=>`<span><i class="rd-key${signed(v)}" data-series="${key}" style="border-radius:${key==='f'?'50%':'2px'};color:${colour(key,v)}"></i>${name}</span><b>${money(v)}</b>`;
      tip.innerHTML=`<strong>${text(full(i))}</strong>`+row('Gross revenue',rev[i],'r')+row('Gross profit',profit[i],'p')
        +(refund[i]?row('Refunds',-refund[i],'f'):'')
        +(predict&&i===n-1?'<strong>Month forecast</strong>'+row('Gross revenue',projR,'r')+row('Gross profit',projP,'p'):'');
      tip.hidden=false;
      tip.style.left=clamp(x+(x<w*.5?12:-tip.offsetWidth-12),0,w-tip.offsetWidth)+'px';
      tip.style.top=Math.min(1,h-tip.offsetHeight)+'px';
      cross.removeAttribute('hidden');
      cross.innerHTML=`<path d="M${x} ${top}V${h-25}" stroke="var(--rc-label)" opacity=".66" stroke-width="1" stroke-dasharray="4 4"/>`
        +(line?[[rev[i],'r'],[profit[i],'p']].map(([v,key])=>`<circle cx="${x}" cy="${y(v)}" r="4" fill="${colour(key,v)}" stroke="var(--rc-bg)" stroke-width="1.5"/>`).join(''):'');
    }
    function hide(){index=-1;tip.hidden=true;cross?.setAttribute('hidden','')}
    const at=e=>{
      const x=e.clientX-plot.getBoundingClientRect().left;
      return x<bounds[0]?-1:bounds.findIndex(edge=>edge>x)-1;
    };
    let down=null,blocked=false;
    plot.addEventListener('pointerdown',e=>{
      if(e.button!==0)return;
      down={x:e.clientX,y:e.clientY,t:performance.now()};blocked=false;show(at(e));
    });
    plot.addEventListener('pointermove',e=>{
      if(down&&Math.hypot(e.clientX-down.x,e.clientY-down.y)>7)blocked=true;
      const i=at(e);
      if(i>=0)show(i);else hide();
    });
    plot.addEventListener('pointerup',e=>{
      if(down&&e.pointerType!=='mouse'&&performance.now()-down.t>280)blocked=true;
      down=null;if(e.pointerType!=='mouse')hide();
    });
    plot.addEventListener('pointerleave',hide);
    plot.addEventListener('pointercancel',()=>{down=null;blocked=true;hide()});
    plot.addEventListener('focusin',e=>{
      if(!e.target.matches('.rd-hit'))return;
      targets[active].tabIndex=-1;active=+e.target.dataset.index;targets[active].tabIndex=0;
      show(active);
    });
    plot.addEventListener('focusout',hide);
    plot.addEventListener('keydown',e=>{
      if(e.altKey||e.metaKey||e.ctrlKey)return;
      if(e.key==='Escape'){hide();return}
      const next={ArrowRight:active+1,ArrowLeft:active-1,Home:0,End:n-1}[e.key];
      if(Number.isInteger(next)){e.preventDefault();targets[clamp(next,0,n-1)].focus({preventScroll:true})}
    });
    plot.addEventListener('click',e=>{
      const btn=e.target.closest('.rd-hit');
      if(!btn||btn.getAttribute('aria-disabled')==='true'||(blocked&&e.detail))return;
      const i=+btn.dataset.index;
      hide();actions[i](i);
    });
    let waiting=document.body.classList.contains('rt-real-layout-loading')&&!window.__rtLaunchPerf?.revealAt;
    function startReveal(){
      waiting=false;
      if(plot.isConnected&&h)reveal(plot,svg,100*base/h);
    }
    if(waiting)window.addEventListener('retrade:boot-reveal',startReveal,{once:true});
    draw();
    const observer=new ResizeObserver(()=>plot.isConnected?draw():plot._stop());
    observer.observe(plot);
    plot._stop=()=>{
      // Core calls _stop before renderRetradeHome reads the open tooltip to
      // restore keyboard focus. Release observers without mutating that state.
      observer.disconnect();
      window.removeEventListener('retrade:boot-reveal',startReveal);
    };
  };
})();
