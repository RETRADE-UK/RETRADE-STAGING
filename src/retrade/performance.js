(function(){
  'use strict';
  // The same bucket values, labels and snapshot handlers drive both views.
  // A shape-preserving curve avoids new extrema between days.
  function curve(points) {
    const slopes=points.slice(1).map((p,i)=>p[1]-points[i][1]);
    const tangent=points.map((_,i)=>{
      if(!i)return slopes[0]||0;
      if(i===slopes.length)return slopes[i-1];
      const a=slopes[i-1], b=slopes[i];
      return a*b>0 ? 2*a*b/(a+b) : 0;
    });
    return points.reduce((d,[x,y],i)=>{
      if(!i)return `M${x} ${y}`;
      const [l,t]=points[i-1], k=(x-l)/3;
      return d+`C${l+k} ${t+tangent[i-1]/3} ${x-k} ${y-tangent[i]/3} ${x} ${y}`;
    },'');
  }
  // Keep similar peaks on the same ceiling where possible, without buying
  // a whole grid interval for a small loss. Both sides use one £/pixel ratio.
  function extent(peak){
    if(!(peak>0))return 0;
    const unit=10**Math.floor(Math.log10(peak))/2;
    const padded=peak*1.03;
    const rounded=Math.ceil(padded/unit)*unit;
    return rounded<=peak*1.12?rounded:padded;
  }
  window.retradeTrendScale=function(high,low){
    const depth=extent(-low);
    const top=extent(high)||(depth?0:1);
    const span=top+depth;
    const y=value=>100*(top-value)/span;
    const ideal=span/3.25, unit=10**Math.floor(Math.log10(ideal));
    const steps=[1,1.5,2,2.5,3,4,5,6,8,10].map(n=>Math.max(.01,Math.round(n*unit*100)/100));
    const step=steps.reduce((best,n)=>Math.abs(n-ideal)<Math.abs(best-ideal)?n:best);
    const ticks=[0];
    // A short side may fit a half step. Suppress it near zero where the
    // labels would touch. Every tick still uses exactly the same £/pixel.
    for(const [limit,sign] of [[top,1],[depth,-1]]){
      const count=Math.floor(limit/step+1e-9);
      if(!count&&limit>=step/2&&step/2>=span*.14&&Math.round(step*100)%2===0){
        ticks.push(sign*step/2);
      }
      for(let i=1;i<=count;i++)ticks.push(sign*i*step);
    }
    return {ticks:ticks.sort((a,b)=>b-a),y,format:moneyTick};
  };
  const moneyTick=v=>{
    const n=Math.abs(v);
    return (v<0?'−':'')+'£'+(n>=1000000?+(n/1000000).toFixed(2)+'m':n>=1000?+(n/1000).toFixed(2)+'k':+n.toFixed(2));
  };
  // Only a navigation, a new date range or an explicit chart switch should
  // replay. Sync, theme and viewport redraws must not pulse financial figures.
  const lastDraw=new WeakMap(),pending=new WeakMap();
  window.revealTrend=function(page,period,mode){
    const replay=pending.get(page);
    if(replay){
      window.removeEventListener('retrade:boot-reveal',replay);
      pending.delete(page);
    }
    if(!page?.classList.contains('on'))return;
    // Do not spend the initial reveal behind the loading surface.
    if(document.body.classList.contains('rt-real-layout-loading')&&!window.__rtLaunchPerf?.revealAt){
      const start=()=>window.revealTrend(page,period,mode);
      pending.set(page,start);
      window.addEventListener('retrade:boot-reveal',start,{once:true});
      return;
    }
    const key=[window.__rtViewNavigationEpoch,period].join('|');
    const previous=lastDraw.get(page);
    // The viewport and sync handlers can replace a plot mid-animation.
    // Keep one timeline across those replacements instead of restarting it.
    const now=performance.now();
    const resume=previous?.key===key&&previous.mode===mode;
    const draw=resume?previous:{key,mode,start:now,figures:previous?.key!==key};
    lastDraw.set(page,draw);
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const plot=page.querySelector('.rd-plot');
    const animate=timeline(draw.start);
    if(draw.figures){
      const selectors='.rd-primary strong,.rd-compare,.rd-kpi strong,.rd-centre b,.rd-category-list b,.rd-added b,.rd-stock-price strong,.rd-age-list b,.mf-val,.rs-net strong,.rs-metrics strong';
      page.querySelectorAll(selectors).forEach((node,i)=>{
        animate(node,[{opacity:.16,transform:'translateY(7px)'},{opacity:1,transform:'none'}],Math.min(i*32,200),410);
      });
    }
    // The nested SVG is redrawn by its own ResizeObserver, including in
    // the appearance chooser. It resumes this same sequence after resizing.
    if(plot&&!plot.classList.contains('rt-series'))window.revealTrendPlot(plot,draw.start);
  };

  function timeline(start){
    const now=performance.now();
    return function animate(el,frames,delay,duration,easing='cubic-bezier(.22,.68,.3,1)'){
      if(!el.animate||now-start>=delay+duration)return;
      // No forwards fill. Cancelling a reveal always shows the underlying
      // finished result, and the actual numbers remain available to readers.
      const animation=el.animate(frames,{id:'retrade-trend',delay,duration,easing,fill:'backwards'});
      animation.startTime=start;
    };
  }
  window.revealTrendPlot=function(plot,start){
    const animate=timeline(start);
    const n=plot.querySelectorAll('.rd-hit').length;
    const stagger=Math.min(46,390/Math.max(1,n-1));
    const fade=[{opacity:0},{opacity:1}];
    const clip=(inset,box='')=>({clipPath:'inset('+inset+')'+box});
    // Use the bar's own bounds so short bars take just as long as tall ones.
    // Clipping leaves the final geometry and tap targets fixed throughout.
    plot.querySelectorAll('.rd-bar,.rc-bar').forEach(bar=>{
      const series=bar.dataset.series;
      const offset=series==='p'||bar.classList.contains('rd-profit')?50:bar.classList.contains('rd-refund')?90:0;
      const box=series?' fill-box':'';
      const from=bar.matches('.rd-negative,.rc-negative')?'0 0 100% 0':'100% 0 0 0';
      animate(bar,[clip(from,box),clip('0 0 0 0',box)],35+stagger*Number(bar.dataset.index)+offset,425);
    });
    const duration=730;
    plot.querySelectorAll('.rd-line,.rc-traces').forEach(line=>{
      animate(line,[clip('-6px 101% -6px -6px'),clip('-6px -6px -6px -6px')],30,duration,'linear');
    });
    plot.querySelectorAll(':scope > .rd-dot').forEach(dot=>{
      animate(dot,fade,30+duration*parseFloat(dot.style.left)/100,140);
    });
    plot.querySelectorAll('.rc-refunds circle').forEach(dot=>{
      const delay=plot.classList.contains('rd-columns')?280+stagger*Number(dot.dataset.index)
        :30+duration*dot.cx.baseVal.value/dot.ownerSVGElement.viewBox.baseVal.width;
      animate(dot,fade,delay,180);
    });
    const afterActuals=plot.classList.contains('rd-columns')?670+stagger*(n-1):30+duration+110;
    plot.querySelectorAll('.rd-projection,.rc-forecasts:not(:empty)').forEach(group=>{
      animate(group,fade,afterActuals,250);
    });
  };

  window.paintRevenueChart=function(host,model,mode){
    const {labels,revenue,profit,refunds,actions}=model;
    const bars=mode==='bars', n=labels.length;
    if(!n||!actions.some(Boolean)){
      host.innerHTML='<div class="rd-no-sales">No sales or refunds in this period</div>';
      return;
    }
    const forecast=model.period==='current_fy' && model.partialLast
      ? window.retradeMonthForecast?.(revenue,profit) : null;
    const {ticks,y}=window.retradeTrendScale(
      Math.max(0,...revenue,...profit,...refunds,forecast?.rev||0,forecast?.profit||0),
      Math.min(0,...profit,...revenue,forecast?.profit||0,forecast?.rev||0)
    );
    // Reserve space after the last actual point, without adding a fictitious month.
    const tail=forecast&&!bars?Math.min(14,100/n):0;
    const step=bars?100/n:n===1?100:(100-tail)/(n-1);
    const x=i=>n===1?50:(i+(bars ? .5 : 0))*step;
    const axis=ticks.map(v=>
      `<div class="rd-gridline${v===0?' rd-zero':''}" style="top:${y(v)}%"><span class="${moneyTick(v).length>5?'rd-long-tick':''}">${moneyTick(v)}</span></div>`).join('');
    const colour=(id,value)=>'rd-'+id+(value<0?' rd-negative':'');
    const marker=(i,value,cls)=>`<i aria-hidden="true" class="rd-dot ${colour(cls,value)}" style="left:${x(i)}%;top:${y(value)}%"></i>`;
    const barRatio=refunds.some(v=>v>0) ? .245 : .31;
    const barWidth='min('+step*barRatio+'%, 32px)';
    const series=(values,id)=>{
      if(bars){
        // Group the values for a date. Refunds get their own position when present.
        const order=id==='income'?0:id==='profit'?1:2;
        return values.map((v,i)=>{
          // Resolve spacing against the plot. WebKit rounds a thin bar before
          // applying percentage transforms, which can merge adjacent columns.
          const column=order-(refunds[i]>0 ? 1 : .5);
          const offset='calc('+x(i)+'% + '+(column-.5)+' * '+barWidth+' + '+column+' * max(.75px, '+barWidth+' * .18))';
          const base='left:'+offset+';width:'+barWidth+';';
          const span=(a,b)=>base+'top:'+Math.min(y(a),y(b))+'%;height:'+Math.abs(y(a)-y(b))+'%;';
          const actual=v ? `<i aria-hidden="true" data-index="${i}" data-value="${v}" class="rd-bar ${colour(id,v)}" style="${span(0,v)}"></i>` : '';
          if(!forecast||i!==n-1||id==='refund')return actual;
          const projected=id==='income'?forecast.rev:forecast.profit;
          if(Math.abs(projected-v)<.01)return actual;
          return actual+`<i aria-hidden="true" class="rd-projection ${colour(id,projected)}" style="${span(v,projected)}"></i>`;
        }).join('');
      }
      const pts=values.map((v,i)=>[x(i)*10,y(v)*3]);
      const path=curve(pts);
      const fill=path+` L${x(n-1)*10} ${y(0)*3} L${x(0)*10} ${y(0)*3}Z`;
      // Clip the colour change to the axis. The path and its hit areas stay intact.
      const projected=id==='income'?forecast?.rev:forecast?.profit;
      const signed=values.some(v=>v<0)||projected<0;
      const stroke=signed?'url(#rd-signed-'+id+')':'currentColor';
      const extension=Number.isFinite(projected)&&Math.abs(projected-values[n-1])>=.01
        ? `<path class="rd-forecast-line" d="M${pts[n-1].join(' ')} L1000 ${y(projected)*3}" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-dasharray=".1 5" stroke-linecap="round" vector-effect="non-scaling-stroke"/>` : '';
      const split=signed?`<linearGradient id="rd-signed-${id}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="300">
        <stop offset="${y(0)}%" stop-color="currentColor"/>
        <stop offset="${y(0)}%" stop-color="var(--rd-chart-loss)"/>
      </linearGradient>`:'';
      return `<svg class="rd-line rd-${id}" viewBox="0 0 1000 300" preserveAspectRatio="none" aria-hidden="true">
        <defs>${split}<linearGradient id="rd-grad-${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="300">
          <stop offset="0%" stop-color="currentColor" stop-opacity="${id==='income'?.21:.16}"/>
          <stop offset="${y(0)}%" stop-color="currentColor" stop-opacity=".015"/>
          ${signed?`<stop offset="${y(0)}%" stop-color="var(--rd-chart-loss)" stop-opacity=".015"/>
          <stop offset="100%" stop-color="var(--rd-chart-loss)" stop-opacity=".13"/>`:''}
        </linearGradient></defs>
        <path d="${fill}" fill="url(#rd-grad-${id})"/>
        <path d="${path}" fill="none" stroke="${stroke}" stroke-width="${id==='income'?2.6:2.2}" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>
        ${extension}</svg>${marker(n-1,values[n-1],id+' rd-now')}`;
    };
    const labelText=i=>{
      const a=actions[i];
      if(a?.fn==='showRangeSnapshot'&&a.args[1]!==a.args[2]){
        const f=new Date(a.args[1]+'T12:00Z'),t=new Date(a.args[2]+'T12:00Z');
        const opt={month:'short',day:'numeric',timeZone:'UTC'};
        return (f.getUTCMonth()===t.getUTCMonth()?f.getUTCDate():f.toLocaleDateString('en-GB',opt))+'–'+t.toLocaleDateString('en-GB',opt);
      }
      return labels[i];
    };
    const points=labels.map((label,i)=>{
      const description=[labelText(i),'Revenue '+fmt(revenue[i]),'Profit '+fmt(profit[i]),refunds[i]?'Refunds '+fmt(-refunds[i]):'',
        forecast&&i===n-1?'Month forecast, revenue '+fmt(forecast.rev)+', profit '+fmt(forecast.profit):''].filter(Boolean).join(', ');
      // A tap anywhere along the forecast still opens the current month's sales.
      const left=x(i)-step/2;
      const bounds=tail&&i===n-1
        ? `left:${left}%;width:${100-left}%;transform:none;clip-path:none`
        : `left:${bars?i*step:x(i)}%;width:${step}%`;
      return `<button type="button" class="rd-hit" data-index="${i}" tabindex="${i===n-1?0:-1}" aria-disabled="${!actions[i]}" style="${bounds}" aria-label="${esc(description)}"></button>`;
    }).join('');
    host.innerHTML=`<div class="rd-plot${bars?' rd-columns':''}">${axis}${series(revenue,'income')}${series(profit,'profit')}
      ${bars?series(refunds,'refund'):refunds.map((v,i)=>v>0?marker(i,v,'refund'):'').join('')}
      <div class="rd-dates"></div>
      <div class="rd-guide" hidden>${marker(0,0,'income')}${marker(0,0,'profit')}</div>
      ${points}<div class="rd-tooltip" hidden></div></div>`;
    const plot=host.firstElementChild,dates=plot.querySelector('.rd-dates'),tip=plot.querySelector('.rd-tooltip'),guide=plot.querySelector('.rd-guide');
    plot.dataset.period=model.period;
    const targets=plot.querySelectorAll('.rd-hit');
    let current=targets[n-1];
    let lastWidth=-1;
    const drawDates=()=>{
      const width=plot.clientWidth;
      if(!width||width===lastWidth)return;
      lastWidth=width;
      const weekly=model.period==='7d'&&width<460;
      // Reserve whole data slots. An average gap can still put consecutive
      // dates too close together after rounding, especially on tablets.
      const monthly=model.period==='current_fy'||model.period==='prev_fy';
      const spacing=monthly?33:weekly?35:54;
      const stride=Math.max(1,Math.ceil(spacing/(width*step/100)));
      const intervals=Math.max(1,Math.floor((n-1)/stride));
      const ticks=n===1?[0]:Array.from({length:intervals+1},(_,j)=>Math.round(j*(n-1)/intervals));
      dates.innerHTML=ticks.map(i=>{
        const label=weekly?new Date(Date.parse(model.range.from)+i*86400000).toLocaleDateString('en-GB',{weekday:'short',timeZone:'UTC'}):labels[i];
        return `<span style="left:${x(i)}%">${esc(label)}</span>`;
      }).join('');
    };
    drawDates();
    // Keep label changes outside the observer's layout pass, including
    // viewport changes and transitions back from a hidden tab.
    let frame=0;
    const resize=new ResizeObserver(()=>{
      if(!plot.isConnected){plot._stop();return;}
      if(frame||!plot.clientWidth||plot.clientWidth===lastWidth)return;
      frame=requestAnimationFrame(()=>{frame=0;if(plot.isConnected)drawDates()});
    });
    resize.observe(plot);
    plot._stop=()=>{resize.disconnect();if(frame)cancelAnimationFrame(frame);frame=0};
    let index=-1, down=null, moved=false;
    function show(i){
      if(i===index)return;
      index=i;
      const column=(label,value,cls)=>`<span><i class="rd-key ${colour(cls,value)}"></i>${label}</span><b>${fmt(value)}</b>`;
      tip.innerHTML=`<strong>${esc(labelText(i))}</strong>${column('Revenue',revenue[i],'income')}${column('Profit',profit[i],'profit')}${refunds[i]?column('Refunds',-refunds[i],'refund'):''}`;
      if(forecast&&i===n-1)tip.innerHTML+='<strong>Month forecast</strong>'+column('Revenue',forecast.rev,'income')+column('Profit',forecast.profit,'profit');
      guide.style.left=x(i)+'%';
      if(!bars){
        Array.from(guide.children).forEach((dot,j)=>{
          const value=j?profit[i]:revenue[i];
          dot.classList.toggle('rd-negative',value<0);
          dot.style.top=y(value)+'%';dot.style.left='0';
        });
      }
      guide.hidden=bars;
      tip.hidden=false;
      const pos=plot.clientWidth*x(i)/100;
      tip.style.left=Math.min(plot.clientWidth-tip.offsetWidth+10,Math.max(-32,pos+(x(i)<50?13:-tip.offsetWidth-13)))+'px';
    }
    function hide(){tip.hidden=guide.hidden=true;index=-1;down=null}
    const nearest=e=>{
      const box=plot.getBoundingClientRect();
      return Math.max(0,Math.min(n-1,Math.round((e.clientX-box.left)*100/(box.width*step)-(bars ? .5 : 0))));
    };
    plot.addEventListener('pointerdown',e=>{down=e.clientX;moved=false;show(nearest(e))});
    plot.addEventListener('pointermove',e=>{
      if(down!=null&&Math.abs(e.clientX-down)>6)moved=true;
      show(nearest(e));
    });
    plot.addEventListener('pointerleave',hide);
    plot.addEventListener('pointercancel',hide);
    plot.addEventListener('pointerup',e=>{down=null;if(e.pointerType!=='mouse')hide()});
    plot.addEventListener('focusin',e=>{
      if(!e.target.matches('.rd-hit'))return;
      current.tabIndex=-1;
      current=e.target;
      current.tabIndex=0;
      show(+current.dataset.index);
    });
    plot.addEventListener('focusout',hide);
    plot.addEventListener('keydown',e=>{
      if(e.altKey||e.ctrlKey||e.metaKey)return;
      if(e.key==='Escape'){hide();return;}
      const i=+e.target.dataset.index;
      const dest={ArrowRight:i+1,ArrowLeft:i-1,Home:0,End:n-1}[e.key];
      if(Number.isInteger(dest)){
        e.preventDefault();
        targets[Math.max(0,Math.min(n-1,dest))].focus();
      }
    });
    plot.addEventListener('click',e=>{
      const hit=e.target.closest('button.rd-hit');
      if(!hit||hit.getAttribute('aria-disabled')==='true'||(moved&&e.detail))return;
      const a=actions[+hit.dataset.index];
      hide();
      if(a?.fn==='showRangeSnapshot')showRangeSnapshot(labelText(+hit.dataset.index),a.args[1],a.args[2]);
      if(a?.fn==='showMonthSnapshot')showMonthSnapshot(...a.args);
    });
  };
})();
