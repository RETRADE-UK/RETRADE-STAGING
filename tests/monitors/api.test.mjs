import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { publicSession } from './public-fixtures.mjs';
import { seal } from '../../worker/monitors/src/connection.mjs';
import { canonBenchmark, createRecipe } from '../../worker/monitors/src/contracts.mjs';
import { cameraPresetManifest } from '../../worker/monitors/src/camera-presets.mjs';

// Execute the actual handler with all transport substituted. No staging account,
// source traffic, subscription secrets or notification provider is contacted.
let handler;
globalThis.Deno = { env: { get: key => key === 'SUPABASE_URL' ? 'https://dvnrxmdejxfuazmpnudj.supabase.co' : 'fixture-key' }, serve: fn => { handler = fn; } };
let source = readFileSync(new URL('../../supabase/functions/monitor-service/index.ts', import.meta.url), 'utf8');
source = source.replace('import webpush from "npm:web-push@3.6.7";', 'const webpush = { generateVAPIDKeys() { throw new Error("Unexpected key generation"); }, generateRequestDetails(...args) { return globalThis.fixturePushRequest(...args); } };');
source = source.replaceAll('"../../../worker/', '"' + new URL('../../worker/', import.meta.url).href);
await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(source)).toString('base64'));
const user = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const pushSubscription = {endpoint: 'https://fcm.googleapis.com/fcm/send/fixture', keys: {p256dh: 'A'.repeat(87), auth: 'B'.repeat(22)}};
const sharedEnabled = {enabled: true, subscribedAt: '2026-12-04T18:00:00Z', delivery: null};
const config = { token: 'fixture-cron', vapid: { publicKey: 'fixture-public' }, source_status: 'blocked', source_message: 'Blocked fixture' };
const post = (body, auth = true, headers = {}) => handler(new Request('https://fixture.test/', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer fixture-user' } : {}), ...headers }, body: JSON.stringify(body),
}));
function transport(respond) {
  const calls = [];
  globalThis.fixturePushRequest = () => { throw new Error('Unexpected push generation'); };
  globalThis.fetch = async (url, options = {}) => {
    const u = new URL(url); const path = u.pathname + u.search;
    const body = options.body ? JSON.parse(options.body) : undefined;
    calls.push({ path, body });
    const result = respond(path, body);
    if (result === undefined) throw new Error('Unexpected request: ' + path);
    return result instanceof Response ? result : Response.json(result);
  };
  return calls;
}
function demoRow(listingId = '123', title = 'Canon EOS 6D camera') {
  const observed = new Date(Date.now() - 60000).toISOString();
  return {
    listing_id: listingId,
    listing: {id: listingId, url: 'https://www.vinted.co.uk/items/' + listingId,
      title, brand: 'Canon', currency: 'GBP', itemPricePence: 18000,
      condition: 'good', imageUrls: ['https://images.vinted.net/public-camera.jpg'], observedAt: observed},
    observed_at: observed, expires_at: new Date(Date.parse(observed) + 7 * 86400000).toISOString(),
  };
}
test('saved-search parsing preserves filters and refuses unsupported facets before any provider request',async()=>{
 const calls=transport(path=>path==='/auth/v1/user'?{id:user}:undefined);
 const url='https://www.vinted.co.uk/catalog?catalog[]=3075&brand_ids[]=217414&status_ids[]=2&price_from=50.01&price_to=100&currency=GBP&order=newest_first';
 assert.equal((await post({op:'parseSearchUrl',url},false)).status,401);
 const response=await post({op:'parseSearchUrl',url});
 assert.equal(response.status,200);
 const {search}=await response.json();
 assert.equal(search.searchText,'');
 assert.equal(search.minPricePence,5001);
 assert.equal(search.maxPricePence,10000);
 assert.deepEqual(search.facets.catalogIds,[3075]);
 assert.deepEqual(search.facets.brandIds,[217414]);
 assert.deepEqual(search.facets.statusIds,[2]);
 assert.equal((await post({op:'parseSearchUrl',url:url+'&video_game_platform_ids[]=8'})).status,400);
 assert.equal((await post({op:'parseSearchUrl',url:'https://example.com/catalog'})).status,400);
 assert(calls.every(c=>c.path==='/auth/v1/user'));
});
test('camera starter installation is owner-scoped, idempotent and creates paused recipes',async()=>{
 const saved=[];
 const calls=transport((path,body)=>{
  if(path==='/auth/v1/user')return {id:user};
  if(path.startsWith('/rest/v1/monitor_recipes?')){assert(path.includes('user_id=eq.'+user));return saved;}
  if(path.endsWith('/rpc/monitor_save')){
   assert.equal(body.p_user,user);assert.equal(body.p_data.enabled,false);assert.equal(body.p_data.notifications,false);
   const row={id:String(saved.length),preset_key:body.p_preset};saved.push(row);return row;
  }
 });
 const preview=await (await post({op:'cameraPresets'})).json();
 assert.equal(preview.presets.length,6);assert.equal(saved.length,0);
 const first=await (await post({op:'installCameraPresets',user_id:'foreign'})).json();
 assert.equal(first.created,cameraPresetManifest().presets.length);
 const repeat=await (await post({op:'installCameraPresets'})).json();
 assert.equal(repeat.created,0);assert.equal(repeat.existing,6);
 assert.equal(calls.filter(c=>c.path.endsWith('/rpc/monitor_save')).length,6);
});
test('manual URL check uses its saved prices even when a wider peer is enabled',async()=>{
 const key=Buffer.alloc(32,42).toString('base64');
 const ciphertext=await seal(publicSession(),key,user);
 const recipe=max=>createRecipe({searchUrl:'https://www.vinted.co.uk/catalog?catalog[]=3075&price_from=51&price_to='+max+'&currency=GBP&order=newest_first'});
 const selected={id,user_id:user,revision:1,recipe:recipe(100)};
 const calls=transport((path,body)=>{
  if(path==='/auth/v1/user')return {id:user};
  if(path.startsWith('/rest/v1/monitor_recipes?'))return path.includes('enabled=eq.true')?[{...selected,id:'peer',recipe:recipe(500)}]:[selected];
  if(path.endsWith('/rpc/monitor_session_claim'))return {accepted:true,checkId:id};
  if(path.endsWith('/rpc/monitor_public_snapshot'))return {mode:'public',state:'verified',ciphertext,generation:id,expiresAt:new Date(Date.now()+3600000).toISOString()};
  if(path.endsWith('/rpc/monitor_connection_key'))return key;
  if(path.startsWith('/svc-catalogue/items?')){
   const params=new URL('https://fixture.test'+path).searchParams;
   assert.equal(params.get('price_from'),'51.00');assert.equal(params.get('price_to'),'100.00');assert.equal(params.has('search_text'),false);
   return {items:[{id:123,title:'Sony RX100 III',price:{amount:'80',currency_code:'GBP'}}]};
  }
  if(path.endsWith('/rpc/monitor_public_session_save'))return true;
  if(path.endsWith('/rpc/monitor_saved_session_finish')){assert.equal(body.p_items.length,1);return {saved:1};}
  if(path.endsWith('/rpc/monitor_connection_status'))return {state:'verified',canStart:true};
 });
 const response=await post({op:'catalogueSample',id});
 assert.equal(response.status,200);assert.equal((await response.json()).saved,1);
 assert.equal(calls.filter(c=>c.path.startsWith('/svc-catalogue/items?')).length,1);
});
test('user and cron routes reject unauthenticated calls without source traffic', async () => {
  const calls = transport(path => path.endsWith('/rpc/monitor_config') ? config : undefined);
  assert.equal((await post({ op: 'feed', id }, false)).status, 401);
  assert.equal((await post({ op: 'tick' }, false)).status, 401);
  assert.equal((await post({ op: 'sourceCheck' }, false)).status, 401);
  assert.equal(calls.length, 0);
});

