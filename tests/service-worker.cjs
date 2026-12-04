/* Deterministic worker contract tests: zero network, zero user data. */
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {root,assets}=require('../scripts/assets.cjs');
const path=require('node:path');
async function harness(scope='https://test.example/app/'){
 const buckets=new Map(),listeners={},requests=[],requestBodies=[];let active=0,max=0,offline=false;
 const caches={async keys(){return [...buckets.keys()]},async delete(k){return buckets.delete(k)},async open(k){if(!buckets.has(k))buckets.set(k,new Map());const map=buckets.get(k);return {async put(key,response){map.set(typeof key==='string'?key:key.url,response.clone())},async match(key,opts={}){let url=typeof key==='string'?key:key.url;const found=[...map].find(([k])=>opts.ignoreSearch?k.split('?')[0]===url.split('?')[0]:k===url);return found?.[1].clone()}}}};
 const notifications=[],opened=[];
 const self={registration:{scope,showNotification:async(title,options)=>notifications.push({title,options})},location:new URL(scope),clients:{claim:async()=>{},matchAll:async()=>[],openWindow:async url=>opened.push(url)},skipWaiting:async()=>{},addEventListener:(name,fn)=>listeners[name]=fn};
 const context=vm.createContext({self,URL,Request,Response,Map,Set,Promise,setTimeout,AbortSignal,caches,fetch:async(request,options)=>{const url=typeof request==='string'?request:request.url;requests.push(url);if(options?.body)requestBodies.push(JSON.parse(options.body));if(offline)throw Error('offline');active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,2));active--;return new Response('asset:'+url);}});
 context.importScripts=()=>{vm.runInContext(fs.readFileSync(path.join(root,'config/assets.js'),'utf8'),context);self.RT_ASSETS=context.RT_ASSETS;};
 vm.runInContext(fs.readFileSync(path.join(root,'sw.js'),'utf8'),context);
 async function emit(name,extra={}){const work=[];let response;listeners[name]({...extra,waitUntil:p=>work.push(p),respondWith:p=>response=p});const result=await response;await Promise.all(work);return result;}
 return {emit,requests,requestBodies,caches,notifications,opened,get max(){return max},set offline(v){offline=v}};
}
(async()=>{
 const h=await harness();await h.emit('install');assert(h.max<=3,'Installation must bound concurrency');assert(!h.requests.some(u=>u.includes(assets.core)||u.includes('assets/launch/')),'No core or device image flood during install');
 const n=h.requests.length;await h.emit('message',{data:{type:'RT_WARM_STATIC',build:assets.build,saveData:true}});assert.equal(h.requests.length,n,'Save-Data skips optional warming');
 await Promise.all([h.emit('message',{data:{type:'RT_WARM_STATIC',build:assets.build}}),h.emit('message',{data:{type:'RT_WARM_STATIC',build:assets.build}})]);
 assert(h.max<=3,'Concurrent warm messages share the bounded queue');assert.equal(new Set(h.requests).size,h.requests.length,'No duplicate warm requests');assert(!h.requests.some(u=>assets.lazy.some(p=>u.includes(p))),'Export engines load on demand');
 for(const image of assets.images||[]){
  assert(!h.requests.some(u=>u.includes(image)),'Export artwork stays out of startup warming');
  const request=new Request('https://test.example/app/'+image);
  assert((await (await h.emit('fetch',{request})).text()).includes(image),'Export artwork is cached on first use');
  h.offline=true;assert((await (await h.emit('fetch',{request})).text()).includes(image),'Cached artwork works offline');h.offline=false;
 }
 const before=h.requests.length;const r=await h.emit('fetch',{request:new Request('https://test.example/app/'+assets.core+'?v='+assets.build)});assert((await r.text()).includes(assets.core));assert.equal(h.requests.length,before,'Current source served from cache');
 const older=await h.caches.open('retrade-static-old');
 await older.put('https://test.example/app/'+assets.core+'?v=old',new Response('old-core'));
 assert.equal(await (await h.emit('fetch',{request:new Request('https://test.example/app/'+assets.core+'?v=old')})).text(),'old-core','Old tabs receive their exact cached generation');
 const newer=await h.emit('fetch',{request:new Request('https://test.example/app/config/assets.js?v=future')});
 assert.equal(await newer.text(),'asset:https://test.example/app/config/assets.js?v=future','New HTML must not receive the active worker old manifest');
 assert(!(await h.caches.keys()).includes('retrade-static-future'),'A request for an unknown build must not create an empty cache or displace the previous release');
 const olderCSS=await h.emit('fetch',{request:new Request('https://test.example/app/assets/styles/application.css?v=old')});
 assert.equal(await olderCSS.text(),'asset:https://test.example/app/assets/styles/application.css?v=old','Styles honour the requested generation too');
 assert.equal(await h.emit('fetch',{request:new Request('https://test.example/app/private-data.json')}),undefined,'Unknown/business data bypass caching');
 assert.equal(await h.emit('fetch',{request:new Request('https://test.example/other/'+assets.core)}),undefined,'Scope is honoured');
 const old=await h.caches.open('retrade-static-previous');await old.put('https://test.example/app/app-core.js?v=old',new Response('previous-core'));
 assert.equal(await (await h.emit('fetch',{request:new Request('https://test.example/app/app-core.js?v=old')})).text(),'previous-core','Open old tabs retain their matching cached source');
 h.offline=true;assert((await (await h.emit('fetch',{request:new Request('https://test.example/app/'+assets.core)})).text()).includes(assets.core),'Offline cached core remains available');
 const pages=await harness('https://test.example/');
 const navigate=pathname=>pages.emit('fetch',{request:{url:'https://test.example'+pathname,method:'GET',mode:'navigate'}});
 await navigate('/');await navigate('/dashboard/');await navigate('/about/');await navigate('/privacy/');
 const stylesheet=new Request('https://test.example/assets/landing/site.css?v=first');
 await pages.emit('fetch',{request:stylesheet});
 pages.offline=true;
 assert.match(await (await navigate('/about/index.html')).text(),/asset:https:\/\/test.example\/about\//,'An offline story keeps its own document');
 assert.match(await (await navigate('/privacy')).text(),/asset:https:\/\/test.example\/privacy\//,'The privacy notice uses the same cached document with or without a trailing slash');
 assert.equal((await navigate('/terms/')).status,503,'An unvisited policy never falls back to the homepage or dashboard');
 assert.equal(await navigate('/unknown/'),undefined,'Unknown navigations stay with the host');
 assert((await (await pages.emit('fetch',{request:stylesheet})).text()).includes('?v=first'),'Previously visited marketing styles work offline');
 assert.equal((await pages.emit('fetch',{request:new Request('https://test.example/assets/landing/site.css?v=second')})).type,'error','Never substitute another stylesheet version');
 const empty=await harness();empty.offline=true;const offline=await empty.emit('fetch',{request:{url:'https://test.example/app/',method:'GET',mode:'navigate'}});assert.equal(offline.status,503);assert((await offline.text()).includes('Try again'),'Offline first visit offers recovery instead of blank screen');
 await h.emit('push',{data:{json:()=>({title:'Camera',listingId:'12345',url:'https://evil.example/'})}});
 await h.emit('notificationclick',{notification:{...h.notifications[0].options,close(){}}});
 assert.equal(h.opened.pop(),'https://www.vinted.co.uk/items/12345');
 await h.emit('push',{data:{json:()=>({listingId:'//evil.example',url:'https://evil.example/'})}});
 await h.emit('notificationclick',{notification:{...h.notifications[1].options,close(){}}});
 assert.equal(h.opened.pop(),'https://test.example/app/','Malformed listing IDs cannot redirect');
 const receiptWorker=await harness('https://test.retrade-uk.com/');
 await receiptWorker.emit('push',{data:{json:()=>({title:'Test',receipt:{id:'11111111-1111-4111-8111-111111111111',token:'22222222-2222-4222-8222-222222222222'}})}});
 assert.equal(receiptWorker.notifications.length,1);
 assert.equal(receiptWorker.requests.filter(u=>u.includes('/functions/v1/monitor-service')).length,2,'Received and display requests are acknowledged');
 assert.deepEqual(receiptWorker.requestBodies.map(body=>body.status).sort(),['displayed','received']);
 assert(receiptWorker.requestBodies.every(body=>body.op==='pushReceipt'&&!Object.hasOwn(body,'channel')),'Personal receipt wire format remains unchanged');
 assert.equal(receiptWorker.notifications[0].options.renotify,false,'A retried listing must not sound repeatedly');
 const sharedWorker=await harness('https://test.retrade-uk.com/');
 const sharedReceipt={id:'33333333-3333-4333-8333-333333333333',token:'44444444-4444-4444-8444-444444444444',channel:'shared'};
 await sharedWorker.emit('push',{data:{json:()=>({title:'RETRADE · New camera listing',body:'Public camera · £30.00',listingId:'12345',receipt:sharedReceipt})}});
 assert.deepEqual(sharedWorker.requestBodies.map(body=>body.status).sort(),['displayed','received']);
 assert(sharedWorker.requestBodies.every(body=>body.channel==='shared'&&body.op==='pushReceipt'&&body.id===sharedReceipt.id&&body.token===sharedReceipt.token),'Shared acknowledgement cannot enter the personal receipt channel');
 await sharedWorker.emit('notificationclick',{notification:{...sharedWorker.notifications[0].options,close(){}}});
 assert.equal(sharedWorker.opened.pop(),'https://www.vinted.co.uk/items/12345','Shared alerts keep the validated listing handoff');
 const malformedReceiptWorker=await harness('https://test.retrade-uk.com/');
 await malformedReceiptWorker.emit('push',{data:{json:()=>({receipt:{...sharedReceipt,channel:'unknown'}})}});
 assert.equal(malformedReceiptWorker.requestBodies.length,0,'An unknown channel must not fall back to the personal receipt route');
 console.log('PASS service worker: static cache, offline recovery, scoped receipts and safe listing notification clicks');
})().catch(e=>{console.error(e);process.exitCode=1});
