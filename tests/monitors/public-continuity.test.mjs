import test from 'node:test';
import assert from 'node:assert/strict';
import { managedPublicConnection, persistPublicSession } from '../../worker/monitors/src/public-connection.mjs';
import { seal, unseal } from '../../worker/monitors/src/connection.mjs';
import { publicSession } from './public-fixtures.mjs';

const key=Buffer.alloc(32,42).toString('base64');
// Match the database's begin cooldown and finish rules, including the bounded
// successful public-session cooldown. An explicit retry hint is never shortened.
function finishRetryAt(retryAt,{p_state,p_expires,p_retry},clock) {
 const existing=Date.parse(retryAt);
 const ownCooldown=p_state==='verified'
  ?Math.min(existing,Math.max(clock+60000,Date.parse(p_expires))):existing;
 return new Date(Math.max(ownCooldown,Date.parse(p_retry)||0)).toISOString();
}

test('24-hour restart simulation retains identity and durable replacement cookies across expiry and 503',async()=>{
 let clock=Date.parse('2026-10-08T00:00:00Z'),version=0,renewals=0,failed=false;
 let cookieExpiry=clock+3600000;
 let current={mode:'public',state:'verified',generation:'g0',expiresAt:new Date(clock+3600000).toISOString(),ciphertext:await seal(publicSession('token-0',clock),key,'owner')};
 const rpc=async(name,args)=>{
  if(name==='monitor_public_snapshot')return structuredClone(current);
  if(name==='monitor_connection_key')return key;
  if(name==='monitor_public_begin'){
   if(Date.parse(current.retryAt)>clock)return {accepted:false,generation:current.generation,retryAt:current.retryAt};
   current.generation='g'+(++version);current.state='testing';current.retryAt=new Date(clock+300000).toISOString();
   return {accepted:true,generation:current.generation,attempt:'attempt'};
  }
  if(name==='monitor_connection_finish'){
   Object.assign(current,{state:args.p_state,expiresAt:args.p_expires,
    retryAt:finishRetryAt(current.retryAt,args,clock)});
   if(args.p_ciphertext)current.ciphertext=args.p_ciphertext;
   return true;
  }
  if(name==='monitor_public_session_save'){
   current.ciphertext=args.p_ciphertext;current.expiresAt=args.p_expires;return true;
  }
  throw Error(name);
 };
 const request=async(url,opts)=>{
  assert.equal(url.hostname,'www.vinted.co.uk');
  assert.equal(opts.headers['x-anon-id'],'synthetic-anonymous-id');
  assert.equal(opts.headers.cookie,clock<cookieExpiry?'access_token_web=token-'+renewals:'','Never transmit a cookie expired during backoff');
  if(renewals===3 && !failed){failed=true;return new Response(null,{status:503,headers:{'retry-after':'300'}});}
  renewals++;cookieExpiry=clock+3600000;return new Response('',{headers:{'content-type':'text/html','set-cookie':`access_token_web=token-${renewals}; Domain=.vinted.co.uk; Path=/; Max-Age=3600`}});
 };
 // Each call reconstructs the stateless worker from encrypted storage.
 for(let minute=0;minute<24*60;minute++) {
  const result=await managedPublicConnection({rpc,request,userId:'owner',now:()=>clock});
  if(result.session){
   assert.equal(result.session.anonId,'synthetic-anonymous-id');
   await persistPublicSession({rpc,userId:'owner',generation:result.generation,session:result.session,now:()=>clock});
   assert.equal((await unseal(current.ciphertext,key,'owner')).cookies[0].value,'token-'+renewals);
  } else assert(result.retryable||result.deferred);
  clock+=60000;
 }
 assert(failed);assert(renewals>=24);assert.equal(current.state,'verified');
});

test('lease waits and corrupt session storage never issue provider traffic',async()=>{
 const clock=Date.now(),ciphertext=await seal(publicSession('old',clock),key,'owner');
 const snapshot={mode:'public',state:'testing',generation:'g',ciphertext,expiresAt:new Date(clock+1000).toISOString()};
 let requests=0;
 const rpc=async name=>name==='monitor_connection_key'?key:{accepted:false,generation:'g',retryAt:new Date(clock+60000).toISOString()};
 const request=async()=>{requests++;throw Error('should not request');};
 assert.equal((await managedPublicConnection({rpc,request,snapshot,userId:'owner'})).deferred,true);
 assert.equal((await managedPublicConnection({rpc,request,snapshot:{...snapshot,ciphertext:{}},userId:'owner'})).state,'invalid');
 assert.equal(requests,0);
});

