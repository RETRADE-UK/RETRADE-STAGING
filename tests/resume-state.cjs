/* Account-scoped view restoration and real initDB routing. Synthetic state only. */
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('src/core/application.js','utf8');
const ownerStart=source.indexOf('function _ownedPreferenceKey(key){');
const ownerEnd=source.indexOf('function _getDefaultPlatform(){',ownerStart);
const ownerLogic=source.slice(ownerStart,ownerEnd);
const start=source.indexOf('const _UI_STATE_KEYS=');
const end=source.indexOf('// v2.19.14 --',start);
assert(start>=0&&end>start,'The UI-state owner must exist');
const logic=ownerLogic+source.slice(start,end);
const initStart=source.indexOf('async function initDB(){'),initEnd=source.indexOf('function _showLoadError(',initStart);
const init=source.slice(initStart,initEnd);
const NOW=1800000000000;
function harness({local=new Map(),owner='one',project='https://synthetic.invalid',blocked=false}={}){
  let active='stock',clock=NOW,y=0;
  const scrolls=[],renders=[],loads=[],frames=[];
  const page={id:'p-stock',classList:{add(name){if(name==='on')active=page.id.slice(2);},remove(){}}};
  const c={console:{warn(){},error(){}},Date:{now:()=>clock},Number,Object,Set,Map,JSON,Promise,
    _currentUserId:owner,_sb:{supabaseUrl:project},SUPABASE_URL:project,
    localStorage:{getItem(key){if(blocked)throw Error('denied');return local.get(key)||null;},setItem(key,value){if(blocked)throw Error('denied');local.set(key,String(value));}},
    document:{documentElement:{classList:{contains:()=>true}},
      querySelector(selector){if(selector==='.page.on')return {id:'p-'+active};return null;},querySelectorAll:()=>[],
      getElementById(id){page.id=id;return page;}},
    STOCK_FILTER:'ebay',STOCK_STATE_FILTER:'sourced',STOCK_SORT:'price',STOCK_SOURCED_FILTER:'all',STOCK_GROUPED:true,
    SUMMARY_PERIOD:'14d',MONTHLY_VIEW:'detail',SELECTED_MONTH:'OCT-26',MONTH_FILTER:'all',MONTH_SORT:'date-sold',_monthOrigin:'calendar-top',
    MONTHS:['OCT','NOV','DEC'],keyCode:key=>key.slice(0,3),currentMonthKey:()=>'OCT-26',
    performance:{getEntriesByType:()=>[{type:'reload'}]},
    requestAnimationFrame(fn){frames.push(fn);},scrollTo(x,value){y=value;scrolls.push(value);},
    _dbLoading:false,_cloudFreshnessEpoch:0,_cloudLoadGeneration:0,_dbSnapshot:{},DB:{},__rtLaunchSettled:true,
    __rtEnsureView:async()=>{},loadFromSupabase:async options=>{loads.push(options);options?.onCommit?.();},
    RETRADE_V14_REVISION:{zeroBaselineSnapshot:()=>({})},
    showRealLayoutLoading(tab){active=tab;},finishRealLayoutLoading(){},_showLoadError(message){c.error=message;},
    _migrateBareDBKeys(){},_migrateItemStates:()=>0,_migrateSaleNoTags:()=>0,_backfillSystemCashEvents:()=>0,
    _dbFingerprint:()=>({}),_recoverOutbox:()=>0,_initActivityShadow(){},_prepareSalesEntry(){},_markLoadingRegions(){},_disableLoadingControls(){},
    _deactivatePages(){},_syncBottomNav(tab){c.navSection=tab;},handleNavResize(){},addEventListener(){},setTimeout(){},
  };
  Object.defineProperty(c,'scrollY',{get:()=>y,set:value=>y=value});
  for(const name of ['Summary','MonthlyPage','Stock','RunsPage','Expenses','Cash','Returns','Scrapped','Activity','Tax','Data'])c['render'+name]=()=>renders.push(name);
  c.window=c;vm.createContext(c);vm.runInContext(logic+init,c);
  return {c,local,scrolls,renders,loads,
    key:name=>vm.runInContext('_SK['+JSON.stringify(name)+']',c),
    set active(value){active=value;},get active(){return active;},set time(value){clock=value;},
    flushFrames(){while(frames.length)frames.shift()();}};
}

