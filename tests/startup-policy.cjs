/* Launch decisions execute before paint. Storage tests use no browser/network. */
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const script=html.match(/<script id="rt-theme-first-paint">([\s\S]*?)<\/script>/)[1];
const launch=fs.readFileSync(require('node:path').join(__dirname,'../src/platform/launch.js'),'utf8');
const settlementStart=launch.indexOf('  function notifySettled(destination){');
const settlementEnd=launch.indexOf('  window.__rtLaunchFailed=function(){',settlementStart);
assert(settlementStart>=0&&settlementEnd>settlementStart,'The actual launch-settlement owner exists');
const settlement=launch.slice(settlementStart,settlementEnd);
const now=1800000000000;
const INTRO_KEY='rt-intro-completed-v1',PERSIST_KEY='rt-storage-persist-at-v1';
function storage(values,blocked){return {
  getItem:k=>{if(blocked)throw Error('disabled');return values.get(k)??null;},
  setItem:(k,v)=>{if(blocked)throw Error('disabled');values.set(k,String(v));}
};}
function boot(previous,options={}){
  const classes=new Set(),events={},values=new Map(previous==null?[]:[['rt-last-active-at',String(previous)]]);
  const local=options.local||new Map();
  const root={classList:{add:v=>classes.add(v),remove:v=>classes.delete(v)},style:{removeProperty(){}},setAttribute(){}};
  const c={Date:{now:()=>now},performance:{now:()=>1},setTimeout(){},localStorage:storage(local,options.localBlocked),
    sessionStorage:storage(values,options.sessionBlocked),
    document:{documentElement:root,querySelectorAll:()=>[],addEventListener:(n,f)=>events[n]=f},
    location:{pathname:options.pathname||'/'},matchMedia:()=>({matches:false}),addEventListener:(n,f)=>events[n]=f,
    dispatchEvent:event=>{if(events[event.type])events[event.type](event);}};
  c.window=c;vm.runInNewContext(script,c);return {c,classes,events,values,local};
}
function settle(b,destination='dashboard'){
  // Execute the production owner. The harness must not supply either its
  // completion flag or destination, or it can conceal a broken integration.
  if(!b.c.notifySettled){
    b.c.perf={};b.c.stamp=()=>1;
    b.c.CustomEvent=function(type,options){this.type=type;this.detail=options.detail;};
    vm.runInNewContext(settlement,b.c);
  }
  b.c.notifySettled(destination);
}
for(const [last,replay] of [[null,true],[now-5000,false],[now-1799999,false],[now-1800000,true],[now-3600000,true],[now+1000,true],['corrupt',true]]){
  const b=boot(last);assert.equal(b.c.__rtReplayIntro,replay,String(last));assert.equal(b.classes.has('rt-quick-start'),!replay);
  assert(b.classes.has('rt-launch-sealed'),'Data/auth remain behind the first-frame gate');
  const old=b.values.get('rt-last-active-at');
  b.events.pagehide();assert.equal(b.values.get('rt-last-active-at'),old,'An incomplete boot does not record success');
  settle(b);assert.equal(b.local.get(INTRO_KEY),'1');
  b.events.pagehide();assert.equal(b.values.get('rt-last-active-at'),String(now),'Settled activity remains available as a legacy-session fallback');
}
const upgraded=boot(null,{local:new Map([['_rt_last_active',String(now-7*24*60*60*1000)]])});
assert.equal(upgraded.c.__rtReplayIntro,false,'Existing installed users do not replay the welcome on upgrade');
assert.equal(upgraded.local.get(INTRO_KEY),'1');
for(const value of ['corrupt','0',String(now+1)])assert.equal(boot(null,{local:new Map([['_rt_last_active',value]])}).c.__rtReplayIntro,true);
const first=boot(null);
assert.equal(first.c.__rtLaunchDestination,undefined,'New documents have no synthetic launch destination');
first.events.pageshow();first.events.visibilitychange();
assert.equal(first.local.has(INTRO_KEY),false,'A failed or interrupted first launch does not complete onboarding');
assert.equal(boot(null,{local:first.local}).c.__rtReplayIntro,true,'Failed launch can retry the first welcome');
settle(first);
assert.equal(first.c.__rtLaunchDestination,'dashboard','The launch owner publishes its destination before listeners save completion');
settle(first,'auth');assert.equal(first.c.__rtLaunchDestination,'dashboard','Repeated settlement cannot change the accepted destination');
for(const last of [null,now-31*60*1000,now-30*24*60*60*1000,now+1000,'corrupt']){
  const next=boot(last,{local:first.local});
  assert.equal(next.c.__rtReplayIntro,false,'A completed intro survives process loss, long absence and clock changes');
  assert(next.classes.has('rt-quick-start'));assert(next.classes.has('rt-launch-sealed'));
}
for(const value of ['true','corrupt','0','',String(now)]){
  assert.equal(boot(null,{local:new Map([[INTRO_KEY,value]])}).c.__rtReplayIntro,true,'Malformed completion markers fail to the first-visit policy');
}
const blocked=boot(now-1000,{localBlocked:true,sessionBlocked:true});
assert.equal(blocked.c.__rtReplayIntro,true);assert.doesNotThrow(()=>settle(blocked));assert.doesNotThrow(()=>blocked.events.pagehide());
assert.equal(boot(now-1000,{localBlocked:true}).c.__rtReplayIntro,false,'Recent-session fallback works when only persistent storage is blocked');
assert.equal(boot(null,{local:first.local,sessionBlocked:true}).c.__rtReplayIntro,false,'Persistent welcome works when session storage is blocked');
for(const path of ['/login','/signup/','/login/index.html']){
  const b=boot(null,{pathname:path});assert.equal(b.c.__rtReplayIntro,false);
  settle(b,'auth');assert.equal(b.local.get(INTRO_KEY),'1','A usable auth screen completes a successful launch');
}
assert.equal(boot(null,{pathname:'/dashboard/'}).c.__rtReplayIntro,true);
console.log('PASS intro policy: successful completion, process restart, long absence, corrupt/blocked storage, auth routes and first-frame gate');