test('refused renewal stops after one request and keeps previous ciphertext out of diagnostics',async()=>{
 const now=Date.now(),ciphertext=await seal(publicSession('private-cookie',now),key,'owner');let calls=0,finish;
 const rpc=async(name,args)=>{
  if(name==='monitor_connection_key')return key;
  if(name==='monitor_public_begin')return {accepted:true,generation:'next',attempt:'attempt'};
  if(name==='monitor_connection_finish'){finish=args;return true;}
  throw Error(name);
 };
 const result=await managedPublicConnection({rpc,userId:'owner',snapshot:{mode:'public',state:'verified',ciphertext,expiresAt:new Date(now).toISOString()},
  request:async()=>{calls++;return Response.json({url:'https://geo.captcha-delivery.com/captcha/?private-body'},{status:403});}});
 assert.equal(calls,1);assert.equal(result.state,'blocked');assert.equal(result.retryable,false);
 assert.equal(result.diagnostics.challengeSignal,true);
 assert.equal(finish.p_ciphertext,null);assert(!JSON.stringify(result).includes('private'));
});

test('proactive renewal cooldown permits only the current still-valid generation',async()=>{
 const clock=Date.now(),session=publicSession('valid',clock);session.cookies[0].expiresAt=clock+90000;
 const current={mode:'public',state:'verified',generation:'g',expiresAt:new Date(clock+90000).toISOString(),ciphertext:await seal(session,key,'owner')};
 let generation='g';
 const rpc=async name=>name==='monitor_connection_key'?key:{accepted:false,generation,retryAt:new Date(clock+60000).toISOString()};
 const args={rpc,userId:'owner',snapshot:current,now:()=>clock,request:()=>{throw Error('no renewal during cooldown');}};
 assert.equal((await managedPublicConnection(args)).session.cookies[0].value,'valid');
 generation='replacement';assert.equal((await managedPublicConnection(args)).session,undefined);
});

async function renewalFixture({initial=false,accessValue='existing-access'}={}) {
 let clock=Date.parse('2026-12-01T21:45:00Z'),version=0;
 const session=publicSession(accessValue,clock);session.cookies[0].expiresAt=clock+90000;
 session.cookies.push({name:'session_context',value:'existing-context',domain:'vinted.co.uk',hostOnly:false,path:'/',expiresAt:clock+3600000});
 const current={mode:'public',state:initial?'unavailable':'verified',generation:'g0',
  expiresAt:initial?null:new Date(clock+90000).toISOString(),
  ciphertext:initial?null:await seal(session,key,'owner')};
 const finishes=[];
 const rpc=async(name,args)=>{
  if(name==='monitor_public_snapshot')return structuredClone(current);
  if(name==='monitor_connection_key')return key;
  if(name==='monitor_public_begin'){
   if(Date.parse(current.retryAt)>clock)return {accepted:false,generation:current.generation,retryAt:current.retryAt};
   current.generation='g'+(++version);current.state='testing';current.retryAt=new Date(clock+300000).toISOString();
   return {accepted:true,generation:current.generation,attempt:'attempt'};
  }
  if(name==='monitor_connection_finish'){
   finishes.push(args);
   current.retryAt=finishRetryAt(current.retryAt,args,clock);
   current.state=args.p_state;current.expiresAt=args.p_expires;
   if(args.p_ciphertext)current.ciphertext=args.p_ciphertext;
   return true;
  }
  throw Error(name);
 };
 return {current,session,finishes,rpc,now:()=>clock,advance:milliseconds=>{clock+=milliseconds;}};
}

test('renewal counts only initial creation or an advance in effective expiry',async()=>{
 const jwt='header.'+Buffer.from(JSON.stringify({exp:Date.parse('2026-12-01T21:46:30Z')/1000})).toString('base64url')+'.signature';
 const scenarios=[
  {name:'unchanged cookie',cookie:null,renewed:false},
  {name:'rotated value with unchanged expiry',cookie:'replacement; Max-Age=90',renewed:false},
  {name:'shorter expiry',cookie:'replacement; Max-Age=60',renewed:false},
  {name:'same JWT expiry despite longer cookie lifetime',accessValue:jwt,cookie:jwt+'; Max-Age=3600',renewed:false},
  {name:'extended expiry',cookie:'replacement; Max-Age=3600',renewed:true},
  {name:'initial creation',initial:true,cookie:'initial; Max-Age=3600',renewed:true},
 ];
 for(const scenario of scenarios){
  const f=await renewalFixture(scenario);let calls=0;
  // Renewal accounting must use the effective cookie expiry, not stale metadata.
  if(!scenario.initial)f.current.expiresAt=new Date(f.now()-1).toISOString();
  const result=await managedPublicConnection({rpc:f.rpc,userId:'owner',manual:!!scenario.initial,now:f.now,request:async(url,opts)=>{
   calls++;assert.equal(url.href,'https://www.vinted.co.uk/');
   if(!scenario.initial)assert.equal(opts.headers['x-anon-id'],f.session.anonId);
   return new Response('',{headers:{'content-type':'text/html',
    ...(scenario.cookie?{'set-cookie':'access_token_web='+scenario.cookie+'; Domain=.vinted.co.uk; Path=/'}:{})}});
  }});
  assert.equal(result.state,'verified',scenario.name);assert.equal(result.renewed,scenario.renewed,scenario.name);
  assert.equal(calls,1,scenario.name);
 }
});

