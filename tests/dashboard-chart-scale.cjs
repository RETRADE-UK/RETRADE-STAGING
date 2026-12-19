const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../src/features/charts/polish.js'),'utf8');
const start=source.indexOf('  function niceStep('),end=source.indexOf('  function fmtForecastMoney(');
assert(start>=0&&end>start);
const api=vm.runInNewContext('function num(v){v=Number(v);return isFinite(v)?v:0;}\n'+source.slice(start,end)+'\n({buildScale,fmtAxisMoney})');
let checked=0;
function check(rev,profit,refunds,target,forecast,expectedMax){
 const before=JSON.stringify([rev,profit,refunds,forecast]);
 const s=api.buildScale(rev,profit,refunds,target,forecast);
 if(expectedMax!==undefined)assert.equal(s.max,expectedMax,JSON.stringify({rev,profit,refunds,target,forecast}));
 assert(s.min<=0&&s.max>=0&&s.max>s.min);
 assert(Number.isFinite(s.step)&&s.step>0);
 assert(s.ticks[0]>=s.min-1e-7&&s.ticks.at(-1)<=s.max+1e-7);
 assert(s.ticks.some(v=>Math.abs(v)<1e-8),'Keep zero');
 assert(s.ticks.length<=Math.max(3,target)+3,'Do not overfill the axis');
 for(let i=0;i<s.ticks.length;i++){
  assert(Number.isFinite(s.ticks[i]));
  if(i)assert(s.ticks[i]>s.ticks[i-1],'Ticks increase from bottom to top');
  if(i&&s.min===0)assert(Math.abs(s.ticks[i]-s.ticks[i-1]-s.step)<1e-7,'Positive-only charts keep uniform intervals');
 }
 const values=[...rev,...profit,...refunds,...(forecast?[forecast.rev,forecast.profit]:[])].map(Number).filter(Number.isFinite);
 for(const n of values)assert(n<=s.max+1e-7&&n>=s.min-1e-7,'No clipping');
 const peak=Math.max(0,...values);
 if(peak>0){
  assert(s.max>peak,'Positive marks must not touch the top');
  assert(s.max+1e-7>=peak*1.05);
  assert(s.max<=Math.max(peak*1.10,peak*1.05+.01)+1e-7,'Retain bounded headroom, allowing a penny');
 }
 const loss=Math.max(0,-Math.min(0,...values));
 if(loss>0){
  assert(-s.min+1e-7>=loss*1.05,'Leave room beyond the largest loss');
  assert(-s.min<=Math.max(loss*1.10,loss*1.05+.01)+1e-7,'Limit the lower range independently of sales');
 }else assert.equal(s.min,0,'No space below zero without a loss');
 assert.equal(JSON.stringify([rev,profit,refunds,forecast]),before);
 checked++;return s;
}
for(const target of [2,3,4]){
 for(const [peak,max] of [[70,75],[69.5,75],[1900,2000],[1950,2100],[1999.99,2100],[2000,2100],[2000.01,2200],[2099.99,2300],[10001,10600],[100,110],[101,110],[1050,1150],[99.99,105],[999.99,1050]])
  check([5,20,peak,15],[1,5,10,3],[],target,null,max);
 const regular=check([60,8,70,50,19],[20,2,37,20,5],[],target,null,75);
 assert.equal(JSON.stringify(regular.ticks),JSON.stringify([0,25,50,75]),'Screenshot range has clean quarters, not £74');
 check([.01,.09],[0,.03],[],target,null,.1);check([5,9.99],[1,2],[],target,null,10.5);
 check([],[],[],target,null,100);check([0,0],[0,0],[],target,null,100);
 check([NaN,Infinity,'bad'],[null,undefined],[],target,null,100);
 check([50,1950],[-225,125],[0,2200.01],target,null,2400);
 check([50,1950],[5,2500.01],[],target,null,2700);
 check([-150,-50],[-225,-25],[],target,null,0);
 check([50,1950],[5,-40],[],target,{rev:2050,profit:-300},2200);
 for(const peak of [20,1000,10000]){
  assert.equal(check([peak],[-10],[],target,null).min,-11,'A larger sale cannot enlarge the loss range');
  assert.equal(check([peak],[-.01],[],target,null).min,-.02,'Allow penny losses');
 }
 assert.equal(check([1000],[-2],[5000],target,{rev:2500,profit:-10}).min,-11,'A forecast loss sets the lower bound');
 assert.equal(check([-10],[-2],[],target,null).min,-11,'Loss-only periods include negative revenue');
 for(let pence=1;pence<300;pence++)check([pence/100],[],[],target,null);
 for(let peak=5;peak<20000;peak+=37)check([peak],[Math.min(-15,-peak/3)],[],target,null);
}
for(const [v,l] of [[2000,'£2k'],[25,'£25'],[50,'£50'],[75,'£75'],[.01,'£0.01'],[-.01,'−£0.01']])assert.equal(api.fmtAxisMoney(v),l);
console.log('PASS '+checked+' chart scales: independent bounds, readable ticks, refunds/losses/forecasts and zero');

// The signed-in trend axis uses the same scale for gains and losses.
const window={};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/retrade/performance.js'),'utf8'),{window});
for(const high of [0,.01,.05,1,70,290,300,1999.99,3450,1e6]){
 for(const low of [0,-.01,-.05,-2.5,-30,-100,-300,-5000,-1e6]){
  const {ticks,y}=window.retradeTrendScale(high,low);
  assert(y(high)>=0&&y(low)<=100+1e-7,'Include both extremes');
  assert(ticks.includes(0)&&ticks.length<=6,'Keep zero and limit grid density');
  assert(ticks.every((t,i)=>Number.isFinite(y(t))&&y(t)>=-1e-7&&y(t)<=100+1e-7&&(!i||y(t)-y(ticks[i-1])>12)),
   'Grid labels need room at '+high+' and '+low);
  if(high&&low){
   const unit=Math.min(high,-low);
   assert(Math.abs(y(unit)+y(-unit)-2*y(0))<1e-7,'Equal gains and losses have equal heights');
  }
 }
}
const small=window.retradeTrendScale(290,-2.5);
assert(small.y(0)>99&&small.y(0)<100&&!small.ticks.some(t=>t<0),'Small loss cannot consume a whole grid interval');
assert.deepEqual(window.retradeTrendScale(269,0).ticks,small.ticks,'Similar peaks keep the same grid');
assert.equal(window.retradeTrendScale(0,-500).y(0),0,'The entire plot is available for loss-only data');
console.log('PASS signed-in trend scales from pennies to millions, mixed signs and loss-only periods');