const lifecycle=fs.readFileSync(require('node:path').join(__dirname,'../src/platform/lifecycle.js'),'utf8');
function lifecycleBoot(options={}){
  const events={},timers=new Map(),local=options.local||new Map(),writes=[];
  let nextTimer=0,clock=now,persistCalls=0,estimateCalls=0;
  const rootClasses=new Set(['rt-app-awake']),bodyClasses=new Set();
  const classList=set=>({add:(...values)=>values.forEach(v=>set.add(v)),remove:(...values)=>values.forEach(v=>set.delete(v)),contains:v=>set.has(v)});
  const event=(name,fn)=>{(events[name]||(events[name]=[])).push(fn);};
  const c={Date:{now:()=>clock},console:{info(){}},Promise,
    setTimeout(fn,delay){const id=++nextTimer;timers.set(id,{fn,delay});return id;},clearTimeout:id=>timers.delete(id),
    requestAnimationFrame:fn=>fn(),localStorage:storage(local,options.blocked),
    __rtLaunchSettled:options.settled!==false,
    ...(options.settled===false?{}:{__rtLaunchDestination:options.destination||'dashboard'}),
    navigator:{standalone:options.iosStandalone===true,storage:options.noStorage?undefined:{
      persisted:()=>options.failStorage?Promise.reject(Error('unavailable')):Promise.resolve(options.persisted===true),
      persist:()=>{persistCalls++;return options.failPersist?Promise.reject(Error('denied')):Promise.resolve(options.grant!==false);},
      estimate:()=>{estimateCalls++;return options.failStorage?Promise.reject(Error('unavailable')):Promise.resolve({usage:12000,quota:1000000});}
    }},
    document:{readyState:'complete',visibilityState:options.hidden?'hidden':'visible',
      documentElement:{classList:classList(rootClasses)},
      body:{classList:classList(bodyClasses),setAttribute(){},removeAttribute(){}},
      getElementById:()=>null,createElement:()=>({}),head:{appendChild(){}},addEventListener:event},
    matchMedia:()=>({matches:options.installed===true}),addEventListener:event,
    dispatchEvent:ev=>{for(const fn of events[ev.type]||[])fn(ev);},
    _saveTabScroll:()=>writes.push('scroll'),_saveUIState:()=>writes.push('view')};
  c.window=c;vm.runInNewContext(lifecycle,c);
  return {c,local,writes,bodyClasses,emit(name){for(const fn of events[name]||[])fn({});},
    async runStorage(){for(const [id,timer] of [...timers])if(timer.delay===1200){timers.delete(id);timer.fn();}await new Promise(setImmediate);},
    advance(ms){clock+=ms;},get persistCalls(){return persistCalls;},get estimateCalls(){return estimateCalls;}};
}
(async()=>{
  const launching=lifecycleBoot({installed:true,settled:false});
  assert.equal(launching.c.__rtLaunchDestination,undefined);
  await launching.runStorage();assert.equal(launching.persistCalls,0,'Unsettled launch cannot request persistence');
  settle(launching);
  await launching.runStorage();assert.equal(launching.persistCalls,1,'Actual launch publication enables installed-app persistence');
  launching.c.document.visibilityState='hidden';launching.emit('visibilitychange');
  assert.deepEqual(launching.writes,['scroll','view'],'Actual launch publication enables background view saving');
  const installed=lifecycleBoot({installed:true});await installed.runStorage();
  assert.equal(installed.persistCalls,1);assert.equal(installed.estimateCalls,1);
  assert.equal(installed.c.__rtStorageDiagnostics.persisted,true);assert.equal(installed.c.__rtStorageDiagnostics.usageBytes,12000);
  installed.c.document.visibilityState='hidden';installed.emit('visibilitychange');
  assert.deepEqual(installed.writes,['scroll','view'],'Save through existing owners before suspension');
  installed.emit('pagehide');assert.deepEqual(installed.writes,['scroll','view','scroll','view']);
  installed.c.document.visibilityState='visible';installed.emit('visibilitychange');installed.advance(1000);installed.emit('focus');
  installed.emit('retrade:launch-settled');await installed.runStorage();
  assert.equal(installed.persistCalls,1,'Resume does not repeatedly request persistence');
  assert.equal(installed.estimateCalls,1,'Resume avoids repeated storage accounting');
  const browser=lifecycleBoot();await browser.runStorage();assert.equal(browser.persistCalls,0,'Normal browser visits never request persistence');
  const ios=lifecycleBoot({iosStandalone:true});await ios.runStorage();assert.equal(ios.persistCalls,1,'iOS standalone detection works without display-mode support');
  const durable=lifecycleBoot({installed:true,persisted:true});await durable.runStorage();assert.equal(durable.persistCalls,0,'Already-persistent storage needs no request');
  const denied=lifecycleBoot({installed:true,grant:false});await denied.runStorage();assert.equal(denied.persistCalls,1);
  const recent=lifecycleBoot({installed:true,local:denied.local});await recent.runStorage();assert.equal(recent.persistCalls,0,'Refusal is throttled across process restarts');
  for(const last of [now-8*24*60*60*1000,now+1000,'corrupt']){
    const retry=lifecycleBoot({installed:true,local:new Map([[PERSIST_KEY,String(last)]])});await retry.runStorage();
    assert.equal(retry.persistCalls,1,'Old, future or corrupt attempt timestamps allow a bounded retry');
  }
  for(const options of [{blocked:true},{noStorage:true},{failStorage:true},{failPersist:true}]){
    const unavailable=lifecycleBoot({installed:true,...options});await unavailable.runStorage();
    unavailable.emit('focus');await unavailable.runStorage();assert(unavailable.persistCalls<=1,'Unavailable storage never loops or blocks resume');
  }
  const hidden=lifecycleBoot({installed:true,hidden:true});await hidden.runStorage();assert.equal(hidden.persistCalls,0);
  hidden.c.document.visibilityState='visible';hidden.emit('visibilitychange');await hidden.runStorage();assert.equal(hidden.persistCalls,1,'Deferred first attempt may run after returning to the app');
  for(const options of [{settled:false},{destination:'auth'}]){
    const loading=lifecycleBoot({installed:true,...options});loading.c.document.visibilityState='hidden';loading.emit('visibilitychange');loading.emit('pagehide');await loading.runStorage();
    assert.deepEqual(loading.writes,[],'Incomplete or signed-out launch never overwrites the last usable view');assert.equal(loading.persistCalls,0);
  }
  const skeleton=lifecycleBoot();skeleton.bodyClasses.add('rt-real-layout-loading');skeleton.emit('pagehide');assert.deepEqual(skeleton.writes,[]);
  console.log('PASS lifecycle: hidden/pagehide view saving, installed-only persistence, denial backoff, storage failures and quiet resume');
})().catch(error=>{console.error(error);process.exitCode=1;});