test('catalogue checks require registered ownership and durable cooldown before source traffic',async()=>{
 let mode='anonymous';
 const calls=transport(path=>{
  if(path==='/auth/v1/user')return {id:user,is_anonymous:mode==='anonymous'};
  if(path.startsWith('/rest/v1/monitor_recipes?'))return mode==='foreign'?[]:[{id,revision:1,recipe:canonBenchmark()}];
  if(path.endsWith('/rpc/monitor_session_claim'))return {accepted:false,retryAt:'2026-10-07T23:00:00Z'};
  if(path.endsWith('/rpc/monitor_connection_status'))return {state:'disconnected'};
 });
 const body={op:'catalogueTest',id};
 assert.equal((await post(body,false)).status,401);
 assert.equal((await post(body)).status,403);
 mode='foreign';assert.equal((await post(body)).status,400);
 mode='registered';assert.equal((await (await post(body)).json()).status,'rate_limited');
 assert(!calls.some(c=>c.path.startsWith('/svc-catalogue/') || c.path==='/'));
 assert.equal((await post({op:'connectionTest',credentials:{refreshToken:'retired'}})).status,409);
});

test('operator expiry diagnostic is read-only, authenticated and contains no session secrets',async()=>{
 const key=Buffer.alloc(32,42).toString('base64'),clock=Date.now();
 const exp=Math.floor(clock/1000)+900;
 const token='private-header.'+Buffer.from(JSON.stringify({exp,privateClaim:'never-return'})).toString('base64url')+'.private-signature';
 const ciphertext=await seal(publicSession(token,clock),key,user);
 const calls=transport((path,body)=>{
  if(path.endsWith('/rpc/monitor_config'))return config;
  if(path.endsWith('/rpc/monitor_public_snapshot')){assert.equal(body.p_user,user);return {mode:'public',ciphertext,expiresAt:new Date(clock+3600000).toISOString()};}
  if(path.endsWith('/rpc/monitor_connection_key'))return key;
 });
 assert.equal((await post({op:'connectionDiagnostics',userId:user})).status,401,'A user JWT cannot read operator diagnostics');
 assert.equal((await post({op:'connectionDiagnostics',userId:'invalid'},false,{'x-monitor-token':config.token})).status,400);
 const r=await post({op:'connectionDiagnostics',userId:user},false,{'x-monitor-token':config.token});
 assert.equal(r.status,200);
 const result=await r.json();
 assert.deepEqual(result,{stored:true,valid:true,recordedExpiresAt:new Date(clock+3600000).toISOString(),effectiveExpiresAt:new Date(exp*1000).toISOString(),expired:false,cookieCount:1});
 for(const secret of [token,key,'privateClaim','never-return','synthetic-anonymous-id','ciphertext'])assert(!JSON.stringify(result).includes(secret));
 assert(calls.every(c=>['monitor_config','monitor_public_snapshot','monitor_connection_key'].some(fn=>c.path.endsWith('/rpc/'+fn))));
});

test('public setup persists before searching, stores match-only samples and stops on refusal',async()=>{
 const key=Buffer.alloc(32,42).toString('base64');let completed=true,rejected=false,healthy=false;
 const calls=transport((path,body)=>{
  if(path==='/auth/v1/user')return {id:user};
  if(path.startsWith('/rest/v1/monitor_recipes?'))return [{id,revision:1,recipe:canonBenchmark()}];
  if(path.endsWith('/rpc/monitor_session_claim'))return {accepted:true,checkId:id};
  if(path.endsWith('/rpc/monitor_public_snapshot'))return null;
  if(path.endsWith('/rpc/monitor_connection_key'))return key;
  if(path.endsWith('/rpc/monitor_public_begin')){assert.equal(body.p_user,user);assert.equal(body.p_manual,true);return {accepted:true,attempt:id,generation:id};}
  if(path==='/')return new Response('',{headers:{'content-type':'text/html','set-cookie':'access_token_web=synthetic-public-session; Domain=.vinted.co.uk; Path=/; Secure'}});
  if(path.endsWith('/rpc/monitor_connection_finish')){assert(!JSON.stringify(body).includes('synthetic-public-session'));return completed;}
  if(path.startsWith('/svc-catalogue/')){
   assert(completed,'uncommitted session cannot be used');assert(path.includes('per_page=50'));
   return rejected?new Response('private error',{status:403}):{items:[{id:123,title:'Canon 600D',price:{amount:'80',currency_code:'GBP'},item_box:{item_id:123,second_line:'Very good'}}]};
  }
  if(path.endsWith('/rpc/monitor_public_session_save'))return true;
  if(path.endsWith('/rpc/monitor_saved_session_finish')){
   assert.equal(body.p_user,user);assert.equal(body.p_generation,id);healthy=body.p_status==='sample_received';
   if(healthy){assert.equal(body.p_items[0].listing.condition,'very_good');assert.equal(body.p_items[0].listing.captureMode,'session_check');}
   else assert.deepEqual(body.p_items,[]);
   return {saved:body.p_items.length};
  }
  if(path.endsWith('/rpc/monitor_session_finish')){assert.equal(body.p_status,'unavailable');return {saved:0};}
  if(path.endsWith('/rpc/monitor_public_failure')){assert.equal(body.p_http,403);assert.equal(body.p_stop,true);return null;}
  if(path.endsWith('/rpc/monitor_connection_status'))return {state:completed?'verified':'unavailable',stored:completed,canStart:completed&&healthy};
 });
 let r=await post({op:'catalogueSample',id,searchText:'Canon',user_id:'forged'});let result=await r.json();
 assert.equal(r.status,200);assert.equal(result.saved,1);assert.equal(result.connection.canStart,true);
 assert.equal(r.headers.get('cache-control'),'no-store');assert(!JSON.stringify(result).includes('synthetic-public-session'));
 rejected=true;result=await (await post({op:'catalogueSample',id,searchText:'Canon'})).json();assert.equal(result.status,'blocked');assert.equal(result.connection.canStart,false);
 assert.equal(calls.filter(c=>c.path.startsWith('/svc-catalogue/')).length,2,'No automatic replay after refusal');
 completed=false;result=await (await post({op:'catalogueTest',id})).json();assert.equal(result.status,'unavailable');
 assert.equal(calls.filter(c=>c.path.startsWith('/svc-catalogue/')).length,2,'Lost persistence fences catalogue use');
 assert(!calls.some(c=>c.path.includes('oauth')||c.path.includes('outbox')));
});