test('an unchanged near-expiry session waits only until expiry before the ordinary same-identity bootstrap',async()=>{
 const f=await renewalFixture();let calls=0;
 const request=async(url,opts)=>{
  calls++;assert.equal(opts.headers['x-anon-id'],f.session.anonId);
  if(calls===1)return new Response('',{headers:{'content-type':'text/html'}});
  assert.equal(opts.headers.cookie,'session_context=existing-context','Only the expired access cookie is omitted');
  return new Response('',{headers:{'content-type':'text/html','set-cookie':'access_token_web=replacement; Domain=.vinted.co.uk; Path=/; Max-Age=3600'}});
 };
 const run=()=>managedPublicConnection({rpc:f.rpc,request,userId:'owner',now:f.now});
 const first=await run();assert.equal(first.renewed,false);
 assert.equal(Date.parse(f.current.retryAt),f.now()+90000,'SQL caps its own cooldown at the returned expiry');
 f.advance(65000);const waiting=await run();assert.equal(waiting.deferred,true);assert.equal(calls,1);
 f.advance(25000);const recovered=await run();assert.equal(recovered.state,'verified');assert.equal(recovered.renewed,true);
 assert.equal(recovered.session.anonId,f.session.anonId);assert.equal(calls,2);
 assert.equal(Date.parse(f.current.retryAt),f.now()+300000,'A long replacement lifetime retains the normal cooldown');
});

test('successful HTML without a usable replacement keeps the saved identity and retries only after cooldown',async()=>{
 for(const failure of ['missing','expired']){
  const f=await renewalFixture(),saved=structuredClone(f.current.ciphertext);let calls=0;
  f.advance(90000);
  const request=async(url,opts)=>{
   calls++;assert.equal(opts.headers['x-anon-id'],f.session.anonId);
   assert.equal(opts.headers.cookie,'session_context=existing-context');
   const cookie=calls===1?(failure==='expired'?'too-short; Max-Age=20':null):'replacement; Max-Age=3600';
   return new Response('',{headers:{'content-type':'text/html',
    ...(cookie?{'set-cookie':'access_token_web='+cookie+'; Domain=.vinted.co.uk; Path=/'}:{})}});
  };
  const run=()=>managedPublicConnection({rpc:f.rpc,request,userId:'owner',now:f.now});
  const unavailable=await run();
  assert.equal(unavailable.state,'unavailable',failure);assert.equal(unavailable.retryable,true);assert.equal(unavailable.renewed,false);
  assert.equal(unavailable.session,null);assert.equal(f.finishes[0].p_ciphertext,null);
  assert.deepEqual(f.current.ciphertext,saved,'An unsuccessful replacement cannot erase or modify the saved identity');
  assert.equal(Date.parse(f.current.retryAt),f.now()+300000);
  f.advance(299000);assert.equal((await run()).deferred,true);assert.equal(calls,1);
  f.advance(1000);const recovered=await run();assert.equal(recovered.state,'verified');assert.equal(recovered.renewed,true);
  assert.equal(recovered.session.anonId,f.session.anonId);assert.equal(calls,2);
 }
});

test('HTTP refusals, provider retry hints and invalid sessions keep their original handling',async()=>{
 for(const status of [401,403,404,429]){
  const f=await renewalFixture();let calls=0;
  const run=()=>managedPublicConnection({rpc:f.rpc,userId:'owner',now:f.now,request:async()=>{
   calls++;return new Response(null,{status,headers:{'retry-after':'600'}});
  }});
  const result=await run();assert.equal(calls,1);assert.equal(result.renewed,false);
  assert.equal(result.state,status===429?'rate_limited':'blocked');assert.equal(result.retryable,status===429);
  if(status===429){
   assert.equal(Date.parse(f.current.retryAt),f.now()+600000,'An explicit provider pause is never shortened');
   f.advance(599000);assert.equal((await run()).deferred,true);assert.equal(calls,1);
  }else{
   f.advance(601000);await run();assert.equal(calls,1,'A refusal cannot trigger another automatic bootstrap');
  }
 }
 for(const initial of [false,true]){
  const f=await renewalFixture({initial});
  const result=await managedPublicConnection({rpc:f.rpc,userId:'owner',manual:initial,now:f.now,
   request:async()=>new Response('',{headers:{'content-type':'application/json'}})});
  assert.equal(result.state,'blocked');assert.equal(result.retryable,false);
 }
 for(const cookie of [null,'too-short; Max-Age=20']){
  const f=await renewalFixture({initial:true});
  const result=await managedPublicConnection({rpc:f.rpc,userId:'owner',manual:true,now:f.now,request:async()=>new Response('',{
   headers:{'content-type':'text/html',...(cookie?{'set-cookie':'access_token_web='+cookie+'; Domain=.vinted.co.uk; Path=/'}:{})}})});
  assert.equal(result.state,'blocked','Missing/expired initial setup remains a contract failure');assert.equal(result.retryable,false);
 }
});
