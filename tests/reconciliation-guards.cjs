/* Actual purchase/sale guard owners with synthetic reconciliation history.
 * No browser, database, network, customer records or persistence is used. */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),source=fs.readFileSync(path.join(root,'src/core/application.js'),'utf8');
function take(name){
  const start=source.indexOf('function '+name+'(');assert(start>=0,'Missing '+name);
  const end=source.indexOf('\n}',start)+2;assert(end>start);return source.slice(start,end);
}
const item=(id,sold=false)=>({id,item:'Synthetic '+id,state:sold?'sold':'sourced',costPrice:24.35,
  salePrice:sold?80:0,dateSold:sold?'2026-11-12':null,parts:[],returnHistory:[],refreshHistory:[]});
const rows=[item('unrelated'),item('attached'),item('target'),item('member'),item('sold',true)];
const c={console,JSON,Object,Array,Number,String,Date,DB:{'NOV-26':rows},_currentUserId:'test',_saleReconciliations:[],
  _itemLifecycleState:i=>i.state,_activeJobLotMembership:()=>null,_itemHasGroupedSale:()=>false,
  _hasSettlementHistoryForItem:()=>false,_fixedAccountAmount:()=>null,_itemHasPriorFullReturn:()=>false,
  _saleCycleSnapshot:i=>({date:i.dateSold,price:i.salePrice,platformId:'fb'}),_currentResaleSaleNo:()=>2,
  _findItemRecordById:id=>{const i=rows.find(i=>i.id===id);return i?{item:i,month:'NOV-26'}:null;},
  allDBKeys:()=>['NOV-26'],toast:message=>{c.lastToast=message;},saveDB:()=>{c.saves++;},saves:0};
c.window=c;vm.createContext(c);
const engine=fs.readFileSync(path.join(root,'src/domain/accounting-engine.js'),'utf8');
vm.runInContext(engine.slice(engine.indexOf('function _itemFundingSource('),engine.indexOf('function _cashToday(')),c);
if(source.includes('function _saleReconciliationReason('))vm.runInContext(take('_saleReconciliationReason'),c);
vm.runInContext(take('_saleChangeReason')+'\n'+take('_stockPurchaseSplitAvailable'),c);
vm.runInContext(source.slice(source.indexOf('function _saleReconcileToRow('),source.indexOf('\nasync function saveSaleReconciliationToSupabase(')),c);
vm.runInContext(fs.readFileSync(path.join(root,'src/features/purchases/groups.js'),'utf8'),c);
const reconciliation=allocation=>({id:'history',attachedItemId:'attached',targetSaleItemId:'target',
  priorOrderTotal:80,resultingOrderTotal:105,additionalRevenue:25,priorAllocation:{},resultingAllocation:allocation});
const event=i=>({item:i,sale:1,saleDate:i.dateSold,salePrice:i.salePrice,snapshot:{platformId:'fb'}});
function guardWithoutMutation(allocation,allowed){
  const record=reconciliation(allocation);c._saleReconciliations=[record];
  const before=JSON.stringify([c.DB,c._saleReconciliations]),saves=c.saves;
  assert.equal(c._stockPurchaseSplitAvailable(rows[0]),allowed,'Unrelated stock eligibility for '+JSON.stringify(allocation));
  assert.equal(c._saleChangeReason(event(rows[4]),'undo')==='',allowed,'Unrelated sale eligibility for '+JSON.stringify(allocation));
  assert.equal(c.purchaseCanSplit(rows[1]),false,'Attached item remains protected');
  assert.equal(c.purchaseCanSplit(rows[2]),false,'Target item remains protected');
  c.openPurchaseSplit('attached');assert.match(c.lastToast,/reconcil/i);
  assert.equal(JSON.stringify([c.DB,c._saleReconciliations]),before,'Guard cannot alter amounts, item history or raw allocation JSON');
  assert.equal(c.saves,saves,'Eligibility checks never save');
  const mapped=c._saleReconcileToRow(record);
  assert.equal(mapped.resulting_allocation,record.resultingAllocation,'Raw allocation retains its existing mapper contract');
  assert.equal(mapped.resulting_order_total,105);assert.equal(mapped.additional_revenue,25);
  return record;
}

(async()=>{
  const seed=fs.readFileSync(path.join(root,'supabase/migrations/20261016160315_staging_rolling_test_account.sql'),'utf8');
  assert(seed.includes("80,105,25,'{}'::jsonb,'{}'::jsonb"),'Fixture reproduces the existing staging seed contract');
  for(const allocation of [{},[],null])guardWithoutMutation(allocation,true);
  guardWithoutMutation([{itemId:'member',amount:105}],true);
  assert.equal(c.purchaseCanSplit(rows[3]),false,'Canonical allocation member remains protected');
  c._saleReconciliations[0].resultingAllocation.push({itemId:'sold',amount:0});
  assert.match(c._saleChangeReason(event(rows[4]),'undo'),/reconcil/i,'Zero-share members still require individual review');
  // Unknown nonempty shapes must not crash the page or silently grant an edit.
  for(const allocation of [{member:105},{items:[{itemId:'member',amount:105}]},'[{"itemId":"member","amount":105}]',42,true,[null],[{}],[{itemId:0,amount:105}]]){
    guardWithoutMutation(allocation,false);
    c.openPurchaseSplit('unrelated');assert.match(c.lastToast,/review/i);
  }
  // Execute the current UI producer too: its canonical array remains supported.
  Object.assign(c,{_linkOrphan:{id:'unrelated'},_linkTargetMembers:()=>[rows[2]],_linkOrderTotal:()=>80,
    _s1Platform:()=> 'fb',_linkOrderRef:()=> 'Synthetic order',_pushSaleReconcileActivity(){},
    _uuidLog:()=> 'new-reconciliation',_initActivityShadow(){},closePanel(){},renderStock(){},
    document:{querySelector:()=>({value:'link_only'})},_suppressActivityCapture:false});
  c._saleReconciliations=[];
  const beforeItems=JSON.stringify(c.DB);
  const start=source.indexOf('async function confirmLinkToSale('),end=source.indexOf('\n// Bulk platform change',start);
  assert(start>=0&&end>start);vm.runInContext(source.slice(start,end),c);
  for(const row of [rows[0],rows[2]]){
    row.refreshHistory.push({type:'acquisition_funding',source:'personal_sale',date:'2026-11-05'});
    assert.equal(c.purchaseCanSplit(row),false);
    await c.confirmLinkToSale('target');
    assert.equal(c._saleReconciliations.length,0,'Neither side of a business order may be personal');
    assert.match(c.lastToast,/personal/i);
    row.refreshHistory.pop();
  }
  await c.confirmLinkToSale('target');
  const produced=c._saleReconciliations[0];assert(Array.isArray(produced.resultingAllocation));
  assert.equal(produced.resultingAllocation[0].itemId,'target');assert.equal(produced.resultingOrderTotal,80);
  assert.equal(JSON.stringify(c.DB),beforeItems,'Link-only producer preserves all financial values');
  assert.equal(c.purchaseCanSplit(rows[0]),false);assert.equal(c.purchaseCanSplit(rows[2]),false);
  assert.equal(c.purchaseCanSplit(rows[3]),true);
  console.log('PASS reconciliation guards: seeded empty objects, canonical producer/member arrays, conservative unknown shapes, direct references and financial JSON preservation');
})().catch(error=>{console.error(error);process.exitCode=1;});