test('status is read-only and retains server ownership scope', async () => {
  const calls = transport(path => {
    if (path === '/auth/v1/user') return { id: user };
    if (path.endsWith('/rpc/monitor_config')) return config;
    if (path.endsWith('/rpc/monitor_connection_status')) return {state:'disconnected',stored:false};
    if (path.endsWith('/rpc/monitor_push_status')) return [];
    if (path.startsWith('/rest/v1/monitor_recipes?') || path.startsWith('/rest/v1/monitor_push_subscriptions?')) {
      assert(path.includes('user_id=eq.' + user)); return [];
    }
  });
  const response = await post({ op: 'status' });
  assert.equal(response.status, 200);
  const payload=await response.json();
  assert.equal(payload.source.status, 'blocked');
  assert.equal(payload.capabilities.sharedAlerts, true);
  assert.deepEqual(payload.cameraPolicy,{highSpendThresholdPence:30000,highSpendMinProfitPence:10000});
  const pages = await post({op:'bootstrap'}, true, {Origin:'https://retrade-staging.pages.dev'});
  assert.equal(pages.headers.get('Access-Control-Allow-Origin'),'https://retrade-staging.pages.dev');
  const firstUse = await pages.json();
  assert.deepEqual(firstUse.monitors, []);
  assert.equal(firstUse.capabilities.productSearches,true);
  assert.equal((await post({op:'status'},true,{Origin:'https://retrade-uk.com'})).status,403);
  assert.equal((await post({op:'status'},true,{Origin:'https://retrade-staging.pages.dev.other.test'})).status,403);
  assert(!calls.some(c => c.path.includes('monitor_save')));
});
test('anonymous demo bootstrap and status read only the public projection without seeding or account queries', async () => {
  const checkedAt = '2026-12-04T16:50:03.615912+00:00';
  const calls = transport(path => {
    if (path === '/auth/v1/user') return {id: user, is_anonymous: true};
    if (path.endsWith('/rpc/monitor_demo_feed_status')) return {
      status: 'degraded', message: 'Some shared searches are paused or delayed.', checkedAt,
      retryAt: null, owner_id: 'PRIVATE_OWNER', recipe: {private: 'PRIVATE_RULES'}, pushKey: 'PRIVATE_PUSH',
    };
  });
  for (const op of ['bootstrap', 'status']) {
    const response = await post({op});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), {
      demoFeed: {enabled: true, readOnly: true, alertsAvailable: true}, monitors: [], anonymous: true,
      source: {status: 'degraded', message: 'Some shared searches are paused or delayed.', checkedAt, retryAt: null},
    });
  }
  assert.deepEqual(calls.map(c => c.path), [
    '/auth/v1/user', '/rest/v1/rpc/monitor_demo_feed_status',
    '/auth/v1/user', '/rest/v1/rpc/monitor_demo_feed_status',
  ]);
});
test('demo history requires verified anonymous Auth and rejects caller-selected owners, sources and invalid cursors', async () => {
  let anonymous = true;
  const calls = transport(path => path === '/auth/v1/user' ? {
    id: user, is_anonymous: anonymous, user_metadata: {staging_demo: true},
  } : undefined);
  assert.equal((await post({op: 'demoHistory', query: ''}, false)).status, 401);
  assert.equal(calls.length, 0);
  for (const extra of [
    {user_id: 'foreign'}, {ownerId: user}, {id}, {monitorId: id}, {source: id}, {filter: 'saved'},
    {query: 'x'.repeat(101)}, {query: null}, {cursor: []},
    {cursor: {at: 'invalid', id: '1'}}, {cursor: {at: '2026-12-04T12:00:00Z', id: '0'}},
    {cursor: {at: '2026-12-04T12:00:00Z', id: '1', owner: user}},
  ]) assert.equal((await post({op: 'demoHistory', query: '', ...extra})).status, 400);
  assert.equal((await post({op: 'bootstrap', user_id: 'foreign'})).status, 400);
  anonymous = false;
  assert.equal((await post({op: 'demoHistory', query: '', anonymous: true})).status, 403,
    'Client flags and editable metadata cannot opt a registered account into another data path');
  assert(calls.every(c => c.path === '/auth/v1/user'));
});
test('demo history exposes only public fields and computes separate advisory values without private economics', async () => {
  const row = demoRow();
  row.owner_id = 'PRIVATE_OWNER'; row.monitor_id = id; row.saved = true;
  row.read_at = 'PRIVATE_READ'; row.baseline = true;
  row.result = {camera: {modelId: 'PRIVATE_MODEL'}, opportunity: {estimatedProfitPence: 999999, economicStatus: 'supported_estimate'}, private: 'PRIVATE_RESULT'};
  row.resaleGuide = {notes:'PRIVATE_GUIDE',profitLowPence:999999};
  row.listing.seller = {username: 'PRIVATE_SELLER'}; row.listing.description = 'PRIVATE_DESCRIPTION';
  row.listing.url = 'https://private.example/PRIVATE_URL';
  row.listing.imageUrls.push('http://images.vinted.net/not-https.jpg', 'https://images.vinted.net.attacker.test/private.jpg', 'https://secret@images.vinted.net/private.jpg');
  const expired = demoRow('124'); expired.expires_at = new Date(Date.now() - 1000).toISOString();
  const invalidMoney = demoRow('125'); invalidMoney.listing.itemPricePence = '18000';
  const emptyTitle = demoRow('126', '   ');
  const missingTitle = demoRow('127'); delete missingTitle.listing.title;
  const calls = transport((path, body) => {
    if (path === '/auth/v1/user') return {id: user, is_anonymous: true};
    if (path.endsWith('/rpc/monitor_demo_history')) {
      assert.deepEqual(body, {p_query: 'Canon', p_cursor: null});
      return {rows: [row, expired, invalidMoney, emptyTitle, missingTitle], nextCursor: null, private: 'PRIVATE_ENVELOPE'};
    }
  });
  const response = await post({op: 'demoHistory', query: 'Canon'});
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(Object.keys(result).sort(), ['nextCursor', 'rows']);
  assert.equal(result.rows.length, 1);
  const visible = result.rows[0];
  assert.deepEqual(Object.keys(visible).sort(), ['expires_at', 'listing', 'listing_id', 'observed_at', 'resaleGuide', 'result']);
  assert.deepEqual(Object.keys(visible.listing).sort(), ['brand', 'condition', 'currency', 'id', 'imageUrls', 'itemPricePence', 'observedAt', 'title', 'url']);
  assert.equal(visible.listing.url, 'https://www.vinted.co.uk/items/123');
  assert.deepEqual(visible.listing.imageUrls, ['https://images.vinted.net/public-camera.jpg']);
  assert.equal(visible.result.camera.modelId, 'canon_6d');
  assert.equal(visible.result.opportunity.economicStatus, 'unknown');
  assert.equal(visible.result.opportunity.estimatedProfitPence, null);
  assert.equal(visible.result.opportunity.eligibleForProfitAlert, false);
  assert.equal(visible.resaleGuide.status, 'unavailable');
  assert.equal(visible.resaleGuide.scenarios.standard, null);
  assert(!JSON.stringify(result).includes('PRIVATE_'));
  assert(!JSON.stringify(result).includes(id));
  assert(calls.every(c => c.path === '/auth/v1/user' || c.path.endsWith('/rpc/monitor_demo_history')));
});
test('read-only shared history adds cost-aware resale ranges without altering alerts or consulting private settings', async () => {
  const previousNow = Date.now;
  Date.now = () => Date.parse('2026-12-05T18:00:00Z');
  try {
    const row = demoRow('123', 'Nikon D3400 with AF-P 18-55mm lens');
    row.listing.brand = 'Nikon'; row.listing.itemPricePence = 10000;
    row.listing.description = 'PRIVATE_DESCRIPTION';
    row.result = {opportunity:{estimatedProfitPence:999999,eligibleForProfitAlert:true}};
    const calls = transport(path => {
      if (path === '/auth/v1/user') return {id:user,is_anonymous:true};
      if (path.endsWith('/rpc/monitor_demo_history')) return {rows:[row],nextCursor:null};
    });
    const response = await post({op:'demoHistory',query:''});
    assert.equal(response.status,200);
    const visible = (await response.json()).rows[0];
    assert.equal(visible.resaleGuide.status,'estimate');
    assert.equal(visible.resaleGuide.resaleLowPence,19000);
    assert.equal(visible.resaleGuide.resaleHighPence,22000);
    assert.equal(visible.resaleGuide.scenarios.standard.profitLowPence,3540);
    assert.equal(visible.resaleGuide.scenarios.feeFree.profitLowPence,6430);
    assert.equal(visible.resaleGuide.scenarios.standard.grade,'decent_flip');
    assert.equal(visible.result.opportunity.eligibleForProfitAlert,false);
    assert.equal(visible.result.opportunity.estimatedProfitPence,null);
    assert(!JSON.stringify(visible).includes('PRIVATE_DESCRIPTION'));
    assert.deepEqual(calls.map(call => call.path),['/auth/v1/user','/rest/v1/rpc/monitor_demo_history']);
    // An estimate is recomputed on read, and expires without a database rewrite.
    Date.now = () => Date.parse('2027-01-05T18:00:00Z');
    row.observed_at = row.listing.observedAt = new Date(Date.now()-60000).toISOString();
    row.expires_at = new Date(Date.now()+86400000).toISOString();
    const later = (await (await post({op:'demoHistory',query:''})).json()).rows[0];
    assert.equal(later.resaleGuide.status,'unavailable');
  } finally { Date.now = previousNow; }
});
test('personal history adds advisory figures while preserving stored decisions, ownership and request scope', async () => {
  const previousNow = Date.now;
  Date.now = () => Date.parse('2026-12-05T18:00:00Z');
  try {
    const recipe = createRecipe({kind:'custom',cameraMode:'review',searchUrl:'https://www.vinted.co.uk/catalog?catalog[]=3075&price_to=500&currency=GBP&order=newest_first',minPricePence:0,maxPricePence:50000});
    const row = demoRow('321','Sony A6000 body only camera');
    row.listing.platform = 'vinted'; row.listing.brand = 'Sony'; row.listing.itemPricePence = 10000;
    row.result = {status:'match',opportunity:{decision:'review',estimatedProfitPence:null,eligibleForProfitAlert:false}};
    const original = JSON.stringify(row);
    const calls = transport((path,body) => {
      if (path === '/auth/v1/user') return {id:user};
      if (path.startsWith('/rest/v1/monitor_recipes?')) {
        assert(path.includes('user_id=eq.'+user)); return [{id,revision:1,recipe}];
      }
      if (path.endsWith('/rpc/monitor_history')) {
        assert.equal(body.p_user,user); assert.equal(body.p_monitor,id);
        return {rows:[row],nextCursor:null};
      }
    });
    const response = await post({op:'history',id,filter:'all',query:''});
    assert.equal(response.status,200);
    const visible = (await response.json()).rows[0];
    assert.equal(visible.resaleGuide.resaleLowPence,22000);
    assert.deepEqual(visible.result,row.result);
    assert.equal(JSON.stringify(row),original,'Display values do not mutate stored listings');
    assert.equal(calls.length,3,'Only auth, owner lookup and history read are required');
  } finally { Date.now = previousNow; }
});
test('personal product history applies new warnings while retaining decisions and excluding accessories', async () => {
  const recipe=createRecipe({kind:'custom',productType:'phone',searchTerms:['iPhone 15'],
    customModels:['iPhone 15'],warningTerms:['scratched']});
  const rows=['iPhone 15 scratched','Case for iPhone 15'].map((title,i)=>{
    const row=demoRow(String(100+i),title);
    Object.assign(row.listing,{platform:'vinted',brand:'Apple',itemPricePence:14000});
    row.result={status:'match',decision:'check',warnings:['original']};
    return row;
  });
  transport((path,body)=>{
    if(path==='/auth/v1/user')return {id:user};
    if(path.startsWith('/rest/v1/monitor_recipes?')){
      assert(path.includes('user_id=eq.'+user));return [{id,revision:1,recipe}];
    }
    if(path.endsWith('/rpc/monitor_history')){
      assert.equal(body.p_user,user);assert.equal(body.p_monitor,id);
      return {rows,nextCursor:null};
    }
  });
  const response=await post({op:'history',id,filter:'all',query:''});
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.rows.length,1);
  assert.equal(result.rows[0].resaleGuide,null);
  assert.deepEqual(result.rows[0].result,{status:'match',decision:'check',warnings:['original','scratched']});
  assert.deepEqual(rows[0].result.warnings,['original']);
});
test('demo history advances past an entire accessory page without skipping the next camera or reusing owner classifications', async () => {
  const nextCursor = {at: new Date(Date.now() - 60000).toISOString(), id: '500'};
  const finalCursor = {at: new Date(Date.now() - 120000).toISOString(), id: '400'};
  let pages = 0;
  const calls = transport((path, body) => {
    if (path === '/auth/v1/user') return {id: user, is_anonymous: true};
    if (path.endsWith('/rpc/monitor_demo_history')) {
      pages++;
      assert.equal(body.p_query, '');
      if (pages === 1) {
        assert.equal(body.p_cursor, null);
        return {rows: Array.from({length: 50}, (_, i) => {
          const row = demoRow(String(600 - i), i % 2 ? 'Joby gorillapod' : 'Nikon sb-700');
          row.listing.brand = i % 2 ? 'JOBY' : 'Nikon';
          return row;
        }), nextCursor};
      }
      assert.deepEqual(body.p_cursor, nextCursor);
      const camera = demoRow('499', 'Canon EOS 6D camera with Nikon SB-700');
      const ricoh = demoRow('498', 'Ricoh FF-700D camera'); ricoh.listing.brand = 'Ricoh';
      ricoh.result = {camera: {modelId: 'canon_700d'}};
      return {rows: [camera, ricoh], nextCursor: finalCursor};
    }
  });
  const result = await (await post({op: 'demoHistory', query: ''})).json();
  assert.equal(pages, 2);
  assert.deepEqual(result.rows.map(row => row.listing.id), ['499', '498']);
  assert.equal(result.rows[0].result.camera.modelId, 'canon_6d');
  assert.equal(result.rows[1].result.camera.modelId, null);
  assert.deepEqual(result.nextCursor, finalCursor);
  assert.equal(calls.length, 3, 'One auth read and two database reads; no source or notification request');
});
test('demo history bounds empty-page recovery and leaves an honest continuation cursor', async () => {
  const cursors = [1, 2, 3].map(n => ({at: new Date(Date.now() - n * 60000).toISOString(), id: String(100 - n)}));
  let pages = 0;
  transport((path, body) => {
    if (path === '/auth/v1/user') return {id: user, is_anonymous: true};
    if (path.endsWith('/rpc/monitor_demo_history')) {
      assert.deepEqual(body.p_cursor, pages ? cursors[pages - 1] : null);
      return {rows: [demoRow(String(100 - pages), 'Joby gorillapod')], nextCursor: cursors[pages++]};
    }
  });
  const result = await (await post({op: 'demoHistory', query: ''})).json();
  assert.equal(pages, 3);
  assert.deepEqual(result, {rows: [], nextCursor: cursors[2]});
});
test('anonymous shared-feed accounts cannot mutate or query private monitor paths', async () => {
  const calls = transport(path => path === '/auth/v1/user' ? {id: user, is_anonymous: true} : undefined);
  for (const op of ['save', 'installCameraPresets', 'itemState', 'compare', 'connectionAutomatic',
    'subscribe', 'unsubscribe', 'testPush', 'history', 'feed', 'device']) {
    assert.equal((await post({op, id, user_id: 'foreign', enabled: true, saved: true})).status, 403);
  }
  assert(calls.every(c => c.path === '/auth/v1/user'), 'No owner lookup, source request, write or push call');
});
test('feed checks ownership then uses exact-identity snapshot, not a display-only comparison', async () => {
  transport(path => {
    if (path === '/auth/v1/user') return { id: user };
    if (path.startsWith('/rest/v1/monitor_recipes?')) return [{ id, revision: 3 }];
    if (path.endsWith('/rpc/monitor_feed_snapshot')) return { matches: [], discord: [], comparisonMatches: [], baselineAt: null };
  });
  const response = await post({ op: 'feed', id });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).baselineReady, false);
});
test('no connected accounts tick drains recovery only and releases both lease layers', async () => {
  const calls = transport(path => {
    if (path.endsWith('/rpc/monitor_config')) return config;
    if (path.endsWith('/rpc/monitor_tick_record_start') || path.endsWith('/rpc/monitor_tick_record_finish')) return true;
    if (path.endsWith('/rpc/monitor_tick_lease')) return true;
    if (path.endsWith('/rpc/monitor_auto_claim')) return [];
    if (path.endsWith('/rpc/monitor_push_claim_bounded')) return [];
    if (path.endsWith('/rpc/monitor_shared_push_candidates')) return {devices: []};
    if (path.endsWith('/rpc/monitor_shared_push_claim')) return [];
    if (path.endsWith('/rpc/monitor_release_claims') || path.endsWith('/rpc/monitor_tick_release')) return null;
  });
  assert.equal((await post({ op: 'tick' }, false, { 'x-monitor-token': config.token })).status, 200);
  assert.deepEqual(calls.slice(-3).map(c => c.path), ['/rest/v1/rpc/monitor_release_claims','/rest/v1/rpc/monitor_tick_release','/rest/v1/rpc/monitor_tick_record_finish']);
  assert.equal(calls.at(-1).body.p_outcome,'succeeded');
  assert(!calls.some(c => c.path.includes('monitor_claim?') || c.path.includes('/catalog/')));
});
test('authorised API tick returns a redacted server failure and records it after both cleanup attempts', async () => {
  const calls = transport(path => {
    if (path.endsWith('/rpc/monitor_config')) return config;
    if (path.endsWith('/rpc/monitor_tick_record_start') || path.endsWith('/rpc/monitor_tick_record_finish')) return true;
    if (path.endsWith('/rpc/monitor_tick_lease')) return true;
    if (path.endsWith('/rpc/monitor_auto_claim')) return Response.json({message:'private database diagnostic'}, {status:500});
    if (path.endsWith('/rpc/monitor_push_claim_bounded')) return [];
    if (path.endsWith('/rpc/monitor_shared_push_candidates')) return {devices: []};
    if (path.endsWith('/rpc/monitor_shared_push_claim')) return [];
    if (path.endsWith('/rpc/monitor_release_claims') || path.endsWith('/rpc/monitor_tick_release')) return null;
  });
  const response=await post({op:'tick'},false,{'x-monitor-token':config.token});
  assert.equal(response.status,503);
  const result=await response.json();
  assert.equal(result.ok,false); assert.equal(result.stage,'scan');
  assert.equal(result.requests,null);
  assert.equal(JSON.stringify(result).includes('private database diagnostic'),false);
  assert.deepEqual(calls.slice(-3).map(c=>c.path),['/rest/v1/rpc/monitor_release_claims','/rest/v1/rpc/monitor_tick_release','/rest/v1/rpc/monitor_tick_record_finish']);
  assert.equal(calls.at(-1).body.p_outcome,'failed');
});
test('operator configuration failure is a server failure without unauthorised telemetry writes', async () => {
  const calls=transport(path=>path.endsWith('/rpc/monitor_config')?Response.json({message:'private configuration diagnostic'},{status:500}):undefined);
  const response=await post({op:'tick'},false,{'x-monitor-token':'unverified-token'});
  assert.equal(response.status,503);
  assert.deepEqual(await response.json(),{error:'Monitor service is unavailable.',stage:'configuration'});
  assert.deepEqual(calls.map(c=>c.path),['/rest/v1/rpc/monitor_config']);
});
test('anonymous staging users cannot subscribe to or send personal pushes', async () => {
  transport(path => path === '/auth/v1/user' ? { id: user, is_anonymous: true } : undefined);
  assert.equal((await post({ op: 'subscribe', subscription: {} })).status, 403);
  assert.equal((await post({ op: 'testPush' })).status, 403);
});

