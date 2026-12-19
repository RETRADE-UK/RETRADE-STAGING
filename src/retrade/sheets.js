// One drag surface per open sheet. Close through the owner's normal cancel
// path, including for a confirmation above another dialog. Never submit on drag.
window.rtSheets=(()=>{
  const phone=matchMedia('(max-width:700px)');
  const smallDashboard=matchMedia('(max-width:600px)');
  const reduced=matchMedia('(prefers-reduced-motion:reduce)');
  const installed=new WeakMap();
  const handles='.rt-sheet-grip,.rt-side-grip,.panel-header,#sold-modal-title,#resale-modal-title,'+
    '#confirm-title,#withdraw-title,.rt-adj-modal-head,.rt-payalloc-modal-head,'+
    '#rt-doc-settlement-picker [role=dialog]>div:first-of-type,dialog header,dialog h2';

  function reset(card){
    installed.get(card)?.abort();
    installed.delete(card);
  }
  function present(card,dismiss,enter=true){
    reset(card);
    const ctrl=new AbortController(),signal=ctrl.signal;
    installed.set(card,ctrl);
    const panel=card.id==='slide-panel',more=card.id==='more-sheet';
    card.removeAttribute('data-rt-swiped');
    card.classList.add('rt-sheet');
    // Keep the same drawer while following the dashboard's detail stack.
    // Independent editors retain their existing device-specific behaviour.
    const drawer=panel&&(!!card.querySelector('.home-ledger')||(!enter&&card.classList.contains('rt-drawer')));
    const narrow=drawer?smallDashboard:phone;
    card.classList.toggle('rt-drawer',drawer);
    if(drawer&&!card.querySelector(':scope > .rt-side-grip')){
      const grip=document.createElement('span');
      grip.className='rt-side-grip';
      grip.setAttribute('aria-hidden','true');
      grip.title='Drag right to close';
      card.prepend(grip);
    }
    if(!drawer)card.querySelector(':scope > .rt-side-grip')?.remove();
    if(!panel&&!card.querySelector(':scope > .rt-sheet-grip')){
      const grip=document.createElement('span');
      grip.className='rt-sheet-grip';
      grip.setAttribute('aria-hidden','true');
      card.prepend(grip);
    }
    let drag,animation,closing=false;
    const translate=(distance,x)=>x?distance+'px 0':'0 '+distance+'px';
    function stop(){
      if(animation){animation.onfinish=null;animation.cancel();animation=null;}
      drag=null;
      card.removeAttribute('data-dragging');
      card.style.removeProperty('translate');
    }
    signal.addEventListener('abort',stop,{once:true});
    function move(from,to,x,ms,done){
      if(reduced.matches||!card.animate){done?.();return;}
      animation=card.animate([{translate:translate(from,x)},{translate:translate(to,x)}],
        {duration:ms,easing:to?'cubic-bezier(.3,0,.7,.4)':'cubic-bezier(.2,.78,.2,1)',fill:'both'});
      animation.onfinish=()=>{
        stop();
        if(!signal.aborted&&card.isConnected)done?.();
      };
    }
    // Layout and focus are synchronous. Stop the entrance as soon as the
    // keyboard starts resizing the viewport so the focused field stays put.
    if(enter&&!more&&!reduced.matches&&(narrow.matches||drawer)){
      const x=!narrow.matches;
      move(x?card.offsetWidth:Math.max(0,innerHeight-card.getBoundingClientRect().top),0,x,210);
      const settle=()=>{if(!drag&&!closing)stop()};
      window.addEventListener('resize',settle,{signal,once:true});
      window.visualViewport?.addEventListener('resize',settle,{signal,once:true});
    }
    function finish(cancel){
      if(!drag)return;
      const {distance,speed,lastTime,x}=drag;
      const size=x?card.offsetWidth:card.offsetHeight;
      const flick=distance>=36&&speed>.65&&performance.now()-lastTime<100;
      const away=!cancel&&(distance>=Math.min(x?(drawer?120:155):126,size*.32)||flick);
      stop();
      if(away){
        closing=true;
        const edge=x?innerWidth:innerHeight;
        const offset=x?card.getBoundingClientRect().left:card.getBoundingClientRect().top;
        move(distance,Math.max(distance,edge-offset),x,165,()=>{
          // Reusable sheets already finished moving. Suppress their usual CSS
          // exit transition until the next open, or they slide out a second time.
          if(panel||more)card.setAttribute('data-rt-swiped','');
          dismiss();
          if(panel&&!card.classList.contains('on')){
            // Commit the closed transform with its transition disabled. A new
            // editor must be visible when it focuses the first input on tap.
            void card.offsetWidth;
            card.removeAttribute('data-rt-swiped');
          }
        });
      }else if(distance)move(distance,0,x,185);
    }
    card.addEventListener('pointerdown',event=>{
      if(!event.isPrimary){finish(true);return;}
      if(closing||event.button!==0||event.target.closest('button,a,input,textarea,select,label,summary,[role=button],[contenteditable=true]'))return;
      const x=!narrow.matches;
      if(x){
        if(!drawer&&(!panel||event.pointerType!=='touch'))return;
        if(event.clientX<card.getBoundingClientRect().left)return;
        // Leave the scrollbar, field text and form controls alone.
        if(event.clientX>=card.getBoundingClientRect().left+card.clientWidth+card.clientLeft)return;
        if(event.pointerType==='mouse'&&!event.target.closest(handles))return;
      }else if(!event.target.closest(handles))return;
      stop();
      if(!x||event.pointerType==='mouse')event.preventDefault();
      (x?card:event.target.closest(handles)).setPointerCapture(event.pointerId);
      drag={pointer:event.pointerId,x,left:event.clientX,top:event.clientY,
        lastTime:performance.now(),distance:0,speed:0};
    },{signal});
    // A fast pull can also start a native fling in Chromium. It then treats
    // the next tap as a scroll stop, even after the dialog has disappeared.
    // Cancel only the touch claimed by a handle, never a button or the form.
    function claimTouch(event){
      if(drag&&!drag.x&&event.cancelable&&event.touches.length===1)event.preventDefault();
    }
    for(const handle of card.querySelectorAll(handles)){
      handle.addEventListener('touchstart',claimTouch,{passive:false,signal});
    }
    card.addEventListener('pointermove',event=>{
      if(drag?.pointer!==event.pointerId)return;
      const dx=event.clientX-drag.left,dy=event.clientY-drag.top;
      const d=drag.x?dx:dy,other=Math.abs(drag.x?dy:dx);
      if(!drag.distance){
        if(other>8&&other>Math.abs(d)||d < -8){finish(true);return;}
        if(d<8)return;
        card.setAttribute('data-dragging','');
      }
      const now=performance.now();
      drag.speed=(d-drag.distance)/Math.max(1,now-drag.lastTime);
      drag.lastTime=now;
      drag.distance=Math.max(0,d);
      card.style.translate=translate(drag.distance,drag.x);
    },{signal});
    for(const type of ['pointerup','pointercancel','lostpointercapture']){
      card.addEventListener(type,event=>{
        if(drag?.pointer===event.pointerId)finish(type!=='pointerup');
      },{signal});
    }
    narrow.addEventListener('change',()=>{if(!closing)stop()},{signal});
  }
  function show(dialog){
    dialog.showModal();
    present(dialog,()=>dialog.close());
    dialog.addEventListener('close',()=>reset(dialog),{once:true});
  }
  return {present,show,reset};
})();
