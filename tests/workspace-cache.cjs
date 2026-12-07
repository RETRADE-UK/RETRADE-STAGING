/* Exercise the real cloud-load owner with a synthetic, owner-filtered API.
 * No Supabase project, network, storage or customer data is used. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('src/core/application.js','utf8');
const start=source.indexOf('function _resetBusinessStateForCloudLoad(){');
const end=source.indexOf('async function _backfillDateSoldAtReturn(){',start);
assert.ok(start>=0&&end>start,'Cloud-load owner exists');
const logic=source.slice(start,end);
const outboxLogic=source.slice(source.indexOf('const OUTBOX_KEY_BASE ='),source.indexOf('// v1.4.3 — synchronous write-ahead durability.'));
const guardMarker=source.indexOf("  var VERSION='1.4.13-2026-09-02';");
const recoveryGuard=source.slice(source.lastIndexOf('(function(){',guardMarker),source.indexOf('\n})();',guardMarker)+6);
const cacheSource=fs.readFileSync('src/platform/workspace-cache.js','utf8');
const sanitizerContext=vm.createContext({});
vm.runInContext(cacheSource.slice(cacheSource.indexOf('  function safeJSON('),cacheSource.indexOf('  async function clear()')),sanitizerContext);
const clone=value=>JSON.parse(JSON.stringify(value));
const flush=async()=>{for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));};
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
const tables=['items','item_parts','item_returns','trips','expenses','sourcing_runs','accounts','cash_ledger','activity_log','job_lots','job_lot_items','sale_reconciliations'];

function harness(disk={saved:null}){
  const reads=[],cacheReads=[],cacheWrites=[],history={},storage=new Map();
  let revision=10,clockFailure=false,clockReads=0,cap=500,failure=null;
  let clockHook=null,cacheHook=null,responseHook=null,sessionOwner=null,storageFailure=false;
  const c={
    console:{info(){},warn(){},error(){}},setTimeout,clearTimeout,
    _currentUserId:'one',_cloudLoadGeneration:0,_localWriteGeneration:0,
    _lastSyncError:null,
    _syncClockAppliedRevision:0,_syncClockTargetRevision:0,_dbLoading:false,_schemaVerified:false,
    RETRADE_SCHEMA_VERSION:'schema-test',SUPABASE_URL:'https://synthetic.invalid',
    RT_ASSETS:{environment:'staging'},ALLOW_SCHEMA_FALLBACK:false,
    DB:{'OCT-26':[{id:'previous',notes:'last complete workspace'}]},
    _sourcingRuns:[],_activeSourcingRun:null,_accounts:[],_jobLots:[],_jobLotItems:[],_saleReconciliations:[],
    _jobLotSchemaAvailable:true,_reconciliationSchemaAvailable:true,
    _ensureSession:async()=>true,_verifySchemaVersion:async()=>{},
    _ensureDBShape(){},_repairRunLinkedDates(){},_refreshNav(){},_initJobLotPrice(){},
    _hydrateItemPhotoUrls:async()=>false,refreshActivePage(){},
    _rowToItem:(row,parts=[],returns=[])=>({...row,parts,returns}),_rowToRun:r=>r,_rowToAccount:r=>r,
    localStorage:{
      getItem(key){if(storageFailure)throw Error('Storage unavailable');return storage.has(key)?storage.get(key):null;},
      setItem(key,value){if(storageFailure)throw Error('Storage unavailable');storage.set(key,value);},
      removeItem(key){if(storageFailure)throw Error('Storage unavailable');storage.delete(key);}
    },
    _sb:{supabaseUrl:'https://synthetic.invalid',auth:{getSession:async()=>({data:{session:{user:{id:sessionOwner||c._currentUserId}}}})}}
  };
  c.window=c;
  c.RT_WORKSPACE_CACHE={
    async read(identity,rev){
      cacheReads.push({identity:clone(identity),revision:rev});
      if(cacheHook)await cacheHook();
      const saved=disk.saved;
      return saved&&JSON.stringify(saved.identity)===JSON.stringify(identity)&&saved.revision===rev?clone(saved.collections):null;
    },
    async write(identity,rev,collections,stillCurrent){
      if(stillCurrent&&!stillCurrent())return false;
      const json=sanitizerContext.safeJSON(collections);if(json===null)return false;
      const saved={identity:clone(identity),revision:rev,collections:JSON.parse(json)};
      disk.saved=saved;cacheWrites.push(saved);return true;
    },async clear(){disk.saved=null;}
  };
  c._sb.from=table=>{
    let uid,cursor=null,limit=Infinity,count=false;
    const query={
      select(fields,opts){assert.equal(fields,table==='retrade_sync_clock'?'revision':'*');count=opts?.count==='exact';return query;},
      eq(key,value){assert.equal(key,'user_id');uid=value;return query;},
      order(key){assert.equal(key,'id');return query;},
      gt(key,value){assert.equal(key,'id');cursor=value;return query;},
      limit(value){limit=value;return query;},
      maybeSingle(){return query;},
      then(resolve,reject){return (async()=>{
        assert.ok(uid,'Every read is explicitly owner-filtered');
        if(table==='retrade_sync_clock'){
          const number=++clockReads;
          if(clockHook)await clockHook(number);
          return clockFailure?{data:null,error:{code:'PGRST205',message:'Clock unavailable'}}:{data:{revision},error:null};
        }
        reads.push({table,user:uid,cursor});
        if(failure===table)return {data:null,error:{message:'Synthetic interrupted read'}};
        const all=(history[table]||[]).filter(row=>row.user_id===uid).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
        const rows=all.filter(row=>cursor===null||row.id>cursor).slice(0,Math.min(limit,cap));
        const result={data:clone(rows),error:null,count:count?all.length:null};
        return responseHook?responseHook(table,result,{cursor}):result;
      })().then(resolve,reject);}
    };
    return query;
  };
  vm.createContext(c);vm.runInContext(outboxLogic,c);vm.runInContext(logic,c);
  return {c,disk,reads,history,cacheReads,cacheWrites,storage,
    get clocks(){return clockReads;},set revision(value){revision=value;},set clockFailure(value){clockFailure=value;},
    set cap(value){cap=value;},set failure(value){failure=value;},set clockHook(value){clockHook=value;},
    set cacheHook(value){cacheHook=value;},set responseHook(value){responseHook=value;},set sessionOwner(value){sessionOwner=value;},
    set storageFailure(value){storageFailure=value;}
  };
}
function fill(h,owner='one'){
  for(const table of tables)h.history[table]=[{id:table+'-row',user_id:owner}];
  Object.assign(h.history.items[0],{month:'OCT-26',price:25,notes:'cloud baseline'});
  Object.assign(h.history.item_parts[0],{item_id:'items-row',cost:4});
  Object.assign(h.history.item_returns[0],{item_id:'items-row'});
  Object.assign(h.history.expenses[0],{amount:3});
  Object.assign(h.history.cash_ledger[0],{amount:7});
}

(async()=>{
  let h=harness();fill(h);
  await h.c.loadFromSupabase({allowCache:true});await flush();
  assert.equal(h.reads.length,12,'A first load reads all twelve collections once');
  assert.equal(h.clocks,2,'A new snapshot is bracketed by server revision reads');
  assert.equal(h.cacheWrites.length,1);
  assert.equal(h.disk.saved.collections.length,12);
  assert.equal(h.c.DB['OCT-26'][0].parts.length,1);
  assert.equal(h.c.DB.expenses[0].amount,3);
  const disk=h.disk;

  h=harness(disk);
  await h.c.loadFromSupabase({allowCache:true});await flush();
  assert.equal(h.clocks,1,'A restored workspace first verifies its live server revision');
  assert.equal(h.reads.length,0,'Matching revision saves all twelve collection requests');
  assert.equal(h.c.DB['OCT-26'][0].notes,'cloud baseline');
  assert.equal(h.c.DB['OCT-26'][0].returns.length,1);
  assert.equal(h.c.DB.cashLedger[0].amount,7);
  assert.equal(h.c._accounts.length,1);assert.equal(h.c._jobLots.length,1);
  assert.equal(h.cacheWrites.length,0,'Reopening does not extend the snapshot lifetime');

  // The actual cache eligibility preserves exact history. Existing pending
  // edits also bypass any legacy lossy snapshot before recovery.
  const photo=harness();fill(photo);
  const signedPhoto='https://synthetic.invalid/storage/v1/object/sign/photos/item?token=synthetic';
  Object.assign(photo.history.activity_log[0],{
    action:'Edit',ts:1000,undoable:true,undone:false,
    before_snapshot:{item:{photoPath:'one/item.webp',photo:signedPhoto,salePrice:120}}
  });
  await photo.c.loadFromSupabase({allowCache:true});await flush();
  const activityBase=clone(photo.c.DB.activityLog[0]);
  assert.equal(photo.disk.saved,null,'A historical URL is never removed to manufacture a cacheable baseline');
  const legacyDisk=clone(disk);
  legacyDisk.saved.collections[8].data[0]=clone(photo.history.activity_log[0]);
  legacyDisk.saved.collections[8].data[0].before_snapshot.item.photo=null;
  const pending={'log:activity_log-row':{
    op:'save',type:'log',v:149,baseJson:JSON.stringify(activityBase),
    json:JSON.stringify({...activityBase,undone:true})
  }};
  const recover=harness(legacyDisk);Object.assign(recover.history,clone(photo.history));
  recover.c._outboxSave(pending);
  await recover.c.loadFromSupabase({allowCache:true});await flush();
  assert.equal(recover.cacheReads.length,0,'A queued edit bypasses the snapshot entirely');
  assert.equal(recover.reads.length,12,'Pending recovery first gets all twelve authoritative collections');
  assert.equal(recover.c.DB.activityLog[0].before.item.photo,signedPhoto,'Recovery sees the original complete server baseline');
  let replayed=0;
  recover.c._recoverOutbox=function(){
    assert.equal(recover.reads.length,12,'All collection reads complete before replay');
    const entry=recover.c._outboxRead()['log:activity_log-row'];
    if(!entry)return 0;
    recover.c.DB.activityLog[0]=JSON.parse(entry.json);return ++replayed;
  };
  vm.runInContext(recoveryGuard,recover.c);
  assert.equal(recover.c._recoverOutbox(),1,'Actual stale-device guard permits the pending edit against its full server baseline');
  assert.equal(recover.c.DB.activityLog[0].undone,true);
  assert.equal(recover.c._outboxPendingCount(),1,'The pending edit remains durable until its write confirms');
  assert.equal([...recover.storage.keys()].some(key=>key.includes('stale_recovery')),false,'Cache presentation differences never quarantine a valid pending edit');

  const cleanHistory=harness(photo.disk);Object.assign(cleanHistory.history,clone(photo.history));
  await cleanHistory.c.loadFromSupabase({allowCache:true});await flush();
  assert.equal(cleanHistory.reads.length,12,'A later clean-account launch gets the exact server baseline when history is not cacheable');
  assert.equal(cleanHistory.disk.saved,null);
  const afterCacheBase=clone(cleanHistory.c.DB.activityLog[0]);
  assert.equal(afterCacheBase.before.item.photo,signedPhoto);
  const afterCachePending={'log:activity_log-row':{v:149,type:'log',op:'save',json:JSON.stringify({...afterCacheBase,undone:true}),baseJson:JSON.stringify(afterCacheBase)}};
  for(const changed of [false,true]){
    const coldHistory=harness(photo.disk);Object.assign(coldHistory.history,clone(photo.history));
    if(changed)coldHistory.history.activity_log[0].before_snapshot.item.salePrice=121;
    coldHistory.c._outboxSave(afterCachePending);
    coldHistory.c._recoverOutbox=()=>coldHistory.c._outboxPendingCount();vm.runInContext(recoveryGuard,coldHistory.c);
    await coldHistory.c.loadFromSupabase({allowCache:true});
    assert.equal(coldHistory.reads.length,12);
    assert.equal(coldHistory.c._recoverOutbox(),changed?0:1,changed?'Real historical business divergence still blocks stale replay':'An edit staged after a cache-eligible launch attempt recovers against its exact server baseline');
    assert.equal([...coldHistory.storage.keys()].filter(key=>key.includes('stale_recovery')).length,changed?1:0);
  }

  const latePending=harness(legacyDisk);Object.assign(latePending.history,clone(photo.history));
  latePending.cacheHook=async()=>{latePending.c._outboxSave(pending);};
  await latePending.c.loadFromSupabase({allowCache:true});await flush();
  assert.equal(latePending.cacheReads.length,1);
  assert.equal(latePending.reads.length,12,'Work staged during the cache await also forces the full server baseline');
  assert.equal(latePending.c.DB.activityLog[0].before.item.photo,signedPhoto);

  for(const malformed of ['{','null','[]','true']){
    const unreadable=harness(photo.disk);Object.assign(unreadable.history,clone(photo.history));
    unreadable.storage.set(unreadable.c._outboxKey(),malformed);
    await unreadable.c.loadFromSupabase({allowCache:true});await flush();
    assert.equal(unreadable.cacheReads.length,0,'Malformed outbox '+malformed+' cannot authorize cache reuse');
    assert.equal(unreadable.reads.length,12);
    assert.equal(unreadable.storage.get(unreadable.c._outboxKey()),malformed,'Cache policy never clears unreadable pending storage');
  }
  const denied=harness(photo.disk);Object.assign(denied.history,clone(photo.history));denied.storageFailure=true;
  await denied.c.loadFromSupabase({allowCache:true});await flush();
  assert.equal(denied.cacheReads.length,0,'Unavailable outbox storage fails closed for cache reuse');
  assert.equal(denied.reads.length,12);
  const volatile=harness(photo.disk);Object.assign(volatile.history,clone(photo.history));volatile.storageFailure=true;
  assert.equal(volatile.c._outboxSave(pending),false);volatile.storageFailure=false;
  await volatile.c.loadFromSupabase({allowCache:true});await flush();
  assert.equal(volatile.cacheReads.length,0,'The actual volatile outbox safety copy also blocks cache reuse');
  assert.equal(volatile.reads.length,12);assert.equal(volatile.c._outboxPendingCount(),1);
  const otherOwner=harness(disk);
  otherOwner.storage.set('retrade_outbox_v1_two',JSON.stringify(pending));
  await otherOwner.c.loadFromSupabase({allowCache:true});await flush();
  assert.equal(otherOwner.reads.length,0,'Only the current account queue affects its cache eligibility');

  h=harness(disk);fill(h);h.revision=11;h.history.items[0].notes='changed on another device';
  await h.c.loadFromSupabase({allowCache:true});await flush();
  assert.equal(h.reads.length,12,'Changed server revision fetches a complete new workspace');
  assert.equal(h.c.DB['OCT-26'][0].notes,'changed on another device');assert.equal(disk.saved.revision,11);

  h=harness(disk);fill(h);h.clockFailure=true;
  await h.c.loadFromSupabase({allowCache:true});await flush();
  assert.equal(h.reads.length,12,'Unavailable revision never permits a cache hit');
  assert.equal(h.cacheReads.length,0);assert.equal(h.cacheWrites.length,0);

  h=harness(disk);fill(h,'two');h.c._currentUserId='two';
  await h.c.loadFromSupabase({allowCache:true});await flush();
  assert.equal(h.reads.length,12,'Switching account cannot reuse the earlier account snapshot');
  assert.ok(h.reads.every(read=>read.user==='two'));assert.equal(h.c.DB['OCT-26'][0].user_id,'two');

  h=harness();fill(h);h.failure='expenses';const complete=h.c.DB;
  await assert.rejects(h.c.loadFromSupabase({allowCache:true}),/Expenses load failed/);await flush();
  assert.equal(h.c.DB,complete,'An incomplete response cannot replace the previous complete view');
  assert.equal(h.cacheWrites.length,0,'An interrupted collection never becomes a reusable snapshot');

  // Inject malformed responses after the fake API applies its owner predicate.
  // A query fixture filtering foreign rows must not mask core's fail-closed
  // validation of a server/proxy response that violates that predicate.
  for(const invalid of [
    {label:'foreign-owner child row',table:'item_parts',data:[{id:'foreign-child',user_id:'two'}]},
    {label:'missing primary key',table:'items',data:[{user_id:'one',month:'OCT-26'}]},
    {label:'non-array page',table:'expenses',data:{id:'not-a-page',user_id:'one'}}
  ]){
    const rejected=harness();fill(rejected);const previous=rejected.c.DB;
    rejected.responseHook=(table,result)=>table===invalid.table?{...result,data:invalid.data}:result;
    await assert.rejects(rejected.c.loadFromSupabase({allowCache:true}),/Invalid or unowned response/);await flush();
    assert.equal(rejected.c.DB,previous,invalid.label+' cannot publish a partial workspace');
    assert.equal(rejected.cacheWrites.length,0,invalid.label+' cannot create a reusable snapshot');
  }
  const repeated=harness();fill(repeated);repeated.cap=1;
  repeated.history.items=[{id:'a',user_id:'one',month:'OCT-26'},{id:'b',user_id:'one',month:'OCT-26'}];
  const beforeRepeated=repeated.c.DB;
  repeated.responseHook=(table,result,{cursor})=>table==='items'&&cursor!==null?
    {...result,data:[clone(repeated.history.items[0])]}:result;
  await assert.rejects(repeated.c.loadFromSupabase({allowCache:true}),/Repeated page/);await flush();
  assert.equal(repeated.c.DB,beforeRepeated,'A repeating cursor page cannot replace the last complete workspace');
  assert.equal(repeated.cacheWrites.length,0,'Nonadvancing pagination cannot be cached or loop indefinitely');

  h=harness();fill(h);h.cap=173;
  h.history.items=Array.from({length:1201},(_,i)=>({id:String(i).padStart(4,'0'),user_id:'one',month:'OCT-26',price:i+1}));
  h.history.items.push({id:'foreign',user_id:'two',month:'OCT-26',price:999999});
  await h.c.loadFromSupabase({allowCache:true});await flush();
  assert.equal(h.disk.saved.collections[0].data.length,1201,'Cache stores every page, including beyond the API row cap');
  assert.equal(h.c.DB['OCT-26'].length,1201);assert.ok(h.reads.filter(read=>read.table==='items').length>1);
  const large=harness(h.disk);await large.c.loadFromSupabase({allowCache:true});
  assert.equal(large.reads.length,0);assert.equal(large.c.DB['OCT-26'].length,1201);
  assert.equal(large.c.DB['OCT-26'].reduce((sum,row)=>sum+row.price,0),1201*1202/2);

  h=harness();fill(h);h.clockHook=async n=>{if(n===2)h.revision=12;};
  await h.c.loadFromSupabase({allowCache:true});await flush();
  assert.equal(h.cacheWrites.length,0,'A revision change during the full read forbids caching a mixed snapshot');

  h=harness();fill(h);
  const laterClock=deferred(),clockStarted=deferred();
  h.clockHook=async n=>{if(n===2){clockStarted.resolve();await laterClock.promise;}};
  await h.c.loadFromSupabase({allowCache:true});await clockStarted.promise;
  h.c.DB['OCT-26'][0].notes='unsaved local edit';h.c._localWriteGeneration++;
  laterClock.resolve();await flush();
  assert.equal(h.cacheWrites.length,0,'A local edit while a snapshot is being confirmed prevents persistence');

  h=harness();fill(h);
  h.c._rowToItem=(row,parts,returns)=>{row.notes='mapper edit';return {...row,parts,returns};};
  await h.c.loadFromSupabase({allowCache:true});await flush();
  assert.equal(h.c.DB['OCT-26'][0].notes,'mapper edit');
  assert.equal(h.disk.saved.collections[0].data[0].notes,'cloud baseline','The snapshot is detached before editable mappings receive raw rows');

  h=harness(disk);h.c._currentUserId='two';
  const cacheRead=deferred(),cacheStarted=deferred();
  h.cacheHook=async()=>{cacheStarted.resolve();await cacheRead.promise;};
  const loading=h.c.loadFromSupabase({allowCache:true});await cacheStarted.promise;
  h.c._currentUserId='three';cacheRead.resolve();
  await assert.rejects(loading,/Workspace changed/);
  assert.equal(h.c.DB['OCT-26'][0].id,'previous','A late account cache response cannot publish after account switch');

  h=harness(disk);h.sessionOwner='different';
  await assert.rejects(h.c.loadFromSupabase({allowCache:true}),/Session changed/);
  assert.equal(h.cacheReads.length,0,'The auth session is checked before consulting any cached financial data');

  h=harness(disk);h.c._currentUserId='two';
  const retained=h.c.DB;
  await assert.rejects(h.c.loadFromSupabase({allowCache:true,canCommit:()=>false}),/Local changes/);
  assert.equal(h.c.DB,retained,'A cache hit must honor the same local-write commit fence as network data');

  console.log('PASS workspace cache cloud contract: verified resume saves 12 reads; pending/unreadable outbox bypass; full historical baseline through recovery; owner/session/revision fences; rejected malformed/unowned/repeated pages; complete capped history; failed and changing reads; detached snapshot and local-write races');
})().catch(error=>{console.error(error);process.exitCode=1;});