test('history/state/device operations use verified owner and reject malformed requests', async () => {
  const calls=transport((path,body)=>{
    if(path==='/auth/v1/user')return {id:user};
    if(path.startsWith('/rest/v1/monitor_recipes?'))return [{id,revision:3}];
    if(path.endsWith('/rpc/monitor_history')){assert.equal(body.p_user,user);return {rows:[],nextCursor:null};}
    if(path.endsWith('/rpc/monitor_set_item_state')){assert.equal(body.p_user,user);return null;}
    if(path.startsWith('/rest/v1/monitor_push_subscriptions?')){assert(path.includes('user_id=eq.'+user));assert(path.includes('select=id'));return [{id:'device'}];}
  });
  assert.equal((await post({op:'history',id,filter:'all',query:'',user_id:'foreign'})).status,200);
  assert.equal((await post({op:'history',id,filter:'all',query:'',cursor:{at:'bad',id:'1'}})).status,400);
  assert.equal((await post({op:'itemState',id,listingId:'1',saved:'true'})).status,400);
  assert.equal((await post({op:'itemState',id,listingId:'1',saved:true})).status,200);
  assert.deepEqual(await (await post({op:'device',endpoint:'https://push.example/fixture'})).json(),{registered:true});
  assert.equal(calls.filter(c=>c.path.endsWith('/rpc/monitor_set_item_state')).length,1);
});

