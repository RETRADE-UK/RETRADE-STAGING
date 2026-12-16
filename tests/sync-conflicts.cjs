/* Exercise the actual revision/recovery owners with an isolated CAS server.
   No auth, network or business data is used. */
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../src/core/application.js'),'utf8');
const guard=source.slice(source.indexOf("(function(){",source.indexOf('RETRADE-UK v1.4 cross-device revision guard')),source.indexOf("console.info('[RETRADE] v1.4.2",source.indexOf('RETRADE-UK v1.4 cross-device revision guard')));
const recovery=source.slice(source.indexOf('  function _v145FindCloudItem'),source.indexOf('  // Boot recovery policy: NEVER'));
const entries=source.slice(source.indexOf('function _outboxEntry('),source.indexOf('// Replay unconfirmed writes found in the outbox'));
const fingerprint=source.slice(source.indexOf('function _dbFingerprint(){'),source.indexOf('function _dbFingerprintsEqual('));
const bootRecovery=source.slice(source.indexOf('  // Boot recovery policy: NEVER'),source.indexOf('  // Legacy Sale-N repair v2:'));
const modernMarker=source.indexOf('  var BULK_RECOVERY_LIMIT=100;');
const modernRecovery=source.slice(source.lastIndexOf('(function(){',modernMarker),source.indexOf('  // Stable return-event persistence.',modernMarker))+'\n})();';
const staleMarker=source.indexOf("  var VERSION='1.4.13-2026-09-02';");
const staleRecovery=source.slice(source.lastIndexOf('(function(){',staleMarker),source.indexOf('\n})();',staleMarker)+6);
const initOwner=source.slice(source.indexOf('async function initDB(){'),source.indexOf('function _showLoadError('));
const stateNormalizer=source.slice(source.indexOf('function _migrateItemStates(){'),source.indexOf('// On load: migrate bare keys'));
const rebaseOwner=source.slice(source.indexOf('  var _v148RebaseBusy=false;'),source.indexOf('  // Every cloud writer with a durable outbox'));
const clone=value=>JSON.parse(JSON.stringify(value));
function harness({deleted=false,failRetry=false,serverRevision=2,localRevision=1,serverSalePrice=125,allowInsert=false}={}){
 const original={id:'item-a',state:'listed',item:'Camera',notes:'original',salePrice:100,parts:[],returnHistory:[]};
 const local={...original,notes:'local edit'};
 let server=deleted?null:{...original,salePrice:serverSalePrice,revision:serverRevision,month:'SEP-26'},updates=0,inserts=0,deletes=0,childWrites=0,outbox={};
 const notices=[],queries=[],storage=new Map();
 const context={console:{info(){},warn(){},error(){}},setTimeout,clearTimeout,Map,Set,Promise,Date,Number,JSON,Object,Error,
  _currentUserId:'test',_cloudFreshnessEpoch:0,_cloudLoadGeneration:0,DB:{'SEP-26':[local]},_dbSnapshot:{'item:item-a':JSON.stringify(original)+'|SEP-26'},_persistActiveCurrent:{},
  allDBKeys:()=>Object.keys(context.DB).filter(key=>/^[A-Z]{3}(?:-\d{2})?$/.test(key)),_findItemRecordById:id=>({month:'SEP-26',item:context.DB['SEP-26'].find(item=>item.id===id)}),
  _sourcingRuns:[],_accounts:[],_jobLots:[],_jobLotItems:[],_saleReconciliations:[],_jobLotSchemaAvailable:false,_reconciliationSchemaAvailable:false,_lastSyncError:null,
  _rowToItem:row=>{const {revision,updated_at,month,...item}=row;return item;},_itemToRow:item=>({...item}),
  _resetBusinessStateForCloudLoad:()=>{context.DB={};},
  _outboxRead:()=>outbox,_outboxSave:value=>{outbox=value;},
  _recoverOutbox:()=>0,
  localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
  _sbCall:fn=>fn(),saveItemToSupabase(){},deleteItemFromSupabase(){},
  _replaceChildRowsSafe:async()=>{childWrites++;},toast:message=>notices.push(message),_refreshCloudOnResume:async()=>{},
  _sb:{from(table){let op='select',payload,fields,filters={};const q={select(v){fields=v;return q;},eq(k,v){filters[k]=v;return q;},limit(){return q;},order(){return q;},update(v){op='update';payload=v;return q;},insert(v){op='insert';payload=v;return q;},delete(){op='delete';return q;},then(resolve,reject){return Promise.resolve().then(()=>{
   queries.push({table,op,fields,filters:{...filters},payload:payload&&clone(payload)});
   if(table!=='items')return {data:[],error:null};
   if(op==='select')return {data:server?[{...server}]:[],error:null};
   if(op==='update'){updates++;if(failRetry&&updates===2)server.revision++;if(!server||filters.revision!==server.revision)return {data:[],error:null};server={...server,...payload,revision:server.revision+1};return {data:[{revision:server.revision,updated_at:'2026-09-24T12:00:00Z'}],error:null};}
   if(op==='delete'){deletes++;if(!server||filters.revision!==server.revision)return {data:[],error:null};const row={id:server.id,revision:server.revision};server=null;return {data:[row],error:null};}
   if(op==='insert'){inserts++;if(!allowInsert)throw Error('Unexpected insert: deleted cloud items must not be resurrected');server={...payload,revision:1};return {data:[{revision:1,updated_at:'2026-09-24T12:00:00Z'}],error:null};}
   throw Error('Unexpected synthetic operation');
  }).then(resolve,reject);}};return q;}}
 };
 context.window=context;vm.createContext(context);vm.runInContext(entries+fingerprint,context);vm.runInContext(guard,context);
 const saveBase=context.saveItemToSupabase,deleteBase=context.deleteItemFromSupabase;
 vm.runInContext(recovery,context);
 if(localRevision===0)context._rowToItem({...original,revision:0,month:'SEP-26'});
 context.RETRADE_V14_REVISION._testSetRevision(local,localRevision);
 return {context,local,original,notices,queries,storage,saveBase,deleteBase,
  get server(){return server;},get updates(){return updates;},get inserts(){return inserts;},get deletes(){return deletes;},get childWrites(){return childWrites;},
  installBootRecovery(entry){
   context.DB['SEP-26']=server?[context._rowToItem({...server})]:[];
   context._dbSnapshot=context._dbFingerprint();outbox=clone(entry);
   vm.runInContext(bootRecovery+modernRecovery+staleRecovery,context);
  },
  recoveryContext(){return {owner:context._currentUserId,epoch:context._cloudFreshnessEpoch,generation:context._cloudLoadGeneration,workspace:context.DB,snapshot:context.RETRADE_V14_REVISION.zeroBaselineSnapshot()};},
  installProductionOwners(){
   Object.assign(context,{
    _dbLoading:false,_isSameSession:()=>false,_RESUME_TABS:['summary'],_SK:{},_prepareSalesEntry(){},_loadUIState(){},showRealLayoutLoading(){},
    _migrateBareDBKeys(){},_migrateSupplierSettledOnce:()=>0,_migrateSettlementKindsOnce:()=>0,_migrateSaleNoTags:()=>0,_backfillSystemCashEvents:()=>0,
    _initActivityShadow(){},renderSummary(){},_deactivatePages(){},_syncBottomNav(){},handleNavResize(){},finishRealLayoutLoading(){},_restoreTabScroll(){},_saveUIState(){},
    _showLoadError(message){context.loadError=message;},saveDB(){},setTimeout:()=>0,
    document:{getElementById:()=>null,querySelectorAll:()=>[],querySelector:()=>null},__rtEnsureView:async()=>{},__rtLaunchSettled:true,
    _outboxPendingCount:()=>Object.keys(outbox).length,_suppressActivityCapture:false,
    _syncClockAvailable:true,_syncClockAppliedRevision:0,_syncClockTargetRevision:0,_v148ClockRaw:async()=>20,refreshActivePage(){},
    loadFromSupabase:async options=>{
     context._cloudLoadGeneration++;
     if(options?.canCommit&&!options.canCommit())throw Error('Changed owner');
     context._resetBusinessStateForCloudLoad();
     if(server)context.DB[server.month]=[context._rowToItem({...server})];
     // Model an existing read-time repair before the production load receipt.
     if(context.readNormalizer)context.readNormalizer();
     options?.onCommit?.();
     if(context.afterCommit)context.afterCommit();
    }
   });
   vm.runInContext(stateNormalizer+initOwner+rebaseOwner,context);
  }
 };
}
(async()=>{
 const h=harness();await h.context.saveItemToSupabase('SEP-26',h.local);
 assert.equal(h.server.notes,'local edit');assert.equal(h.server.salePrice,125,'Unedited fields retain the newer cloud value');assert.equal(h.server.revision,3);
 assert.equal(h.updates,2,'Exactly one bounded retry');assert.deepEqual(h.notices,[],'Successful recovery must not show a stale/reload warning');
 assert.equal(h.local.salePrice,125);assert.equal(h.context.RETRADE_V14_REVISION.revisionFor('item-a'),3);
 const gone=harness({deleted:true});await assert.rejects(gone.context.saveItemToSupabase('SEP-26',gone.local),{code:'RETRADE_REVISION_CONFLICT'});assert.equal(gone.server,null);assert.equal(gone.childWrites,0);
 const busy=harness({failRetry:true});await assert.rejects(busy.context.saveItemToSupabase('SEP-26',busy.local),{code:'RETRADE_REVISION_CONFLICT'});assert.equal(busy.updates,2);assert.equal(busy.childWrites,0);assert.equal(busy.local.notes,'local edit','Unresolved edits remain local for the durable writer');

 const zero=harness({serverRevision:0,localRevision:null,serverSalePrice:100});
 zero.context._rowToItem({...zero.server}); // actual cloud-mapper wrapper installs the trusted zero
 assert.equal(zero.context.RETRADE_V14_REVISION.knownRevisionFor('item-a'),0);
 await zero.context.saveItemToSupabase('SEP-26',zero.local);
 assert.equal(zero.updates,1,'A verified zero base needs one conditional update, without the old conflict-read loop');
 assert.equal(zero.inserts,0);assert.equal(zero.server.revision,1);assert.equal(zero.server.notes,'local edit');
 assert.equal(zero.childWrites,2,'Child history is written only after the parent CAS confirms');
 const write=zero.queries.find(query=>query.op==='update');
 assert.equal(write.filters.revision,0);assert.equal(write.payload.client_base_revision,0);
 assert.equal(write.filters.user_id,'test');
 assert.equal(zero.queries.some(query=>query.fields==='id,revision,updated_at'),false,'Known zero is not treated as a new-item probe');

 const unknown=harness({serverRevision:0,localRevision:null});
 await assert.rejects(unknown.saveBase('SEP-26',unknown.local),{code:'RETRADE_REVISION_CONFLICT'});
 assert.equal(unknown.updates,0);assert.equal(unknown.inserts,0);assert.equal(unknown.childWrites,0);
 assert.equal(unknown.context.RETRADE_V14_REVISION.knownRevisionFor('item-a'),null,'Missing metadata remains unknown');
 for(const invalid of [undefined,null,'',' ',false,true,-1,0.5,'0.5','invalid',NaN,Infinity,Number.MAX_SAFE_INTEGER+1]){
  const malformed=harness({serverRevision:invalid,localRevision:null});
  // Default parameters distinguish omission; replace the synthetic raw value explicitly.
  malformed.server.revision=invalid;
  await assert.rejects(malformed.context.saveItemToSupabase('SEP-26',malformed.local),{code:'RETRADE_REVISION_CONFLICT'});
  assert.equal(malformed.updates,0,'Malformed server revision must not turn into trusted zero: '+String(invalid));
  assert.equal(malformed.inserts,0);assert.equal(malformed.childWrites,0);
  assert.equal(malformed.context.RETRADE_V14_REVISION.knownRevisionFor('item-a'),null);
 }
 const imported=harness({serverRevision:0,localRevision:null});imported.local._cloudRevision=0;
 await assert.rejects(imported.saveBase('SEP-26',imported.local),{code:'RETRADE_REVISION_CONFLICT'});
 assert.equal(imported.updates,0,'An enumerable zero from imported JSON is not cloud provenance');
 const brandNew=harness({deleted:true,localRevision:null,allowInsert:true});
 await brandNew.context.saveItemToSupabase('SEP-26',brandNew.local);
 assert.equal(brandNew.inserts,1);assert.equal(brandNew.updates,0);assert.equal(brandNew.server.revision,1);
 assert.ok(brandNew.queries.some(query=>query.fields==='id,revision,updated_at'),'A genuinely new item still probes before insert');

 const staleZero=harness({serverRevision:1,localRevision:0});
 await assert.rejects(staleZero.saveBase('SEP-26',staleZero.local),{code:'RETRADE_REVISION_CONFLICT'});
 assert.equal(staleZero.updates,1);assert.equal(staleZero.server.revision,1);assert.equal(staleZero.server.notes,'original');
 assert.equal(staleZero.childWrites,0,'A stale zero cannot write children over revision one');

 const staged=harness({serverRevision:0,localRevision:0,serverSalePrice:100});
 const entry=staged.context._outboxEntry('item:item-a',JSON.stringify(staged.local)+'|SEP-26');
 assert.equal(entry.baseRevision,0);assert.equal(entry.baseRevisionKnown,true);
 assert.equal(entry.baseRevisionOwner,'test');assert.equal(entry.baseRevisionMonth,'SEP-26');
 assert.deepEqual(JSON.parse(entry.baseItemJson),staged.original);
 const cold=harness({serverRevision:0,localRevision:null,serverSalePrice:100});
 cold.installBootRecovery({'item:item-a':entry});
 const receipt=cold.recoveryContext();
 assert.equal(cold.context._recoverOutbox(receipt),1,'Marked zero-base work recovers through the actual layered guards after a fresh cloud load');
 assert.equal(cold.context._recoverOutbox(receipt),0,'A recovery receipt is consumed once');
 assert.equal(cold.context.DB['SEP-26'][0].notes,'local edit');assert.equal(cold.storage.size,0);
 assert.equal(Object.keys(cold.context._outboxRead()).length,1,'Cold recovery retains the pending write until confirmation');
 await cold.context.saveItemToSupabase('SEP-26',cold.context.DB['SEP-26'][0]);
 assert.equal(cold.server.revision,1);assert.equal(cold.updates,1);

 for(const scenario of [
  {name:'legacy unmarked zero',entry:(({baseRevisionKnown,baseRevisionOwner,baseRevisionMonth,...rest})=>rest)(entry)},
  {name:'different owner',entry:{...entry,baseRevisionOwner:'another-user'}},
  {name:'different month',entry:{...entry,baseRevisionMonth:'OCT-26'}},
  {name:'changed baseline',entry:{...entry,baseRevisionJson:JSON.stringify({...staged.original,notes:'different baseline'})}},
  {name:'newer cloud revision',entry,revision:1},
  {name:'cloud deletion',entry,deleted:true}
 ]){
  const blocked=harness({serverRevision:scenario.revision??0,localRevision:null,serverSalePrice:100,deleted:!!scenario.deleted});
  blocked.installBootRecovery({'item:item-a':scenario.entry});
  assert.equal(blocked.context._recoverOutbox(blocked.recoveryContext()),0,scenario.name+' remains blocked');
  assert.equal(blocked.updates,0);assert.equal(blocked.inserts,0);assert.equal(blocked.deletes,0);
  assert.equal(blocked.storage.size,1,scenario.name+' is preserved in quarantine');
  assert.equal(Object.keys(JSON.parse([...blocked.storage.values()][0]).entries).length,1);
 }
 const zeroDelete=harness({serverRevision:0,localRevision:0,serverSalePrice:100});
 const deleteEntry=zeroDelete.context._outboxDeleteEntry('item:item-a');
 assert.equal(deleteEntry.baseRevisionKnown,true);assert.equal(deleteEntry.baseRevisionOwner,'test');
 zeroDelete.installBootRecovery({'item:item-a':deleteEntry});
 assert.equal(zeroDelete.context._recoverOutbox(zeroDelete.recoveryContext()),1);assert.equal(zeroDelete.context.DB['SEP-26'].length,0);
 await zeroDelete.deleteBase('item-a');assert.equal(zeroDelete.server,null);assert.equal(zeroDelete.deletes,1);
 assert.equal(zeroDelete.queries.find(query=>query.op==='delete').filters.revision,0);
 assert.equal(Object.keys(zeroDelete.context.RETRADE_V14_REVISION.zeroBaselineSnapshot()).length,0,'Deleting an item clears its confirmed-zero proof');

 // Execute the actual producer and both production recovery owners. Counted
 // ghost-state repair and uncounted date repair take different init branches.
 for(const state of ['sold','listed']){
  const producer=harness({serverRevision:0,localRevision:null,serverSalePrice:100});
  Object.assign(producer.server,{state,dateSourced:null,dateListed:'2026-09-01'});
  producer.installBootRecovery({});producer.installProductionOwners();
  assert.equal(await producer.context.initDB(),true,producer.context.loadError);
  const live=producer.context.DB['SEP-26'][0];
  assert.equal(live.state,'listed');assert.equal(live.dateSourced,'2026-09-01');
  live.notes='note staged after normalization';
  const pending=producer.context._outboxEntry('item:item-a',producer.context._dbFingerprint()['item:item-a']);
  assert.equal(JSON.parse(pending.baseRevisionJson).dateSourced,null,'Confirmed proof precedes both normalizer branches');
  assert.equal(JSON.parse(pending.baseRevisionJson).state,state);
  assert.equal(JSON.parse(pending.baseItemJson).dateSourced,state==='sold'?null:'2026-09-01','Existing diff/merge baseline semantics are unchanged');
  for(const owner of ['init','rebase']){
   const reopened=harness({serverRevision:0,localRevision:null,serverSalePrice:100});
   Object.assign(reopened.server,{state,dateSourced:null,dateListed:'2026-09-01'});
   reopened.installBootRecovery({'item:item-a':pending});reopened.installProductionOwners();
   if(owner==='rebase')reopened.context.readNormalizer=()=>reopened.context._migrateItemStates();
   assert.equal(await reopened.context[owner==='init'?'initDB':'_v148RebasePendingIfNeeded'](),true,reopened.context.loadError);
   assert.equal(reopened.context.DB['SEP-26'][0].notes,live.notes,owner+' recovers the actual producer entry after '+state+' normalization');
   assert.equal(reopened.storage.size,0,'Valid normalized work is not quarantined');
   assert.equal(Object.keys(reopened.context._outboxRead()).length,1);
  }
 }
 const noReceipt=harness({serverRevision:0,localRevision:null,serverSalePrice:100});noReceipt.installBootRecovery({'item:item-a':entry});
 assert.equal(noReceipt.context.RETRADE_V14_REVISION._testRecoverOutbox(),0,'A diagnostic call has no fresh-read receipt');
 assert.equal(Object.keys(noReceipt.context._outboxRead()).length,1);assert.equal(noReceipt.storage.size,0,'Missing evidence preserves the queue without a stale label');
 for(const owner of ['init','rebase'])for(const invalidate of ['owner','epoch','generation','workspace']){
  const raced=harness({serverRevision:0,localRevision:null,serverSalePrice:100});raced.installBootRecovery({'item:item-a':entry});raced.installProductionOwners();
  raced.context.afterCommit=()=>{
   if(invalidate==='owner')raced.context._currentUserId='another-user';
   if(invalidate==='epoch')raced.context._cloudFreshnessEpoch++;
   if(invalidate==='generation')raced.context._cloudLoadGeneration++;
   if(invalidate==='workspace')raced.context.DB={'SEP-26':[]};
  };
  assert.equal(await raced.context[owner==='init'?'initDB':'_v148RebasePendingIfNeeded'](),false,owner+' rejects obsolete '+invalidate+' receipt');
  assert.equal(Object.keys(raced.context._outboxRead()).length,1);assert.equal(raced.storage.size,0);
 }
 const rollback=harness({serverRevision:0,localRevision:0,serverSalePrice:100});
 const confirmed=rollback.context.RETRADE_V14_REVISION.zeroBaselineSnapshot();
 const undo=rollback.context._resetBusinessStateForCloudLoad();
 assert.equal(Object.keys(rollback.context.RETRADE_V14_REVISION.zeroBaselineSnapshot()).length,0);
 undo();assert.deepEqual(rollback.context.RETRADE_V14_REVISION.zeroBaselineSnapshot(),confirmed,'Atomic cloud rollback restores confirmed-zero provenance');
 console.log('PASS sync conflicts: quiet bounded reconciliation; verified zero CAS and delete; unknown/malformed protection; stale-zero rejection; owner/baseline-marked cold recovery; legacy quarantine; no resurrection');
})().catch(e=>{console.error(e);process.exitCode=1;});
