import test from "node:test";
import assert from "node:assert/strict";
import "../../src/features/monitors/pricing.js";
import "../../src/features/monitors/personal.js";
import {matchListing} from "../../worker/monitors/src/engine/match.mjs";
import {resaleGuideForListing} from "../../worker/monitors/src/engine/resale-guide.mjs";
import {monitorInput} from "../../worker/monitors/src/service-validation.mjs";
import {createRecipe} from "../../worker/monitors/src/contracts.mjs";
import {recipeSourceQueries} from "../../worker/monitors/src/recipe-source.mjs";
const p=globalThis.RT_MONITOR_PRICING;
const now=Date.parse("2026-12-18T12:00:00Z");
const today="2026-12-18";
const title="Apple iPhone 15 128GB";
const listing={platform:"vinted",id:"1",title,brand:"Apple",currency:"GBP",itemPricePence:14500,condition:"very_good"};
const row={listing,result:{status:"match",warnings:[]}};
const item={item:title,salePrice:250,salePlatform:"ebay_biz",dateSold:today};
const adapt={personal:i=>!!i.personal,buyerFee:()=>10};
const saleMap=rows=>p.ownSales(rows.map((r,i)=>({id:i+1,...item,...r})),adapt,now);
const recipe=(productType,phrase)=>createRecipe({productType,kind:"custom",searchTerms:[phrase],customModels:[phrase]});
test("each starter survives a service save and makes a product-specific catalogue request",()=>{
  for (const [productType,[,name,terms,phrases,max]] of Object.entries(globalThis.RT_MONITOR_PERSONAL.templates)) {
    const saved=monitorInput({name:name||"My search",enabled:true,notifications:false,archived:false,recipe:{
      kind:"custom",productType,searchTerms:(terms||"Projector").split(", "),customModels:(phrases||"Projector").split(", "),
      maxPricePence:max ? max*100 : null,learnFromSales:false,minProfitPence:5000}});
    assert.equal(saved.recipe.productType,productType);
    assert.equal(saved.recipe.learnFromSales,false);
    assert.deepEqual(recipeSourceQueries(saved.recipe).map(q=>q.searchText),saved.recipe.searchTerms);
    assert.equal(matchListing({...listing,title:name||"Projector",itemPricePence:3500},saved.recipe).status,"match",productType);
  }
  for (const invalid of [{productType:"fake"},{productType:"__proto__"},{learnFromSales:"false"},{cameraMode:"review"},{benchmark:true}])
    assert.throws(()=>createRecipe({...recipe("phone","iPhone 15"),...invalid}));
});
test("product results require title evidence, model boundaries and a matching price/condition",()=>{
  const input={...recipe("phone","iPhone 15"),conditions:["very_good"],maxPricePence:14500,titleRejectTerms:["spares"]};
  const match=changes=>matchListing({...listing,...changes},input).status;
  assert.equal(match({title:"iPhone15 128GB with case"}),"match");
  assert.equal(match({title:"Case for iPhone 15"}),"reject");
  assert.equal(match({title:"iPhone 150 XL"}),"reject");
  assert.equal(match({title:"Other phone",description:title}),"reject");
  assert.equal(match({title:title+" spares or repair"}),"reject");
  assert.equal(match({condition:"good"}),"reject");
  assert.equal(match({itemPricePence:14501}),"reject");
  assert.equal(matchListing({...listing,title:"iPhone 15 case"},recipe("custom","iPhone 15 case")).status,"match");
  assert.equal(matchListing({...listing,title:"MacBook Air sleeve"},recipe("computer","MacBook Air")).status,"reject");
  assert.equal(matchListing({...listing,title:"Controller for Nintendo Switch"},recipe("gaming","Nintendo Switch")).status,"reject");
});
test("explicit completed eBay prices only, with private buyer protection removed and history isolated",()=>{
  const rows=[{}, {salePlatform:"ebay"},{salePlatform:"vinted"},{salePlatform:null,defaultPlatform:"ebay"},
    {salePlatform:"ebay",soldOnPlatform:"vinted"},{returnHistory:[{type:"partial"}]}, {scrappedAt:"x"},
    {personal:true}, {currency:"EUR"}, {isReturned:true}, {bundleId:"part"}, {salePrice:null}, {salePrice:"250"},
    {salePrice:Infinity}, {dateSold:"2026-12-19"},{dateSold:"2026-08-05"},{dateSold:"2026-11-31"},
    {id:1},{resaleDateSold:today},{salePrice:0},{condition:"spares"},{bundleRef:"order"},
    {returnData:{type:"partial_seller"}},{supplierRefund:20}];
  const results=saleMap(rows);
  assert.deepEqual([...results.values()][0].map(s=>s.pence),[25000,24000]);
  assert.equal(p.assess(row,{now,own:results}).price,null);
  assert.equal(p.assess(row,{now}).price,null);
});
test("sale learning refreshes on a new sale and reverses after a refund, without changing stock",()=>{
  const items=[240,250,260,280].map((price,i)=>({...item,id:i+1,salePrice:price,dateSold:today}));
  const copy=structuredClone(items);
  const result=()=>p.assess(row,{now,own:p.ownSales(items,adapt,now)});
  assert.equal(result().price,25500);
  assert.deepEqual(items,copy);
  items[3].returnHistory=[{type:"full_seller"}];
  assert.equal(result().price,25000);
  items[1].returnHistory=[{type:"partial"}];
  assert.equal(result().price,null);
});
test("exact models, capacities, kits and new/used stock stay separate",()=>{
  const own=saleMap([{salePrice:240},{salePrice:250},{salePrice:260}]);
  assert.equal(p.assess(row,{now,own}).price,25000);
  assert.equal(p.assess({...row,listing:{...listing,title:"Apple iPhone 15 128 GB excellent condition"}},{now,own}).price,25000);
  assert.equal(p.assess({...row,listing:{...listing,title:"iPhone15 128GB"}},{now,own}).price,25000);
  assert.equal(p.identity("Canon EOS 700D body only"),p.identity("Canon 700 D body only"));
  assert.equal(p.identity("Sony WH1000XM5"),p.identity("Sony WH-1000XM5"));
  for(const changed of [{title:"Apple iPhone 15 Pro 128GB"},{title:"Apple iPhone 15 256GB"},
    {condition:"new"},{condition:"satisfactory"},{condition:null},{description:"For spares or repairs"},
    {needsReview:true},{currency:"USD"},{itemPricePence:0}])
    assert.equal(p.assess({...row,listing:{...listing,...changed}},{now,own}).price,null);
  assert.notEqual(p.identity("Canon 700D body only"),p.identity("Canon 700D 18-55mm"));
  assert.notEqual(p.identity("Sony A7 III"),p.identity("Sony A7 IV"));
  assert.equal(p.assess({...row,result:{status:"match",warnings:["brand_conflict"]}},{now,own}).price,null);
});
test("midpoint, profit, target and margin use pence and conservative outlier rules",()=>{
  const own=saleMap([240,250,260,990].map(salePrice=>({salePrice})));
  const q=p.assess(row,{now,own,goal:5000});
  assert.deepEqual([q.price,q.profit,q.margin,q.excluded,q.target],[25000,3915,15.7,1,false]);
  const at = itemPricePence => p.assess({...row,listing:{...listing,itemPricePence}},{now,own,goal:5000});
  assert.equal(at(q.maxOffer).target,true);
  assert.equal(at(q.maxOffer+1).target,false);
  assert.equal(p.assess(row,{now,own,goal:30000}).maxOffer,0);
  const noFee=p.assess(row,{now,own,feeFree:true});
  assert.equal(noFee.profit,7705);
  assert.equal(noFee.target,true);
  assert.equal(p.assess(row,{now,own:saleMap([50,200,490].map(salePrice=>({salePrice})))}).price,null);
  assert.equal(p.assess(row,{now,own:saleMap([120,160,200].map(salePrice=>({salePrice})))}).price,null);
});
test("only fresh, distinct, disclosed sold prices count. No scraping, owner identifiers or provider secrets",async()=>{
  const key=await p.fingerprint(p.identity(title),listing.condition);
  const sources=[24500,25500,26000].map((itemPricePence,i)=>({itemPricePence,soldAt:today,url:"https://www.ebay.co.uk/itm/12345000000"+i}));
  const guide={status:"estimate",basis:"observed_sold_prices",asOf:today,validUntil:"2027-01-04",sources};
  const quote=(changes={},notes=[])=>p.assess({...row,resaleGuide:{...guide,...changes}},{now,key,notes});
  assert.equal(quote().price,25500);
  assert.equal(quote({validUntil:"2026-12-18T12:00:00.000Z"}).price,25500);
  assert.equal(quote({validUntil:"2026-12-18T11:59:59.999Z"}).price,null);
  assert.equal(quote({validUntil:"2026-12-17"}).price,null);
  assert.equal(quote({configurationLabel:"Body-only value floor"}).price,null);
  for(const invalid of [{url:"https://ebay.co.uk.evil.test/itm/123450000011"},{relisted:true},
    {soldAt:"2026-09-19"},{soldAt:"2026-12-19"},{bestOfferAccepted:true},{priceConfirmed:false},
    {currency:"EUR"},{itemPricePence:0},{url:sources[0].url}])
    assert.equal(quote({sources:[sources[0],sources[1],{...sources[2],...invalid}]}).price,null);
  const note={key,id:"123450000002",pence:26000,day:today};
  assert.equal(quote({},[note]).sample.length,3);
  assert.equal(quote({sources:sources.slice(0,2)},[note]).price,25500);
  assert.equal(quote({sources:sources.slice(0,2)},[{...note,key:"a".repeat(64)}]).price,null);
  const url=new URL(p.soldUrl('Camera & "kit" #77'));
  assert.equal(url.searchParams.get("_nkw"),'Camera & "kit" #77');
  assert.equal(url.searchParams.get("LH_Sold"),"1");
  assert.equal(url.searchParams.get("LH_Complete"),"1");
  assert.equal(p.ebayId("https://example.com/itm/123450000002"),null);
  assert.equal(p.ebayId("https://www.ebay.co.uk/itm/example/123450000002?tracking=1"),note.id);
});
test("the real guide projection, with a timestamp expiry, contributes its UK eBay observations",()=>{
  const at=Date.parse("2026-12-06T12:00:00Z");
  const camera={...listing,title:"Nikon D3400 with 18-55mm lens",brand:"Nikon"};
  const resaleGuide=resaleGuideForListing(camera,{now:at});
  const q=p.assess({...row,listing:camera,resaleGuide},{now:at});
  assert.equal(q.price,21500);
  assert.equal(q.used,3);
  assert.equal(p.assess({...row,listing:camera,resaleGuide},{now:Date.parse(resaleGuide.validUntil)+1}).price,null);
});