test('request-heavy recipes cannot starve never-scanned monitors in an unordered claim batch', async () => {
  const key=Buffer.alloc(32,42).toString('base64');
  const ciphertext=await seal(publicSession(),key,user);
  const waiting = '33333333-3333-4333-8333-333333333333';
  const calls = transport(path => {
    if (path.endsWith('/rpc/monitor_config')) return {...config,source_status:'ready'};
    if (path.endsWith('/rpc/monitor_tick_record_start') || path.endsWith('/rpc/monitor_tick_record_finish')) return true;
    if (path.endsWith('/rpc/monitor_tick_lease')) return true;
    if (path.endsWith('/rpc/monitor_auto_claim')) return [
      {id,user_id:user,revision:1,recipe:{...canonBenchmark(),searchTerms:['camera']},last_success_at:'2026-09-28T10:00:00Z'},
      {id:waiting,user_id:user,revision:1,recipe:canonBenchmark(),last_success_at:null},
    ];
    if (path.endsWith('/rpc/monitor_connection_key')) return key;
    if (path.endsWith('/rpc/monitor_connection_worker')) return {mode:'public',state:'verified',ciphertext,generation:id,expiresAt:new Date(Date.now()+3600000).toISOString()};
    if (path.startsWith('/rest/v1/monitor_matches?')) return [];
    if (path.startsWith('/svc-catalogue/items?')) return {items:Array.from({length:50},(_,i)=>({id:i+1,title:'Canon 600D',price:{amount:'80',currency_code:'GBP'}}))};
    if (path.endsWith('/rpc/monitor_catalog_commit')||path.endsWith('/rpc/monitor_public_session_save')) return true;
    if (path.endsWith('/rpc/monitor_source_state')) return null;
    if (path.endsWith('/rpc/monitor_push_claim_bounded')) return [];
    if (path.endsWith('/rpc/monitor_shared_push_candidates')) return {devices: []};
    if (path.endsWith('/rpc/monitor_shared_push_claim')) return [];
    if (path.endsWith('/rpc/monitor_release_claims') || path.endsWith('/rpc/monitor_tick_release')) return null;
  });
  assert.equal((await post({op:'tick'},false,{'x-monitor-token':config.token})).status,200);
  assert.deepEqual(calls.filter(c=>c.path.endsWith('/rpc/monitor_catalog_commit')).map(c=>c.body.p_id),[waiting]);
  assert.equal(calls.filter(c=>c.path.startsWith('/svc-catalogue/items?')).length,6);
});

