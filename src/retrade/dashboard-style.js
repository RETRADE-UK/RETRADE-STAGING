// Per-account dashboard appearance on this device. Theme uses the app's existing preference.
(()=>{
  'use strict';
  const root=document.documentElement;
  const options=[
    ['tint','Tint','An even tint behind each section.'],
    ['fade','Fade','A light diagonal wash of colour.'],
    ['plain','Plain','A fine outline with no fill.']
  ];
  const brand='<span class="ds-brand"><svg viewBox="0 0 811 946" aria-hidden="true"><use href="#rt-mark"/></svg><i>RE<span>TRADE</span></i></span>';
  const arrow='<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10h14m-6-6 6 6-6 6"/></svg>';
  const iconTheme='<svg width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" fill="none" stroke-linecap="round" aria-hidden="true"><g class="sun"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></g><path class="moon" d="M21 13A9 9 0 1 1 11 3a8 8 0 0 0 10 10Z"/></svg>';
  let account=null, picker=null;
  const valid=style=>options.some(([id])=>id===style);
  const active=owner=>owner&&account===owner&&owner.id===_currentUserId&&!_previewMode&&!_pwRecovery;

  function apply(style){
    root.dataset.dashboardStyle=style;
    document.querySelectorAll('[data-ap-style]').forEach(t=>t.setAttribute('aria-pressed',String(t.dataset.apStyle===style)));
  }

  function reset(){
    account=null;
    if(picker){
      picker.close();
      picker.remove();
      picker=null;
    }
    apply('tint');
  }

  function begin(id,offer){
    reset();
    setupAppearance();
    if(!id||id!==_currentUserId||_previewMode||_pwRecovery)return;
    const key=_ownedPreferenceKey('rt-dashboard-style');
    let stored;
    try{stored=localStorage.getItem(key);}catch(_){}
    account={id,key,offer:offer&&!valid(stored),profile:false,layout:false};
    if(valid(stored))apply(stored);
  }

  function choose(style,owner=account){
    if(!valid(style))return;
    if(_previewMode){apply(style);return;}
    if(!active(owner))return;
    owner.offer=false;
    apply(style);
    // A device preference never changes business settings or queues a cloud write.
    try{localStorage.setItem(owner.key,style);}catch(_){}
  }

  function themePreference(pref){
    if(!_previewMode)return setThemePref(pref);
    // Isolated previews can exercise the controls without changing the device preference.
    _applyResolvedTheme(_resolveTheme(pref));
    _updateThemePrefButtons(pref);
  }

  // Settings hydration and the first usable layout can finish in either order.
  function ready(id,part){
    const owner=account;
    if(!active(owner)||owner.id!==id||!owner.offer)return;
    if(part==='profile')owner.profile=true;
    if(part==='layout')owner.layout=true;
    if(!owner.profile||!owner.layout)return;
    owner.offer=false;
    if(typeof HTMLDialogElement==='undefined'||document.querySelector('dialog[open],#slide-panel.on'))return;
    // A failed preview must never interrupt sign-in or the realtime handoff.
    try{open(owner);}catch(error){
      picker?.close();
      picker?.remove();
      picker=null;
      console.warn('Dashboard preview unavailable',error);
    }
  }

  function open(owner){
    const el=picker=document.createElement('dialog'),selected=root.dataset.dashboardStyle;
    el.className='ds-picker';
    el.setAttribute('aria-labelledby','ds-title');
    // Fixed examples keep the preview useful for an empty account. Nothing is
    // copied from a previous dashboard, and no sample record enters the workspace.
    const chartData={
      labels:Array.from({length:30},(_,i)=>i<12?(i+19)+' Nov':(i-11)+' Dec'),
      revenue:[268.99,91,0,116,0,139,0,52,0,234,0,48,198,0,137,48,42,43,129,56,239,73,0,74,168,82,32,118,133,251.67],
      profit:[113.13,52,0,53,0,64,0,35,0,101,0,30,99,0,68,30,25,27,69,35,114,50,0,49,111.25,44,20,47,58.37,96.70],
      refunds:[218,0,0,0,48,79]
    };
    const sales=[
      {item:'Canon EOS 700D + 18–55mm',category:'Cameras'},
      {item:'Sony WH-1000XM4 headphones',category:'Audio'}
    ];
    const total=k=>fmt(chartData[k].reduce((a,b)=>a+b,0)).replace(/(\.\d{2})$/,'<small>$1</small>');
    el.innerHTML=`<form class="ds-stage">
      <div class="ds-lead">${brand}<button type="button" class="ds-theme" aria-label="Switch colour theme" title="Switch colour theme">${iconTheme}</button></div>
      <div class="ds-intro"><h1 id="ds-title">Choose your dashboard</h1><p>Change this later in Appearance.</p></div>
      <div class="ds-options" role="radiogroup" aria-labelledby="ds-title">${options.map(([id,title,desc])=>`
        <label class="ds-option ds-${id}"><input type="radio" name="design" value="${id}" ${selected===id?'checked autofocus':''} aria-label="${title}"><span><b class="ds-name">${title}</b><small>${desc}</small></span>
          <svg class="ds-check" width="21" height="21" viewBox="0 0 22 22" aria-hidden="true"><circle cx="11" cy="11" r="9.5"/><path d="m7 11 2.6 2.7 5.6-6" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </label>`).join('')}
      </div>
      <div class="ds-visual" aria-label="Dashboard preview with sample data">
        <div class="ds-demo-title"><strong>Dashboard</strong><span>Sample data &middot; 30 days</span></div>
        <div class="ds-box">
          <div class="ds-demo-totals"><div><span><i class="rd-income"></i>Gross revenue</span><b>${total('revenue')}</b></div><div><span><i class="rd-profit"></i>Gross profit</span><b>${total('profit')}</b></div></div>
          <div class="rd-chart" inert aria-hidden="true"></div>
        </div>
        <div class="ds-box ds-history"><h3>Recent sales</h3>
          ${sales.map((sale,i)=>`<div class="ds-transaction"><span class="rd-photo"></span>
            <span><b>${sale.item}</b><small>eBay &middot; ${chartData.labels[29-i]}</small></span>
            <strong>+${fmt(chartData.profit[29-i])}</strong></div>`).join('')}
        </div>
      </div>
      <div class="ds-actions"><button class="ds-submit" type="submit">Continue ${arrow}</button></div>
    </form>`;
    document.body.append(el);
    if(window.itemPhoto?.visual)el.querySelectorAll('.rd-photo').forEach((box,i)=>box.append(window.itemPhoto.visual(sales[i])));
    const form=el.querySelector('form');
    el.addEventListener('keydown',()=>form.classList.add('ds-keyboard'));
    const change=()=>{el.dataset.style=form.elements.design.value;};
    form.addEventListener('change',change);
    el.querySelector('.ds-theme').onclick=()=>themePreference(root.dataset.theme==='dark'?'light':'dark');
    form.addEventListener('submit',e=>{
      e.preventDefault();
      choose(form.elements.design.value,owner);
      el.close();
    });
    // Escape or the device Back action accepts the default.
    el.addEventListener('cancel',()=>choose(selected,owner));
    el.addEventListener('close',()=>{
      el.querySelector('.rd-plot')?._stop?.();
      el.remove();
      if(picker===el)picker=null;
    },{once:true});
    change();
    el.showModal();
    window.paintNestedRevenueChart?.(el.querySelector('.rd-chart'),chartData,'bars');
  }

  const symbols={
    light:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>',
    dark:'<path d="M20.8 13.1A9 9 0 0 1 10.9 3.2 9 9 0 1 0 20.8 13.1Z"/>',
    system:'<rect x="2" y="3.5" width="20" height="13.5" rx="2.5"/><path d="M8.5 21h7M12 17v4"/>'
  };
  function appearanceControls(){
    const box=document.createElement('section');
    box.className='ap-controls';
    box.setAttribute('aria-label','Appearance');
    const themes=[['light','Light'],['dark','Dark'],['system','System']];
    const group=(theme,label,items)=>`<div class="ap-field">
      <div class="ap-label">${label}</div>
      <div class="ap-picker ${theme?'theme-pref-segmented':'ap-styles'}" role="group" aria-label="${label}">
        ${items.map(([k,title,tip])=>`<button type="button" ${theme?'data-theme-pref':'data-ap-style'}="${k}" aria-pressed="false" title="${tip||(k==='system'?'Match this device':title+' mode')}">
          ${theme?`<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${symbols[k]}</svg>`:`<i class="ap-swatch ap-${k}" aria-hidden="true"></i>`}
          <span>${title}</span>
        </button>`).join('')}
      </div></div>`;
    box.innerHTML='<div class="ap-heading">Appearance</div>'+group(true,'Theme',themes)+group(false,'Dashboard style',options);
    box.addEventListener('click',e=>{
      e.stopPropagation();
      const button=e.target.closest('button');
      if(!button||button.getAttribute('aria-pressed')==='true')return;
      if(button.dataset.themePref)themePreference(button.dataset.themePref);
      else if(button.dataset.apStyle)choose(button.dataset.apStyle);
    });
    box.addEventListener('keydown',e=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      const button=e.target.closest('button');
      if(!button)return;
      const items=[...button.parentNode.children];
      const at=items.indexOf(button);
      const to={ArrowLeft:at-1,ArrowRight:at+1,Home:0,End:items.length-1}[e.key];
      const next=items[(to+items.length)%items.length];
      e.preventDefault();e.stopPropagation();next.focus({preventScroll:true});next.click();
    });
    return box;
  }
  function setupAppearance(){
    if(document.querySelector('.ap-controls'))return;
    const places=['#side-user-settings .side-nav-settings-main','#user-menu-dropdown','#more-sheet-settings'];
    for(const selector of places){
      const panel=document.querySelector(selector);if(!panel)continue;
      panel.classList.add('ap-pane');
      const phone=panel.id==='more-sheet-settings';
      const tablet=panel.id==='user-menu-dropdown';
      const hdr=[...panel.children].find(n=>n.textContent.trim()==='Preferences');
      const secondary=[...panel.children].find(n=>n.textContent.trim()==='Selling Tools');
      const account=[...panel.children].find(n=>n.textContent.trim()==='Account');
      panel.querySelectorAll('.side-nav-settings-theme,#user-menu-theme-row,#more-sheet-theme').forEach(n=>n.remove());
      if(secondary){
        const divider=secondary.previousElementSibling;
        if(divider?.matches('.side-nav-settings-divider,.user-menu-divider'))divider.remove();
        secondary.remove();
      }
      if(account)account.remove();
      const title=hdr||document.createElement('div');
      title.classList.add('ap-subhead');title.textContent='Selling preferences';
      if(!hdr)panel.prepend(title);
      title.before(appearanceControls());
      if(phone){
        const top=panel.firstElementChild;
        top.classList.add('ap-mobile-header');
        const done=document.createElement('button');
        done.className='ap-done';done.type='button';done.textContent='Done';
        done.addEventListener('click',()=>closeMoreSheet());
        top.append(done);
      }else{
        const trigger=document.getElementById(tablet?'user-menu-btn':'side-nav-user-btn');
        const menu=tablet?panel:panel.closest('#side-user-settings');
        const parent=trigger?.closest('.side-user-menu,.user-menu');
        if(!menu||!parent)continue;
        menu.setAttribute('aria-label','Settings');
        menu.setAttribute('role','group');
        trigger.setAttribute('aria-label','Settings');trigger.setAttribute('title','Settings');
        trigger.setAttribute('aria-controls',menu.id);
        trigger.removeAttribute('aria-haspopup');
        const sync=()=>{
          const on=parent.classList.contains('open');
          trigger.setAttribute('aria-expanded',String(on));
          if(on&&!parent.matches('.platform-open,.country-open')&&!menu.contains(document.activeElement))menu.scrollTop=0;
        };
        new MutationObserver(sync).observe(parent,{attributes:true,attributeFilter:['class']});sync();
        // A pointer click on a WebKit button may leave focus outside the popup.
        window.addEventListener('keydown',e=>{
          if(e.key!=='Escape'||!parent.matches('.open')||!trigger.getClientRects().length)return;
          if(document.querySelector('dialog[open],#slide-panel.on'))return;
          e.preventDefault();e.stopPropagation();
          if(parent.matches('.platform-open,.country-open')){
            const field=parent.matches('.country-open')?'country':'platform';
            parent.classList.remove('country-open','platform-open');
            parent.querySelector('[id$="-'+field+'-trigger"]')?.focus({preventScroll:true});
            return;
          }
          if(tablet)closeUserMenu();else closeSideNavSettings();
          trigger.focus({preventScroll:true});
        },true);
      }
    }
    apply(root.dataset.dashboardStyle);
    _updateThemePrefButtons();
  }

  apply('tint');
  window.retradeDashboardStyle={begin,reset,ready};
})();
