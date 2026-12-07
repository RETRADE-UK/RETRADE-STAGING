/* Real IndexedDB persistence and invalidation in Chromium/WebKit. A new page
 * loses sessionStorage while retaining origin storage, matching a new document
 * launch. All traffic stays on this synthetic loopback origin. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const {chromium,webkit}=require('playwright');
const useWebkit=process.argv.includes('--webkit');
const cacheSource=fs.readFileSync('src/platform/workspace-cache.js','utf8');
const identity={user:'one',project:'synthetic-staging',schema:'schema-test'};
const collections=()=>Array.from({length:12},(_,i)=>({data:[{id:'row-'+i,user_id:'one',notes:'synthetic '+i}],error:null}));

(async()=>{
  const server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost');
    res.setHeader('Cache-Control','no-store');
    if(url.pathname==='/cache.js'){res.setHeader('Content-Type','text/javascript');return res.end(cacheSource);}
    if(url.pathname!=='/'){res.statusCode=404;return res.end('Missing');}
    res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Workspace cache fixture</title><script src="/cache.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await (useWebkit?webkit:chromium).launch({headless:true,...(!useWebkit&&process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),...(!useWebkit?{args:['--no-sandbox','--disable-dev-shm-usage']}: {})});
    const context=await browser.newContext();const external=[];
    await context.route('**/*',route=>{
      if(new URL(route.request().url()).origin===origin)return route.continue();
      external.push(route.request().url());return route.abort();
    });
    const open=async()=>{const page=await context.newPage();await page.goto(origin);return page;};
    let page=await open();
    const write=async(data=collections(),rev=7,owner=identity)=>page.evaluate(async({data,rev,owner})=>RT_WORKSPACE_CACHE.write(owner,rev,data,()=>true),{data,rev,owner});
    const read=async(owner=identity,rev=7)=>page.evaluate(async({owner,rev})=>RT_WORKSPACE_CACHE.read(owner,rev),{owner,rev});
    const clear=()=>page.evaluate(()=>RT_WORKSPACE_CACHE.clear());
    const patch=async changes=>page.evaluate(changes=>new Promise((resolve,reject)=>{
      const request=indexedDB.open('retrade-workspace-cache',1);
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const db=request.result,tx=db.transaction('snapshots','readwrite'),store=tx.objectStore('snapshots');
        const get=store.get('current');
        get.onsuccess=()=>store.put(Object.assign(get.result,changes),'current');
        tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>{db.close();reject(tx.error);};
      };
    }),changes);
    const raw=()=>page.evaluate(()=>new Promise((resolve,reject)=>{
      const request=indexedDB.open('retrade-workspace-cache',1);request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const db=request.result,tx=db.transaction('snapshots','readonly'),get=tx.objectStore('snapshots').get('current');
        let saved;get.onsuccess=()=>{saved=get.result;};tx.oncomplete=()=>{db.close();resolve(saved||null);};
      };
    }));

    assert.equal(await write(),true);
    await page.evaluate(()=>sessionStorage.setItem('previous-document','yes'));
    await page.close();page=await open();
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('previous-document')),null);
    assert.deepEqual(await read(),collections(),'Actual IndexedDB survives a new page with no sessionStorage');
    assert.equal((await page.evaluate(()=>RT_WORKSPACE_CACHE.diagnostics())).status,'hit');

    for(const [label,owner,rev] of [
      ['owner',{...identity,user:'two'},7],['project',{...identity,project:'synthetic-production'},7],
      ['schema',{...identity,schema:'future-schema'},7],['revision',identity,8]
    ]){
      assert.equal(await write(),true);assert.equal(await read(owner,rev),null,label+' mismatch rejects cache');
      assert.equal(await raw(),null,label+' mismatch removes the stale snapshot');
    }
    await write();await patch({savedAt:Date.now()-24*60*60*1000-2000});assert.equal(await read(),null,'Expired snapshot misses');
    await write();await patch({savedAt:Date.now()+60*1000});assert.equal(await read(),null,'A future timestamp cannot bypass expiry');
    await write();await patch({format:999});assert.equal(await read(),null,'Unknown format is discarded');
    await page.evaluate(()=>localStorage.setItem('retrade_outbox_v1_one','{"synthetic-pending":true}'));
    await write();await patch({format:1});assert.equal(await read(),null,'Earlier potentially lossy snapshots are invalidated');
    assert.equal(await raw(),null,'Format upgrades remove only the disposable snapshot');
    assert.equal(await page.evaluate(()=>localStorage.getItem('retrade_outbox_v1_one')),'{"synthetic-pending":true}','Cache format invalidation never removes pending work');
    await write();await patch({json:'{broken',bytes:7});assert.equal(await read(),null,'Corrupt data cannot hydrate');
    await write();await patch({bytes:-1});assert.equal(await read(),null,'Invalid size metadata is rejected');

    await write();
    const oversized=collections();oversized[0].data[0].notes='£'.repeat(2*1024*1024);
    assert.equal(await write(oversized),false,'The 4 MiB limit counts UTF-8 bytes, not characters');
    assert.equal(await raw(),null,'Over-budget persistence leaves no older reusable record');
    assert.equal((await page.evaluate(()=>RT_WORKSPACE_CACHE.diagnostics())).status,'over-budget');
    await write();await patch({json:JSON.stringify(oversized),bytes:100});
    assert.equal(await read(),null,'A forged-small byte count cannot bypass the real byte cap');

    const invalid=collections();invalid[2].data[0].user_id='someone-else';
    assert.equal(await write(invalid),false,'Foreign-owner child rows cannot be cached');
    await write();const foreignJSON=JSON.stringify(invalid);
    await patch({json:foreignJSON,bytes:Buffer.byteLength(foreignJSON)});
    assert.equal(await read(),null,'Persisted child rows must still match the owner on restoration');
    assert.equal(await write(collections().slice(0,11)),false,'Incomplete collection sets cannot be cached');
    const failed=collections();failed[4].error={message:'interrupted'};
    assert.equal(await write(failed),false,'Failed collection responses cannot be cached');
    for(const value of ['data:image/jpeg;base64,AAAA','blob:synthetic-image','https://synthetic.invalid/storage/v1/object/sign/photos/test?token=synthetic']){
      await clear();const nested=collections();nested[8].data[0].before_snapshot={item:{photo:value}};
      assert.equal(await write(nested),false,'Nested historical photo payloads are excluded');assert.equal(await raw(),null);
    }
    const withPhoto=collections();
    withPhoto[8].data[0].before_snapshot={item:{photoPath:'one/item/photo.webp',photo:'https://synthetic.invalid/storage/v1/object/sign/photos/test?token=synthetic',salePrice:120,notes:'keep'}};
    const originalPhoto=withPhoto[8].data[0].before_snapshot.item.photo;
    await clear();
    assert.equal(await write(withPhoto),false,'A durable image path cannot justify a lossy historical write baseline');
    assert.equal(await read(),null);assert.equal(await raw(),null,'History needing photo removal is read from the server instead');
    assert.equal(withPhoto[8].data[0].before_snapshot.item.photo,originalPhoto,'The server response and live history stay untouched');
    assert.equal(await write(),true);
    const forgedPhoto=JSON.stringify(withPhoto);await patch({json:forgedPhoto,bytes:Buffer.byteLength(forgedPhoto)});
    assert.equal(await read(),null,'Read validation rejects an unexpected stored signed URL even with a recoverable path');
    await clear();
    assert.equal(await page.evaluate(async({owner,data})=>RT_WORKSPACE_CACHE.write(owner,7,data,()=>false),{owner:identity,data:collections()}),false);
    assert.equal(await raw(),null,'A cancelled load cannot install a cache entry');
    const late=await page.evaluate(async({owner,data})=>{
      const seeded=await RT_WORKSPACE_CACHE.write(owner,7,data,()=>true);
      if(!seeded)throw Error('Could not seed real IndexedDB');
      const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('retrade-workspace-cache',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
      let keepAlive=true;
      const blocker=db.transaction('snapshots','readwrite'),store=blocker.objectStore('snapshots');
      function pump(){const request=store.get('current');request.onsuccess=()=>{if(keepAlive)pump();};}pump();
      let inserted;const insertion=new Promise(resolve=>{inserted=resolve;});
      const nativePut=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(){const request=nativePut.apply(this,arguments);inserted();return request;};
      try{
        const writing=RT_WORKSPACE_CACHE.write(owner,8,data,()=>true);
        await insertion;
        const clearing=RT_WORKSPACE_CACHE.clear();keepAlive=false;
        const result=await writing;await clearing;
        return {result,read:await RT_WORKSPACE_CACHE.read(owner,8)};
      }finally{keepAlive=false;IDBObjectStore.prototype.put=nativePut;db.close();}
    },{owner:identity,data:collections()});
    assert.equal(late.result,false);assert.equal(late.read,null,'A write queued before clear cannot repopulate the signed-out cache');
    await page.close();page=await open();assert.equal(await read(identity,8),null,'Cleared state survives another document launch');

    const denied=await browser.newContext();
    await denied.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await denied.addInitScript(()=>Object.defineProperty(window,'indexedDB',{configurable:true,value:{open(){throw new DOMException('Storage denied','SecurityError');}}}));
    const deniedPage=await denied.newPage();await deniedPage.goto(origin);
    const unavailable=await deniedPage.evaluate(async({owner,data})=>{
      const write=await RT_WORKSPACE_CACHE.write(owner,7,data,()=>true);
      const read=await RT_WORKSPACE_CACHE.read(owner,7);await RT_WORKSPACE_CACHE.clear();return {write,read};
    },{owner:identity,data:collections()});
    assert.deepEqual(unavailable,{write:false,read:null},'Denied IndexedDB degrades to ordinary cloud loading without rejecting');
    await deniedPage.evaluate(()=>Object.defineProperty(window,'indexedDB',{configurable:true,get(){throw new DOMException('Storage getter denied','SecurityError');}}));
    assert.deepEqual(await deniedPage.evaluate(async({owner,data})=>({write:await RT_WORKSPACE_CACHE.write(owner,7,data,()=>true),read:await RT_WORKSPACE_CACHE.read(owner,7)}),{owner:identity,data:collections()}),{write:false,read:null},'A denied IndexedDB getter also leaves cloud loading available');
    await denied.close();assert.deepEqual(external,[]);await context.close();
    console.log('PASS '+(useWebkit?'WebKit':'Chromium')+' real workspace IndexedDB: new document resume, identity/revision/expiry fences, 4 MiB UTF-8 budget, nested-image exclusion, denied storage and clear/write race');
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