test('persistent connection rejects anonymous users and never accepts a supplied owner', async()=>{
 let anonymous=true;
 const calls=transport((path,body)=>{
  if(path==='/auth/v1/user')return {id:user,is_anonymous:anonymous};
  if(path.endsWith('/rpc/monitor_connection_disconnect')) {assert.equal(body.p_user,user);return null;}
  if(path.endsWith('/rpc/monitor_connection_status'))return {state:'disconnected',stored:false};
 });
 assert.equal((await post({op:'catalogueTest',id})).status,403);
 assert.equal((await post({op:'catalogueSample',id})).status,403);
 assert.equal((await post({op:'connectionDisconnect'})).status,403);
 anonymous=false;
 assert.equal((await post({op:'connectionDisconnect',user_id:'foreign'})).status,200);
 assert(!calls.some(c=>c.path.includes('oauth')));
});
test('trial start is registered-owner scoped and pausing does not start another window',async()=>{
 let anonymous=true;
 const calls=transport((path,body)=>{
  if(path==='/auth/v1/user')return {id:user,is_anonymous:anonymous};
  if(path.endsWith('/rpc/monitor_trial_start')){assert.equal(body.p_user,user);return {};}
  if(path.endsWith('/rpc/monitor_connection_automatic')){assert.equal(body.p_user,user);assert.equal(body.p_enabled,false);return null;}
  if(path.endsWith('/rpc/monitor_connection_status'))return {state:'verified',automatic:true};
 });
 assert.equal((await post({op:'connectionAutomatic',enabled:true})).status,403);
 anonymous=false;
 assert.equal((await post({op:'connectionAutomatic',enabled:true,user_id:'foreign'})).status,200);
 assert.equal((await post({op:'connectionAutomatic',enabled:false})).status,200);
 assert.equal(calls.filter(c=>c.path.endsWith('/monitor_trial_start')).length,1);
 assert(!calls.some(c=>c.path.includes('oauth')));
});