(async()=>{
  let h=harness();h.c.scrollY=620;h.c._saveTabScroll();h.c._saveUIState();
  const local=h.local,key=h.key('tab');
  assert.equal(local.get(key),'stock');
  assert.equal(key,'_rt_tab_one','Staging keeps its existing account preference namespace');
  assert.equal(local.has('_rt_sum_p_one'),false,'Staging Dashboard range remains owned by its current session');
  assert.equal(local.has('_rt_tab'),false,'Unowned legacy route is neither read nor overwritten');
  for(const tab of ['item','search','accounts','monitors']){h.active=tab;h.c._saveUIState();assert.equal(local.get(key),'stock','Context-dependent pages keep the last resumable top-level view');}
  h=harness({local});h.c.STOCK_FILTER='all';h.c.SUMMARY_PERIOD='30d';
  assert.equal(await h.c.initDB(),true);
  assert.equal(h.c.navSection,'stock','The bottom bar follows the restored section');
  assert.deepEqual(h.renders,['Stock'],'A cold process restart restores Stock rather than forcing Dashboard');
  assert.equal(h.loads[0].allowCache,true,'Only boot explicitly requests a server-confirmed disk snapshot');
  assert.equal(h.c.STOCK_FILTER,'ebay');assert.equal(h.c.SUMMARY_PERIOD,'30d','Resume does not replace staging’s Dashboard range policy');
  h.flushFrames();assert.deepEqual(h.scrolls,[620],'Boot restores the saved scroll after the page renders');

  const other=harness({local,owner:'two'});assert.notEqual(other.key('tab'),key);
  assert.equal(other.c._isSameSession(),false,'Another account never inherits this account’s recent route');
  assert.equal(await other.c.initDB(),true);assert.deepEqual(other.renders,['Summary']);
  assert.equal(other.c.navSection,'summary','A new owner starts on Home');
  other.flushFrames();assert.deepEqual(other.scrolls,[]);

  for(const stamp of [NOW-8*24*60*60*1000,NOW+1000,'corrupt']){
    const expired=harness({local:new Map(local)});expired.local.set(expired.key('lastActive'),String(stamp));
    assert.equal(expired.c._isSameSession(),false,'Expired/future/corrupt preferences are not restored even on a hard reload');
    await expired.c.initDB();assert.deepEqual(expired.renders,['Summary']);
  }
  const legacy=harness();legacy.local.set('_rt_tab','stock');legacy.local.set('_rt_last_active',String(NOW));
  await legacy.c.initDB();assert.deepEqual(legacy.renders,['Summary'],'Unknown-owner legacy preferences never cross into a signed-in workspace');

  const signedOut=harness({local:new Map(local),owner:null});const before=new Map(signedOut.local);
  signedOut.c._saveUIState();signedOut.c._saveTabScroll();assert.deepEqual(signedOut.local,before,'Signed-out lifecycle does not write account preferences');
  const denied=harness({blocked:true});assert.doesNotThrow(()=>denied.c._saveUIState());assert.doesNotThrow(()=>denied.c._loadUIState());
  assert.equal(await denied.c.initDB(),true,'Blocked localStorage still permits cloud startup');

  const invalid=harness({local:new Map(local)});invalid.local.set(invalid.key('scroll'),JSON.stringify({stock:-1,summary:'500',monthly:1e20}));
  invalid.c._loadUIState();
  for(const tab of ['stock','summary','monthly']){invalid.active=tab;invalid.c._restoreTabScroll(tab);invalid.flushFrames();}
  assert.deepEqual(invalid.scrolls,[],'Negative, string and oversized scroll positions cannot move the page');
  const moved=harness({local:new Map(local)});moved.c._loadUIState();moved.c._restoreTabScroll('stock');moved.active='summary';moved.flushFrames();
  assert.deepEqual(moved.scrolls,[],'A delayed restoration cannot scroll a newer route');
  const switched=harness({local:new Map(local)});switched.c._loadUIState();switched.c._restoreTabScroll('stock');switched.c._currentUserId='two';switched.flushFrames();
  assert.deepEqual(switched.scrolls,[],'A delayed restoration cannot run for another account');

  const failed=harness();failed.c.loadFromSupabase=async()=>{throw Error('Synthetic failed cloud read');};
  assert.equal(await failed.c.initDB(),false);assert.equal(failed.c.error,'Synthetic failed cloud read');assert.deepEqual(failed.renders,[]);
  assert.equal(failed.local.has(failed.key('lastActive')),false,'An unsuccessful boot does not claim a usable recent workspace');
  const changed=harness();changed.c.loadFromSupabase=async()=>{changed.c._currentUserId='two';};
  assert.equal(await changed.c.initDB(),false);assert.deepEqual(changed.renders,[],'Account changes during boot fence all render/publication work');
  const changedView=harness();changedView.c.__rtEnsureView=async()=>{changedView.c._currentUserId='two';};
  assert.equal(await changedView.c.initDB(),false);assert.equal(changedView.loads.length,0,'An account change while loading a lazy view cancels boot before any data request');
  const changedSession=harness();changedSession.c.loadFromSupabase=async()=>{changedSession.c._cloudFreshnessEpoch++;};
  assert.equal(await changedSession.c.initDB(),false);assert.deepEqual(changedSession.renders,[],'A replaced session for the same owner cannot publish an old boot');
  console.log('PASS resume state: cold route/filter/scroll restoration, staging Dashboard policy, owner isolation, seven-day expiry on reload, blocked storage, delayed-navigation and failed-boot fences');
})().catch(error=>{console.error(error);process.exitCode=1;});
