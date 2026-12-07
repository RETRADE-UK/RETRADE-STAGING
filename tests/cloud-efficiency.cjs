/* Exercise the actual sync/URL owners with synthetic clocks and no network. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('src/core/application.js','utf8');
function between(start,end){
  const a=source.indexOf(start),b=source.indexOf(end,a);
  assert.ok(a>=0&&b>a,start);
  return source.slice(a,b);
}
const syncSource=between('let _cloudRefreshBusy=false;','// DATABASE (entry point')+
  between('  async function _v148ClockRaw(){','  var _v148RebaseBusy=false;');
const photoSource=between("const RETRADE_PHOTO_BUCKET='item-photos';",'function _fileToDataUrl(');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
function harness(){
  let now=1_000_000,next=0,revision=7,clockFailure=null,clockGate=null,photoGate=null;
  const timers=new Set(),intervals=new Map(),listeners=new Map();
  const stats={clocks:0,pulls:0,flushes:0,photoBatches:[],order:[]};
  function on(type,fn){if(!listeners.has(type))listeners.set(type,[]);listeners.get(type).push(fn);}
  const c={
    console:{info(){},warn(){}},Date:{now:()=>now},
    document:{visibilityState:'visible',addEventListener:on},addEventListener:on,
    setTimeout(fn,ms){const id=setTimeout(fn,ms===180||ms===650||ms===900?5:ms);timers.add(id);return id;},
    clearTimeout,
    setInterval(fn,ms){const id=++next;intervals.set(id,{fn,ms});return id;},
    clearInterval(id){intervals.delete(id);},
    _previewMode:false,_currentUserId:'one',_dbLoading:false,_persistPromise:null,_localWriteGeneration:0,
    pending:0,_outboxPendingCount:()=>c.pending,
    _waitForSync:async()=>{stats.flushes++;},
    _dbFingerprint:()=>({snapshot:'current'}),_dbFingerprintsEqual:()=>true,_dbSnapshot:{snapshot:'current'},
    _initActivityShadow(){},refreshActivePage(){},updateSyncStatus(){},
    loadFromSupabase:async(options={})=>{
      stats.pulls++;
      if(options.canCommit&&!options.canCommit())throw Error('Pending write');
      if(options.onCommit)options.onCommit();
    },
    _sbCall:async fn=>fn(),_v148Delay:async()=>{},
    DB:{'DEC-26':[]},allDBKeys:()=>['DEC-26'],_diagRecord(){},
    _sb:{
      from(table){
        assert.equal(table,'retrade_sync_clock');
        const query={
          select(fields){assert.equal(fields,'revision,updated_at');return query;},
          eq(column,uid){assert.equal(column,'user_id');assert.equal(uid,c._currentUserId);return query;},
          async maybeSingle(){
            stats.clocks++;stats.order.push('clock');
            if(clockGate){const gate=clockGate;clockGate=null;await gate.promise;}
            return clockFailure?{error:clockFailure}:{data:{revision},error:null};
          }
        };
        return query;
      },
      channel(){
        const channel={
          on(event,filter,fn){c.signal=fn;return channel;},
          subscribe(fn){stats.order.push('subscribe');c.connection=fn;fn('SUBSCRIBED');return channel;}
        };
        return channel;
      },
      removeChannel(){},
      storage:{from(bucket){
        assert.equal(bucket,'item-photos');
        return {async createSignedUrls(paths){
          stats.photoBatches.push(Array.from(paths));
          if(photoGate){const gate=photoGate;photoGate=null;await gate.promise;}
          return {data:paths.map(path=>({path,signedUrl:'https://photos.test/'+path+'?new=1'})),error:null};
        }};
      }}
    }
  };
  c.window=c;vm.createContext(c);vm.runInContext(syncSource+'\n'+photoSource,c);
  const evaluate=expression=>vm.runInContext(expression,c);
  evaluate('_syncClockAppliedRevision=7;_syncClockTargetRevision=7;');
  return {c,stats,intervals,evaluate,
    advance(ms){now+=ms;},
    event(type){for(const fn of listeners.get(type)||[])fn({persisted:true});},
    set revision(value){revision=value;},set failure(value){clockFailure=value;},
    holdClock(){return clockGate=deferred();},holdPhoto(){return photoGate=deferred();},
    close(){timers.forEach(clearTimeout);}
  };
}

(async()=>{
  let h=harness();
  try{
    for(let i=0;i<10;i++){h.event('focus');h.event('visibilitychange');h.event('pageshow');}
    await sleep(30);
    assert.equal(h.stats.clocks,1,'Foreground event burst shares one clock read');
    assert.equal(h.stats.pulls,0,'Unchanged revision does not reload business tables');
    h.revision=8;h.advance(2000);h.event('focus');await sleep(30);
    assert.equal(h.stats.pulls,1,'New revision triggers one complete read');
    assert.equal(h.evaluate('_syncClockAppliedRevision'),8);
    h.c.document.visibilityState='hidden';h.advance(60000);h.event('focus');h.event('visibilitychange');
    await h.c._checkCloudFreshness(false);await sleep(15);
    assert.equal(h.stats.clocks,2,'Suspended app makes no freshness requests');
  }finally{h.close();}

  h=harness();
  try{
    h.evaluate('_realtimeSyncConnected=true');
    await h.c._checkCloudFreshness(false);
    for(let i=0;i<11;i++){h.advance(5000);await h.c._checkCloudFreshness(false);}
    assert.equal(h.stats.clocks,1,'Healthy websocket safety poll waits one minute');
    h.advance(5000);await h.c._checkCloudFreshness(false);assert.equal(h.stats.clocks,2);
    h.evaluate('_realtimeSyncConnected=false');h.advance(5000);await h.c._checkCloudFreshness(false);
    assert.equal(h.stats.clocks,3,'Disconnected socket checks tiny clock every five seconds');
    assert.equal(h.stats.pulls,0,'Socket disconnection alone never forces full data download');
    h.failure={message:'Network unavailable'};h.advance(5000);await h.c._checkCloudFreshness(false);
    assert.equal(h.stats.pulls,1,'Unavailable clock can use a complete fallback read');
    for(let i=0;i<11;i++){h.advance(5000);await h.c._checkCloudFreshness(false);}
    assert.equal(h.stats.pulls,1,'Repeated failure cannot cause frequent full downloads');
    h.advance(5000);await h.c._checkCloudFreshness(false);assert.equal(h.stats.pulls,2);
    h.failure=null;h.advance(5000);await h.c._checkCloudFreshness(false);
    h.advance(60000);await h.c._checkCloudFreshness(false);
    assert.equal(h.stats.pulls,2,'Restored clock ends full fallback');
  }finally{h.close();}

  h=harness();
  try{
    h.failure={code:'PGRST205',message:'Table not in schema cache'};
    await h.c._checkCloudFreshness(true);assert.equal(h.stats.pulls,1);
    h.advance(2000);await h.c._checkCloudFreshness(true);assert.equal(h.stats.pulls,1);
    h.c.pending=1;h.advance(60000);await h.c._checkCloudFreshness(true);
    assert.equal(h.stats.flushes,1);assert.equal(h.stats.pulls,1,'Pending local work remains authoritative');
    h.c.pending=0;h.failure=null;h.revision=50;
    const gate=h.holdClock(),read=h.c._checkCloudFreshness(true);
    await sleep(0);h.c._currentUserId='two';gate.resolve();await read;await sleep(15);
    assert.equal(h.stats.pulls,1,'Old account response cannot download the next account workspace');
    assert.equal(h.evaluate('_syncClockAppliedRevision'),7,'Old account revision is not accepted');
  }finally{h.close();}

  h=harness();
  try{
    await h.c._startRealtimeSync();await sleep(15);
    assert.deepEqual(h.stats.order.slice(0,2),['subscribe','clock']);
    assert.equal(h.evaluate('_syncClockAppliedRevision'),7,'Starting socket keeps revision of accepted snapshot');
    assert.equal(h.stats.pulls,0,'Socket start does not download a verified snapshot again');
    h.c.signal({new:{revision:9}});await sleep(15);
    assert.equal(h.stats.pulls,1,'Realtime changes remain immediate');
    assert.equal(h.evaluate('_syncClockAppliedRevision'),9);
    h.c._stopRealtimeSync();assert.equal(h.evaluate('_syncClockAppliedRevision'),0,'Sign-out still resets revision');
  }finally{h.close();}

  h=harness();
  try{
    h.c.DB['DEC-26']=[
      {id:'a',photoPath:'one/valid',photo:null},
      {id:'b',photoPath:'one/valid',photo:null},
      {id:'c',photoPath:'one/expired',photo:null},
      {id:'d',photoPath:'one/missing',photo:null}
    ];
    h.evaluate("_photoUrlCache.set('one/valid',{url:'https://photos.test/unchanged',expiresAt:Date.now()+1000000});_photoUrlCache.set('one/expired',{url:'https://photos.test/old',expiresAt:Date.now()-1});");
    assert.equal(await h.c._hydrateItemPhotoUrls(),true);
    assert.deepEqual(h.stats.photoBatches,[['one/expired','one/missing']]);
    assert.equal(h.c.DB['DEC-26'][0].photo,'https://photos.test/unchanged');
    assert.equal(h.c.DB['DEC-26'][1].photo,'https://photos.test/unchanged');
    assert.equal(await h.c._hydrateItemPhotoUrls(),false);
    assert.equal(h.stats.photoBatches.length,1,'Repeated refresh reuses valid photo URLs');
    h.c.DB['DEC-26'].push({id:'e',photoPath:'one/late',photo:null});
    const gate=h.holdPhoto(),read=h.c._hydrateItemPhotoUrls();
    await sleep(0);h.c._currentUserId='two';gate.resolve();
    assert.equal(await read,false);
    assert.equal(h.evaluate("_photoUrlCache.has('one/late')"),false,'Signed-out request cannot repopulate URL cache');
    assert.equal(h.c.DB['DEC-26'][4].photo,null);
  }finally{h.close();}
  console.log('PASS clock-first resume, coalesced lifecycle events, bounded fallback, realtime safety polls, owner/write fences and photo URL reuse');
})().catch(error=>{console.error(error);process.exitCode=1;});