test('all shared alert operations require verified Auth before any device or configuration query', async () => {
  const calls = transport(() => undefined);
  for (const body of [
    {op: 'sharedPushConfig'}, {op: 'sharedPushStatus', endpoint: pushSubscription.endpoint},
    {op: 'sharedPushSubscribe', subscription: pushSubscription},
    {op: 'sharedPushUnsubscribe', endpoint: pushSubscription.endpoint}, {op: 'sharedPushTest', endpoint: pushSubscription.endpoint},
  ]) assert.equal((await post(body, false)).status, 401);
  assert.deepEqual(calls, []);
});

test('anonymous and registered users can manage only their explicit shared device and public config', async () => {
  for (const anonymous of [true, false]) {
    const calls = transport((path, body) => {
      if (path === '/auth/v1/user') return {id: user, is_anonymous: anonymous};
      if (path.endsWith('/rpc/monitor_config')) return {...config, vapid: {...config.vapid, privateKey: 'PRIVATE_VAPID_KEY'}};
      if (path.endsWith('/rpc/monitor_shared_push_subscribe')) {
        assert.deepEqual(body, {p_user: user, p_subscription: pushSubscription});
        return {...sharedEnabled, endpoint: pushSubscription.endpoint, user_id: 'PRIVATE_OWNER', subscription: 'PRIVATE_SUBSCRIPTION'};
      }
      if (path.endsWith('/rpc/monitor_shared_push_status')) {
        assert.deepEqual(body, {p_user: user, p_endpoint: pushSubscription.endpoint}); return sharedEnabled;
      }
      if (path.endsWith('/rpc/monitor_shared_push_unsubscribe')) {
        assert.deepEqual(body, {p_user: user, p_endpoint: pushSubscription.endpoint});
        return {enabled: false, subscribedAt: null, delivery: null};
      }
    });
    assert.deepEqual(await (await post({op: 'sharedPushConfig'})).json(), {available: true, publicKey: 'fixture-public'});
    const subscribed = await post({op: 'sharedPushSubscribe', subscription: {...pushSubscription, user_id: 'forged'}});
    assert.equal(subscribed.status, 200); assert.equal(subscribed.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await subscribed.json(), sharedEnabled);
    assert.deepEqual(await (await post({op: 'sharedPushStatus', endpoint: pushSubscription.endpoint})).json(), sharedEnabled);
    assert.deepEqual(await (await post({op: 'sharedPushUnsubscribe', endpoint: pushSubscription.endpoint})).json(),
      {enabled: false, subscribedAt: null, delivery: null});
    assert(calls.every(call => call.path === '/auth/v1/user' || call.path.endsWith('/rpc/monitor_config')
      || call.path.includes('/rpc/monitor_shared_push_')), 'No owner recipe write, personal registration or source collection');
    assert.equal(calls.filter(call => call.path.endsWith('/rpc/monitor_shared_push_subscribe')).length, 1);
  }
});

test('shared routes reject caller-selected owners, sources and broadcast requests before a device query', async () => {
  const calls = transport(path => path === '/auth/v1/user' ? {id: user, is_anonymous: true} : undefined);
  for (const base of [
    {op: 'sharedPushConfig'}, {op: 'sharedPushStatus', endpoint: pushSubscription.endpoint},
    {op: 'sharedPushSubscribe', subscription: pushSubscription}, {op: 'sharedPushUnsubscribe', endpoint: pushSubscription.endpoint},
    {op: 'sharedPushTest', endpoint: pushSubscription.endpoint},
  ]) {
    for (const extra of [{user_id: 'foreign'}, {ownerId: user}, {monitorId: id}, {source: id}, {all: true}])
      assert.equal((await post({...base, ...extra})).status, 400);
  }
  assert.equal((await post({op: 'sharedPushStatus', endpoint: 'https://private.test/secret'})).status, 400);
  assert(calls.every(call => call.path === '/auth/v1/user'));
});

test('shared status and errors cannot expose stored private diagnostic fields', async () => {
  let failing = false;
  transport(path => {
    if (path === '/auth/v1/user') return {id: user, is_anonymous: true};
    if (path.endsWith('/rpc/monitor_shared_push_status')) return failing
      ? Response.json({code: 'P0001', message: 'Monitor PRIVATE_ENDPOINT PRIVATE_KEY PRIVATE_OWNER'}, {status: 400})
      : {...sharedEnabled, delivery: {state: 'failed', sentAt: null, receivedAt: 'invalid', error: 'PRIVATE_PROVIDER_ERROR',
        user_id: 'PRIVATE_OWNER', endpoint: 'PRIVATE_ENDPOINT', receipt_token: 'PRIVATE_RECEIPT', payload: {value: 'PRIVATE_PAYLOAD'}}};
  });
  const status = await (await post({op: 'sharedPushStatus', endpoint: pushSubscription.endpoint})).json();
  assert.deepEqual(status.delivery, {state: 'failed', sentAt: null, receivedAt: null, displayedAt: null, failedAt: null,
    error: 'Shared alert delivery failed. Reconnect this device and try a test.'});
  assert(!JSON.stringify(status).includes('PRIVATE'));
  failing = true;
  const failure = await post({op: 'sharedPushStatus', endpoint: pushSubscription.endpoint});
  assert.equal(failure.status, 503);
  assert.deepEqual(await failure.json(), {error: 'Shared alerts are unavailable. Please retry.'});
});

