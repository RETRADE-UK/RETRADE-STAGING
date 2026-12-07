/* RETRADE PWA lifecycle / resume coordinator v1.5.38
 * Keeps an already-booted app visually alive across iOS suspend/resume and
 * asks the service worker to keep the current shell/scripts warm.
 *
 * Saves view/scroll preferences through their existing owners before mobile
 * suspension, and opportunistically requests durable storage for installed PWAs.
 * It never mutates business data, accounting state, auth state or sync state.
 */
(function(){
  'use strict';
  if(window.__rtLifecycle1491)return;
  window.__rtLifecycle1491=true;

  var root=document.documentElement;
  var hiddenAt=0;
  var resumeTimer=0;
  var warmTimer=0;
  var lastWarmAt=0;
  var lastResumeAt=0;
  var storageTimer=0;
  var storageChecked=false;

  function now(){return Date.now();}
  function build(){return String(window.__rtBuildId||'');}
  function body(){return document.body||null;}
  function genuineBootInProgress(){
    var b=body();
    return !!(b&&b.classList.contains('rt-real-layout-loading'));
  }
  function hasBooted(){
    return root.classList.contains('rt-app-awake')||(!root.classList.contains('rt-app-cold')&&document.readyState==='complete');
  }

  function rememberView(){
    // Auth/boot placeholders must not replace the user's last usable view.
    if(!window.__rtLaunchSettled||window.__rtLaunchDestination!=='dashboard'||genuineBootInProgress())return;
    try{if(typeof _saveTabScroll==='function')_saveTabScroll();}catch(_){}
    try{if(typeof _saveUIState==='function')_saveUIState();}catch(_){}
  }

  function installed(){
    try{return navigator.standalone===true||!!(window.matchMedia&&window.matchMedia('(display-mode: standalone)').matches);}catch(_){return false;}
  }
  function storageSoon(){
    if(storageChecked||storageTimer||!installed())return;
    if(!window.__rtLaunchSettled||window.__rtLaunchDestination!=='dashboard')return;
    storageTimer=setTimeout(function(){
      storageTimer=0;
      if(document.visibilityState==='hidden'||!window.__rtLaunchSettled||window.__rtLaunchDestination!=='dashboard')return;
      storageChecked=true;
      var storage;try{storage=navigator.storage;}catch(_){return;}
      if(!storage)return;
      // Diagnostics are in memory only; estimates include browser overhead and
      // are not a promise of available disk space or permanent retention.
      var stats=window.__rtStorageDiagnostics={checkedAt:now(),persisted:null};
      try{
        if(typeof storage.estimate==='function')Promise.resolve(storage.estimate()).then(function(estimate){
          if(estimate&&typeof estimate.usage==='number')stats.usageBytes=estimate.usage;
          if(estimate&&typeof estimate.quota==='number')stats.quotaBytes=estimate.quota;
        }).catch(function(){});
      }catch(_){}
      try{
        var persisted=typeof storage.persisted==='function'?storage.persisted():null;
        Promise.resolve(persisted).then(function(granted){
          if(typeof granted==='boolean')stats.persisted=granted;
          if(granted===true||typeof storage.persist!=='function'||document.visibilityState==='hidden')return;
          // A refusal is normal. Retry no more than weekly across launches,
          // and never on each focus/foreground event. Blocked storage still
          // permits one best-effort attempt in this document.
          var key='rt-storage-persist-at-v1',at=now(),last=0;
          try{last=Number(localStorage.getItem(key))||0;}catch(_){}
          if(last>0&&at>=last&&at-last<7*24*60*60*1000)return;
          try{localStorage.setItem(key,String(at));}catch(_){}
          return Promise.resolve(storage.persist()).then(function(result){stats.persisted=result===true;});
        }).catch(function(){});
      }catch(_){}
    },1200);
  }

  function warmSoon(delay){
    if(lastWarmAt&&now()-lastWarmAt<5*60*1000)return;
    if(warmTimer)clearTimeout(warmTimer);
    warmTimer=setTimeout(function(){
      warmTimer=0;
      if(window.__rtLaunchDestination!=='dashboard'||!window.__rtLaunchSettled)return;
      lastWarmAt=now();
      try{
        if(!('serviceWorker' in navigator))return;
        navigator.serviceWorker.ready.then(function(reg){
          var target=(navigator.serviceWorker.controller)||(reg&&reg.active);
          if(target)target.postMessage({type:'RT_WARM_STATIC',build:build(),saveData:!!(navigator.connection&&navigator.connection.saveData)});
        }).catch(function(){});
      }catch(_){}
    },Math.max(0,Number(delay)||0));
  }

  function refreshChrome(){
    try{if(typeof handleNavResize==='function')handleNavResize();}catch(_){}
    try{if(typeof _syncFabVisibility==='function')_syncFabVisibility();}catch(_){}
  }

  function fastResume(reason){
    if(lastResumeAt&&now()-lastResumeAt<100)return;
    lastResumeAt=now();

    if(genuineBootInProgress()||!hasBooted()){
      warmSoon(120);
      return;
    }
    var b=body();if(!b)return;

    /* These classes are boot-only visual choreography. If WebKit restores an
       in-memory page while one was left behind, keeping it can leave a dark
       compositing frame until the next render. The real active page stays put. */
    root.classList.remove('rt-app-cold','rt-motion-prep');
    root.classList.add('rt-app-awake','rt-resume-fast');
    b.classList.remove('rt-launch-long','rt-launch-shell','rt-launch-waking');
    b.setAttribute('data-rt-resume-reason',String(reason||'resume'));

    requestAnimationFrame(function(){
      refreshChrome();
      requestAnimationFrame(function(){
        root.classList.remove('rt-resume-fast');
        b.removeAttribute('data-rt-resume-reason');
      });
    });
    warmSoon(30);
    storageSoon();

    if(resumeTimer)clearTimeout(resumeTimer);
    resumeTimer=setTimeout(function(){root.classList.remove('rt-resume-fast');},500);
  }

  function installStyle(){
    if(document.getElementById('rt-lifecycle-style'))return;
    var s=document.createElement('style');s.id='rt-lifecycle-style';
    s.textContent='\
      html.rt-resume-fast,html.rt-resume-fast body{background:var(--bg)!important;}\
      html.rt-resume-fast .page.on{opacity:1!important;visibility:visible!important;transform:none!important;animation:none!important;transition:none!important;}\
      html.rt-resume-fast #bottom-nav,html.rt-resume-fast .bottom-nav,html.rt-resume-fast #fab-dial,html.rt-resume-fast #search-fab{opacity:1!important;visibility:visible!important;animation:none!important;transition:none!important;}\
    ';
    document.head.appendChild(s);
  }

  function onVisibility(){
    if(document.visibilityState==='hidden'){
      hiddenAt=now();
      rememberView();
      return;
    }

    var slept=hiddenAt?now()-hiddenAt:0;
    hiddenAt=0;
    fastResume(slept>1500?'foreground':'visible');
  }

  installStyle();
  document.addEventListener('visibilitychange',onVisibility,{passive:true});
  window.addEventListener('pageshow',function(ev){
    if(ev&&ev.persisted)fastResume('pageshow-cache');
    else warmSoon(250);
  },{passive:true});
  window.addEventListener('focus',function(){
    if(hiddenAt||document.visibilityState==='visible')fastResume('focus');
  },{passive:true});
  window.addEventListener('pagehide',function(){hiddenAt=now();rememberView();},{passive:true});
  window.addEventListener('retrade:launch-settled',function(){warmSoon(180);storageSoon();});
  window.addEventListener('retrade:motion-ready',function(){warmSoon(180);},{once:true});
  warmSoon(600);
  storageSoon();

  console.info('[RETRADE] v1.5.38 PWA lifecycle + quiet foreground resume loaded');
})();