test('shared test claims only the current device job and uses the existing provider transport with a public payload', async () => {
  const receiptToken = '33333333-3333-4333-8333-333333333333';
  const sentAt = '2026-12-04T18:30:00Z';
  const delivery = {state: 'sent', sentAt, receivedAt: null, displayedAt: null, failedAt: null, error: null};
  const calls = transport((path, body) => {
    if (path === '/auth/v1/user') return {id: user, is_anonymous: true};
    if (path.endsWith('/rpc/monitor_shared_push_test')) {
      assert.deepEqual(body, {p_user: user, p_endpoint: pushSubscription.endpoint}); return {jobId: id};
    }
    if (path.endsWith('/rpc/monitor_config')) return config;
    if (path.endsWith('/rpc/monitor_shared_push_claim')) {
      assert.deepEqual(body, {p_limit: 1, p_only: id}); return [{id, attempts: 1}];
    }
    if (path.endsWith('/rpc/monitor_shared_push_dispatch')) {
      assert.deepEqual(body, {p_job: id, p_attempt: 1});
      return {kind: 'test', listing: null, subscription: pushSubscription, attempts: 1, receipt: {id, token: receiptToken}};
    }
    if (path === '/fcm/send/fixture') {
      assert.deepEqual(body, {title: 'RETRADE · Test notification', body: 'Your device received a RETRADE test. Tap to open staging.',
        tag: 'shared-test-' + id, listingId: null, receipt: {id, token: receiptToken, channel: 'shared'}});
      return new Response(null, {status: 201});
    }
    if (path.endsWith('/rpc/monitor_shared_push_finish')) {
      assert.deepEqual(body, {p_job: id, p_attempt: 1, p_state: 'sent', p_retry: null, p_expire_device: false}); return true;
    }
    if (path.endsWith('/rpc/monitor_shared_push_status')) {
      assert.deepEqual(body, {p_user: user, p_endpoint: pushSubscription.endpoint}); return {...sharedEnabled, delivery};
    }
  });
  let generations = 0;
  globalThis.fixturePushRequest = (sub, payload, options) => {
    generations++; assert.deepEqual(sub, pushSubscription);
    assert.equal(options.TTL, 300); assert.equal(options.urgency, 'normal'); assert.equal(options.topic, id.replaceAll('-', ''));
    assert.equal(options.vapidDetails.subject, 'https://test.retrade-uk.com');
    return {endpoint: sub.endpoint, body: payload, headers: {}};
  };
  const response = await post({op: 'sharedPushTest', endpoint: pushSubscription.endpoint});
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.ok, true); assert.deepEqual(result.delivery, delivery);
  assert.match(result.message, /requested for this device/);
  assert.equal(generations, 1);
  assert.equal(calls.filter(call => call.path === '/fcm/send/fixture').length, 1);
  assert(calls.every(call => !call.path.includes('monitor_push_claim') && !call.path.includes('candidates')
    && !call.path.includes('monitor_recipes') && !call.path.includes('catalogue')));
});

test('shared test reports durable requests already claimed by a scheduler without claiming other work', async () => {
  const calls = transport((path, body) => {
    if (path === '/auth/v1/user') return {id: user};
    if (path.endsWith('/rpc/monitor_config')) return config;
    if (path.endsWith('/rpc/monitor_shared_push_test')) return {jobId: id};
    if (path.endsWith('/rpc/monitor_shared_push_claim')) {assert.deepEqual(body, {p_limit: 1, p_only: id}); return [];}
    if (path.endsWith('/rpc/monitor_shared_push_status')) return {...sharedEnabled, delivery: {state: 'sending'}};
  });
  const response = await post({op: 'sharedPushTest', endpoint: pushSubscription.endpoint});
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.ok, true); assert.equal(result.delivery.state, 'sending');
  assert(!calls.some(call => call.path.includes('dispatch') || call.path.includes('candidates') || call.path.includes('/fcm/')));
});

test('shared test rate limiting and disabled devices stop before configuration or provider work', async () => {
  let outcome = {jobId: null, rateLimited: true, retryAt: '2026-12-04T18:31:00Z'};
  const calls = transport(path => {
    if (path === '/auth/v1/user') return {id: user, is_anonymous: true};
    if (path.endsWith('/rpc/monitor_shared_push_test')) return outcome;
  });
  const limited = await post({op: 'sharedPushTest', endpoint: pushSubscription.endpoint});
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), {error: 'Please wait before sending another test.', retryAt: outcome.retryAt});
  outcome = {jobId: null};
  const disabled = await post({op: 'sharedPushTest', endpoint: pushSubscription.endpoint});
  assert.equal(disabled.status, 409);
  assert.deepEqual(await disabled.json(), {error: 'Enable shared listing alerts on this device first.'});
  assert(calls.every(call => call.path === '/auth/v1/user' || call.path.endsWith('/rpc/monitor_shared_push_test')));
});

test('push receipts preserve the personal wire, route explicit shared receipts and reject unknown channels', async () => {
  const calls = transport((path, body) => {
    assert(['/rest/v1/rpc/monitor_push_receipt', '/rest/v1/rpc/monitor_shared_push_receipt'].includes(path));
    assert.deepEqual(body, {p_id: id, p_token: user, p_status: 'displayed'}); return null;
  });
  const base = {op: 'pushReceipt', id, token: user, status: 'displayed'};
  assert.equal((await post(base, false)).status, 200);
  assert.equal((await post({...base, channel: 'shared'}, false)).status, 200);
  for (const channel of ['personal', 'other', null, 1])
    assert.equal((await post({...base, channel}, false)).status, 400);
  assert.equal((await post({...base, channel: 'shared', token: 'invalid'}, false)).status, 400);
  assert.deepEqual(calls.map(call => call.path), ['/rest/v1/rpc/monitor_push_receipt', '/rest/v1/rpc/monitor_shared_push_receipt']);
});

test('personal test keeps its existing queue and does not trigger shared-audience work', async () => {
  const calls = transport(path => {
    if (path === '/auth/v1/user') return {id: user};
    if (path.startsWith('/rest/v1/monitor_push_subscriptions?')) return [{id, user_id: user}];
    if (path.startsWith('/rest/v1/monitor_outbox?')) return [];
    if (path === '/rest/v1/monitor_outbox') return [{id}];
    if (path.endsWith('/rpc/monitor_config')) return config;
    if (path.endsWith('/rpc/monitor_push_claim')) return [];
    if (path.endsWith('/rpc/monitor_push_status')) return [];
  });
  assert.equal((await post({op: 'testPush', endpoint: pushSubscription.endpoint})).status, 200);
  assert.equal(calls.filter(call => call.path.endsWith('/rpc/monitor_push_claim')).length, 1);
  assert(!calls.some(call => call.path.includes('shared_push')));
});
