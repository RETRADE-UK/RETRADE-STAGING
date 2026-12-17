// Fixed account cost and payout describe one agreement. Keep the legacy
// settlement kind, but never deduct its mirrored buy price a second time.
function _fixedAccountAmount(i){
  if(!i||!i.accountId)return null;
  if(typeof _rtArrangementForItem==='function')return _rtArrangementForItem(i)==='fixed_cost'?_rtPartnerAgreedAmount(i):null;
  // Dashboard can render before the deferred partner UI. Resolve explicit
  // stored agreements immediately; loading presentation must not change P&L.
  const a=typeof _accounts!=='undefined'?(_accounts||[]).find(function(a){return a.id===i.accountId;}):null;
  const override=i.arrangementModelOverride||i.arrangement_model_override;
  const fixed=override==='fixed_cost'||(!override&&((a&&a.arrangementModel==='fixed_cost'&&i.accountSplitPercent==null)||i.partnerAgreedAmount!=null));
  if(!fixed)return null;
  if(_legacyFixedZeroConflict(i))return +Number(i.costPrice).toFixed(2);
  const values=[i.partnerAgreedAmount,i.partner_agreed_amount,i.accountPaidAmount,i.account_paid_amount,i.costPrice];
  for(const value of values){if(value!=null&&String(value).trim()!==''&&isFinite(Number(value))&&Number(value)>=0)return +Number(value).toFixed(2);}
  return 0;
}
// Early canonical mappers saved a default zero beside a real supplier cost.
// Explicit item agreements (including deliberate zero) always retain priority.
function _legacyFixedZeroConflict(i){
  return !!i&&i.accountSettled!==true&&i.account_settled!==true&&!i.arrangementModelOverride&&!i.arrangement_model_override&&
    i.accountPaidAmount==null&&i.account_paid_amount==null&&
    Number(i.partnerAgreedAmount!=null?i.partnerAgreedAmount:i.partner_agreed_amount)===0&&
    Number(i.costPrice)>0&&_itemAccountType(i)==='supplier';
}
function _itemAcquisitionCost(i){
  const fixed=_fixedAccountAmount(i);
  if(fixed!=null)return _itemAccountType(i)==='supplier'?fixed:0;
  return Number(i&&i.costPrice)||0;
}

// Funding is an explicit, reversible item decision. Already owned keeps
// business selling activity. A personal sale keeps its entire history on
// the item but contributes nothing to business results. Never infer either
// from free text, a marketplace, a missing date or a zero purchase price.
function _itemFundingSource(i){
  if(!i||i.accountId||i.purchasePaidDate||i.purchaseGroupId||i.accountSettled)return 'business';
  let history=i.refreshHistory;
  if(typeof history==='string'){try{history=JSON.parse(history);}catch(_){return 'business';}}
  if(!Array.isArray(history))return 'business';
  for(let n=history.length-1;n>=0;n--){
    const entry=history[n];
    if(!entry||entry.type!=='acquisition_funding')continue;
    if(entry.source!=='already_owned'&&entry.source!=='personal_sale')return 'business';
    // Respect an existing settlement even if its account link has gone stale.
    if(i.id&&typeof _accounts!=='undefined'&&typeof _ipHasRecordedPayment==='function'&&_ipHasRecordedPayment(i))return 'business';
    return entry.source;
  }
  return 'business';
}
function _alreadyOwned(i){return _itemFundingSource(i)==='already_owned';}
function _isPersonalSale(i){return _itemFundingSource(i)==='personal_sale';}
function _businessItems(rows){return (rows||[]).filter(function(i){return !_isPersonalSale(i);});}
function _cashToday(){
  return typeof _rtUKSaleDate==='function'?_rtUKSaleDate():new Date().toISOString().slice(0,10);
}
function _cashIsFuture(date,asOf){
  return !!date&&date>asOf&&_reportDateValid(date);
}

// Payment is separate from sourcing/listing and repair dates. Own-stock and
// hybrid upfront cash use this resolver; supplier settlements retain their
// recorded transaction dates. Never persist a fallback estimate.
function _itemPurchasePaymentDate(i){
  const recorded=i&&i.purchasePaidDate!=null?String(i.purchasePaidDate).trim():'';
  if(recorded)return _reportDateValid(recorded)
    ?{date:recorded,dateSource:'purchase_paid_date',dateEstimated:false,invalidRecordedDate:false}
    :{date:null,dateSource:'invalid_purchase_paid_date',dateEstimated:false,invalidRecordedDate:true};
  const sourced=i&&i.dateSourced!=null?String(i.dateSourced).trim():'';
  return _reportDateValid(sourced)
    ?{date:sourced,dateSource:'date_sourced',dateEstimated:true,invalidRecordedDate:false}
    :{date:null,dateSource:sourced?'invalid_source_date':'missing',dateEstimated:false,invalidRecordedDate:false};
}

/*
 * RETRADE ACCOUNTING ENGINE
 * Step 3 modularisation — financial calculation logic only.
 *
 * This file owns calculation rules for:
 * - management P&L and sale/return event reconciliation
 * - cashflow
 * - supplier / consignment / hybrid partner accounting
 * - platform and promotional fees
 * - HMRC cash-basis bridge and tax estimation primitives
 * - mileage and stock-age financial metrics
 *
 * UI rendering, forms and report/download generation stay outside this file.
 * Keep this file free of DOM rendering code.
 */

function calcTieredTrips(trips){
  const _tyOf=function(ds){
    if(!ds)return null;
    const date=String(ds).slice(0,10),y=Number(date.slice(0,4));
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!y)return null;
    return date.slice(5)<'04-06'?y-1:y;
  }
  // Build tax-year buckets, each sorted by date asc to preserve walk order.
  const byYear={};
  trips.forEach(function(t,idx){
    const ty=_tyOf(t.date);
    if(ty===null) return;
    (byYear[ty]=byYear[ty]||[]).push({t:t,idx:idx});
  });
  Object.keys(byYear).forEach(function(ty){
    byYear[ty].sort(function(a,b){return (a.t.date||'').localeCompare(b.t.date||'');});
  });
  // Output array indexed by original trip position.
  const out=trips.map(function(t){
    const expensesCost=Array.isArray(t.expenses)?t.expenses.reduce(function(s,e){return s+(Number(e.amount)||0);},0):0;
    return {
      id:t.id,
      mileageCost:0, expensesCost:+expensesCost.toFixed(2),
      totalCost:+expensesCost.toFixed(2),
      tier1Miles:0, tier2Miles:0,
      tier1Cost:0, tier2Cost:0,
      ratePerMile:_hmrcMileageFirstTierRate(_tyOf(t.date)),
      isSplit:false
    };
  });
  // Walk each tax year in date order.
  Object.keys(byYear).forEach(function(ty){
    let used=0;
    byYear[ty].forEach(function(entry){
      const t=entry.t;
      const m=Math.max(0,Number(t.mileage)||0);
      const rate=_hmrcMileageFirstTierRate(Number(ty));
      let tier1=0, tier2=0;
      if(used+m<=10000){
        tier1=m;
      }else if(used>=10000){
        tier2=m;
      }else{
        tier1=10000-used;
        tier2=m-tier1;
      }
      const tier1Cost=+(tier1*rate).toFixed(2);
      const tier2Cost=+(tier2*0.25).toFixed(2);
      const mileageCost=+(tier1Cost+tier2Cost).toFixed(2);
      const o=out[entry.idx];
      o.mileageCost=mileageCost;
      o.tier1Miles=tier1;
      o.tier2Miles=tier2;
      o.tier1Cost=tier1Cost;
      o.tier2Cost=tier2Cost;
      o.totalCost=+(mileageCost+o.expensesCost).toFixed(2);
      o.isSplit=tier1>0&&tier2>0;
      used+=m;
    });
  });
  return out;
}

function _cashLedger(){return Array.isArray(DB.cashLedger)?DB.cashLedger:(DB.cashLedger=[]);}

function _cashOverheadsAllTime(){
  let o=0;
  (DB.expenses||[]).forEach(function(e){o+=Number(e.amount)||0;});
  // v2.21.9: the flat per-mile mileage allowance is a TAX deduction, NOT a cash
  // outflow. Fuel is paid from personal funds and reclaimed via the 45p rate, so
  // no business cash ever leaves the pot for it — it stays in the tax path
  // (_buildPnLSummary byBox[20]) but must not reduce available cash here. Real
  // motor spend actually paid FROM the business is logged as a trip/DB expense
  // and IS counted (both below). (Reverses v2.21.6, which wrongly booked the
  // mileage allowance as cash and only reconciled by masking another overage.)
  (DB.trips||[]).forEach(function(t){
    (Array.isArray(t.expenses)?t.expenses:[]).forEach(function(x){o+=Number(x.amount)||0;});
  });
  return +o.toFixed(2);
}

function _cashPartsThrough(i,asOf){
  if(_isPersonalSale(i))return 0;
  return (i.parts||[]).reduce(function(sum,p){
    return _cashIsFuture(p.date||i.dateSourced||i.dateListed,asOf)?sum:sum+(Number(p.cost)||0);
  },0);
}
function _cashStockTied(asOf=_cashToday()){
  let c=0;
  (typeof allDBKeys==='function'?allDBKeys():[]).forEach(function(k){
    (DB[k]||[]).forEach(function(i){
      if(!i||_isPersonalSale(i))return;
      if((i.item||'').trim().toUpperCase()==='MONTH END')return;
      // On-hand = anything unsold you still hold: sourced, listed, OR returned-and-back.
      // (Excludes scrapped/donated even if state==='sourced' — the old sourced branch leaked those.)
      const onHand = !i.scrappedAt && (i.isReturned || (!i.dateSold && !i.resaleSalePrice));
      if(!onHand)return;
      // Parts and credits have their own dates, regardless of item funding.
      c+=_cashPartsThrough(i,asOf);
      if(_alreadyOwned(i))return;

      // Acquisition cash follows the ACCOUNT TYPE, not one generic settled flag:
      // - own stock: cost was paid when bought
      // - supplier: cost only leaves cash once that supplier debt is settled
      // - consignment: acquisition cost should be £0; partner share is handled on sale
      // - hybrid: any costPrice is the agreed upfront cash component, so it is paid
      //   independently of whether the later profit-share settlement is still open.
      const typ=(typeof _itemAccountType==='function')?_itemAccountType(i):(i.accountId?'supplier':'supplier');
      let acquisitionPaid=!i.accountId;
      if(i.accountId){
        if(typ==='supplier') acquisitionPaid=(i.accountSettled===true);
        else if(typ==='hybrid') acquisitionPaid=true;
        else acquisitionPaid=false; // consignment
      }
      // Fixed upfront terms can retain a consignment legacy type. Their paid
      // cash is still invested in stock, independent of tax/payment classification.
      const fixedAmount=i.accountId?_fixedAccountAmount(i):null;
      if(fixedAmount!=null)acquisitionPaid=i.accountSettled===true;
      if(acquisitionPaid&&(!i.accountId||typ==='hybrid')&&_cashIsFuture(_itemPurchasePaymentDate(i).date,asOf))return;
      if(acquisitionPaid){
        const acquisition=fixedAmount!=null?fixedAmount:(typ==='supplier'&&i.accountPaidAmount!=null)
          ? (Number(i.accountPaidAmount)||0)
          : _itemAcquisitionCost(i);
        c += acquisition;
      }
    });
  });
  return +c.toFixed(2);
}

function _cashUnpaidSoldLiabilities(){
  let supplier=0,partner=0,count=0;
  (typeof allDBKeys==='function'?allDBKeys():[]).forEach(function(k){
    (DB[k]||[]).forEach(function(i){
      if(!i||!i.accountId||i.scrappedAt)return;
      const allocated=_itemPaymentAllocation(i);
      if(allocated==null&&i.accountSettled===true)return;
      if((i.item||'').trim().toUpperCase()==='MONTH END')return;
      if(typeof _accountItemIsSold==='function'&&!_accountItemIsSold(i))return;
      const typ=(typeof _itemAccountType==='function')?_itemAccountType(i):'supplier';
      if(typ==='supplier'){
        const debt=(typeof _accountItemDebt==='function')?_accountItemDebt(i):(_itemAcquisitionCost(i));
        const remaining=Math.max(0,(Number(debt)||0)-(allocated||0));
        if(remaining>0){supplier+=remaining;count++;}
      }else{
        const owed=(typeof _accountItemOwed==='function')?_accountItemOwed(i):null;
        const remaining=Math.max(0,(Number(owed)||0)-(allocated||0));
        if(remaining>0){partner+=remaining;count++;}
      }
    });
  });
  return {supplier:+supplier.toFixed(2),partner:+partner.toFixed(2),total:+(supplier+partner).toFixed(2),count:count};
}

function _cashRemovedItemNet(i){
  if(!i||!i.scrappedAt||_isPersonalSale(i))return 0;
  if((i.item||'').trim().toUpperCase()==='MONTH END')return 0;
  let paidCost=(typeof calcPartsCost==='function'?(Number(calcPartsCost(i))||0):0);
  const typ=(typeof _itemAccountType==='function')?_itemAccountType(i):(i.accountId?'supplier':'supplier');
  let acquisitionPaid=!i.accountId;
  if(i.accountId){
    if(typ==='supplier')acquisitionPaid=(i.accountSettled===true);
    else if(typ==='hybrid')acquisitionPaid=true;
    else acquisitionPaid=false;
  }
  if(acquisitionPaid&&!_alreadyOwned(i)){
    paidCost += (typ==='supplier'&&i.accountPaidAmount!=null)
      ? (Number(i.accountPaidAmount)||0)
      : _itemAcquisitionCost(i);
  }
  const recovered=(i.scrapReason==='supplier_return')?Math.max(0,Number(i.supplierRefund)||0):0;
  // Positive = cash permanently lost; negative = more cash recovered than paid.
  return +(paidCost-recovered).toFixed(2);
}

function _cashCapitalNetLost(){
  let lost=0;
  (typeof allDBKeys==='function'?allDBKeys():[]).forEach(function(k){
    (DB[k]||[]).forEach(function(i){ lost+=_cashRemovedItemNet(i); });
  });
  return +lost.toFixed(2);
}

// Pure dated listing charges shared by cashflow and cash-basis reports.
// Relist owners extend these events without repairing or saving stock records.
function _listingFeeEventsAll(){
  const out=[];
  allItems().forEach(function(i){
    if(!i||_isPersonalSale(i)||(i.item||'').trim().toUpperCase()==='MONTH END')return;
    const sourced=i.dateSourced||null;
    // Original insertion fee occurs when first listed.
    if(Number(i.listingFee)>0)out.push({id:'listing:'+i.id,date:i.dateListed||sourced,type:'listing_fee',direction:'out',amount:i.listingFee,description:'Listing fee · '+(i.item||'Item'),source:'item',itemId:i.id,saleNo:1,dateEstimated:!i.dateListed&&!!sourced,dateSource:i.dateListed?'listed':sourced?'sourced':'missing'});
    // Every return-driven relist carries its own dated insertion fee snapshot.
    (i.returnHistory||[]).forEach(function(r,idx){
      if(!r||!r._relistedAt)return;
      const nextNo=Math.max(1,Number(r.saleNo)||1)+1;
      const next=_saleCycleSnapshot(i,nextNo);
      const pending=(i.returnHistory||[]).filter(function(x){return x&&x._relistedAt&&(x.type==='full_seller'||x.type==='full_ebay');}).slice(-1)[0];
      // Preserve explicit zero; older relists can retain their incurred fee
      // only in the next sale snapshot/current resale field. Count it once.
      const fallback=next&&_priorRelistEntryForSale(i,nextNo)===r?next.listingFee:(!i.isReturned&&!i.resaleSalePrice&&pending===r?i.resaleListingFee:0);
      const fee=r._listingFeeAtRelist!=null?r._listingFeeAtRelist:fallback;
      if(Number(fee)>0)out.push({id:'relistfee:'+i.id+':'+idx,date:String(r._relistedAt).slice(0,10),type:'listing_fee',direction:'out',amount:fee,description:'Relist fee · '+(i.item||'Item')+' · next sale',source:'item',itemId:i.id,saleNo:nextNo});
    });
  });
  return out;
}

// One read-only trading cash ledger for cashflow and dated tax reports.
// Management P&L continues to use the sale/return snapshots above.
function _tradingCashEventsAll(){
  const items=allItems().filter(function(i){return i&&(i.item||'').trim().toUpperCase()!=='MONTH END';});
  // Validate the entire source allocation first. Dropping a personal leg
  // earlier would invalidate a business sibling sharing the transaction.
  const personalIds=new Set(items.filter(_isPersonalSale).map(function(i){return i.id;}));
  const base=[],reviews=[],records=[],knownOrders=new Set();
  const returnTypes=new Set(['customer_refund','fee_refund','return_postage']);
  const allowed=new Set(['sale_receipt','platform_fee','promo_fee','shipping','customer_refund','fee_refund','return_postage']);
  const history=function(i){let h=i.refreshHistory;if(typeof h==='string'){try{h=JSON.parse(h);}catch(_){h=[];}}return Array.isArray(h)?h:[];};
  const slot=function(itemId,saleNo,e){return JSON.stringify([String(itemId),Number(saleNo),e.type,returnTypes.has(e.type)?String(e.returnId):'',e.type==='fee_refund'?e.component:'']);};
  const push=function(e){const amount=+Math.max(0,Number(e.amount)||0).toFixed(2);if(amount)base.push(Object.assign({},e,{amount:amount}));};
  items.forEach(function(i){
    history(i).forEach(function(h){if(h&&h.type==='verified_sale_fees'&&h.orderId)knownOrders.add(String(h.orderId));});
    _saleCycleNumbers(i).forEach(function(n){
      const c=_saleCycleSnapshot(i,n);if(!c||!c.date)return;
      const common={date:c.date,source:'sale',itemId:i.id,saleNo:n,direction:'out'};
      const add=function(id,type,amount,description,direction){push(Object.assign({},common,{id:id+':'+i.id+':'+n,type:type,amount:amount,description:description+' - '+(i.item||'Item'),direction:direction||'out'}));};
      add('sale','sale_receipt',Math.max(0,Number(c.price)||0)+_sellerPostageIncome(c.platformId,c.postage),'Sale '+n+' receipt','in');
      add('fee','platform_fee',calcPlatformBPF(i,c.price||0,c.postage||0,c.platformId,n),'Platform fee - Sale '+n);
      add('promo','promo_fee',_salePromoFee(i,n,c.platformId,c.price||0,c.postage||0,c.promoPercent||0),'Promotion - Sale '+n);
      add('ship','shipping',c.shipping,'Shipping - Sale '+n);
      add('pkg','packaging',c.packaging,'Packaging - Sale '+n);
    });
    (i.returnHistory||[]).forEach(function(r,idx){
      const date=_returnEventDate(r);if(!date)return;
      const impact=_returnEventImpact(i,r),n=Math.max(1,Number(r.saleNo)||1);
      const common={date:date,source:'return',itemId:i.id,saleNo:n,returnId:r.id,direction:'out'};
      const add=function(id,type,amount,description,direction,component){push(Object.assign({},common,{id:id+':'+i.id+':'+idx+(component?':'+component:''),type:type,amount:amount,description:description+' - '+(i.item||'Item'),direction:direction||'out',component:component}));};
      add('refund','customer_refund',impact.refund,'Customer refund');
      add('refundcredit','fee_refund',impact.platformCredit,'Platform fee credit','in','platform');
      add('refundcredit','fee_refund',impact.promoCredit,'Promotion fee credit','in','promotion');
      add('returnpost','return_postage',impact.postage,'Return postage');
    });
    const seen=new Set();
    history(i).slice().reverse().forEach(function(h){
      if(!h||h.type!=='verified_cash_events')return;
      const key=JSON.stringify([h.provider,h.orderId,h.mode,h.saleNo==null?null:Number(h.saleNo)]);
      if(seen.has(key))return;seen.add(key);
      if(h.status==='void')return;
      records.push({item:i,record:h,key:key,valid:true,reasons:[],covers:[],events:[]});
      if(h.mode==='replace'&&h.orderId)knownOrders.add(String(h.orderId));
    });
  });
  const reject=function(r,reason){r.valid=false;if(r.reasons.indexOf(reason)<0)r.reasons.push(reason);};
  const sameNumber=function(a,b,tolerance){return Number.isFinite(Number(a))&&Number.isFinite(Number(b))&&Math.abs(Number(a)-Number(b))<(tolerance||0.005);};
  records.forEach(function(rec){
    const h=rec.record,i=rec.item,source=h.source||{},n=Number(h.saleNo);
    if(h.status!=='active'||h.version!==1||h.provider!=='ebay'||!h.orderId||!['replace','additive'].includes(h.mode))reject(rec,'Unsupported or incomplete verified cash record.');
    if(!/^[a-f0-9]{64}$/i.test(source.sha256||'')||!_reportDateValid(source.from)||!_reportDateValid(source.to)||source.from>source.to)reject(rec,'Verified cash source identity or date coverage is invalid.');
    if(!Array.isArray(h.covers)||!Array.isArray(h.cashEvents))reject(rec,'Verified cash coverage or event rows are missing.');
    if(h.mode==='additive'){
      if((h.covers||[]).length||h.saleNo!=null||knownOrders.has(String(h.orderId)))reject(rec,'An additive attempt must be separate from every recorded sale order and replace no sale components.');
    }else if(h.mode==='replace'){
      const c=Number.isInteger(n)&&n>0?_saleCycleSnapshot(i,n):null,expected=h.expected||{},sale=expected.sale;
      if(!c||!sale||sale.date!==c.date||sale.platformId!==c.platformId||!['price','postage','shipping','packaging'].every(function(k){return Object.prototype.hasOwnProperty.call(sale,k)&&sameNumber(sale[k],c[k]);})||!Object.prototype.hasOwnProperty.call(sale||{},'promoPercent')||!sameNumber(sale&&sale.promoPercent,c&&c.promoPercent,0.000001))reject(rec,'The linked sale changed or its expected snapshot is incomplete; verified cash was not applied.');
      const actual=(i.returnHistory||[]).filter(function(r){return Math.max(1,Number(r.saleNo)||1)===n;}),expectedReturns=expected.returns;
      if(actual.some(function(r){return r.id==null||!String(r.id).trim();})||new Set(actual.map(function(r){return String(r.id);})).size!==actual.length||!Array.isArray(expectedReturns)||expectedReturns.some(function(r){return !r||r.id==null||!String(r.id).trim();})||new Set((expectedReturns||[]).map(function(r){return String(r.id);})).size!==(expectedReturns||[]).length)reject(rec,'Return identities must be present and unique.');
      if(!Array.isArray(expectedReturns)||actual.length!==expectedReturns.length||actual.some(function(r){return !expectedReturns.some(function(e){return String(e.id)===String(r.id)&&Number(e.saleNo)===n&&e.type===r.type&&sameNumber(e.refundAmount,r.refundAmount);});}))reject(rec,'The linked return set changed; verified cash was not applied.');
      const covered=new Set();
      (Array.isArray(h.covers)?h.covers:[]).forEach(function(cover){
        if(!cover||!allowed.has(cover.type)||(cover.type==='fee_refund'&&!['platform','promotion'].includes(cover.component))){reject(rec,'Verified cash contains an unsupported component.');return;}
        if(returnTypes.has(cover.type)){
          const hit=actual.some(function(r){return String(r.id)===String(cover.returnId);});
          if(cover.sourceOnly?(!String(cover.returnId||'').startsWith('source:')||hit):!hit)reject(rec,'Verified refund coverage does not identify its return record or source-only refund.');
        }
        const key=slot(i.id,n,cover);if(covered.has(key))reject(rec,'The same cash component is covered more than once.');covered.add(key);rec.covers.push(key);
      });
    }
    (Array.isArray(h.cashEvents)?h.cashEvents:[]).forEach(function(e){
      if(!e||!allowed.has(e.type)||!['in','out'].includes(e.direction)||!_reportDateValid(e.date)||e.date<source.from||e.date>source.to||!String(e.sourceTxnId||'').trim()||!String(e.leg||'').trim()||!Number.isSafeInteger(e.amountPence)||e.amountPence<=0||!Number.isSafeInteger(e.sourceAmountPence)||e.sourceAmountPence<e.amountPence||(e.type==='fee_refund'&&!['platform','promotion'].includes(e.component))){reject(rec,'A verified cash event has an invalid date, identity, component or penny amount.');return;}
      if(h.mode==='replace'&&rec.covers.indexOf(slot(i.id,n,e))<0)reject(rec,'A source cash event is outside its explicitly covered component.');
      rec.events.push(Object.assign({},e,{itemId:i.id,saleNo:h.mode==='replace'?n:null,orderId:String(h.orderId),provider:h.provider}));
    });
  });
  // A raw source leg may be allocated across bundle members, but it must be
  // represented once in full. Reject all linked records if any allocation is
  // missing, duplicated, inconsistent or stale; never apply a partial group.
  const groups=new Map(),coverage=new Map();
  records.forEach(function(rec){
    rec.covers.forEach(function(key){if(!coverage.has(key))coverage.set(key,[]);coverage.get(key).push(rec);});
    rec.events.forEach(function(e){const key=JSON.stringify([e.provider,e.sourceTxnId,e.leg]);if(!groups.has(key))groups.set(key,[]);groups.get(key).push({rec:rec,event:e});});
  });
  coverage.forEach(function(rs){if(rs.length>1)rs.forEach(function(r){reject(r,'Multiple source orders claim the same recorded cash component.');});});
  let changed=true;
  while(changed){
    changed=false;
    groups.forEach(function(xs){
      const first=xs[0].event,allocations=new Set();let sum=0,bad=xs.some(function(x){return !x.rec.valid;});
      xs.forEach(function(x){const e=x.event,key=JSON.stringify([String(e.itemId),e.saleNo]);if(allocations.has(key))bad=true;allocations.add(key);sum+=e.amountPence;
        if(e.date!==first.date||e.type!==first.type||e.component!==first.component||e.direction!==first.direction||e.sourceAmountPence!==first.sourceAmountPence)bad=true;
      });
      if(sum!==first.sourceAmountPence)bad=true;
      if(bad)xs.forEach(function(x){if(x.rec.valid)changed=true;reject(x.rec,'Source transaction allocations are incomplete, duplicated or inconsistent; the entire linked cash record was left for review.');});
    });
  }
  const replaced=new Set(),verified=[];
  records.forEach(function(rec){
    if(personalIds.has(rec.item.id))return;
    if(!rec.valid){reviews.push({kind:'verified_cash_events',itemId:rec.item.id,orderId:rec.record.orderId,amount:0,reason:rec.reasons.join(' ')});return;}
    rec.covers.forEach(function(key){replaced.add(key);});
    rec.events.forEach(function(e){verified.push(Object.assign({},e,{id:'verifiedcash:'+JSON.stringify([e.provider,e.sourceTxnId,e.leg,String(e.itemId),e.saleNo]),amount:e.amountPence/100,source:returnTypes.has(e.type)?'return':'sale',verified:true,dateEstimated:false,description:'Verified '+e.type.replace(/_/g,' ')+' - '+e.orderId+' - '+(rec.item.item||'Item')}));});
  });
  const events=base.filter(function(e){return !personalIds.has(e.itemId)&&!replaced.has(slot(e.itemId,e.saleNo,e));}).concat(verified);
  events.sort(function(a,b){return (a.date||'').localeCompare(b.date||'')||String(a.id).localeCompare(String(b.id));});
  return {events:events,reviewItems:reviews};
}

function _tradingCashSummary(from,to){
  const ledger=_tradingCashEventsAll(),out={income:0,fees:0,postPkg:0,returns:0,events:[],reviewItems:ledger.reviewItems};
  ledger.events.forEach(function(e){if(!e.date||(from&&e.date<from)||(to&&e.date>to))return;const cost=(e.direction==='out'?1:-1)*e.amount;out.events.push(e);
    if(e.type==='sale_receipt')out.income-=cost;
    else if(['platform_fee','promo_fee','fee_refund'].includes(e.type))out.fees+=cost;
    else if(['shipping','packaging'].includes(e.type))out.postPkg+=cost;
    else if(['customer_refund','return_postage'].includes(e.type))out.returns+=cost;
  });
  ['income','fees','postPkg','returns'].forEach(function(k){out[k]=+out[k].toFixed(2);});return out;
}

function _cashEventsAll(){
  const out=[];
  const push=function(ev){
    if(!ev)return;const amt=+Math.max(0,Number(ev.amount)||0).toFixed(2);if(!amt)return;
    out.push(Object.assign({id:'cash_evt_'+out.length,date:null,type:'other',direction:'out',description:'Cash movement',source:'derived'},ev,{amount:amt}));
  };
  // Manual/non-trading ledger. Linked system rows are display mirrors only and
  // are deliberately ignored here because their authoritative source below is
  // settlements/items.
  _cashLedger().forEach(function(m){
    if(!m||m.type==='partner_settlement'||m.type==='supplier_refund'||m.systemEvent)return;
    const dir=(m.type==='owner_draw')?'out':(m.type==='adjustment'?(m.direction==='out'?'out':'in'):'in');
    push({id:'manual:'+m.id,date:m.date||null,type:m.type||'adjustment',direction:dir,amount:m.amount,
      description:m.description||(m.type==='owner_draw'?'Owner withdrawal':m.type==='owner_contribution'?'Owner contribution':m.type==='opening_balance'?'Opening balance':'Adjustment'),source:'manual',editableId:m.id});
  });
  allDBKeys().forEach(function(k){(DB[k]||[]).forEach(function(i){
    if(!i||_isPersonalSale(i)||(i.item||'').trim().toUpperCase()==='MONTH END')return;
    const typ=i.accountId&&typeof _itemAccountType==='function'?_itemAccountType(i):'own';
    const sourced=i.dateSourced||i.dateListed||null;
    // Acquisition cash uses the payment date; sourcing is an explicit
    // estimate only when no payment date is recorded. Parts stay separate.
    if((!i.accountId||typ==='hybrid')&&!_alreadyOwned(i)&&_itemAcquisitionCost(i)>0){
      const paymentDate=_itemPurchasePaymentDate(i);
      push({id:'stock:'+i.id,date:paymentDate.date,dateSource:paymentDate.dateSource,dateEstimated:paymentDate.dateEstimated,type:'stock_purchase',direction:'out',amount:_itemAcquisitionCost(i),description:'Stock purchase - '+(i.item||'Item'),source:'item',itemId:i.id,purchaseGroupId:i.purchaseGroupId||null,purchaseGroupName:i.purchaseGroupName||null});
    }
    (i.parts||[]).forEach(function(p,idx){if(Number(p.cost)>0)push({id:'part:'+i.id+':'+(p.id||idx),date:p.date||sourced,type:'part_purchase',direction:'out',amount:p.cost,description:'Part / repair · '+(p.description||p.desc||i.item||'Item'),source:'item',itemId:i.id});});
    if(i.scrapReason==='supplier_return'&&Number(i.supplierRefund)>0)push({id:'supplierrefund:'+i.id,date:i.supplierRefundDate||(i.scrappedAt?String(i.scrappedAt).slice(0,10):null),type:'supplier_refund',direction:'in',amount:i.supplierRefund,description:'Supplier return refund · '+(i.item||'Item'),source:'item',itemId:i.id});
  });});
  _tradingCashEventsAll().events.forEach(push);
  _listingFeeEventsAll().forEach(push);
  // Real business expenses and their refunds. The event amount is unsigned;
  // negative stored costs are cash received, not missing expenses. Keep their
  // source/type/ID so drill-down and editing still resolve the original record.
  // Mileage allowance itself is not cash.
  (DB.expenses||[]).forEach(function(e){const amount=Number(e.amount)||0;if(amount)push({id:'expense:'+e.id,date:e.date||null,type:'expense',direction:amount<0?'in':'out',amount:Math.abs(amount),description:e.description||e.category||'Business expense',source:'expense'});});
  (DB.trips||[]).forEach(function(t){(Array.isArray(t.expenses)?t.expenses:[]).forEach(function(e,idx){const amount=Number(e.amount)||0;if(amount)push({id:'tripexp:'+t.id+':'+idx,date:e.date||t.date||null,type:'trip_expense',direction:amount<0?'in':'out',amount:Math.abs(amount),description:e.description||('Trip expense · '+(t.description||'Sourcing trip')),source:'expense'});});});
  // Paid account settlements are the authoritative supplier/partner cash outflow.
  (typeof _accounts!=='undefined'?_accounts:[]).forEach(function(acct){(acct.settlements||[]).forEach(function(tx){if(!tx||!tx.paid)return;const amt=Math.max(0,Number(tx.partnerAmount)||0);if(amt>0)push({id:'settlement:'+tx.id,date:tx.date||null,type:'partner_settlement',direction:'out',amount:amt,description:'Settlement paid · '+(acct.name||'Partner')+' · '+((tx.items||[]).length)+' item'+((tx.items||[]).length===1?'':'s'),source:'settlement'});});});
  if(typeof window.__rtPartnerAdjustmentsCashEvents==='function')window.__rtPartnerAdjustmentsCashEvents().forEach(push);
  // Aggregate only actual acquisition outflows on the same date. Never create
  // a second payment or move costs between dates; per-item profit is unchanged.
  const grouped=new Map(),display=[];
  out.forEach(function(ev){
    if(ev.type!=='stock_purchase'||!ev.purchaseGroupId){display.push(ev);return;}
    const key=JSON.stringify([ev.purchaseGroupId,ev.date]);
    let group=grouped.get(key);
    if(!group){group=Object.assign({},ev,{id:'purchase:'+ev.purchaseGroupId+':'+ev.date,source:'purchase',itemId:null,itemIds:[],amount:0,description:'Purchase · '+(ev.purchaseGroupName||'Shared purchase')});grouped.set(key,group);display.push(group);}
    group.dateEstimated=!!(group.dateEstimated||ev.dateEstimated);
    if(group.dateSource!==ev.dateSource)group.dateSource=group.dateEstimated?'mixed_purchase_date_estimate':'mixed_purchase_date_sources';
    group.amount=Math.round((group.amount+ev.amount)*100)/100;group.itemIds.push(ev.itemId);
  });
  return display.sort(function(a,b){return (a.date||'').localeCompare(b.date||'')||String(a.id).localeCompare(String(b.id));});
}
function calcCashSummary(){
  // Preserve dated source events for drill-down and statements. The current
  // ledger and reconciliation must only include movements through today.
  const asOf=_cashToday(),events=[],futureEvents=[];
  _cashEventsAll().forEach(function(e){
    (_cashIsFuture(e.date,asOf)?futureEvents:events).push(e);
  });
  let opening=0,contrib=0,draw=0,adjust=0,contribFY=0,drawFY=0,inflows=0,outflows=0,operatingCash=0;
  const fyS=(typeof _currentFYStart==='function')?_currentFYStart():new Date().getFullYear();const fyFrom=fyS+'-04-06',fyTo=(fyS+1)+'-04-05';
  const inFY=function(d){return d&&d>=fyFrom&&d<=fyTo;};
  events.forEach(function(e){const amt=Number(e.amount)||0;const signed=e.direction==='out'?-amt:amt;if(e.direction==='out')outflows+=amt;else inflows+=amt;
    if(e.type==='opening_balance')opening+=amt;else if(e.type==='owner_contribution'){contrib+=amt;if(inFY(e.date))contribFY+=amt;}else if(e.type==='owner_draw'){draw+=amt;if(inFY(e.date))drawFY+=amt;}else if(e.type==='adjustment')adjust+=signed;else operatingCash+=signed;});
  const cashAvailable=+(inflows-outflows).toFixed(2);
  const s=(typeof calcYearlyStats==='function')?calcYearlyStats('all'):{realisedProfit:0,netProfit:0};
  const unpaidLiabilities=_cashUnpaidSoldLiabilities();
  const stockTied=_cashStockTied(asOf);
  const cashOverheads=events.reduce(function(sum,e){return e.source==='expense'?sum+(e.direction==='in'?-e.amount:e.amount):sum;},0);
  const netProfit=+(Number(s.netProfit)||0).toFixed(2),grossProfit=+(Number(s.realisedProfit)||0).toFixed(2);
  return {events:events,futureEvents:futureEvents,asOf:asOf,opening:+opening.toFixed(2),contrib:+contrib.toFixed(2),draw:+draw.toFixed(2),adjust:+adjust.toFixed(2),contribFY:+contribFY.toFixed(2),drawFY:+drawFY.toFixed(2),
    inflows:+inflows.toFixed(2),outflows:+outflows.toFixed(2),operatingCash:+operatingCash.toFixed(2),cashAvailable:cashAvailable,
    unpaidLiabilities:unpaidLiabilities,stockTied:stockTied,cashOverheads:+cashOverheads.toFixed(2),capitalLost:_cashCapitalNetLost(),
    netProfit:netProfit,grossProfit:grossProfit,accruedTradingProfit:grossProfit,tradingCashMargin:+operatingCash.toFixed(2),
    netOwner:+(draw-contrib).toFixed(2),profitRetained:+(netProfit-draw+contrib).toFixed(2)};
}

const UK_TAX_RATES={
  2026:{pa:12570,paTaperStart:100000,c2weekly:3.65,c2spt:7105,c2mandatory:false,c4low:0.06,c4high:0.02,c4upper:50270,
    rUK:[[37700,0.20],[125140,0.40],[Infinity,0.45]],
    scotland:[[3967,0.19],[16956,0.20],[31092,0.21],[62430,0.42],[125140,0.45],[Infinity,0.48]]},
  2025:{pa:12570,paTaperStart:100000,c2weekly:3.50,c2spt:6845,c2mandatory:false,c4low:0.06,c4high:0.02,c4upper:50270,
    rUK:[[37700,0.20],[125140,0.40],[Infinity,0.45]],
    scotland:[[2827,0.19],[14921,0.20],[31092,0.21],[62430,0.42],[125140,0.45],[Infinity,0.48]]},
  2024:{pa:12570,paTaperStart:100000,c2weekly:3.45,c2spt:6725,c2mandatory:false,c4low:0.06,c4high:0.02,c4upper:50270,
    rUK:[[37700,0.20],[125140,0.40],[Infinity,0.45]],
    scotland:[[2306,0.19],[13991,0.20],[31092,0.21],[62430,0.42],[125140,0.45],[Infinity,0.48]]},
  2023:{pa:12570,paTaperStart:100000,c2weekly:3.45,c2spt:6725,c2chargeAt:12570,c2mandatory:true,c4low:0.09,c4high:0.02,c4upper:50270,
    rUK:[[37700,0.20],[125140,0.40],[Infinity,0.45]],
    scotland:[[2162,0.19],[13118,0.20],[31092,0.21],[125140,0.42],[Infinity,0.47]]}
};

function _taxRateConfig(year){return UK_TAX_RATES[year]||UK_TAX_RATES[2025];}

function _taxRegion(){
  let v=DB._taxRegion;
  if(!v){try{v=localStorage.getItem(_ownedPreferenceKey('retrade_tax_region'));}catch(e){}}
  return v==='scotland'?'scotland':'rUK';
}

function _personalAllowanceForIncome(gross,rate){
  const g=Math.max(0,+gross||0), base=rate.pa||12570, start=rate.paTaperStart||100000;
  return Math.max(0,base-Math.max(0,g-start)/2);
}

function _incomeTaxForGross(gross,year,region){
  const rate=_taxRateConfig(year), g=Math.max(0,+gross||0);
  const pa=_personalAllowanceForIncome(g,rate);
  let taxable=Math.max(0,g-pa), prev=0, tax=0;
  const bands=rate[region==='scotland'?'scotland':'rUK']||rate.rUK;
  for(const band of bands){
    const top=band[0], pct=band[1];
    const amount=Math.max(0,Math.min(taxable,top)-prev);
    tax+=amount*pct;
    if(taxable<=top)break;
    prev=top;
  }
  return +tax.toFixed(2);
}

function _selfEmploymentIncomeTax(seProfit,otherIncome,year,region){
  const se=Math.max(0,+seProfit||0), other=Math.max(0,+otherIncome||0);
  return +Math.max(0,_incomeTaxForGross(other+se,year,region)-_incomeTaxForGross(other,year,region)).toFixed(2);
}

function _taxOtherIncome(){
  let v=DB._taxOtherIncome;
  if(v==null){try{v=+localStorage.getItem(_ownedPreferenceKey('retrade_tax_other_income'))||0;}catch(e){}}
  return Math.max(0,Number(v)||0);
}

function _periodDateRange(period){
  const today=new Date();
  const todayStr=today.toISOString().split('T')[0];
  const daysAgo=function(n){const d=new Date(today);d.setDate(d.getDate()-n);return d.toISOString().split('T')[0];}
  if(period==='7d')  return{from:daysAgo(6),  to:todayStr};
  if(period==='14d') return{from:daysAgo(13), to:todayStr};
  if(period==='30d') return{from:daysAgo(29), to:todayStr};
  if(period==='60d') return{from:daysAgo(59), to:todayStr};
  if(period==='90d') return{from:daysAgo(89), to:todayStr};
  if(period==='current_fy'||!period){
    const fy=_currentFYStart();
    return{from:fy+'-04-06',to:(fy+1)+'-04-05'}; // UK tax year 6 Apr–5 Apr (matches Tax Return / _buildPnLSummary)
  }
  if(period==='prev_fy'){
    const fy=_currentFYStart()-1;
    return{from:fy+'-04-06',to:(fy+1)+'-04-05'}; // UK tax year 6 Apr–5 Apr
  }
  return{from:null,to:null}; // all time
}

function _originalSale1Date(i){
  if(!i)return null;
  if(i.dateSold)return i.dateSold;
  const full=(i.returnHistory||[]).find(function(r){
    return (r.type==='full_seller'||r.type==='full_ebay')&&(Number(r.saleNo)||1)===1;
  });
  return (full&&full._dateSoldAtReturn)
    ||(full&&full.loggedAt?String(full.loggedAt).slice(0,10):null)
    ||null;
}

// Non-cash credit recognition uses the later of its agreement date and the
// linked item's first realised activity. Aggregate P&L adds those recognised
// allocations once; cash continues to use actual net payments.
function _accountNonCashProfitCredits(from,to){
  const source=typeof window!=='undefined'&&typeof window.__rtPartnerAdjustmentsProfitEvents==='function'?window.__rtPartnerAdjustmentsProfitEvents():[];
  const seen=new Set(),events=[];let total=0;
  (source||[]).forEach(function(ev){
    if(!ev||!ev.id||seen.has(String(ev.id))||!ev.date||(from&&ev.date<from)||(to&&ev.date>to))return;
    const amount=Math.max(0,Number(ev.amount)||0);if(!amount)return;
    seen.add(String(ev.id));total+=amount;events.push(Object.assign({},ev,{amount:+amount.toFixed(2)}));
  });
  return {amount:+total.toFixed(2),events:events};
}

function calcYearlyStats(period){
  const range=_periodDateRange(period||SUMMARY_PERIOD);
  const inRange=function(ds){if(!ds)return false;if(!range.from)return true;return ds>=range.from&&ds<=range.to;};
  const events=getSaleEventsInRange(range.from,range.to);
  const sales=events.filter(function(e){return !e.isReturnAdjustment;});
  const returns=events.filter(function(e){return e.isReturnAdjustment;});
  let totalRev=0,realisedProfit=0;
  sales.forEach(function(ev){const b=_saleBreakdown(ev);totalRev+=(Number(b.salePrice)||0)+(Number(b.postage)||0);realisedProfit+=Number(ev.profit)||0;});
  returns.forEach(function(ev){totalRev+=Number(ev.salePrice)||0;realisedProfit+=Number(ev.profit)||0;});
  const accountCredits=_accountNonCashProfitCredits(range.from,range.to);
  totalRev=+totalRev.toFixed(2);realisedProfit=+(realisedProfit+accountCredits.amount).toFixed(2);

  const soldCount=sales.length;
  const saleTransactions=sales.map(function(ev){return Number(ev.salePrice)||0;});
  const roiVals=sales.map(function(ev){return ev.roi;}).filter(function(v){return v!==null&&v!==undefined&&Number.isFinite(Number(v));}).map(Number);
  const marginVals=sales.map(function(ev){return ev.margin;}).filter(function(v){return v!==null&&v!==undefined&&Number.isFinite(Number(v));}).map(Number);
  const dayVals=sales.map(function(ev){return ev.daysToSell;}).filter(function(v){return v!==null&&v!==undefined&&Number.isFinite(Number(v));}).map(Number);
  const avgROI=roiVals.length?roiVals.reduce(function(a,b){return a+b;},0)/roiVals.length:0;
  const avgMargin=marginVals.length?marginVals.reduce(function(a,b){return a+b;},0)/marginVals.length:0;
  const avgSale=saleTransactions.length?saleTransactions.reduce(function(a,b){return a+b;},0)/saleTransactions.length:0;
  const saleProfitOnly=sales.reduce(function(sum,ev){return sum+(Number(ev.profit)||0);},0);
  const avgProfit=sales.length?saleProfitOnly/sales.length:0;
  const avgDays=dayVals.length?Math.round(dayVals.reduce(function(a,b){return a+b;},0)/dayVals.length):0;
  const avgCostPrice=sales.length?sales.reduce(function(sum,ev){return sum+(Number(ev.item&&ev.item.costPrice)||0);},0)/sales.length:0;

  // Refund-rate cohort: among sale transactions made IN this period, how many
  // were eventually affected by a refund? Refund cash itself remains dated to
  // the actual return event for revenue/profit and cashflow.
  let fullRefundCount=0,partialOnlyCount=0;
  sales.forEach(function(ev){
    const n=Math.max(1,Number(ev.sale)||1),rh=(ev.item&&ev.item.returnHistory)||[];
    const cycle=rh.filter(function(r){return Math.max(1,Number(r.saleNo)||1)===n;});
    if(cycle.some(function(r){return r.type==='full_seller'||r.type==='full_ebay';}))fullRefundCount++;
    else if(cycle.some(function(r){return r.type==='partial_seller'||r.type==='partial_ebay';}))partialOnlyCount++;
  });
  const refundedItemCount=fullRefundCount+partialOnlyCount,refundedSalesItemCount=refundedItemCount;
  const refundDenom=soldCount;
  const refundItemRate=refundDenom?refundedItemCount/refundDenom*100:0;
  const returnCount=returns.filter(function(ev){const r=ev.returnEntry||{};return r.type==='full_seller'||r.type==='full_ebay';}).length;
  const returnRate=refundDenom?fullRefundCount/refundDenom*100:0;
  const partialRefundCount=partialOnlyCount;
  const partialRefundRate=refundDenom?partialOnlyCount/refundDenom*100:0;
  const totalAffected=refundedItemCount;
  const refundMoneyTotal=returns.reduce(function(sum,ev){return sum+Math.max(0,-(Number(ev.salePrice)||0));},0);
  const refundMoneyDenom=sales.reduce(function(sum,ev){const b=_saleBreakdown(ev);return sum+(Number(b.salePrice)||0)+(Number(b.postage)||0);},0);
  const refundMoneyRate=refundMoneyDenom?refundMoneyTotal/refundMoneyDenom*100:0;

  // Physical stock snapshot is independent of the selected sales period. KPIs
  // need to know what is on hand NOW, while stale/listed-in-period metrics are
  // date-scoped below.
  let listedCount=0,totalItems=0,stockValue=0,unrealisedProfit=0;
  const stale=[],today=new Date().toISOString().split('T')[0];
  allDBKeys().forEach(function(k){(DB[k]||[]).forEach(function(i){
    if(_isPersonalSale(i)||(i.item||'').trim().toUpperCase()==='MONTH END')return;totalItems++;
    const onHand=!i.scrappedAt&&(i.isReturned||(!i.dateSold&&!i.resaleSalePrice));
    if(!onHand)return;
    if(!i.isReturned){listedCount++;stockValue+=Number(i.estSalePrice!=null?i.estSalePrice:i.salePrice)||0;unrealisedProfit+=Number(calcEstProfit(i))||0;}
    const listedAt=i._lastRelistAt||i.dateListed||i.dateSourced;
    if(!i.isReturned&&listedAt&&daysBetween(listedAt,today)>=90&&(!range.from||inRange(listedAt)))stale.push(i);
  });});

  // Sell-through and velocity are listing-cycle metrics. Each Sale-N carries its
  // own listedDate snapshot, so repeat returns do not collapse into one item.
  let stItems=0,stSold=0;const eligible14=[];
  sales.forEach(function(ev){
    const cyc=ev.snapshot||_saleCycleSnapshot(ev.item,ev.sale);const listed=cyc&&cyc.listedDate;
    if((listed&&inRange(listed))||inRange(ev.saleDate)){stItems++;stSold++;}
    if(ev.daysToSell!==null&&ev.daysToSell!==undefined)eligible14.push({sold14:Number(ev.daysToSell)<=14});
  });
  allDBKeys().forEach(function(k){(DB[k]||[]).forEach(function(i){
    if(_isPersonalSale(i)||(i.item||'').trim().toUpperCase()==='MONTH END'||i.scrappedAt||i.isReturned||i.dateSold||i.resaleSalePrice)return;
    const listed=i._lastRelistAt||i.dateListed;if(!listed||!inRange(listed))return;
    stItems++;
    const d=daysBetween(listed,today);if(d>=14)eligible14.push({sold14:false});
  });});
  const sellThrough=stItems?stSold/stItems*100:0;
  const sold14Count=eligible14.filter(function(x){return x.sold14;}).length;
  const sellThrough14=eligible14.length?sold14Count/eligible14.length*100:0;

  // Category analytics consume the same transaction cycles as the headline.
  const catMap={};
  const catEnsure=function(cat){return catMap[cat]||(catMap[cat]={sold:0,total:0,daysSum:0,stale:0,fast:0,avgS:0,slow:0,profitSum:0,revSum:0});};
  sales.forEach(function(ev){const cat=(ev.item&&ev.item.category)||'Uncategorised',v=catEnsure(cat),b=_saleBreakdown(ev);v.total++;v.sold++;if(ev.daysToSell!==null&&ev.daysToSell!==undefined){const d=Number(ev.daysToSell)||0;v.daysSum+=d;if(d<=14)v.fast++;else if(d<=30)v.avgS++;else v.slow++;}v.profitSum+=Number(ev.profit)||0;v.revSum+=(Number(b.salePrice)||0)+(Number(b.postage)||0);});
  allDBKeys().forEach(function(k){(DB[k]||[]).forEach(function(i){if(_isPersonalSale(i)||(i.item||'').trim().toUpperCase()==='MONTH END'||i.scrappedAt||i.isReturned||i.dateSold||i.resaleSalePrice)return;const listed=i._lastRelistAt||i.dateListed;if(!listed||!inRange(listed))return;const v=catEnsure(i.category||'Uncategorised');v.total++;if(daysBetween(listed,today)>=90)v.stale++;});});
  const byCat=Object.keys(catMap).map(function(cat){const v=catMap[cat];return{cat:cat,sold:v.sold,total:v.total,pct:v.total?Math.round(v.sold/v.total*100):0,avgDays:v.sold?Math.round(v.daysSum/v.sold):null,avgProfit:v.sold?+(v.profitSum/v.sold).toFixed(2):null,totalProfit:+v.profitSum.toFixed(2),totalRev:+v.revSum.toFixed(2),fast:v.fast,avgS:v.avgS,slow:v.slow,stale:v.stale};}).sort(function(a,b){if(b.total!==a.total)return b.total-a.total;return(a.avgDays===null?999:a.avgDays)-(b.avgDays===null?999:b.avgDays);});
  const totalStaleCount=byCat.reduce(function(sum,c){return sum+(c.stale||0);},0);

  const _allTrips=DB.trips||[],_tieredTrips=calcTieredTrips(_allTrips);let tripsCostInPeriod=0,expensesCostInPeriod=0;
  _allTrips.forEach(function(t,idx){if(inRange(t.date))tripsCostInPeriod+=(_tieredTrips[idx]?_tieredTrips[idx].expensesCost:0);});
  (DB.expenses||[]).forEach(function(e){if(inRange(e.date))expensesCostInPeriod+=(Number(e.amount)||0);});
  let overheadsInPeriod=+(tripsCostInPeriod+expensesCostInPeriod).toFixed(2);
  const grossProfit=+realisedProfit.toFixed(2),grossMargin=totalRev>0?+((grossProfit/totalRev)*100).toFixed(1):0;
  // Use the report owner for the same period: write-offs and motor-method exclusions
  // must agree between the dashboard and the management profit report.
  const pnl=_buildPnLSummary(range.from,range.to,'');
  overheadsInPeriod=+(pnl.selling.manual+pnl.overheads.total).toFixed(2);
  const netProfit=pnl.netProfit,netMargin=totalRev?+((netProfit/totalRev)*100).toFixed(1):0;
  return{totalRev:totalRev,realisedProfit:grossProfit,accountCreditProfit:accountCredits.amount,accountCreditEvents:accountCredits.events,unrealisedProfit:+unrealisedProfit.toFixed(2),stockValue:+stockValue.toFixed(2),soldCount:soldCount,listedCount:listedCount,totalItems:totalItems,
    fullRefundCount:fullRefundCount,partialOnlyCount:partialOnlyCount,refundedItemCount:refundedItemCount,refundedSalesItemCount:refundedSalesItemCount,refundItemRate:refundItemRate,refundDenom:refundDenom,
    returnCount:returnCount,returnRate:returnRate,partialRefundCount:partialRefundCount,partialRefundRate:partialRefundRate,totalAffected:totalAffected,
    refundMoneyRate:refundMoneyRate,refundMoneyTotal:+refundMoneyTotal.toFixed(2),refundMoneyDenom:+refundMoneyDenom.toFixed(2),avgROI:avgROI,avgMargin:avgMargin,avgSale:avgSale,avgProfit:avgProfit,avgCostPrice:avgCostPrice,
    sellThrough:sellThrough,sellThrough14:sellThrough14,sold14Count:sold14Count,eligible14Count:eligible14.length,avgDays:avgDays,stale:stale,byCat:byCat,totalStaleCount:totalStaleCount,
    grossProfit:grossProfit,grossMargin:grossMargin,netProfit:netProfit,netMargin:netMargin,tripsCostInPeriod:+tripsCostInPeriod.toFixed(2),expensesCostInPeriod:+expensesCostInPeriod.toFixed(2),overheadsInPeriod:overheadsInPeriod};
}

function calcSummaryStats(){ return calcYearlyStats(SUMMARY_PERIOD); }

function getSummaryDateRange(){ return _periodDateRange(SUMMARY_PERIOD); }

function _prevPeriodKey(period){
  // Rolling windows: compare to the window of equal length immediately before.
  // FY: compare to previous FY. All-time: no comparison.
  const map={ '7d':'_prev7d', '14d':'_prev14d', '30d':'_prev30d', '60d':'_prev60d', '90d':'_prev90d',
              'current_fy':'prev_fy', 'prev_fy':null, 'all':null };
  return map[period||'current_fy'];
}

function _prevPeriodRange(period){
  // For the synthetic "_prevNNd" keys, build the preceding equal-length window.
  const m=/^_prev(\d+)d$/.exec(period||'');
  if(m){
    const n=parseInt(m[1],10);
    const today=new Date();
    const daysAgo=function(x){const d=new Date(today);d.setDate(d.getDate()-x);return d.toISOString().split('T')[0];};
    return { from:daysAgo(n*2-1), to:daysAgo(n) };  // the window before the current one
  }
  return _periodDateRange(period);
}

function _statsForRange(range){
  const evs=getSaleEventsInRange(range&&range.from,range&&range.to),sales=evs.filter(function(e){return !e.isReturnAdjustment;}),rets=evs.filter(function(e){return e.isReturnAdjustment;});
  let totalRev=0,realised=0;evs.forEach(function(e){if(e.isReturnAdjustment)totalRev+=Number(e.salePrice)||0;else{const b=_saleBreakdown(e);totalRev+=(Number(b.salePrice)||0)+(Number(b.postage)||0);}realised+=Number(e.profit)||0;});
  realised+=_accountNonCashProfitCredits(range&&range.from,range&&range.to).amount;
  let fullRef=0,partialOnly=0;sales.forEach(function(ev){const n=Math.max(1,Number(ev.sale)||1),rh=(ev.item&&ev.item.returnHistory)||[],cy=rh.filter(function(r){return Math.max(1,Number(r.saleNo)||1)===n;});if(cy.some(function(r){return r.type==='full_seller'||r.type==='full_ebay';}))fullRef++;else if(cy.some(function(r){return r.type==='partial_seller'||r.type==='partial_ebay';}))partialOnly++;});
  const pnl=_buildPnLSummary(range&&range.from,range&&range.to,'');
  const refundItemRate=sales.length?((fullRef+partialOnly)/sales.length*100):0,netMargin=totalRev?(pnl.netProfit/totalRev*100):0,avgProfit=sales.length?(sales.reduce(function(sum,e){return sum+(Number(e.profit)||0);},0)/sales.length):0;
  return{totalRev:+totalRev.toFixed(2),grossProfit:+realised.toFixed(2),grossMargin:totalRev?(realised/totalRev*100):0,netProfit:pnl.netProfit,netMargin:netMargin,soldCount:sales.length,refundItemRate:refundItemRate,avgProfit:avgProfit};
}

function _grossSummaryForRange(range){
  const sales=getSaleEventsInRange(range&&range.from,range&&range.to).filter(function(e){return !e.isReturnAdjustment;});
  let revenue=0,profit=0;
  sales.forEach(function(ev){
    const b=_saleBreakdown(ev);
    revenue+=(Number(b.salePrice)||0)+(Number(b.postage)||0);
    profit+=Number(b.netProfit)||0;
  });
  revenue=+revenue.toFixed(2);profit=+profit.toFixed(2);
  return {revenue:revenue,profit:profit,margin:revenue?+((profit/revenue)*100).toFixed(1):0,soldCount:sales.length};
}
function calcSummaryGrossStats(){return _grossSummaryForRange(_periodDateRange(SUMMARY_PERIOD));}
function calcSummaryGrossDeltas(currentStats){
  const prevKey=_prevPeriodKey(SUMMARY_PERIOD);if(!prevKey)return null;
  const cur=currentStats||calcSummaryGrossStats(),prev=_grossSummaryForRange(_prevPeriodRange(prevKey));
  const pct=function(c,p){if(p===null||p===undefined||Math.abs(p)<0.005)return null;return ((c-p)/Math.abs(p))*100;};
  return {revenue:pct(cur.revenue,prev.revenue),profit:pct(cur.profit,prev.profit),margin:cur.margin-prev.margin};
}

function calcSummaryDeltas(currentStats){
  const prevKey=_prevPeriodKey(SUMMARY_PERIOD);
  if(!prevKey)return null;  // all-time / prev_fy → no baseline
  const cur=currentStats||calcSummaryStats();
  const prev=_statsForRange(_prevPeriodRange(prevKey));
  // % change helper. Returns null when prior baseline is ~0 (a % is meaningless
  // / would read as +∞). For refund rate, lower is better → invert "good".
  const pct=function(c,p){
    if(p===null||p===undefined||Math.abs(p)<0.005)return null;
    return ((c-p)/Math.abs(p))*100;
  };
  const periodLabel=(SUMMARY_PERIOD==='current_fy')?'vs last FY'
    :(/^\d+d$/.test(SUMMARY_PERIOD)?('vs prev '+SUMMARY_PERIOD.replace('d',' days')):'vs prev period');
  return {
    label: periodLabel,
    totalRev:    pct(cur.totalRev,    prev.totalRev),
    grossProfit: pct(cur.grossProfit, prev.grossProfit),
    grossMargin: (prev.grossMargin!==undefined? (cur.grossMargin-prev.grossMargin):null), // pp change
    netProfit:   pct(cur.netProfit,   prev.netProfit),
    netMargin:   (prev.netMargin!==undefined? (cur.netMargin-prev.netMargin):null), // pp change
    soldCount:   pct(cur.soldCount,   prev.soldCount),
    refundItemRate: (cur.refundItemRate-prev.refundItemRate), // pp change; lower better
    avgProfit:   pct(cur.avgProfit,   prev.avgProfit)
  };
}

function allItems(){ const r=[]; allDBKeys().forEach(function(k){ if(k==='trips'||k==='expenses'||k==='_userOwned'||k==='_taxYear')return; (DB[k]||[]).forEach(function(i){ r.push(i); }); }); return r; }

function _monthKeyFromDate(ds){
  if(!ds)return null;
  // Tolerate both 'YYYY-MM-DD' (ISO) and dates with time. Avoid Date() parse drift.
  const parts=String(ds).slice(0,10).split('-');
  if(parts.length<3)return null;
  const yr=parseInt(parts[0],10);
  const mo=parseInt(parts[1],10);
  if(!yr||!mo||mo<1||mo>12)return null;
  return MONTHS[mo-1]+'-'+String(yr).slice(-2);
}

function _returnEventDate(r){
  return r&&r.loggedAt?String(r.loggedAt).slice(0,10):null;
}

function _currentResaleCycleNo(i){
  const relisted=((i&&i.returnHistory)||[]).filter(function(r){
    return (r.type==='full_seller'||r.type==='full_ebay')&&r._relistedAt;
  });
  let max=1;
  relisted.forEach(function(r){max=Math.max(max,Number(r.saleNo)||1);});
  return Math.max(2,max+1);
}
function _archivedResaleFullReturns(i){
  return ((i&&i.returnHistory)||[]).filter(function(r){
    return (r.type==='full_seller'||r.type==='full_ebay')&&(Number(r.saleNo)||1)>=2&&!!r._relistedAt;
  });
}
function _failedCycleLoss(i,r){
  const saleNo=Math.max(1,Number(r&&r.saleNo)||1);
  const isResale=saleNo>=2;
  const price=Math.max(0,Number(r&&r._salePriceAtReturn)||Number(r&&r._salePriceAtRelist)||0);
  const post=Math.max(0,Number(r&&r._postageAtReturn)!=null?Number(r._postageAtReturn):Number(r&&r._postageAtRelist)||0);
  const platformId=(r&&r._platformAtReturn)||(isResale?(i.resalePlatform||_itemPlatform(i)):_s1Platform(i));
  const promoPct=Math.max(0,Number(r&&r._promoPercentAtReturn)!=null?Number(r._promoPercentAtReturn):Number(r&&r._promoPercentAtRelist)||0);
  // Freeze fulfilment against the completed sale. Newer return rows carry
  // *_AtReturn; legacy rows may only have the pre-relist snapshot, and very
  // old Sale 1 rows fall back to the item's original fulfilment values.
  const _maxFullSale=((i&&i.returnHistory)||[]).reduce(function(mx,x){return (x&&(x.type==='full_seller'||x.type==='full_ebay'))?Math.max(mx,Math.max(1,Number(x.saleNo)||1)):mx;},0);
  const _liveReturnedResale=(saleNo>=2&&i&&i.isReturned&&i.resaleSalePrice&&saleNo===_maxFullSale);
  const ship=Math.max(0,Number(r&&r._shippingCostAtReturn!=null?r._shippingCostAtReturn:(r&&r._shippingCostAtRelist!=null?r._shippingCostAtRelist:(_liveReturnedResale?(i.resaleShippingCost!=null?i.resaleShippingCost:i.shippingCost):(saleNo===1?i.shippingCost:0))))||0);
  const pkg=Math.max(0,Number(r&&r._packagingCostAtReturn!=null?r._packagingCostAtReturn:(r&&r._packagingCostAtRelist!=null?r._packagingCostAtRelist:(_liveReturnedResale?(i.resalePackagingCost!=null?i.resalePackagingCost:i.packagingCost):(saleNo===1?i.packagingCost:0))))||0);
  const fee=_netPlatformFeeAfterRefunds(i,saleNo,platformId,price,post);
  const promo=_netPromoFeeAfterRefunds(i,saleNo,platformId,price,post,promoPct);
  const outbound=_sellerPaysOutbound(platformId)?ship+pkg:0;
  const retPost=Math.max(0,Number(r&&r.returnPostage)||0);
  return +(fee+promo+outbound+retPost).toFixed(2);
}

function _refundCreditsForEntry(i,r){
  const saleNo=Math.max(1,Number(r&&r.saleNo)||1);
  const is2=saleNo>=2;
  const price=Math.max(0,Number((r&&r._salePriceAtReturn)||(is2?i.resaleSalePrice:i.salePrice))||0);
  const post=Math.max(0,Number((r&&r._postageAtReturn)!=null?r._postageAtReturn:(is2?(i.resalePostage!=null?i.resalePostage:i.postage):i.postage))||0);
  const platformId=(r&&r._platformAtReturn)||(is2?(i.resalePlatform||_itemPlatform(i)):_s1Platform(i));
  const promoPct=Math.max(0,Number((r&&r._promoPercentAtReturn)!=null?r._promoPercentAtReturn:(is2?i.resalePromoPercent:i.promoPercent))||0);
  const amount=Math.max(0,Number(r&&r.refundAmount)||0);
  const full=!!(r&&(r.type==='full_seller'||r.type==='full_ebay'));
  const sellerHandled=!!(r&&(r.type==='full_seller'||r.type==='partial_seller'));
  const orderTotal=Math.max(0.01,price+post);
  const ratio=full?1:Math.max(0,Math.min(1,amount/orderTotal));
  let platformCredit=0,promoCredit=0;

  if(platformId==='ebay'){
    // Private-eBay Buyer Protection is paid by the buyer. When a buyer-facing
    // refund is logged, reverse the corresponding BPF portion on that SAME
    // refund event so it never becomes a phantom seller cash outflow.
    const itemRatio=full?1:Math.max(0,Math.min(1,amount/Math.max(0.01,price)));
    platformCredit=calcEbayBPF(price)*itemRatio;
    if(sellerHandled)promoCredit=_calcPromoFee(platformId,price,post,promoPct)*ratio;
  }else if(platformId==='ebay_biz'){
    if(sellerHandled){
      const c=_ebaySaleFeeComponents(i,price,post,saleNo);
      platformCredit=c.eligibleRefundableGross*ratio;
      promoCredit=_calcPromoFee(platformId,price,post,promoPct)*ratio;
    }
  }else if(platformId==='depop'){
    // Depop refunds are modelled proportionally in RETRADE. Keep the credit on
    // the refund date rather than rewriting the original sale event.
    platformCredit=calcPlatformBPF(i,price,post,platformId)*ratio;
    promoCredit=_calcPromoFee(platformId,price,post,promoPct)*ratio;
  }
  const verified=_verifiedRefundCredits(i,r,price,post,platformId,promoPct);
  if(verified){if(verified.platformCredit!=null)platformCredit=verified.platformCredit;if(verified.promoCredit!=null)promoCredit=verified.promoCredit;}
  return {
    saleNo:saleNo,platformId:platformId,price:price,postage:post,
    platformCredit:+Math.max(0,platformCredit).toFixed(2),
    promoCredit:+Math.max(0,promoCredit).toFixed(2)
  };
}

function _returnEventImpact(i,r){
  const refund=Number(r&&r.refundAmount)||0;
  const postage=Number(r&&r.returnPostage)||0;
  const credits=_refundCreditsForEntry(i,r||{});
  const feeCredit=credits.platformCredit+credits.promoCredit;
  const profitImpact=-(refund+postage)+feeCredit;
  return {
    refund:+refund.toFixed(2),postage:+postage.toFixed(2),
    platformCredit:credits.platformCredit,promoCredit:credits.promoCredit,
    feeCredit:+feeCredit.toFixed(2),profit:+profitImpact.toFixed(2)
  };
}

function _fullReturnEntryForSale(i,saleNo){
  const target=Math.max(1,Number(saleNo)||1);
  return ((i&&i.returnHistory)||[]).slice().reverse().find(function(r){
    return (r.type==='full_seller'||r.type==='full_ebay')&&(Math.max(1,Number(r.saleNo)||1)===target);
  })||null;
}
function _priorRelistEntryForSale(i,saleNo){
  const n=Math.max(1,Number(saleNo)||1);if(n<=1)return null;
  return _fullReturnEntryForSale(i,n-1);
}
function _saleCycleSnapshot(i,saleNo){
  const n=Math.max(1,Number(saleNo)||1);
  if(!i)return null;
  if(n===1){
    const fr=_fullReturnEntryForSale(i,1);
    const recordedDate=i.dateSold||(fr&&fr._dateSoldAtReturn)||null;
    // Older full returns can have lost their original sale date. Preserve the
    // known receipt using the return date as an explicit estimate; never write
    // that estimate back as an exact historical sale date.
    const inferredDate=fr&&fr.loggedAt?String(fr.loggedAt).slice(0,10):null;
    const date=recordedDate||(/^\d{4}-\d{2}-\d{2}$/.test(inferredDate||'')?inferredDate:null);
    if(!date)return null;
    const price=Math.max(0,Number(fr&&fr._salePriceAtReturn!=null?fr._salePriceAtReturn:(fr&&fr._salePriceAtRelist!=null?fr._salePriceAtRelist:i.salePrice))||0);
    const postage=Math.max(0,Number(fr&&fr._postageAtReturn!=null?fr._postageAtReturn:(fr&&fr._postageAtRelist!=null?fr._postageAtRelist:i.postage))||0);
    const platformId=(fr&&fr._platformAtReturn)||i.salePlatform||_s1Platform(i);
    const promoPercent=Math.max(0,Number(fr&&fr._promoPercentAtReturn!=null?fr._promoPercentAtReturn:(fr&&fr._promoPercentAtRelist!=null?fr._promoPercentAtRelist:i.promoPercent))||0);
    const shipping=Math.max(0,Number(fr&&fr._shippingCostAtReturn!=null?fr._shippingCostAtReturn:(fr&&fr._shippingCostAtRelist!=null?fr._shippingCostAtRelist:i.shippingCost))||0);
    const packaging=Math.max(0,Number(fr&&fr._packagingCostAtReturn!=null?fr._packagingCostAtReturn:(fr&&fr._packagingCostAtRelist!=null?fr._packagingCostAtRelist:i.packagingCost))||0);
    return {saleNo:1,date:date,dateEstimated:!recordedDate,dateSource:recordedDate?'recorded':'return_logged_at',price:price,postage:postage,platformId:platformId,promoPercent:promoPercent,
      shipping:shipping,packaging:packaging,listingFee:Math.max(0,Number(i.listingFee)||0),listedDate:i.dateListed||null,
      bundleId:(fr&&fr._bundleIdAtReturn)||i.bundleId||null,bundleRef:(fr&&fr._bundleRefAtReturn)||i.bundleRef||'',bundleTotal:Number(fr&&fr._bundleTotalAtReturn!=null?fr._bundleTotalAtReturn:i.bundleTotal)||0,
      fullReturnEntry:fr,isReturned:!!fr};
  }
  const archived=_fullReturnEntryForSale(i,n);
  const liveNo=(i.resaleSalePrice&&i.resaleDateSold)?_currentResaleCycleNo(i):null;
  const live=liveNo===n;
  if(!archived&&!live)return null;
  const prior=_priorRelistEntryForSale(i,n);
  const date=archived?(archived._dateSoldAtReturn||null):(i.resaleDateSold||null);
  if(!date)return null;
  const platformId=(archived&&archived._platformAtReturn)||(live?(i.resalePlatform||_itemPlatform(i)):null)||(prior&&prior._platformAtRelist)||_itemPlatform(i);
  const price=Math.max(0,Number(archived&&archived._salePriceAtReturn!=null?archived._salePriceAtReturn:(archived&&archived._salePriceAtRelist!=null?archived._salePriceAtRelist:i.resaleSalePrice))||0);
  const postage=Math.max(0,Number(archived&&archived._postageAtReturn!=null?archived._postageAtReturn:(archived&&archived._postageAtRelist!=null?archived._postageAtRelist:(i.resalePostage!=null?i.resalePostage:i.postage)))||0);
  const shipping=Math.max(0,Number(archived&&archived._shippingCostAtReturn!=null?archived._shippingCostAtReturn:(archived&&archived._shippingCostAtRelist!=null?archived._shippingCostAtRelist:(i.resaleShippingCost!=null?i.resaleShippingCost:i.shippingCost)))||0);
  const packaging=Math.max(0,Number(archived&&archived._packagingCostAtReturn!=null?archived._packagingCostAtReturn:(archived&&archived._packagingCostAtRelist!=null?archived._packagingCostAtRelist:(i.resalePackagingCost!=null?i.resalePackagingCost:i.packagingCost)))||0);
  const promoPercent=Math.max(0,Number(archived&&archived._promoPercentAtReturn!=null?archived._promoPercentAtReturn:(archived&&archived._promoPercentAtRelist!=null?archived._promoPercentAtRelist:(i.resalePromoPercent!=null?i.resalePromoPercent:i.promoPercent)))||0);
  let listingFee=0;
  if(archived&&archived._listingFeeAtReturn!=null)listingFee=Math.max(0,Number(archived._listingFeeAtReturn)||0);
  else if(prior&&prior._listingFeeAtRelist!=null){
    listingFee=Math.max(0,Number(prior._listingFeeAtRelist)||0);
    listingFee+=(i.refreshHistory||[]).filter(function(e){return e&&e.type==='monthly_renewal'&&Math.max(1,Number(e._saleNo)||1)===n;}).reduce(function(sum,e){return sum+Math.max(0,Number(e._listingFee)||0);},0);
    listingFee=+listingFee.toFixed(2);
  }
  else if(live)listingFee=Math.max(0,Number(i.resaleListingFee)||0); // live Sale 2/3/4+ fallback
  return {saleNo:n,date:date,price:price,postage:postage,platformId:platformId,promoPercent:promoPercent,
    shipping:shipping,packaging:packaging,listingFee:listingFee,listedDate:(prior&&prior._relistedAt)||null,
    bundleId:(archived&&archived._bundleIdAtReturn)||(live?i.resaleBundleId:null)||null,bundleRef:(archived&&archived._bundleRefAtReturn)||(live?i.resaleBundleRef:'')||'',bundleTotal:Number(archived&&archived._bundleTotalAtReturn!=null?archived._bundleTotalAtReturn:(live?i.resaleBundleTotal:0))||0,
    fullReturnEntry:archived,isReturned:!!archived};
}
function _saleCycleNumbers(i){
  const nums=new Set();
  if(_saleCycleSnapshot(i,1))nums.add(1);
  ((i&&i.returnHistory)||[]).forEach(function(r){
    const n=Math.max(1,Number(r.saleNo)||1);
    if((r.type==='full_seller'||r.type==='full_ebay')&&r._dateSoldAtReturn)nums.add(n);
  });
  if(i&&i.resaleSalePrice&&i.resaleDateSold)nums.add(_currentResaleCycleNo(i));
  return Array.from(nums).sort(function(a,b){return a-b;});
}
function _saleCycleItemSnapshot(i,cycle){
  if(!cycle)return null;
  return Object.assign({},i,{
    salePrice:cycle.price,dateSold:cycle.date,postage:cycle.postage,shippingCost:cycle.shipping,
    packagingCost:cycle.packaging,promoPercent:cycle.promoPercent,listingFee:cycle.listingFee,
    defaultPlatform:cycle.platformId,soldOnPlatform:cycle.platformId,salePlatform:cycle.platformId,
    isReturned:false,state:'sold',returnHistory:[],resaleSalePrice:null,resaleDateSold:null,
    bundleId:cycle.bundleId,bundleRef:cycle.bundleRef,bundleTotal:cycle.bundleTotal,resaleBundleId:null,
    resalePlatform:null,resalePostage:null,resaleShippingCost:null,resalePackagingCost:null,resalePromoPercent:null,resaleListingFee:0
  });
}
function _sale1EventSnapshot(i){
  const c=_saleCycleSnapshot(i,1);return {item:c?_saleCycleItemSnapshot(i,c):Object.assign({},i),date:c&&c.date,price:c?c.price:0,cycle:c};
}
function _sale2EventSnapshot(i){
  const c=_saleCycleSnapshot(i,2);return {item:c?_saleCycleItemSnapshot(i,c):Object.assign({},i),date:c&&c.date,price:c?c.price:0,cycle:c};
}
function _saleEventForCycle(i,k,cycle){
  const snapItem=_saleCycleItemSnapshot(i,cycle);
  const ev={item:i,month:k,sale:String(cycle.saleNo),saleDate:cycle.date,dateEstimated:!!cycle.dateEstimated,dateSource:cycle.dateSource||'recorded',salePrice:cycle.price,snapshot:cycle,
    roi:snapItem?calcROI(snapItem):null,margin:snapItem?calcMargin(snapItem):null,
    daysToSell:(cycle.listedDate&&cycle.date)?daysBetween(cycle.listedDate,cycle.date):null,
    isReturned:false,isReturnAdjustment:false};
  try{ev.profit=_saleBreakdown(ev).netProfit;}catch(e){ev.profit=0;}
  return ev;
}
function _returnEventsForItem(i,k,predicate){
  const out=[];
  (i.returnHistory||[]).forEach(function(r,idx){
    const d=_returnEventDate(r);if(!d||!predicate(d))return;
    const impact=_returnEventImpact(i,r);
    const ev={item:i,month:k,sale:'R',saleDate:d,salePrice:-impact.refund,profit:0,roi:null,margin:null,daysToSell:null,isReturned:true,
      isReturnAdjustment:true,returnEntry:r,returnIndex:idx};
    try{ev.profit=_saleBreakdown(ev).netProfit;}catch(e){ev.profit=impact.profit;}
    out.push(ev);
  });
  return out;
}
function _saleEventMonthKeys(){
  const set=new Set();
  allDBKeys().forEach(function(k){(DB[k]||[]).forEach(function(i){
    if(_isPersonalSale(i)||(i.item||'').trim().toUpperCase()==='MONTH END')return;
    _saleCycleNumbers(i).forEach(function(n){const c=_saleCycleSnapshot(i,n);const mk=c&&c.date?_monthKeyFromDate(c.date):null;if(mk)set.add(mk);});
    (i.returnHistory||[]).forEach(function(r){const d=_returnEventDate(r);const mk=d?_monthKeyFromDate(d):null;if(mk)set.add(mk);});
  });});
  return set;
}
function getSaleEventsInMonth(m){
  const out=[];
  allDBKeys().forEach(function(k){(DB[k]||[]).forEach(function(i){
    if(_isPersonalSale(i)||(i.item||'').trim().toUpperCase()==='MONTH END')return;
    _saleCycleNumbers(i).forEach(function(n){const c=_saleCycleSnapshot(i,n);if(c&&_monthKeyFromDate(c.date)===m)out.push(_saleEventForCycle(i,k,c));});
    _returnEventsForItem(i,k,function(d){return _monthKeyFromDate(d)===m;}).forEach(function(ev){out.push(ev);});
  });});
  return out;
}
function getSaleEventsInRange(from,to){
  const out=[];const inR=function(d){return d&&(!from||d>=from)&&(!to||d<=to);};
  allDBKeys().forEach(function(k){(DB[k]||[]).forEach(function(i){
    if(_isPersonalSale(i)||(i.item||'').trim().toUpperCase()==='MONTH END')return;
    _saleCycleNumbers(i).forEach(function(n){const cyc=_saleCycleSnapshot(i,n);if(cyc&&inR(cyc.date))out.push(_saleEventForCycle(i,k,cyc));});
    _returnEventsForItem(i,k,inR).forEach(function(ev){out.push(ev);});
  });});
  return out;
}

function _tripExpensesInRange(from,to){
  const out=[];
  (DB.trips||[]).forEach(function(trip){
    (Array.isArray(trip.expenses)?trip.expenses:[]).forEach(function(expense){
      const date=expense.date||trip.date||null;
      if(date&&(!from||date>=from)&&(!to||date<=to))out.push({trip:trip,expense:expense,date:date});
    });
  });
  return out;
}
function _expensesInRange(from,to){
  const inR=function(d){return d && (!from||d>=from) && (!to||d<=to);};
  const trips=(DB.trips||[]).filter(function(t){return inR(t.date);});
  const exps=(DB.expenses||[]).filter(function(e){return inR(e.date);});
  const tripExpenses=_tripExpensesInRange(from,to);
  const rows=[]; let total=0;
  const allTrips=DB.trips||[],tiered=calcTieredTrips(allTrips);
  trips.forEach(function(t){
    const miles=Number(t.mileage)||0, row=tiered[allTrips.indexOf(t)];
    const mileageCost=row?row.mileageCost:0,rate=miles?mileageCost/miles:0;
    const rowTotal=+mileageCost.toFixed(2);
    total+=rowTotal;
    rows.push([t.date||'',(t.description||'Sourcing trip').replace(/,/g,' '),'Mileage','',miles,rate.toFixed(2),mileageCost.toFixed(2),rowTotal.toFixed(2)]);
  });
  tripExpenses.forEach(function(entry){
    const e=entry.expense,amt=Number(e.amount)||0;total+=amt;
    rows.push([entry.date,(e.description||'Trip expense').replace(/,/g,' '),e.category||'Other',amt.toFixed(2),'','','',amt.toFixed(2)]);
  });
  exps.forEach(function(e){
    const amt=Number(e.amount)||0; total+=amt;
    rows.push([e.date||'',(e.description||'Expense').replace(/,/g,' '),e.category||'',amt.toFixed(2),'','','',amt.toFixed(2)]);
  });
  return{trips:trips,tripExpenses:tripExpenses,expenses:exps,total:+total.toFixed(2),rows:rows};
}

function _unsoldStockCostInRange(from,to){
  const inR=function(d){return d && (!from||d>=from) && (!to||d<=to);};
  let cost=0, count=0;
  const items=[];
  allDBKeys().forEach(function(k){
    (DB[k]||[]).forEach(function(i){
      if(_isPersonalSale(i)||(i.item||'').trim().toUpperCase()==='MONTH END')return;
      // Fully returned stock is physically back in the business and its
      // acquisition/parts cost is tied up again. Only completed sales that are
      // NOT currently returned are excluded from the stock memo.
      if(i.scrappedAt)return;
      if(!i.isReturned&&(i.dateSold||i.resaleSalePrice))return;
      const st=i.isReturned?'returned':(i.state||'listed');
      if(st!=='sourced'&&st!=='listed'&&st!=='returned')return;
      const dSrc=i.dateSourced||i.dateListed||null;
      if(!inR(dSrc))return;
      const parts=calcPartsCost(i);
      const itemCost=(_alreadyOwned(i)?0:_itemAcquisitionCost(i))+parts;
      cost+=itemCost; count++;
      items.push({item:i,month:k,dateSourced:dSrc,cost:+itemCost.toFixed(2)});
    });
  });
  return{cost:+cost.toFixed(2),count:count,items:items};
}

function _saleBreakdown(ev,excludePartner){
  const i=ev.item;
  if(ev.isReturnAdjustment){
    const r=ev.returnEntry||{};
    const impact=_returnEventImpact(i,r);
    const cr=_refundCreditsForEntry(i,r);
    const isFull=(r.type==='full_seller'||r.type==='full_ebay');
    // A full return physically restores the inventory basis. This is an
    // accounting COGS credit, not a cash inflow; Cashflow handles only refund,
    // fee-credit and return-postage movements.
    const itemCost=isFull?-_itemAcquisitionCost(i):0;
    const parts=isFull?-calcPartsCost(i):0;
    const totalCosts=+(impact.refund+impact.postage-impact.platformCredit-impact.promoCredit+itemCost+parts).toFixed(2);
    return{saleNo:'Sale '+Math.max(1,Number(r.saleNo)||1)+' return',platform:(PLATFORMS[cr.platformId]&&PLATFORMS[cr.platformId].short)||cr.platformId,
      salePrice:-impact.refund,postage:0,bpf:-impact.platformCredit,promoPct:0,promoFee:-impact.promoCredit,
      shipping:0,packaging:0,itemCost:+itemCost.toFixed(2),parts:+parts.toFixed(2),listingFee:0,
      returnRefund:impact.refund,returnPostage:impact.postage,partialRefund:0,partnerSplit:0,
      totalCosts:totalCosts,netProfit:+(-totalCosts).toFixed(2)};
  }
  const saleNo=Math.max(1,Number(ev.sale)||1);
  const cyc=ev.snapshot||_saleCycleSnapshot(i,saleNo);
  if(!cyc)return{saleNo:'Sale '+saleNo,platform:'',salePrice:0,postage:0,bpf:0,promoPct:0,promoFee:0,shipping:0,packaging:0,itemCost:0,parts:0,listingFee:0,returnRefund:0,returnPostage:0,partialRefund:0,partnerSplit:0,totalCosts:0,netProfit:0};
  const salePrice=Math.max(0,Number(cyc.price)||0);
  const postageIncome=_sellerPostageIncome(cyc.platformId,cyc.postage);
  const shipping=Math.max(0,Number(cyc.shipping)||0);
  const packaging=Math.max(0,Number(cyc.packaging)||0);
  const promoPct=Math.max(0,Number(cyc.promoPercent)||0);
  const bpf=calcPlatformBPF(i,salePrice,cyc.postage||0,cyc.platformId,saleNo);
  const promoFee=_salePromoFee(i,saleNo,cyc.platformId,salePrice,cyc.postage||0,promoPct);
  const itemCost=Math.max(0,_itemAcquisitionCost(i)),parts=Number(calcPartsCost(i))||0;
  const listingFee=Math.max(0,Number(cyc.listingFee)||0);
  // Partner economic cost belongs to one sale cycle only. If the current sale
  // survives, attach it there. If the partner was already paid before a full
  // return, keep that sunk payout on the latest failed cycle instead of making
  // it disappear or charging it again on every resale.
  let partnerSplit=0,targetPartnerSale=null;
  try{
    const owed=excludePartner?null:_accountItemOwed(i);
    if(owed!=null&&Number(owed)>0){
      if(!i.isReturned){targetPartnerSale=(i.resaleSalePrice&&i.resaleDateSold)?_currentResaleCycleNo(i):1;}
      else if(i.accountSettled===true){const ns=_saleCycleNumbers(i);targetPartnerSale=ns.length?ns[ns.length-1]:1;}
      if(targetPartnerSale===saleNo)partnerSplit=Math.max(0,Number(owed)||0);
    }
  }catch(e){}
  const totalCosts=+(bpf+promoFee+shipping+packaging+itemCost+parts+listingFee+partnerSplit).toFixed(2);
  const revenueRecognised=+(salePrice+postageIncome).toFixed(2);
  const netProfit=+(revenueRecognised-totalCosts).toFixed(2);
  return{saleNo:'Sale '+saleNo,platform:(PLATFORMS[cyc.platformId]&&PLATFORMS[cyc.platformId].short)||cyc.platformId,
    salePrice:+salePrice.toFixed(2),postage:+postageIncome.toFixed(2),bpf:+bpf.toFixed(2),promoPct:+(promoPct*100).toFixed(1),promoFee:+promoFee.toFixed(2),
    shipping:+shipping.toFixed(2),packaging:+packaging.toFixed(2),itemCost:+itemCost.toFixed(2),parts:+parts.toFixed(2),listingFee:+listingFee.toFixed(2),
    returnRefund:0,returnPostage:0,partialRefund:0,partnerSplit:+partnerSplit.toFixed(2),totalCosts:totalCosts,netProfit:netProfit};
}

function _buildPnLSummary(from,to,label,options){
  const taxReporting=!!(options&&options.reporting==='hmrc');
  const events=getSaleEventsInRange(from,to);
  const soldCount=events.filter(function(e){return!e.isReturned;}).length;
  const retCount=events.filter(function(e){return e.isReturned;}).length;

  // ── Aggregate the per-sale component breakdown ──
  // Turnover = gross receipts = goods sold + postage recharged to buyers (the
  // full amount the buyer paid). Shipping paid out to couriers is then a
  // deductible selling cost. This is the correct HMRC "turnover" figure and
  // makes net profit reconcile exactly to the sum of per-sale net profits.
  let goodsRev=0, postageIn=0, cogs=0, feesSell=0, listingFeeSell=0, postPkgSell=0, returnsSell=0, partnerSell=0;
  events.forEach(function(ev){
    const b=_saleBreakdown(ev);
    if(!ev.isReturned){goodsRev+=b.salePrice; postageIn+=b.postage;}
    cogs+=b.itemCost+b.parts;                       // Box 17
    feesSell+=b.bpf+b.promoFee+b.listingFee;         // Box 26 (platform/payment)
    listingFeeSell+=b.listingFee;                    // display split only (subset of the Box-26 total)
    postPkgSell+=b.shipping+b.packaging;             // Box 23 (postage/packaging on sale)
    returnsSell+=b.returnRefund+b.returnPostage+b.partialRefund;
    partnerSell+=b.partnerSplit;
  });
  const accountCredits=_accountNonCashProfitCredits(from,to);
  partnerSell=+(partnerSell-accountCredits.amount).toFixed(2);
  const revenue=+(goodsRev+postageIn).toFixed(2);   // turnover (gross receipts)
  postageIn=+postageIn.toFixed(2); goodsRev=+goodsRev.toFixed(2); cogs=+cogs.toFixed(2);

  // ── Manual expenses + mileage, categorised by SA103 box and P&L bucket ──
  const exp=_expensesInRange(from,to);
  // Mileage (trips) is always Box 20 / overhead. Sum the tiered mileage cost.
  // Allocate from the full tax-year walk before slicing the requested period.
  const _allPnlTrips=DB.trips||[],_allPnlTiered=calcTieredTrips(_allPnlTrips);
  const _pnlTiered=exp.trips.map(function(t){return _allPnlTiered[_allPnlTrips.indexOf(t)];});
  const mileageCost=_pnlTiered.reduce(function(s,r){return s+(r.mileageCost||0);},0);
  const totalMiles=(exp.trips||[]).reduce(function(s,t){return s+(Number(t.mileage)||0);},0);
  // Trip-attached sub-expenses (parking, entry fees…) → their own category, default 'Other'.
  const byBox={};       // box → £ total (manual expenses + mileage only, not sale-level)
  const byCategory={};  // canonical label → {label,box,bucket,amount}
  let manualSelling=0, manualOverhead=0;
  const _addCat=function(cat,amt){
    amt=Number(amt)||0;
    const d=_resolveExpenseCat(cat);
    byBox[d.box]=+(((byBox[d.box]||0)+amt)).toFixed(2);
    if(!byCategory[d.label])byCategory[d.label]={label:d.label,box:d.box,bucket:d.bucket,amount:0};
    byCategory[d.label].amount=+((byCategory[d.label].amount+amt)).toFixed(2);
    if(d.bucket==='selling')manualSelling+=amt; else manualOverhead+=amt;
  };
  // Mileage → Box 20 (its own pseudo-category so it shows as a distinct line)
  if(taxReporting&&mileageCost>0){
    byBox[20]=+(((byBox[20]||0)+mileageCost)).toFixed(2);
    byCategory['Mileage allowance']={label:'Mileage allowance',box:20,bucket:'overhead',amount:+mileageCost.toFixed(2),isMileage:true,miles:totalMiles};
    manualOverhead+=mileageCost;
  }
  (exp.tripExpenses||[]).forEach(function(entry){_addCat(entry.expense.category,entry.expense.amount||0);});
  (exp.expenses||[]).forEach(function(e){_addCat(e.category,e.amount||0);});

  // Sale-level selling costs also belong to SA103 boxes — fold them into byBox
  // so the SA103 summary reconciles to real filings (fees→26, post/pkg→23).
  if(feesSell!==0)byBox[26]=+(((byBox[26]||0)+feesSell)).toFixed(2);
  if(postPkgSell>0)byBox[23]=+(((byBox[23]||0)+postPkgSell)).toFixed(2);
  // Returns/refunds → Box 30 (other allowable). Partner/consignment splits are a
  // direct cost of the goods sold → fold into Box 17. This makes the SA103 box
  // total reconcile exactly to (turnover − net profit) — without it, returns and
  // partner splits reduce net profit but appear in no box.
  if(returnsSell>0)byBox[30]=+(((byBox[30]||0)+returnsSell)).toFixed(2);
  const box17=+(cogs+partnerSell).toFixed(2);

  // ── Motor expense method (F7): mileage OR actual, never both per vehicle ──
  // HMRC simplified mileage (45p/25p) already covers fuel, insurance, servicing,
  // repairs & depreciation — you can't ALSO deduct actual motor running costs
  // for the same vehicle. When both are present, honour the chosen method
  // (DB._motorMethod, default 'mileage') and drop the OTHER from the TAXABLE
  // total (overheads → net profit → Box 20 → every export, in lockstep). This
  // touches taxable profit only; the Money/cash model counts real motor spend
  // separately as genuine cash out, so it is unaffected by this choice.
  const motorActual=+(((byCategory['Motor, van & travel']||{}).amount)||0).toFixed(2);
  const motorMethod=taxReporting?((DB._motorMethod==='actual')?'actual':'mileage'):'management';
  // Decide the motor method over the tax year, not independently in every
  // monthly slice (fuel in one month and mileage in another still overlap).
  const rangeYear=Number(String(from).slice(0,4))-(String(from).slice(5,10)<'04-06'?1:0);
  const motorFrom=rangeYear+'-04-06',motorTo=(rangeYear+1)+'-04-05';
  const yearTrips=(DB.trips||[]).filter(function(t){return t.date>=motorFrom&&t.date<=motorTo;});
  const yearExpenses=(DB.expenses||[]).filter(function(e){return e.date>=motorFrom&&e.date<=motorTo;})
    .concat(...yearTrips.map(function(t){return t.expenses||[];}));
  const yearHasMileage=yearTrips.some(function(t){return Number(t.mileage)>0;});
  const yearHasMotor=yearExpenses.some(function(e){return Number(e.amount)>0&&_resolveExpenseCat(e.category).label==='Motor, van & travel';});
  const motorDoubleClaim=(mileageCost>0&&motorActual>0)||(yearHasMileage&&yearHasMotor);
  let motorExcluded=0, motorExcludedLabel='';
  if(taxReporting){
    if(motorMethod==='actual'){
      byBox[20]=+(((byBox[20]||0)-mileageCost)).toFixed(2);
      manualOverhead-=mileageCost;
      if(byCategory['Mileage allowance'])byCategory['Mileage allowance'].excluded=true;
      motorExcluded=+mileageCost.toFixed(2); motorExcludedLabel='mileage allowance';
    } else {
      byBox[20]=+(((byBox[20]||0)-motorActual)).toFixed(2);
      manualOverhead-=motorActual;
      if(byCategory['Motor, van & travel'])byCategory['Motor, van & travel'].excluded=true;
      motorExcluded=motorActual; motorExcludedLabel='actual motor costs';
    }
  }

  // Removed stock is an operational loss when it leaves inventory. This is a
  // MANAGEMENT-P&L write-off only: HMRC cash basis already claims paid stock
  // when purchased, so _buildTaxCashSummary adds this line back before applying
  // its payment-timed Box 17 figure. Supplier returns are net of any refund.
  let archiveLoss=0,archiveCount=0;
  allItems().forEach(function(i){
    if(i&&i.scrappedAt&&!_isPersonalSale(i)&&(!from||i.scrappedAt>=from)&&(!to||i.scrappedAt<=to)){
      const loss=(typeof _cashRemovedItemNet==='function')?_cashRemovedItemNet(i):Math.max(0,_itemAcquisitionCost(i)+calcPartsCost(i)-(Number(i.supplierRefund)||0));
      if(loss>0){archiveLoss+=loss;archiveCount++;}
    }
  });
  archiveLoss=+archiveLoss.toFixed(2);
  if(archiveLoss>0)byBox[30]=+(((byBox[30]||0)+archiveLoss)).toFixed(2);

  // ── Tiers ──
  const grossProfit=+(revenue-cogs).toFixed(2);
  const sellingCosts=+(feesSell+postPkgSell+returnsSell+partnerSell+manualSelling).toFixed(2);
  const operatingProfit=+(grossProfit-sellingCosts).toFixed(2);
  const overheads=+(manualOverhead+archiveLoss).toFixed(2);
  const netProfit=+(operatingProfit-overheads).toFixed(2);
  const stock=_unsoldStockCostInRange(from,to);
  const cashPosition=+(netProfit-stock.cost).toFixed(2);

  const gm=revenue>0?+((grossProfit/revenue)*100).toFixed(1):0;
  const om=revenue>0?+((operatingProfit/revenue)*100).toFixed(1):0;
  const nm=revenue>0?+((netProfit/revenue)*100).toFixed(1):0;

  const money=function(n){return (+n).toFixed(2);};
  const rows=[
    ['PROFIT & LOSS'+(label?' — '+label:'')],
    ['Period',from+' → '+to],
    ['Basis','Management P&L — sale-matched stock costs'],
    [],
    ['Turnover — gross receipts (£)',money(revenue)],
    ['  of which: goods (£)',money(goodsRev)],
    ['  of which: postage recharged to buyers (£)',money(postageIn)],
    ['Less: Cost of goods sold — Box 17 (£)',money(cogs)],
    ['GROSS PROFIT (£)',money(grossProfit)],
    ['Gross margin %',gm.toFixed(1)+'%'],
    [],
    ['Selling costs',''],
    ['  Platform & payment fees — Box 26 (£)',money(+(feesSell-listingFeeSell).toFixed(2))],
    ['  Listing fees — Box 26 (£)',money(listingFeeSell)],
    ['  Postage & packaging on sales — Box 23 (£)',money(postPkgSell)],
    ['  Advertising & marketing — Box 24 (£)',money((byCategory['Advertising & marketing']||{}).amount||0)],
    ['  Returns & refunds (£)',money(returnsSell)],
    ['  Partner / consignment splits (£)',money(partnerSell)],
    ['  Other selling costs (£)',money(Math.max(0,manualSelling-(((byCategory['Advertising & marketing']||{}).amount)||0)))],
    ['  Total selling costs (£)',money(sellingCosts)],
    ['OPERATING PROFIT (£)',money(operatingProfit)],
    ['Operating margin %',om.toFixed(1)+'%'],
    [],
    ['Overheads',''],
    ['  Motor, van & travel — Box 20 (£)',money((byBox[20]||0))],
    ['  Rent, rates, power & insurance — Box 21 (£)',money((byBox[21]||0))],
    ['  Repairs & equipment — Box 22 (£)',money((byBox[22]||0))],
    ['  Phone, office & stationery — Box 23 (£)',money(((byCategory['Phone, office & stationery']||{}).amount)||0)],
    ['  Accountancy, legal & professional — Box 28 (£)',money((byBox[28]||0))],
    ['  Software, subscriptions & other — Box 30 (£)',money(Math.max(0,(byBox[30]||0)-returnsSell-archiveLoss))],
    ['  Removed stock / write-offs — management P&L (£)',money(archiveLoss)],
    ['  Total overheads (£)',money(overheads)],
    ['NET PROFIT BEFORE TAX (£)',money(netProfit)],
    ['Net margin %',nm.toFixed(1)+'%'],
    [],
    ['Memo — cash & stock',''],
    ['  Stock cost tied up (sourced in period, still unsold) (£)',money(stock.cost)],
    ['  Indicative management cash position (profit − stock tied up) (£)',money(cashPosition)],
    [],
    ['Items sold',soldCount],
    ['Returns',retCount],
    ['Unsold items sourced in period',stock.count]
  ];
  if(taxReporting){
    rows.push([]);
    rows.push(['Motor method',(motorMethod==='actual'?'Actual motor costs':'Simplified mileage')+' applied — '+money(motorMethod==='actual'?motorActual:mileageCost)+' claimed; '+motorExcludedLabel+' ('+money(motorExcluded)+') excluded (one method per vehicle).']);
  }

  return{
    rows:rows, events:events,accountCreditProfit:accountCredits.amount,accountCreditEvents:accountCredits.events,
    // legacy keys (unchanged contract)
    revenue:revenue, cogs:cogs, grossProfit:grossProfit, expenses:exp, stock:stock,
    netProfit:netProfit, cashPosition:cashPosition, soldCount:soldCount, returnCount:retCount,
    // new: tiers, margins, categorisation, compliance
    postageIn:postageIn, goodsRev:goodsRev,
    selling:{fees:+feesSell.toFixed(2),platformFees:+(feesSell-listingFeeSell).toFixed(2),listingFees:+listingFeeSell.toFixed(2),postPkg:+postPkgSell.toFixed(2),returns:+returnsSell.toFixed(2),partner:+partnerSell.toFixed(2),manual:+manualSelling.toFixed(2),total:sellingCosts},
    overheads:{total:overheads},
    archiveLoss:archiveLoss,archiveCount:archiveCount,
    operatingProfit:operatingProfit,
    grossMargin:gm, operatingMargin:om, netMargin:nm,
    mileage:{cost:+mileageCost.toFixed(2),miles:totalMiles},
    byBox:byBox, byCategory:byCategory, box17:box17,
    motorDoubleClaim:motorDoubleClaim, motorMethod:motorMethod, motorMileage:+mileageCost.toFixed(2), motorActual:motorActual, motorExcluded:motorExcluded, motorExcludedLabel:motorExcludedLabel,
    from:from, to:to, label:label
  };
}

function _findPaidSettlementForItem(itemId){
  let found=null;
  (_accounts||[]).some(function(acct){
    return (acct.settlements||[]).some(function(tx){
      if(!tx||!tx.paid)return false;
      const hit=(tx.items||[]).some(function(a){return a&&((a.id||a.itemId)===itemId);});
      if(hit){found={tx:tx,acct:acct};return true;} return false;
    });
  });
  return found;
}

function _taxCashStockAndPartner(from,to){
  let goodsPaid=0, partnerPaid=0, supplierRefundIncome=0,ownStockPaid=0,supplierStockPaid=0,partsPaid=0;
  const assumptions=[];
  const inR=function(d){return !!d&&d>=from&&d<=to;};
  allItems().forEach(function(i){
    if(!i||!i.id||_isPersonalSale(i)||(i.item||'').trim().toUpperCase()==='MONTH END')return;
    // _itemAccountType intentionally defaults unlinked stock to supplier for
    // sale margins. Cash timing must distinguish our own paid purchases.
    const typ=i.accountId?_itemAccountType(i):'own';
    // A listing date is not evidence of a payment. Keep undated purchases out
    // of dated returns and expose them for review instead of inventing timing.
    const sourceDate=i.dateSourced||null;
    (i.parts||[]).forEach(function(p){
      const amount=Number(p.cost)||0,date=p.date||sourceDate;
      if(amount&&inR(date))partsPaid+=amount;
      if(amount&&!date)assumptions.push({itemId:i.id,amount:amount,excluded:true,reason:'Part or repair has no purchase date and is excluded from this dated report.'});
    });
    let acquisition=0,payDate=null,paymentDate=null;
    if(typ==='consignment'||_alreadyOwned(i)) acquisition=0;
    else if(typ==='supplier'){
      const acct=(_accounts||[]).find(function(a){return a.id===i.accountId;});
      const payments=[];
      ((acct&&acct.settlements)||[]).forEach(function(tx){
        (tx.items||[]).forEach(function(a){if(a&&String(a.id||a.itemId)===String(i.id))payments.push({tx:tx,amount:Math.max(0,Number(a.amount)||0)});});
      });
      // A transaction is authoritative even if the item's settled flag is stale.
      // Partial payments keep their individual dates; never charge the full cost twice.
      // Allocations are counted below by their recorded kind, even after
      // this item changes from a fixed cost to profit share.
      if(!payments.length&&i.accountSettled===true){
        acquisition=i.accountPaidAmount!=null?Number(i.accountPaidAmount)||0:_itemAcquisitionCost(i);
        payDate=sourceDate;
        if(acquisition>0&&inR(payDate))assumptions.push({itemId:i.id,amount:acquisition,reason:'Settled supplier purchase uses its source date; no payment allocation is recorded.'});
      }
    } else { // own / hybrid upfront purchases; later hybrid split is settlement-based
      acquisition=_itemAcquisitionCost(i);paymentDate=_itemPurchasePaymentDate(i);payDate=paymentDate.date;
      if(acquisition>0&&inR(payDate)&&paymentDate.dateEstimated)assumptions.push({kind:'purchase_payment_date',itemId:i.id,amount:acquisition,reason:'Stock payment date is missing; the source date is used as an estimate. Verify when this purchase was actually paid.'});
    }
    if(acquisition>0&&inR(payDate)){
      if(typ==='supplier')supplierStockPaid+=acquisition;else ownStockPaid+=acquisition;
    }
    if(acquisition>0&&!payDate)assumptions.push({itemId:i.id,amount:acquisition,excluded:true,reason:paymentDate&&paymentDate.invalidRecordedDate?'Stock payment date is invalid and this purchase is excluded from the dated report. Correct the recorded payment date; no source-date fallback was used.':'Stock has no valid purchase/payment date and is excluded from this dated report.'});
    const refundDate=i.supplierRefundDate||(i.scrappedAt?String(i.scrappedAt).slice(0,10):null);
    if(i.scrapReason==='supplier_return'&&inR(refundDate)){
      const refund=Math.max(0,Number(i.supplierRefund)||0);supplierRefundIncome+=refund;
      if(refund&&!i.supplierRefundDate)assumptions.push({itemId:i.id,amount:refund,reason:'Supplier refund uses the removal date because no separate receipt date is recorded.'});
    }
  });
  (_accounts||[]).forEach(function(acct){
    (acct.settlements||[]).forEach(function(tx){
      if(!tx||!tx.paid||!inR(tx.date))return;
      const allocs=tx.items||[];
      const allocated=allocs.reduce(function(sum,x){return sum+Math.max(0,Number(x&&x.amount)||0);},0);
      const unallocated=+Math.max(0,(Number(tx.partnerAmount)||0)-allocated).toFixed(2);
      if(unallocated>0&&(tx.kind||acct.accountType||'supplier')==='supplier')assumptions.push({kind:'supplier_allocation',itemId:tx.id,amount:unallocated,reason:'Paid supplier transaction has an unallocated balance. Reconcile it to purchases, including any settled-item fallback already claimed; no additional expense was inferred.'});
      if(allocs.length){
        partnerPaid+=allocs.reduce(function(sum,x){
          if(!x)return sum;
          const kind=x.kind||tx.kind||acct.accountType||'supplier';
          const amount=Math.max(0,Number(x.amount)||0);
          if(kind==='supplier'){supplierStockPaid+=amount;return sum;}
          return sum+amount;
        },0);
      }else{
        const kind=tx.kind||acct.accountType||'supplier';
        if(kind!=='supplier')partnerPaid+=Math.max(0,Number(tx.partnerAmount)||0);
      }
    });
  });
  goodsPaid=ownStockPaid+supplierStockPaid+partsPaid;
  return{goodsPaid:+goodsPaid.toFixed(2),partnerPaid:+partnerPaid.toFixed(2),supplierRefundIncome:+supplierRefundIncome.toFixed(2),
    ownStockPaid:+ownStockPaid.toFixed(2),supplierStockPaid:+supplierStockPaid.toFixed(2),partsPaid:+partsPaid.toFixed(2),assumptions:assumptions};
}

function _buildTaxCashSummary(from,to,label){
  const p=_buildPnLSummary(from,to,label,{reporting:'hmrc'});
  const cash=_taxCashStockAndPartner(from,to);
  const listingFeeEvents=[],listingAssumptions=[];
  let listingFees=0;
  _listingFeeEventsAll().forEach(function(event){
    const date=event.date?String(event.date).slice(0,10):null;
    const amount=+((event.direction==='in'?-1:1)*(Number(event.amount)||0)).toFixed(2);
    if(!amount)return;
    if(!_reportDateValid(date)){
      listingAssumptions.push({kind:'listing_fee_timing',itemId:event.itemId,amount:amount,excluded:true,reason:'Listing charge or credit has no valid payment date and is excluded from this dated report.'});
      return;
    }
    if((from&&date<from)||(to&&date>to))return;
    listingFees+=amount;listingFeeEvents.push(Object.assign({},event,{date:date}));
    if(event.dateEstimated)listingAssumptions.push({kind:'listing_fee_timing',itemId:event.itemId,amount:amount,reason:'Listing fee uses the stock source date because its listing/payment date is missing. Check the actual charge date.'});
    if(event.estimated)listingAssumptions.push({kind:'listing_fee_estimate',itemId:event.itemId,amount:amount,reason:'Monthly listing renewal is an estimate. Check its charge and date against marketplace evidence before filing.'});
  });
  listingFees=+listingFees.toFixed(2);
  const listingDifference=+(listingFees-(p.selling.listingFees||0)).toFixed(2);
  const trading=_tradingCashSummary(from,to);
  const incomeDifference=+(trading.income-p.revenue).toFixed(2);
  const feeDifference=+(trading.fees-p.selling.platformFees).toFixed(2);
  const postageDifference=+(trading.postPkg-p.selling.postPkg).toFixed(2);
  const returnDifference=+(trading.returns-p.selling.returns).toFixed(2);
  cash.assumptions=(cash.assumptions||[]).concat(trading.reviewItems);
  cash.assumptions=(cash.assumptions||[]).concat(listingAssumptions);
  (p.events||[]).forEach(function(event){
    if(event.dateEstimated)cash.assumptions.push({kind:'sale_date',itemId:event.item&&event.item.id,amount:+(Number(event.salePrice)||0).toFixed(2),reason:'Original sale date is missing; this receipt uses the recorded return date as an estimate. Verify when the sale money was received.'});
  });
  // Remove sale-matched acquisition/partner costs, then insert amounts actually paid.
  // Listing charges have their own payment dates, including charges on unsold
  // stock and signed credits. Replace only their sale-matched item allocation.
  const netProfit=+(p.netProfit+p.cogs+(p.selling.partner||0)+(p.archiveLoss||0)-cash.goodsPaid-cash.partnerPaid+cash.supplierRefundIncome-listingDifference+incomeDifference-feeDifference-postageDifference-returnDifference).toFixed(2);
  const byBox=Object.assign({},p.byBox);
  byBox[26]=+((byBox[26]||0)+listingDifference+feeDifference).toFixed(2);
  byBox[23]=+((byBox[23]||0)+postageDifference).toFixed(2);
  byBox[30]=+((byBox[30]||0)+returnDifference).toFixed(2);
  if((p.archiveLoss||0)>0)byBox[30]=+Math.max(0,(byBox[30]||0)-(p.archiveLoss||0)).toFixed(2);
  const box17=+(cash.goodsPaid+cash.partnerPaid).toFixed(2);
  return Object.assign({},p,{
    basis:'HMRC cash basis', revenue:trading.income, netProfit:netProfit, box17:box17, byBox:byBox,
    otherBusinessIncome:cash.supplierRefundIncome,
    cashGoodsPaid:cash.goodsPaid,cashPartnerPaid:cash.partnerPaid,cashDetail:cash,
    cashListingFees:listingFees,listingFeeEvents:listingFeeEvents,tradingCashEvents:trading.events,
    selling:Object.assign({},p.selling,{listingFees:listingFees,platformFees:trading.fees,fees:+(trading.fees+listingFees).toFixed(2),postPkg:trading.postPkg,returns:trading.returns,total:+(p.selling.total+listingDifference+feeDifference+postageDifference+returnDifference).toFixed(2)}),
    totalBusinessIncome:+(trading.income+cash.supplierRefundIncome).toFixed(2)
  });
}

// Calendar slices covering the complete UK tax year, including its final
// five April days. Kept in the engine so the UI and regression tests agree.
function _taxYearPeriods(year){
  const out=[];
  for(let offset=0;offset<=12;offset++){
    const month=(3+offset)%12,y=year+Math.floor((3+offset)/12);
    const prefix=y+'-'+String(month+1).padStart(2,'0')+'-';
    out.push({year:y,month:month,from:prefix+(offset===0?'06':'01'),
      to:prefix+(offset===12?'05':String(new Date(y,month+1,0).getDate()).padStart(2,'0'))});
  }
  return out;
}

function calcMonthStatsBySale(m,ctx){
  const events=(ctx&&ctx.eventsByMonth instanceof Map)?(ctx.eventsByMonth.get(m)||[]).filter(function(e){return !_isPersonalSale(e.item);}):getSaleEventsInMonth(m);
  let totalRev=0,realisedProfit=0,soldCount=0,eventCount=0,returnedCount=0,grossRev=0,returnsAmt=0;
  let roiSum=0,roiCount=0,daysSum=0,daysCount=0,marginSum=0,marginCount=0;
  const saleEvents=[];
  events.forEach(function(e){
    eventCount++;
    const b=_saleBreakdown(e);
    // Use the canonical sale breakdown so buyer-paid postage is turnover and
    // every refund is a dated negative revenue event. This is the exact same
    // revenue contract used by calcYearlyStats and statement P&L.
    const evRev=e.isReturnAdjustment?(Number(e.salePrice)||0):((Number(b.salePrice)||0)+(Number(b.postage)||0));
    totalRev+=evRev;
    if(e.isReturnAdjustment){returnsAmt+=Math.max(0,-evRev);returnedCount++;}
    else{
      grossRev+=Math.max(0,evRev);soldCount++;saleEvents.push(e);
      if(e.roi!==null&&e.roi!==undefined&&Number.isFinite(Number(e.roi))){roiSum+=Number(e.roi);roiCount++;}
      if(e.margin!==null&&e.margin!==undefined&&Number.isFinite(Number(e.margin))){marginSum+=Number(e.margin);marginCount++;}
      if(e.daysToSell!==null&&e.daysToSell!==undefined&&Number.isFinite(Number(e.daysToSell))){daysSum+=Number(e.daysToSell);daysCount++;}
    }
    realisedProfit+=Number(b.netProfit)||0;
  });

  // v1.4.33 — month-detail is an ACTIVITY-period view, not a sale cohort.
  // Returns shown in this month's list must contribute to this month's return
  // rate, even when the original sale occurred in an earlier month. Deduplicate
  // by item + sale cycle so several partial adjustments on one sale count once.
  const refundCycles=new Map();
  events.forEach(function(ev){
    if(!ev.isReturnAdjustment)return;
    const r=ev.returnEntry||{};
    const n=Math.max(1,Number(r.saleNo)||Number(ev.sale)||1);
    const id=(ev.item&&ev.item.id)||('event-'+eventCount);
    const key=id+':'+n;
    const slot=refundCycles.get(key)||{full:false,partial:false};
    if(r.type==='full_seller'||r.type==='full_ebay')slot.full=true;
    else if(r.type==='partial_seller'||r.type==='partial_ebay')slot.partial=true;
    refundCycles.set(key,slot);
  });
  let fullRefundCount=0,partialOnlyCount=0;
  refundCycles.forEach(function(x){if(x.full)fullRefundCount++;else if(x.partial)partialOnlyCount++;});
  const refundedItemCount=fullRefundCount+partialOnlyCount,refundDenom=soldCount;
  const refundItemRate=refundDenom>0?(refundedItemCount/refundDenom*100):0;
  const refundCount=fullRefundCount,partialCount=partialOnlyCount;
  const avgROI=roiCount>0?roiSum/roiCount:null,avgMargin=marginCount>0?marginSum/marginCount:null,avgDays=daysCount>0?Math.round(daysSum/daysCount):null;

  // Monthly Net Profit = item-level gross profit (including dated returns and
  // partner splits) minus trips and standalone expenses dated in this month.
  const _monthCode=keyCode(m),_monthYear=keyYear(m),_monthIndex=MONTHS.indexOf(_monthCode);
  const _monthStart=String(_monthYear)+'-'+String(_monthIndex+1).padStart(2,'0')+'-01';
  const _monthEnd=String(_monthYear)+'-'+String(_monthIndex+1).padStart(2,'0')+'-'+String(new Date(_monthYear,_monthIndex+1,0).getDate()).padStart(2,'0');
  const _inMonth=function(ds){return !!ds&&ds>=_monthStart&&ds<=_monthEnd;};
  const _allTrips=DB.trips||[],_tieredTrips=(ctx&&Array.isArray(ctx.tieredTrips))?ctx.tieredTrips:calcTieredTrips(_allTrips);let tripsCost=0,expensesCost=0;
  _tripExpensesInRange(_monthStart,_monthEnd).forEach(function(entry){tripsCost+=Number(entry.expense.amount)||0;});
  (DB.expenses||[]).forEach(function(e){if(_inMonth(e.date))expensesCost+=(Number(e.amount)||0);});
  const monthPnl=_buildPnLSummary(_monthStart,_monthEnd,'');
  const grossProfit=+(realisedProfit+monthPnl.accountCreditProfit).toFixed(2),overheads=+(tripsCost+expensesCost+monthPnl.archiveLoss).toFixed(2),netProfit=monthPnl.netProfit;
  return {totalRev:+totalRev.toFixed(2),grossRev:+grossRev.toFixed(2),returnsAmt:+returnsAmt.toFixed(2),realisedProfit:grossProfit,grossProfit:grossProfit,netProfit:netProfit,
          tripsCost:+tripsCost.toFixed(2),expensesCost:+expensesCost.toFixed(2),overheads:overheads,
          soldCount:soldCount,eventCount:eventCount,returnedCount:returnedCount,avgROI:avgROI,avgMargin:avgMargin,avgDays:avgDays,
          fullRefundCount:fullRefundCount,partialOnlyCount:partialOnlyCount,refundedItemCount:refundedItemCount,refundDenom:refundDenom,refundItemRate:refundItemRate,
          refundCount:refundCount,partialCount:partialCount,
          listedCount:(DB[m]||[]).filter(function(i){return !_isPersonalSale(i)&&!i.dateSold&&!i.isReturned&&!i.resaleSalePrice&&!i.scrappedAt&&((i.item||'').trim().toUpperCase()!=='MONTH END');}).length};
}

function calcEbayBPF(salePrice){
  if(!salePrice||salePrice<=0)return 0;
  const feeOnNet=function(net){
    let f=0.10;
    f+=0.07*Math.min(net,20);
    if(net>20)f+=0.04*Math.min(net-20,280);
    if(net>300)f+=0.02*Math.min(net-300,3700);
    // eBay UK private Buyer Protection is capped at the £4,000 band.
    // Any portion of the seller's item price above £4,000 adds no further BPF.
    return f;
  }
  let net=salePrice;
  for(let j=0;j<10;j++)net=salePrice-feeOnNet(net);
  return+feeOnNet(net).toFixed(2);
}

function calcVintedBPF(item,salePrice){
  // Vinted: seller fee is £0. Buyer pays a separate Buyer Protection Fee on top.
  return 0;
}

function calcDepopBPF(item,salePrice,buyerPostage){
  // UK Depop: no selling commission. Depop Payments processing is 2.9% + £0.30
  // on item price + seller-arranged shipping (+ taxes, which RETRADE does not model).
  // Boosting is separate and handled by _calcPromoFee when a Boost % is entered.
  const base=Math.max(0,Number(salePrice)||0)+Math.max(0,Number(buyerPostage)||0);
  if(base<=0)return 0;
  return+(base*0.029+0.30).toFixed(2);
}

function calcFbBPF(item,salePrice){
  // Facebook Marketplace local/P2P tracking: RETRADE assumes £0 platform fee.
  return 0;
}

function calcAmazonUKBPF(item,salePrice){
  // Amazon is locked for NEW items until category + selling-plan fees are modelled.
  // Preserve the legacy approximation for already-saved Amazon records so this
  // launch hardening pass does not silently rewrite historical P&L.
  if(!salePrice||salePrice<=0)return 0;
  return+(salePrice*0.15+0.75).toFixed(2);
}

var _ebayFeeWarnings;
function _calcEbayBizFeeComponents(salePrice, category, itemPriceOnly){
  if(!salePrice||salePrice<=0)return {fvf:0,reg:0,perOrder:0,eligibleRefundableGross:0,total:0};
  // Backward-compat map: items saved under any earlier category naming scheme
  // still calculate correctly without requiring a data migration. Maps old
  // RETRADE category names → current eBay-aligned keys.
  const _legacyMap={
    // Pre-Feb-2026 names (renamed once already)
    'Electronics & Tech':       'Laptops, Desktops & Tablets',
    'Electronics (banded)':     'Laptops, Desktops & Tablets',
    'Audio & Music':            'Audio & Video Accessories',
    'Books & Media':            'Books, Comics & Magazines',
    'Video Games & Consoles':   'Video Games',
    'Clothing & Fashion':       'Clothes, Shoes & Accessories',
    'Sneakers & Trainers':      'Trainers',
    'Home & Garden':            'Home, Furniture & DIY',
    'Collectibles & Vintage':   'Collectables',
    'Business & Industrial':    'Business, Office & Industrial',
    // v2.09.3 renames — general-vs-banded name-clash cleanup
    'Cameras & Photography':    'Camera Accessories',
    'Computers & Tablets':      'Computer Accessories & Parts',
    'Mobile Phones & Accessories':'Phone Accessories',
    'Sound & Vision':           'Audio & Video Accessories',
    'Mobile & Smart Phones':    'Mobile Phones (Handsets)',
    'Jewellery & Watches':      'Jewellery',
  };
  const _cat=_legacyMap[category]||category;
  let spec=EBAY_BIZ_FVF[_cat];
  if(spec===undefined&&_cat){
    // Keep the diagnostic, but not thousands of repeated console writes while
    // charts calculate the same legacy category across multiple date ranges.
    if(!_ebayFeeWarnings)_ebayFeeWarnings=new Set();
    if(!_ebayFeeWarnings.has(_cat)){
      _ebayFeeWarnings.add(_cat);
      console.warn('[RETRADE] eBay Biz: unknown category "'+_cat+'" — defaulting to 12.9%');
    }
    spec=0.129;
  }
  if(spec===undefined)spec=0.129;

  // Trainers special: if the ITEM price (excl. postage) is >= £100, the WHOLE
  // transaction flips to a flat 7% (no band) — a clean threshold flip.
  if(_cat==='Trainers'){
    const itemPx=(itemPriceOnly!=null)?itemPriceOnly:salePrice;
    spec=(itemPx>=100)?0.07:0.119;
  }

  // Variable FVF — flat number, or banded {rate, threshold, above}.
  let fvf;
  if(typeof spec==='object'&&spec){
    if(salePrice<=spec.threshold){
      fvf=salePrice*spec.rate;
    }else{
      fvf=spec.threshold*spec.rate+(salePrice-spec.threshold)*spec.above;
    }
  }else{
    fvf=salePrice*spec;
  }

  const reg=salePrice*0.0035;          // 0.35% regulatory operating fee
  // Per-order fee: £0.40 over £10, else £0.30 — reduced to £0.10 (orders ≤£10)
  // in selected Collectables categories and Home, Furniture & DIY.
  const lowPerOrderCat=(_cat==='Collectables'||_cat==='Antiques'||_cat==='Art'||
    _cat==='Coins'||_cat==='Dolls & Bears'||_cat==='Pottery, Ceramics & Glass'||
    _cat==='Sports Memorabilia'||_cat==='Stamps'||_cat==='Home, Furniture & DIY');
  const perOrder=salePrice>10?0.40:(lowPerOrderCat?0.10:0.30);
  const subtotal=fvf+reg+perOrder;
  const vat=1.20;
  return {
    fvf:+fvf.toFixed(4),
    reg:+reg.toFixed(4),
    perOrder:+perOrder.toFixed(2),
    // eBay credits the variable FVF + regulatory fee proportionally on
    // eligible seller-handled refunds. The fixed per-order amount is kept
    // conservative here because its credit depends on the refund reason.
    eligibleRefundableGross:+((fvf+reg)*vat).toFixed(2),
    total:+(subtotal*vat).toFixed(2)
  };
}

function calcEbayBizBPF(salePrice, category, itemPriceOnly){
  return _calcEbayBizFeeComponents(salePrice,category,itemPriceOnly).total;
}

function _ebayBizRateLabel(category, salePrice, itemPriceOnly){
  const _legacyMap={
    'Electronics & Tech':'Laptops, Desktops & Tablets',
    'Electronics (banded)':'Laptops, Desktops & Tablets',
    'Audio & Music':'Audio & Video Accessories',
    'Books & Media':'Books, Comics & Magazines',
    'Video Games & Consoles':'Video Games',
    'Clothing & Fashion':'Clothes, Shoes & Accessories',
    'Sneakers & Trainers':'Trainers',
    'Home & Garden':'Home, Furniture & DIY',
    'Collectibles & Vintage':'Collectables',
    'Business & Industrial':'Business, Office & Industrial',
    // v2.09.3 renames
    'Cameras & Photography':'Camera Accessories',
    'Computers & Tablets':'Computer Accessories & Parts',
    'Mobile Phones & Accessories':'Phone Accessories',
    'Sound & Vision':'Audio & Video Accessories',
    'Mobile & Smart Phones':'Mobile Phones (Handsets)',
    'Jewellery & Watches':'Jewellery',
  };
  const _cat=_legacyMap[category]||category;
  let spec=EBAY_BIZ_FVF[_cat];
  if(spec===undefined)spec=0.129;
  if(_cat==='Trainers'){
    const itemPx=(itemPriceOnly!=null)?itemPriceOnly:(salePrice||0);
    return (itemPx>=100)?'7.0%':'11.9%';
  }
  if(typeof spec==='object'&&spec){
    return (spec.rate*100).toFixed(1)+'%→'+(spec.above*100).toFixed(1)+'% over £'+spec.threshold;
  }
  return (spec*100).toFixed(1)+'%';
}

// One checkout has one fixed fee. Variable bands remain per item, even when
// different categories share an order. Allocate rounded totals in pennies, so
// item P&L, cash events, refunds and the order panel all reconcile.
function _jobLotSaleSettings(item,cycle){
  if(!item||!cycle||!cycle.bundleId)return null;
  return (Array.isArray(item.refreshHistory)?item.refreshHistory:[]).slice().reverse().find(function(r){return r&&r.type==='joblot_listing'&&r.bundleId===cycle.bundleId;})||null;
}
function _saleFeeCategory(item,cycle){
  const listing=_jobLotSaleSettings(item,cycle);
  return listing&&listing.category||item&&item.category;
}
function _ebaySaleFeeComponents(item,price,post,saleNo){
  const estimating=saleNo==null&&item&&(item.isReturned||(!item.dateSold&&!item.resaleSalePrice));
  const cycle=item&&!estimating?_saleCycleSnapshot(item,saleNo||((item.resaleSalePrice&&item.resaleDateSold)?_currentResaleCycleNo(item):1)):null;
  const matching=cycle&&cycle.platformId==='ebay_biz'&&Math.abs(cycle.price-price)<=0.001&&Math.abs(cycle.postage-post)<=0.001;
  const standalone=_calcEbayBizFeeComponents(price+post,matching?_saleFeeCategory(item,cycle):item&&item.category,price);
  if(!item||typeof _bundleItems!=='function')return standalone;
  if(!cycle||!cycle.bundleId||cycle.platformId!=='ebay_biz'||Math.abs(cycle.price-price)>0.001||Math.abs(cycle.postage-post)>0.001)return standalone;
  const members=_bundleItems(cycle.bundleId).map(function(i){return {item:i,cycle:_bundleMemberCycle(i,cycle.bundleId)};})
    .filter(function(x){return x.cycle&&x.cycle.platformId==='ebay_biz';}).sort(function(a,b){return String(a.item.id).localeCompare(String(b.item.id));});
  const idx=members.findIndex(function(x){return String(x.item.id)===String(item.id);});
  const itemTotal=members.reduce(function(s,x){return s+x.cycle.price;},0);
  if(idx<0||members.length<2||Math.abs(itemTotal-cycle.bundleTotal)>0.005)return standalone;
  const bases=members.map(function(x){return x.cycle.price+x.cycle.postage;});
  const listing=_jobLotSaleSettings(item,cycle);
  if(listing&&members.every(function(x){const settings=_jobLotSaleSettings(x.item,x.cycle);return settings&&settings.category===listing.category;})){
    const totalBase=bases.reduce(function(a,b){return a+b;},0),combined=_calcEbayBizFeeComponents(totalBase,listing.category,itemTotal);
    const refundable=_bundleSplit(combined.eligibleRefundableGross,bases),fixed=_bundleSplit(+(combined.total-combined.eligibleRefundableGross).toFixed(2),bases),weight=totalBase>0?bases[idx]/totalBase:1/members.length;
    return {fvf:+(combined.fvf*weight).toFixed(4),reg:+(combined.reg*weight).toFixed(4),perOrder:+(fixed[idx]/1.2).toFixed(4),eligibleRefundableGross:refundable[idx],total:+(refundable[idx]+fixed[idx]).toFixed(2)};
  }
  const components=members.map(function(x){return _calcEbayBizFeeComponents(x.cycle.price+x.cycle.postage,_saleFeeCategory(x.item,x.cycle),x.cycle.price);});
  const variable=components.map(function(c){return (c.fvf+c.reg)*1.2;});
  const refundable=_bundleSplit(+variable.reduce(function(a,b){return a+b;},0).toFixed(2),variable);
  const totalBase=bases.reduce(function(a,b){return a+b;},0);
  const fixed=(totalBase>10?0.4:Math.max.apply(null,components.map(function(c){return c.perOrder;})))*1.2;
  const fixedShares=_bundleSplit(+fixed.toFixed(2),bases);
  return Object.assign({},standalone,{perOrder:+(fixedShares[idx]/1.2).toFixed(4),eligibleRefundableGross:refundable[idx],total:+(refundable[idx]+fixedShares[idx]).toFixed(2)});
}


// Verified statement amounts belong to one unchanged sale cycle. History is
// evidence, never a new maintenance action or a second cash entry.
function _verifiedSaleFees(item,saleNo,price,post,platform){
  const target=Math.max(1,Number(saleNo)||1);
  return ((item&&item.refreshHistory)||[]).slice().reverse().find(function(e){
    return e&&e.type==='verified_sale_fees'&&e.orderId&&Number(e.saleNo||1)===target&&e.platform===platform
      &&Math.abs(Number(e.price)-Number(price))<0.005&&Math.abs(Number(e.postage)-Number(post||0))<0.005
      &&Number.isFinite(Number(e.platformFee))&&Number(e.platformFee)>=0
      &&Number.isFinite(Number(e.promoFee))&&Number(e.promoFee)>=0;
  })||null;
}
function _salePromoFee(item,saleNo,platform,price,post,pct){
  const e=_verifiedSaleFees(item,saleNo,price,post,platform);
  if(e&&Math.abs(Number(e.promoPercent||0)-Number(pct||0))<0.000001)return Number(e.promoFee);
  const fallback=_calcPromoFee(platform,price,post,pct),cycle=_saleCycleSnapshot(item,saleNo||1);
  if(!_jobLotSaleSettings(item,cycle)||cycle.platformId!==platform||Math.abs(cycle.price-price)>0.001||Math.abs(cycle.postage-post)>0.001)return fallback;
  const members=_bundleItems(cycle.bundleId).map(function(i){return {item:i,cycle:_bundleMemberCycle(i,cycle.bundleId)};}).sort(function(a,b){return String(a.item.id).localeCompare(String(b.item.id));});
  const idx=members.findIndex(function(x){return String(x.item.id)===String(item.id);});
  if(idx<0||members.some(function(x){return !x.cycle||!_jobLotSaleSettings(x.item,x.cycle)||x.cycle.platformId!==platform||Math.abs(x.cycle.promoPercent-pct)>0.000001;}))return fallback;
  const total=members.reduce(function(s,x){return s+x.cycle.price;},0),postage=members.reduce(function(s,x){return s+x.cycle.postage;},0);
  if(Math.abs(total-cycle.bundleTotal)>0.005)return fallback;
  return _bundleSplit(_calcPromoFee(platform,total,postage,pct),members.map(function(x){return x.cycle.price+x.cycle.postage;}))[idx];
}
function _verifiedRefundCredits(item,r,price,post,platform,pct){
  const e=_verifiedSaleFees(item,r&&r.saleNo,price,post,platform);
  const credit=e&&(e.refunds||[]).find(function(x){return r&&String(x.returnId)===String(r.id)&&Math.abs(Number(x.refundAmount)-Number(r.refundAmount))<0.005;});
  if(!credit)return null;
  return {platformCredit:Number.isFinite(Number(credit.platformCredit))?Math.max(0,Number(credit.platformCredit)):null,
    promoCredit:Math.abs(Number(e.promoPercent||0)-Number(pct||0))<0.000001&&Number.isFinite(Number(credit.promoCredit))?Math.max(0,Number(credit.promoCredit)):null};
}
function _evidenceRefundTotal(item,saleNo,field){
  return ((item&&item.returnHistory)||[]).filter(function(r){return Number(r.saleNo||1)===Math.max(1,Number(saleNo)||1);})
    .reduce(function(sum,r){return sum+(Number(_refundCreditsForEntry(item,r)[field])||0);},0);
}

function calcPlatformBPF(item,salePrice,buyerPostage,platformOverride,saleNo){
  const p=platformOverride||_itemPlatform(item);
  const post=buyerPostage||0;
  const verified=_verifiedSaleFees(item,saleNo,salePrice,post,p);if(verified)return Number(verified.platformFee);
  switch(p){
    case 'ebay':      return calcEbayBPF(salePrice);
    case 'ebay_biz':  return _ebaySaleFeeComponents(item,salePrice,post,saleNo).total;
    case 'vinted':    return calcVintedBPF(item,salePrice);
    case 'depop': {
      const cycle=item&&_saleCycleSnapshot(item,saleNo||1);
      if(cycle&&cycle.bundleId&&cycle.price===salePrice&&cycle.postage===post){
        const members=_bundleItems(cycle.bundleId).map(i=>({id:i.id,cycle:_bundleMemberCycle(i,cycle.bundleId)}))
          .filter(m=>m.cycle.platformId===p).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
        const index=members.findIndex(m=>m.id===item.id);
        const prices=members.reduce((sum,m)=>sum+m.cycle.price,0);
        if(index>=0&&members.length>1&&Math.abs(prices-cycle.bundleTotal)<0.005){
          const weights=members.map(m=>m.cycle.price+m.cycle.postage);
          const fee=calcDepopBPF(item,weights.reduce((sum,v)=>sum+v,0),0);
          return _bundleSplit(fee,weights)[index];
        }
      }
      return calcDepopBPF(item,salePrice,post);
    }
    case 'fb':        return calcFbBPF(item,salePrice);
    case 'amazon_uk': return calcAmazonUKBPF(item,salePrice);
    default:          return calcEbayBPF(salePrice+post);
  }
}

function _calcPromoFee(platformId,itemPrice,buyerPostage,promoPercent){
  const pct=Math.max(0,Number(promoPercent)||0);
  if(!pct)return 0;
  const price=Math.max(0,Number(itemPrice)||0);
  const post=Math.max(0,Number(buyerPostage)||0);
  let base=price;
  if(platformId==='ebay'||platformId==='ebay_biz'||platformId==='depop')base+=post;
  let fee=base*pct;
  if(platformId==='ebay'||platformId==='ebay_biz')fee*=1.20;
  return +fee.toFixed(2);
}

function _sellerRefundCreditRatio(item,saleNo,salePrice,buyerPostage){
  const entries=(item&&item.returnHistory)||[];
  const target=Math.max(1,Number(saleNo)||1);
  // A seller-handled FULL refund represents a complete reversal for fee-credit
  // purposes. eBay-stepped-in refunds deliberately do not qualify.
  if(entries.some(function(r){
    const rs=Math.max(1,Number(r.saleNo)||1);
    return rs===target&&r.type==='full_seller';
  }))return 1;
  const refunded=entries.filter(function(r){
    const rs=Math.max(1,Number(r.saleNo)||1);
    return rs===target&&r.type==='partial_seller';
  }).reduce(function(sum,r){return sum+(Number(r.refundAmount)||0);},0);
  const total=Math.max(0,Number(salePrice)||0)+Math.max(0,Number(buyerPostage)||0);
  if(total<=0||refunded<=0)return 0;
  return Math.max(0,Math.min(1,refunded/total));
}

function _netEbayBizFeeAfterRefunds(item,saleNo,salePrice,buyerPostage){
  const total=Math.max(0,Number(salePrice)||0)+Math.max(0,Number(buyerPostage)||0);
  const c=_ebaySaleFeeComponents(item,salePrice,buyerPostage,saleNo);
  const ratio=_sellerRefundCreditRatio(item,saleNo,salePrice,buyerPostage);
  const credit=c.eligibleRefundableGross*ratio;
  return +Math.max(0,c.total-credit).toFixed(2);
}

function _allRefundRatio(item,saleNo,salePrice,buyerPostage){
  const target=Math.max(1,Number(saleNo)||1);
  const total=Math.max(0,Number(salePrice)||0)+Math.max(0,Number(buyerPostage)||0);
  if(total<=0)return 0;
  const refunded=((item&&item.returnHistory)||[]).filter(function(r){
    const rs=Math.max(1,Number(r.saleNo)||1);
    return rs===target&&(r.type==='full_seller'||r.type==='full_ebay'||r.type==='partial_seller'||r.type==='partial_ebay');
  }).reduce(function(sum,r){return sum+(Number(r.refundAmount)||0);},0);
  return Math.max(0,Math.min(1,refunded/total));
}

function _netPlatformFeeAfterRefunds(item,saleNo,platformId,salePrice,buyerPostage){
  const original=calcPlatformBPF(item,salePrice,buyerPostage,platformId,saleNo);
  if(!original)return 0;
  if(_verifiedSaleFees(item,saleNo,salePrice,buyerPostage,platformId))return +Math.max(0,original-_evidenceRefundTotal(item,saleNo,'platformCredit')).toFixed(2);
  if(platformId==='ebay_biz')return _netEbayBizFeeAfterRefunds(item,saleNo,salePrice,buyerPostage);
  if(platformId==='depop'){
    // Depop Payments reverses selling/payment/boost fees when a refund is
    // processed. Partial refunds therefore receive the proportional share.
    const ratio=_allRefundRatio(item,saleNo,salePrice,buyerPostage);
    return +Math.max(0,original*(1-ratio)).toFixed(2);
  }
  // eBay Private BPF is paid by the BUYER, not the seller. RETRADE subtracts
  // it only because private-eBay salePrice is stored as the buyer-facing item
  // amount. Refunds do not turn it into a seller fee, so keep the original BPF
  // conversion here; the buyer's prorated BPF refund is handled separately.
  return original;
}

function _netPromoFeeAfterRefunds(item,saleNo,platformId,salePrice,buyerPostage,promoPercent){
  const original=_salePromoFee(item,saleNo,platformId,salePrice,buyerPostage,promoPercent);
  if(!original)return 0;
  const verified=_verifiedSaleFees(item,saleNo,salePrice,buyerPostage,platformId);
  if(verified&&Math.abs(Number(verified.promoPercent||0)-Number(promoPercent||0))<0.000001)return +Math.max(0,original-_evidenceRefundTotal(item,saleNo,'promoCredit')).toFixed(2);
  let ratio=0;
  if(platformId==='ebay'||platformId==='ebay_biz'){
    ratio=_sellerRefundCreditRatio(item,saleNo,salePrice,buyerPostage);
  }else if(platformId==='depop'){
    ratio=_allRefundRatio(item,saleNo,salePrice,buyerPostage);
  }
  return +Math.max(0,original*(1-ratio)).toFixed(2);
}

function _sellerPaysOutbound(platformId){
  // Kept as a compatibility helper for older display code. The canonical P&L
  // deducts any shippingCost the user actually entered regardless of platform;
  // a non-zero "your shipping cost" is a real cash outflow.
  return platformId!=='vinted'&&platformId!=='fb';
}

function _sellerPostageIncome(platformId,buyerPostage){
  const p=PLATFORMS[platformId];
  // seller_receives platforms (Vinted / FB in RETRADE's current model) store
  // salePrice as the amount the seller receives. Buyer delivery/protection is
  // paid on top and is not seller revenue.
  if(p&&p.pattern==='seller_receives')return 0;
  return Math.max(0,Number(buyerPostage)||0);
}

function _saleRefundTotals(item,saleNo){
  const target=Math.max(1,Number(saleNo)||1);
  const out={partialSeller:0,partialPlatform:0,fullSeller:0,fullPlatform:0,returnPostage:0,hasFull:false};
  ((item&&item.returnHistory)||[]).forEach(function(r){
    const rs=Math.max(1,Number(r.saleNo)||1);
    if(rs!==target)return;
    const amt=Math.max(0,Number(r.refundAmount)||0);
    out.returnPostage+=Math.max(0,Number(r.returnPostage)||0);
    if(r.type==='partial_seller')out.partialSeller+=amt;
    else if(r.type==='partial_ebay')out.partialPlatform+=amt;
    else if(r.type==='full_seller'){out.fullSeller+=amt;out.hasFull=true;}
    else if(r.type==='full_ebay'){out.fullPlatform+=amt;out.hasFull=true;}
  });
  Object.keys(out).forEach(function(k){if(typeof out[k]==='number')out[k]=+out[k].toFixed(2);});
  return out;
}

function _privateEbayBuyerFeeRefund(item,saleNo,salePrice,buyerPostage){
  const verified=_verifiedSaleFees(item,saleNo,salePrice,buyerPostage,'ebay');if(verified&&verified.priceBasis==='seller_receipt')return 0;
  const bpf=calcEbayBPF(salePrice);
  if(!bpf)return 0;
  const target=Math.max(1,Number(saleNo)||1);
  const refunded=((item&&item.returnHistory)||[]).filter(function(r){
    const rs=Math.max(1,Number(r.saleNo)||1);
    return rs===target&&(r.type==='full_seller'||r.type==='full_ebay'||r.type==='partial_seller'||r.type==='partial_ebay');
  }).reduce(function(sum,r){return sum+(Number(r.refundAmount)||0);},0);
  if(refunded<=0||salePrice<=0)return 0;
  // eBay says the private Buyer Protection fee is refunded pro-rata with the
  // item-price refund. It is eBay's money, not a seller cost. RETRADE's return
  // form historically stores the buyer-facing refund amount, so remove the
  // BPF share before treating that refund as seller cash outflow.
  const ratio=Math.max(0,Math.min(1,refunded/Math.max(0.01,Number(salePrice)||0)));
  return +(bpf*ratio).toFixed(2);
}

function calcPartsCost(i){
  return (i.parts||[]).reduce(function(s,p){return s+(Number(p.cost)||0);},0);
}

function calcItemRevenue(i){
  if(!i.salePrice)return 0;
  // Returned and not yet resold — revenue = 0
  if(i.isReturned)return 0;
  // Returned then resold — only the resale price counts as revenue
  const _hadFullReturn=(i.returnHistory||[]).some(r=>r.type==='full_seller'||r.type==='full_ebay');
  const _wasReturnedThenResold=i.resaleSalePrice&&_hadFullReturn;
  if(_wasReturnedThenResold)return+(i.resaleSalePrice||0).toFixed(2);
  // BUGFIX (Session E1): fully-returned-then-relisted-but-not-yet-resold —
  // original sale was reversed; sale 2 hasn't happened. Revenue = 0.
  if(_hadFullReturn&&!i.resaleSalePrice)return 0;
  // Normal sold (including partial refunds — partial doesn't reverse the sale).
  // F9 guard: resaleSalePrice only ever counts via the returned-then-resold path
  // above; a non-returned item's revenue is its single sale price. Returning
  // salePrice alone prevents a double-count if resaleSalePrice is ever set here
  // without a full return (a latent/corrupt state).
  return+(i.salePrice||0).toFixed(2);
}

function calcGrossProfit(i){
  if(!i.salePrice)return null;
  // v1.3 — once an item has a real completed sale, realised item P&L is the
  // chronological sum of immutable Sale-N and return events. This removes the
  // old Sale-1/Sale-2 ceiling and stops a later relist from rewriting an older
  // cycle. Exclude partner share in this calculation: percentage agreements
  // depend on this margin, so asking for their share here would recurse.
  // calcNetProfit owns the single partner deduction contract.
  const _actualCycles=(typeof _saleCycleNumbers==='function')?_saleCycleNumbers(i):[];
  if(_actualCycles.length){
    let _actualGross=0;
    _actualCycles.forEach(function(n){
      const cyc=_saleCycleSnapshot(i,n);if(!cyc)return;
      const b=_saleBreakdown({item:i,sale:String(n),saleDate:cyc.date,salePrice:cyc.price,snapshot:cyc,isReturnAdjustment:false,isReturned:false},true);
      _actualGross+=(Number(b.netProfit)||0)+(Number(b.partnerSplit)||0);
    });
    (i.returnHistory||[]).forEach(function(r){
      const b=_saleBreakdown({item:i,sale:'R',saleDate:_returnEventDate(r),isReturnAdjustment:true,isReturned:true,returnEntry:r});
      _actualGross+=(Number(b.netProfit)||0);
    });
    // A relisted-but-not-yet-resold item has incurred the NEXT insertion fee,
    // but no Sale-N event exists yet to carry it. Recognise that sunk fee once.
    if(!i.isReturned&&!i.dateSold&&!i.resaleSalePrice){
      const pending=(i.returnHistory||[]).slice().reverse().find(function(r){return (r.type==='full_seller'||r.type==='full_ebay')&&r._relistedAt;});
      if(pending&&pending._listingFeeAtRelist!=null)_actualGross-=Math.max(0,Number(pending._listingFeeAtRelist)||0);
    }
    return +_actualGross.toFixed(2);
  }
  // F4 — a sale marked fully returned with NO return record (empty returnHistory)
  // and no resale has zero revenue; without an entry to reverse it the code below
  // reports phantom profit. Force 0 to match calcItemRevenue's isReturned rule.
  if(i.isReturned && !i.resaleSalePrice && !(i.returnHistory||[]).length)return 0;
  // ── Multi-cycle full returns ────────────────────────────────────────────
  // When the item is physically back in stock after a full return, acquisition
  // cost/parts remain recoverable stock. Lifetime realised P&L is therefore the
  // sunk selling cost of each failed completed sale cycle. Sale 2+ cycles are
  // frozen on their return rows before the live resale slot is reused.
  const _fullRets=(i.returnHistory||[]).filter(function(r){return r.type==='full_seller'||r.type==='full_ebay';});
  if(i.isReturned&&_fullRets.length){
    let failed=0;
    _fullRets.forEach(function(r){failed+=_failedCycleLoss(i,r);});
    const listing=(Number(i.listingFee)||0)+(Number(i.resaleListingFee)||0);
    return +(-(failed+listing)).toFixed(2);
  }
  // Partial refund handling for fees:
  //   partial_seller (seller agreed): eBay refunds the fee difference — recalc BPF/promo on net sale price
  //   partial_ebay (eBay stepped in): eBay keeps the original fee — BPF/promo stay on full sale price
  //   Full returns are handled separately below (fee fully refunded on relist path)
  // v2.19.31 — Sale-1 partial refunds only. saleNo===2 belongs to the resale
  // branch below; untagged (legacy) entries are Sale 1 by default.
  const partialSellerRefund=(i.returnHistory||[]).filter(r=>r.type==='partial_seller'&&(Number(r.saleNo)||1)===1)
    .reduce((s,r)=>s+(r.refundAmount||0),0);
  // E3 P0 #1 — Resolve sale 1 economics. For items that were relisted then
  // resold, confirmRelist overwrites i.shippingCost/postage/packaging/promo
  // with sale 2 values. The pre-relist snapshot is stored on the latest full-
  // return entry (_*AtRelist fields). When present, prefer the snapshot for
  // sale 1 cost/fee calculations. Older items without snapshot fall back to
  // current values (slightly wrong but no worse than before).
  const _hasResale=!!i.resaleSalePrice;
  const _fullReturnEntry=(i.returnHistory||[]).slice().reverse().find(r=>(r.type==='full_seller'||r.type==='full_ebay')&&(Number(r.saleNo)||1)===1);
  const _snap=(_hasResale&&_fullReturnEntry)?_fullReturnEntry:null;
  const _s1SalePrice=_snap?(_fullReturnEntry._salePriceAtRelist||_fullReturnEntry._salePriceAtReturn||i.salePrice||0):(i.salePrice||0);
  const _s1Postage=(_snap&&_fullReturnEntry._postageAtRelist!==undefined)?_fullReturnEntry._postageAtRelist:(i.postage||0);
  const _s1Shipping=(_snap&&_fullReturnEntry._shippingCostAtRelist!==undefined)?_fullReturnEntry._shippingCostAtRelist:(i.shippingCost||0);
  const _s1Packaging=(_snap&&_fullReturnEntry._packagingCostAtRelist!==undefined)?_fullReturnEntry._packagingCostAtRelist:(i.packagingCost||0);
  const _s1Promo=(_snap&&_fullReturnEntry._promoPercentAtRelist!==undefined)?_fullReturnEntry._promoPercentAtRelist:(i.promoPercent||0);
  const _baseSale=_snap?_s1SalePrice:i.salePrice;
  const _s1PlatformId=_s1Platform(i);
  // Canonical fee path: keep the ORIGINAL sale base intact, then apply any
  // eligible refund credit to the fee itself. This is essential for banded
  // eBay Business categories: recalculating a fictitious lower sale can move
  // money between bands and produce the wrong credit.
  const bpf=_netPlatformFeeAfterRefunds(i,1,_s1PlatformId,_baseSale,_s1Postage);
  // Advertising uses the same refund-credit rules as the platform fee. A seller-
  // handled eligible refund can credit some/all of the ad charge; an eBay-
  // stepped-in refund keeps the original charge. Never special-case "full" to 0.
  const promoCost=_netPromoFeeAfterRefunds(i,1,_s1PlatformId,_baseSale,_s1Postage,_s1Promo);
  // Determine if this item has been relisted after a full return
  // (isReturned=false but returnHistory has a full return entry, and no dateSold / resaleSalePrice)
  // Full returns only: eBay refunds BPF back to seller (transaction fully reversed)
  // Partial returns: fee treatment depends on refund type (see above)
  const _wasRelisted = !i.isReturned && !i.dateSold && !i.resaleSalePrice &&
    (i.returnHistory||[]).some(r=>r.type==='full_seller'||r.type==='full_ebay');
  // Refund principal is a cash outflow regardless of who handled it. Fee relief
  // is modelled separately above, so revenue is never distorted by changing the
  // original transaction base.
  const partialEbayRefund=(i.returnHistory||[]).filter(r=>r.type==='partial_ebay'&&(Number(r.saleNo)||1)===1)
    .reduce((s,r)=>s+(r.refundAmount||0),0);
  // Private eBay's stored sale/refund amounts are buyer-facing and include the
  // Buyer Protection component. eBay returns that component itself, so add its
  // prorated reversal back before treating a partial refund as seller cash out.
  const _s1PrivateBpfRefund=(_s1PlatformId==='ebay')?(i.returnHistory||[])
    .filter(function(r){return (Number(r.saleNo)||1)===1&&(r.type==='partial_seller'||r.type==='partial_ebay');})
    .reduce(function(sum,r){return sum+_refundCreditsForEntry(i,r).platformCredit;},0):0;
  // When a full-returned item has been relisted, its sale revenue is gone. Any
  // seller fee that was NOT credited remains a real loss. Private-eBay BPF is
  // buyer-funded rather than a seller fee, so it must not become a phantom cost.
  const _platformFeeIsSellerCost=(_s1PlatformId!=='ebay');
  const rev=_wasRelisted
    ? (_platformFeeIsSellerCost?-bpf:0)
    : _baseSale+_s1Postage-bpf-partialSellerRefund-partialEbayRefund+_s1PrivateBpfRefund;
  const returnCost=(i.returnHistory||[]).reduce(function(s,r){
    const fullReturn=(r.type==='full_seller'||r.type==='full_ebay');
    const _rSale=(r.saleNo===2)?2:1;
    if(fullReturn&&_rSale===1){
      if(_wasRelisted){
        // Sale principal already removed above; only return postage remains here.
        return s+(r.returnPostage||0);
      }
      const refund=Math.max(0,Number(r.refundAmount)||0);
      if(_s1PlatformId==='ebay'){
        // Private eBay: the refund field is buyer-facing. eBay refunds its own
        // Buyer Protection share, so only the seller-funded portion is cash out.
        const buyerFeeRefund=_privateEbayBuyerFeeRefund(i,1,_baseSale,_s1Postage);
        return s+Math.max(0,refund-buyerFeeRefund)+(r.returnPostage||0);
      }
      // Seller-fee platforms: fee credits are already reflected by `bpf` above;
      // the refund principal itself is still paid back in full.
      return s+refund+(r.returnPostage||0);
    }
    // Partial refunds: refund principal handled via revenue adjustment above.
    // Only charge return postage here (refund amount itself is already netted out).
    return s+(r.returnPostage||0);
  },0);
  const partsCost=calcPartsCost(i);
  // Vinted (and any future buyer-pays-postage-only platform): seller pays nothing to ship
  const _platForCost=_itemPlatform(i);
  const _sellerPaysShipping=(_platForCost!=='vinted'&&_platForCost!=='fb');
  // v2.19.26 — both listings' insertion fees. resaleListingFee is added here
  // rather than inside the resale branch below so a relisted-but-unsold item
  // still carries the fee it has already been charged.
  const listingFee=(i.listingFee||0)+(i.resaleListingFee||0);
  // v2.21.45 — a fully-returned item that hasn't been resold is BACK IN STOCK: its cost
  // (buy + parts) is recoverable capital, not a realised loss. Only the sunk selling costs
  // (shipping/pkg/promo/return/fees/listing) count. Resold items keep the cost (consumed by
  // the resale, v2.21.16). Display-only — calcGrossProfit does NOT feed SA103.
  const _backInStock=!!i.isReturned&&(i.returnHistory||[]).some(function(r){return r.type==='full_seller'||r.type==='full_ebay';});
  const cost=(_backInStock?0:_itemAcquisitionCost(i))+(_sellerPaysShipping?_s1Shipping:0)+(_sellerPaysShipping?_s1Packaging:0)+promoCost+returnCost+(_backInStock?0:partsCost)+listingFee;
  let profit=rev-cost;
  // Second sale (resold after return)
  if(i.resaleSalePrice){
    const rPostage=i.resalePostage!=null?i.resalePostage:(i.postage||0);
    const _rPlatformId=i.resalePlatform||_itemPlatform(i);
    const _liveResaleNo=_currentResaleCycleNo(i);
    const rBPF=_netPlatformFeeAfterRefunds(i,_liveResaleNo,_rPlatformId,i.resaleSalePrice,rPostage);
    const rPromoCost=_netPromoFeeAfterRefunds(i,_liveResaleNo,_rPlatformId,i.resaleSalePrice,rPostage,i.resalePromoPercent||0);
    // v2.19.31 — partial refunds tagged to Sale 2. Principal is deducted here;
    // any eligible fee/boost credit is already reflected in the canonical net
    // fee helpers above.
    const rPartialSeller=(i.returnHistory||[]).filter(r=>r.type==='partial_seller'&&(Number(r.saleNo)||1)===_liveResaleNo).reduce((s,r)=>s+(r.refundAmount||0),0);
    const rPartialEbay=(i.returnHistory||[]).filter(r=>r.type==='partial_ebay'&&(Number(r.saleNo)||1)===_liveResaleNo).reduce((s,r)=>s+(r.refundAmount||0),0);
    const _rPrivateBpfRefund=(_rPlatformId==='ebay')?(i.returnHistory||[])
      .filter(function(r){return (Number(r.saleNo)||1)===_liveResaleNo&&(r.type==='partial_seller'||r.type==='partial_ebay');})
      .reduce(function(sum,r){return sum+_refundCreditsForEntry(i,r).platformCredit;},0):0;
    const _rFull=(i.returnHistory||[]).slice().reverse().find(function(r){return (Number(r.saleNo)||1)===_liveResaleNo&&(r.type==='full_seller'||r.type==='full_ebay');});
    let _rFullSellerCash=0;
    if(_rFull){
      _rFullSellerCash=Math.max(0,Number(_rFull.refundAmount)||0);
      if(_rPlatformId==='ebay')_rFullSellerCash=Math.max(0,_rFullSellerCash-_refundCreditsForEntry(i,_rFull).platformCredit);
    }
    const rRev=i.resaleSalePrice+rPostage-rBPF-(i.resaleShippingCost||0)-(i.resalePackagingCost||0)-rPromoCost
      -rPartialSeller-rPartialEbay+_rPrivateBpfRefund-_rFullSellerCash;
    profit+=rRev;
  }
  return+profit.toFixed(2);
}

function calcNetProfit(i){
  const gross=calcGrossProfit(i);
  if(gross===null)return null;
  const owed=_accountItemOwed(i); // null if no split set, or item unsold
  if(owed===null)return gross;
  return+(gross-owed).toFixed(2);
}






// Launch Audit v1.3 — deterministic cash-ledger coverage. These checks model
// the real event ledger rather than the old profit-to-cash bridge.


// Launch Audit v1.3 — Summary must count each sale cycle, not only the final
// item state. Sale 1/2 returns and Sale 3 remain separate dated transactions.


function calcCOGSOnly(i){
  return +(_itemAcquisitionCost(i)+calcPartsCost(i)).toFixed(2);
}

function _estimatedPartnerCutFromProfit(i,profit){
  if(i==null)return 0;
  if(_itemAccountType(i)==='supplier')return 0;
  const fixed=_fixedAccountAmount(i);if(fixed!=null)return fixed;
  if(profit==null)return 0;
  if(i.accountPaidAmount!=null)return +Math.max(0,Number(i.accountPaidAmount)||0).toFixed(2);
  let pct=i.accountSplitPercent;
  if(pct==null&&i.accountId){
    const acct=(_accounts||[]).find(function(a){return a.id===i.accountId;});
    if(acct&&acct.defaultSplitPercent!=null)pct=acct.defaultSplitPercent;
  }
  if(pct==null)return 0;
  pct=Math.max(0,Math.min(100,Number(pct)||0));
  return +(Math.max(0,Number(profit)||0)*(pct/100)).toFixed(2);
}

// v1.4.10 — Expected profit is an operational stock metric, not merely the
// current realised P&L. If a physical item is back in hand after one or more
// full-return cycles, show what its LIFETIME P&L would become if the next sale
// completes at the current expected ask. Acquisition cost stays sunk/recoverable
// exactly once; the hypothetical next cycle only adds its incremental economics.
function calcEstGrossProfit(i){
  if(!i)return null;
  const onHand=!i.scrappedAt&&(!!i.isReturned||(!i.dateSold&&!i.resaleSalePrice));
  const hasCompletedReturn=(i.returnHistory||[]).some(function(r){return r&&(r.type==='full_seller'||r.type==='full_ebay');});

  if(onHand&&hasCompletedReturn){
    const base=calcGrossProfit(i);
    if(base===null)return null;
    // Once the returned unit has been relisted, salePrice is the live ask.
    // estSalePrice is a sourcing-era estimate and may legitimately remain higher;
    // never let that stale estimate replace the price the item is actually listed at.
    const ask=(Number(i.salePrice)>0)?Number(i.salePrice):Math.max(0,Number(i.estSalePrice)||0);
    if(ask<=0)return base;
    const platformId=_itemPlatform(i);
    const post=Math.max(0,Number(i.postage)||0);
    const sellerPostage=(typeof _sellerPostageIncome==='function')?_sellerPostageIncome(platformId,post):post;
    const bpf=Math.max(0,Number(calcPlatformBPF(i,ask,post,platformId))||0);
    const promo=Math.max(0,Number(_calcPromoFee(platformId,ask,post,Number(i.promoPercent)||0))||0);
    const sellerPays=(typeof _sellerPaysOutbound==='function')?_sellerPaysOutbound(platformId):(platformId!=='vinted'&&platformId!=='fb');
    const fulfilment=sellerPays?(Math.max(0,Number(i.shippingCost)||0)+Math.max(0,Number(i.packagingCost)||0)):0;
    // A full return restores buy cost + parts to stock, so calcGrossProfit(base)
    // correctly does NOT realise them as a loss while the unit is back in hand.
    // The hypothetical next successful sale consumes that stock basis once as COGS.
    const stockBasis=Math.max(0,_itemAcquisitionCost(i))+(Number(calcPartsCost(i))||0);
    // Any relist insertion fee already recorded on the return event is already
    // contained in calcGrossProfit(base), so never deduct it twice here.
    const nextCycle=ask+sellerPostage-bpf-promo-fulfilment-stockBasis;
    return +(base+nextCycle).toFixed(2);
  }

  // Fresh listed stock keeps the established estimate semantics.
  if(!i.salePrice)return null;
  const base=calcGrossProfit(i);
  if(base===null)return null;
  return +base.toFixed(2);
}

function calcEstProfit(i){
  const gross=calcEstGrossProfit(i);
  if(gross===null)return null;
  return +(gross-_estimatedPartnerCutFromProfit(i,gross)).toFixed(2);
}

function calcROI(i){
  if(!i.dateSold&&!i.isReturned&&!i.resaleSalePrice&&!i.scrappedAt)return null;
  // ROI denominator = capital actually outlaid to acquire and prep the item.
  // eBay fees (BPF) and promo fees are deductions from revenue, not investments —
  // they do not belong in the denominator. This keeps ROI honest:
  //   e.g. £15 cost → £39 net profit = 260% ROI (not 135%).
  let totalInvested=(_fixedAccountAmount(i)!=null?_fixedAccountAmount(i):_itemAcquisitionCost(i))+(i.shippingCost||0)+(i.packagingCost||0)+calcPartsCost(i);
  // For resold items: add resale shipping/packaging (real outlay on the second go).
  if(i.resaleSalePrice){
    totalInvested+=(i.resaleShippingCost||0)+(i.resalePackagingCost||0);
  }
  if(totalInvested<=0)return null;
  return+((calcNetProfit(i)/totalInvested)*100).toFixed(1);
}

function calcMargin(i){
  if(!i.dateSold&&!i.isReturned&&!i.resaleSalePrice&&!i.scrappedAt)return null;
  const rev=calcItemRevenue(i);
  if(!rev||rev<=0)return null;
  const profit=calcNetProfit(i);
  if(profit===null)return null;
  return+((profit/rev)*100).toFixed(1);
}

function daysBetween(d1,d2){
  // E3 P2 #10 — Null/empty inputs previously yielded ~20,000 days
  // (Unix epoch fallthrough), bucketing null-dateListed items into
  // 'stale'. Return -1 sentinel; filter call sites should guard on
  // i.dateListed before calling rather than relying on the sentinel,
  // because no single sentinel value can be excluded from all bucket
  // ranges simultaneously (fresh=<=30 includes -1, stale=>=90 doesn't).
  if(!d1||!d2)return -1;
  const a=new Date(d1);
  const b=new Date(d2);
  if(isNaN(a)||isNaN(b))return -1;
  const diff=Math.abs(b-a);
  return Math.floor(diff/(1000*60*60*24));
}

function _effectiveListDate(i){
  if(!i)return null;
  if(!i.dateSold&&!i.resaleSalePrice){
    // Most recent relist wins. confirmRelist and markRelisted both maintain
    // _lastRelistAt, so this is the authoritative clock-reset point.
    if(i._lastRelistAt)return i._lastRelistAt;
    // v2.15.0 legacy fallback — items relisted BEFORE this version have a
    // _relistedAt on their return entry but no maintenance record. The old
    // guard here was `i.isReturned && !i.resaleSalePrice`, which could never
    // be true for a relisted item because confirmRelist sets isReturned=false
    // when it restores the item to active stock. The branch was therefore dead
    // and those items silently kept their ORIGINAL dateListed age.
    const r=(i.returnHistory||[]).slice().reverse().find(function(r){return(r.type==='full_seller'||r.type==='full_ebay')&&r._relistedAt;});
    if(r&&r._relistedAt)return r._relistedAt;
    // v2.21.48 — returned-and-back item is fresh again; clock from the return date.
    const _rd=(typeof _returnedToStockDate==='function')?_returnedToStockDate(i):null;
    if(_rd)return _rd;
  }
  return i.dateListed||null;
}

function _lifetimeListDays(i){
  if(!i||!i.dateListed)return null;
  const end=i.dateSold||i.resaleDateSold||new Date().toISOString().split('T')[0];
  return daysBetween(i.dateListed,end);
}

function _timeToList(i){
  if(!i || !i.dateSourced || !i.dateListed) return null;
  const d=daysBetween(i.dateSourced,i.dateListed);
  return d<0 ? null : d;
}

function _daysInStock(i){
  if(!i) return null;
  // v2.21.48 — a returned item that's back in stock restarts its clock from the
  // return date (fresh repost time), not the original sourcing date.
  const start=(typeof _returnedToStockDate==='function' && _returnedToStockDate(i)) || i.dateSourced;
  if(!start) return null;
  const today=new Date().toISOString().split('T')[0];
  const d=daysBetween(start,today);
  return d<0 ? null : d;
}

function calcDaysToSell(i){
  if(!i)return null;
  // Sale-N aware average listing velocity. Every completed cycle owns its
  // frozen listing date and sale date; failed cycles therefore remain in the
  // average after Sale 3/4+ instead of collapsing into the latest resale.
  if(typeof _saleCycleNumbers==='function'&&typeof _saleCycleSnapshot==='function'){
    const vals=[];
    _saleCycleNumbers(i).forEach(function(n){
      const cyc=_saleCycleSnapshot(i,n);
      if(!cyc||!cyc.listedDate||!cyc.date)return;
      const d=daysBetween(cyc.listedDate,cyc.date);
      if(d>=0&&Number.isFinite(Number(d)))vals.push(Number(d));
    });
    if(vals.length)return Math.round(vals.reduce(function(a,b){return a+b;},0)/vals.length);
  }
  if(i.dateSold&&i.dateListed){const d=daysBetween(i.dateListed,i.dateSold);return d>=0?d:null;}
  return null;
}

// UC uses the supplied assessment period, not the HMRC annual mileage bands.
function _ucMileageSummary(from,to){
  if(!_reportDateValid(from)||!_reportDateValid(to)||from>to||(Date.parse(to)-Date.parse(from))/86400000>=31)throw new Error('Enter one UC assessment period (up to 31 days).');
  const miles=(DB.trips||[]).filter(t=>t.date>=from&&t.date<=to).reduce((n,t)=>n+Math.max(0,Number(t.mileage)||0),0);
  return {from,to,miles,allowance:+(Math.min(miles,833)*0.45+Math.max(0,miles-833)*0.25).toFixed(2)};
}

// A selected-period worksheet is a read-only snapshot. It shares the annual
// paid-stock/settlement owner, but never uses cash-pot funding as a tax filter.
function _reportDateValid(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const stamp=Date.parse(value+'T00:00:00Z');
  return Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===value;
}
function _freezeReport(value){
  if(value&&typeof value==='object'&&!Object.isFrozen(value)){
    Object.keys(value).forEach(function(key){_freezeReport(value[key]);});Object.freeze(value);
  }
  return value;
}
function _buildPeriodReport(basis,from,to,options){
  options=options||{};
  const round=function(value){return Math.round((Number(value)||0)*100)/100;};
  const errors=[];
  const title=basis==='uc'?'Universal Credit reporting worksheet':'HMRC cash-basis summary';
  const report={valid:false,errors:errors,basis:basis,title:title,from:from,to:to,
    generatedAt:new Date().toISOString(),income:0,totalExpenses:0,profit:0,
    expensesBeforeMileage:0,mileageMiles:0,mileageCost:0,taxPaid:0,niPaid:0,pensionPaid:0,
    reportableEarnings:0,loanInterestRecorded:0,loanInterestAllowed:0,loanInterestExcluded:0,
    expenseLines:[],rows:[],notes:[],saleCount:0,reviewItems:[]};
  if(basis!=='hmrc'&&basis!=='uc')errors.push('Choose HMRC or Universal Credit.');
  if(!_reportDateValid(from)||!_reportDateValid(to))errors.push('Enter valid start and end dates.');
  else if(from>to)errors.push('The start date must be on or before the end date.');
  else if(basis==='uc'&&(Date.parse(to)-Date.parse(from))/86400000>=31)errors.push('Universal Credit needs one assessment period of up to 31 days. Choose its exact dates.');
  if(basis==='uc'){
    [['taxPaid','Income Tax'],['niPaid','National Insurance'],['pensionPaid','Pension contributions']].forEach(function(pair){
      const raw=options[pair[0]],value=raw==null||raw===''?0:Number(raw);
      if(!Number.isFinite(value)||value<0)errors.push(pair[1]+' paid must be zero or a positive amount.');
      else report[pair[0]]=round(value);
    });
  }
  if(errors.length)return _freezeReport(report);
  const p=_buildTaxCashSummary(from,to,title);
  const claimedHmrcMileage=p.motorMethod==='actual'?0:round(p.mileage.cost);
  const byBox=Object.assign({},p.byBox);
  report.income=round(p.totalBusinessIncome);
  report.mileageMiles=round(p.mileage.miles);
  report.mileageCost=claimedHmrcMileage;
  report.totalExpenses=round(report.income-p.netProfit);
  report.loanInterestRecorded=round(byBox[25]||0);
  report.loanInterestAllowed=report.loanInterestRecorded;
  if(basis==='uc'){
    const mileage=_ucMileageSummary(from,to);
    // Cars/vans use UC mileage even when HMRC uses actual vehicle running costs.
    // Public transport and parking retain their separate travel classification.
    const excludedMotor=p.motorMethod==='actual'?round(p.motorActual):0;
    byBox[20]=round((byBox[20]||0)-claimedHmrcMileage-excludedMotor);
    // UC limits interest on business loans to GBP 41 in each assessment
    // period. HMRC keeps its recorded allowable interest without this cap.
    report.loanInterestExcluded=Math.max(0,round(report.loanInterestRecorded-41));
    report.loanInterestAllowed=round(report.loanInterestRecorded-report.loanInterestExcluded);
    byBox[25]=report.loanInterestAllowed;
    report.mileageMiles=round(mileage.miles);report.mileageCost=mileage.allowance;
    report.totalExpenses=round(report.totalExpenses-claimedHmrcMileage-excludedMotor-report.loanInterestExcluded+mileage.allowance);
  }else byBox[20]=round((byBox[20]||0)-claimedHmrcMileage);
  report.expensesBeforeMileage=round(report.totalExpenses-report.mileageCost);
  const categories={20:'Travel and vehicle costs',21:'Rent, utilities and insurance',22:'Repairs and equipment',
    23:'Postage, packaging and office',24:'Advertising and marketing',25:'Loan interest',
    26:'Platform and payment fees',28:'Professional fees',30:'Returns and other expenses'};
  report.expenseLines.push(['Stock, repairs and consignor payments',round(p.box17)]);
  Object.keys(byBox).sort(function(a,b){return Number(a)-Number(b);}).forEach(function(box){
    if(round(byBox[box])!==0)report.expenseLines.push([categories[box]||('Other recorded expenses (category '+box+')'),round(byBox[box])]);
  });
  report.expenseLines.push([basis==='uc'?'UC mileage allowance':'HMRC mileage allowance',report.mileageCost]);
  const lineTotal=round(report.expenseLines.reduce(function(sum,row){return sum+row[1];},0));
  if(Math.abs(lineTotal-report.totalExpenses)>0.01){
    errors.push('Recorded expense categories do not reconcile. Review the source records before downloading.');
    return _freezeReport(report);
  }
  report.profit=round(report.income-report.totalExpenses);
  report.reportableEarnings=round(report.profit-report.taxPaid-report.niPaid-report.pensionPaid);
  report.saleCount=(p.events||[]).filter(function(event){return !event.isReturnAdjustment;}).length;
  report.reviewItems=(p.cashDetail&&p.cashDetail.assumptions||[]).map(function(item){return Object.assign({},item);});
  report.notes.push('Both dates are included. Amounts are GBP. This worksheet prepares figures; it does not submit a return.');
  report.notes.push('Verified receipts, fees, shipping and refunds use their source transaction dates. Components without verified evidence retain recorded sale/refund dates. Listing charges and credits use their own recorded dates. Check marketplace balances as well as bank payments before reporting.');
  report.notes.push('Item listing charges and separately logged expenses are both included. If an invoice expense covers the same charges, reconcile the source records so each charge is claimed once.');
  report.notes.push('Paid business stock is included even when unsold or funded personally. Owner contributions, drawings, opening balances and cash adjustments are excluded.');
  report.notes.push('Personal disposals must remain outside business stock records. Check consignor payments against your arrangement; owner or partnership profit distributions are not business expenses.');
  if(basis==='uc'){
    report.notes.push('Use the exact assessment dates shown in your UC account. Cars/vans: 45p for the first 833 business miles, then 25p within this period; vehicle running costs are excluded.');
    if(report.loanInterestExcluded>0)report.notes.push('Business loan interest is limited to GBP 41.00 per UC assessment period. Recorded interest: GBP '+report.loanInterestRecorded.toFixed(2)+'; allowed: GBP '+report.loanInterestAllowed.toFixed(2)+'; excluded: GBP '+report.loanInterestExcluded.toFixed(2)+'. Review the recorded interest and assessment dates.');
    report.notes.push('Tax, NI and pension amounts are your entries for eligible payments actually made in this period, not an estimate. Do not enter a payment already recorded as a business expense.');
    report.notes.push('The signed earnings figure is not a benefit award. DWP applies loss carry-forward, the minimum income floor and household circumstances separately.');
  }else{
    report.notes.push('Cash basis uses paid stock and recorded expenses. Mileage uses earlier trips in each tax year: 55p for the first 10,000 miles from 6 April 2026 (45p before then), then 25p.');
    if(p.motorMethod==='actual')report.notes.push('Your HMRC motor setting uses actual vehicle costs, so no mileage allowance is deducted.');
    report.notes.push('A monthly or custom-period profit is not a separate tax bill. Use the full tax year and your other income for Self Assessment.');
  }
  const missing=report.reviewItems.filter(function(item){return item.excluded&&!item.kind;});
  if(missing.length)report.notes.push(missing.length+' undated purchase/repair record(s), totalling GBP '+round(missing.reduce(function(sum,item){return sum+item.amount;},0)).toFixed(2)+', are excluded. Add their actual purchase dates before filing.');
  if(report.reviewItems.some(function(item){return item.kind||!item.excluded;}))report.notes.push('Review the record notes for missing or estimated dates, estimated listing charges and incomplete supplier payment allocations before filing.');
  report.rows=[[title],['Period start',from],['Period end (inclusive)',to],['Generated (UTC)',report.generatedAt],[],['INCOME'],['Business income',report.income],[],['BUSINESS EXPENSES']];
  report.expenseLines.forEach(function(row){report.rows.push(row.slice());});
  report.rows.push(['Total business expenses',report.totalExpenses],[],['RESULT'],['Business profit / (loss)',report.profit]);
  if(basis==='uc')report.rows.push(['Income Tax paid',report.taxPaid],['National Insurance paid',report.niPaid],['Pension contributions paid',report.pensionPaid],['Earnings after paid deductions / (loss)',report.reportableEarnings]);
  report.rows.push([],['ACTIVITY'],['Recorded sales',report.saleCount],['Business miles',report.mileageMiles],[],['REPORTING NOTES']);
  report.notes.forEach(function(note){report.rows.push([note]);});
  if(report.reviewItems.length){report.rows.push([],['TIMING REVIEW'],['Record reference','Amount (GBP)','Reason']);report.reviewItems.forEach(function(item){report.rows.push([String(item.itemId||''),round(item.amount),item.reason]);});}
  report.valid=true;
  return _freezeReport(report);
}

// Report-pack presentation is a read-only view of the existing dated engines.
// Reclassification below moves an amount between headings; it never creates a
// payment, repairs a record or changes management profit or cash-basis totals.
function _reportPackMoney(value){return Math.round((Number(value)||0)*100)/100;}
function _reportPackLine(key,label,value,extra){
  return Object.assign({key:key,label:label,value:_reportPackMoney(value),unit:'GBP',kind:'expense',note:''},extra||{});
}
function _reportPackReviewItems(items){
  const names=new Map(_businessItems(allItems()).map(function(item){return [String(item.id),item.item||item.gid||String(item.id)];}));
  (_accounts||[]).forEach(function(account){(account.settlements||[]).forEach(function(payment){if(payment.id)names.set(String(payment.id),(account.name||'Supplier')+' payment'+(payment.date?' — '+payment.date:''));});});
  return (items||[]).map(function(item){return Object.assign({},item,{itemName:names.get(String(item.itemId))||'Saved payment record'});});
}
function _reportPackCategories(cash,report){
  const round=_reportPackMoney,boxes=Object.assign({},cash.byBox),uc=report.basis==='uc';
  const claimedMileage=cash.motorMethod==='actual'?0:round(cash.mileage.cost);
  boxes[20]=round((boxes[20]||0)-claimedMileage-(uc&&cash.motorMethod==='actual'?cash.motorActual:0));
  if(uc)boxes[25]=report.loanInterestAllowed;
  // Software has a historical internal Box-30 label. The reporting headings
  // use office/software while preserving that saved category and its amount.
  const software=round((cash.byCategory['Software & subscriptions']||{}).amount);
  boxes[30]=round((boxes[30]||0)-software);
  boxes[23]=round((boxes[23]||0)+software);
  let promotions=0,returnPostage=0,partsPostage=0;
  (cash.tradingCashEvents||[]).forEach(function(event){
    const signed=(event.direction==='in'?-1:1)*(Number(event.amount)||0);
    if(event.type==='promo_fee'||(event.type==='fee_refund'&&event.component==='promotion'))promotions+=signed;
    if(event.type==='return_postage')returnPostage+=signed;
  });
  // A legacy part explicitly named Return postage is a postal cost. Only this
  // exact recorded label is recognised; arbitrary descriptions are not guessed.
  allItems().forEach(function(item){
    if(!item||!item.id||_isPersonalSale(item)||(item.item||'').trim().toUpperCase()==='MONTH END')return;
    (item.parts||[]).forEach(function(part){
      const date=part.date||item.dateSourced||null;
      if(date&&date>=report.from&&date<=report.to&&String(part.description||'').trim().toLowerCase()==='return postage')partsPostage+=Number(part.cost)||0;
    });
  });
  promotions=round(promotions);returnPostage=round(returnPostage);partsPostage=round(partsPostage);
  boxes[24]=round((boxes[24]||0)+promotions);
  boxes[26]=round((boxes[26]||0)-promotions);
  boxes[30]=round((boxes[30]||0)-returnPostage);
  boxes[23]=round((boxes[23]||0)+returnPostage+partsPostage);
  // The saved marketplace charge does not identify a separate bank/processor
  // service. Present bundled selling/listing charges as other business costs;
  // separately recorded financial charges retain their existing Box-26 amount.
  const marketplace=round(cash.selling.platformFees+cash.selling.listingFees-promotions);
  const values={goods:round(cash.box17-partsPostage),travel:round(boxes[20]),premises:round(boxes[21]),repairs:round(boxes[22]),office:round(boxes[23]),marketing:round(boxes[24]),interest:round(boxes[25]),financial:round(boxes[26]-(uc?0:marketplace)),marketplace:uc?0:marketplace,professional:round(boxes[28]),staff:round(boxes[19]),other:round(boxes[30])};
  Object.keys(boxes).forEach(function(box){if(![19,20,21,22,23,24,25,26,28,30].includes(Number(box)))values.other=round(values.other+boxes[box]);});
  if(uc){values.office=round(values.office+values.repairs);values.repairs=0;}
  const definitions=[
    ['goods','Goods and materials','11','17','Stock bought for resale, including unsold stock, and recorded supplier payments.'],
    ['travel','Other business travel','12','20','Recorded fares, parking and other travel. Vehicle mileage is separate.'],
    ['premises','Business premises','14','21','Recorded business rent, utilities and insurance.'],
    ['repairs','Repairs and equipment','15','22','Recorded repairs and equipment costs.'],
    ['office','Office, equipment, postage and software','18','23','Includes postage, packaging, stationery and software subscriptions.'],
    ['marketing','Advertising and marketing','19','24','Includes marketplace promotion charges and recorded advertising.'],
    ['interest','Business loan interest','17','25',uc?'Eligible business loan interest, capped at £41 for this assessment period.':'Recorded business loan interest.'],
    ['financial',uc?'Marketplace, payment and listing fees':'Bank and payment processing charges','17','26',uc?'RETRADE breakdown of selling expenses. Match to the relevant expense field in your form.':'Separately recorded bank and payment-processing charges. Check their description and evidence.'],
    ['marketplace','Marketplace selling and listing fees','19','30','Bundled marketplace selling costs, excluding promotion charges. Check separately itemised payment-processing fees against their evidence.'],
    ['professional','Legal and professional costs','16','28','Recorded accountancy, legal and professional fees.'],
    ['staff','Staff costs','13','19','Recorded eligible staff costs.'],
    ['other','Other recorded business expenses','19','30','Includes customer refunds. Review eligibility and any uncategorised costs.']
  ];
  const lines=definitions.filter(function(d){return values[d[0]]!==0;}).map(function(d){return _reportPackLine(d[0],d[1],values[d[0]],{shortBox:d[2],fullBox:d[3],note:d[4]});});
  return {lines:lines,total:round(lines.reduce(function(sum,line){return sum+line.value;},0)),software:software,promotions:promotions,marketplace:marketplace,partsPostage:partsPostage,returnPostage:returnPostage};
}
function _hmrcReportingExpenses(cash){
  const categories=_reportPackCategories(cash,{basis:'hmrc',from:cash.from,to:cash.to});
  const mileageCost=cash.motorMethod==='actual'?0:_reportPackMoney(cash.mileage.cost);
  const lines=categories.lines.slice();
  if(mileageCost)lines.push(_reportPackLine('mileage_allowance','Vehicle mileage allowance',mileageCost,{kind:'expense',shortBox:'12',fullBox:'20',note:cash.mileage.miles+' business miles; the rate and allowance follow the tax year.'}));
  const notes=[];
  if(categories.marketplace)notes.push('Classification judgement: bundled marketplace selling and listing charges are grouped as other business expenses (SA103F 30 / SA103S 19). The saved totals do not separately identify bank or payment-processing services. Check any separately itemised processor charge against its evidence. Promotion fees remain advertising; separately recorded bank/payment charges remain financial costs.');
  return {lines:lines,total:_reportPackMoney(categories.total+mileageCost),mileageCost:mileageCost,notes:notes};
}
function _reportPackFilingLines(report){
  const round=_reportPackMoney;
  const shortDefs=[['11','goods','Costs of goods bought for resale or goods used'],['12','travel','Car, van and travel expenses'],['13','staff','Wages, salaries and other staff costs'],['14','premises','Rent, rates, power and insurance costs'],['15','repairs','Repairs and maintenance of property and equipment'],['16','professional','Accountancy, legal and other professional fees'],['17','financial','Interest, bank and other financial charges'],['18','office','Phone, fax, stationery and other office costs'],['19','other','Other allowable business expenses']];
  const fullDefs=[['17','goods','Cost of goods bought for resale or goods used'],['19','staff','Wages, salaries and other staff costs'],['20','travel','Car, van and travel expenses'],['21','premises','Rent, rates, power and insurance costs'],['22','repairs','Repairs and maintenance of property and equipment'],['23','office','Phone, fax, stationery and other office costs'],['24','marketing','Advertising and marketing costs'],['25','interest','Interest on bank and other loans'],['26','financial','Bank, credit card and other financial charges'],['28','professional','Accountancy, legal and other professional fees'],['30','other','Other business expenses']];
  const build=function(form,defs){
    const short=form==='short',boxField=short?'shortBox':'fullBox';
    const line=function(key,label,value,box,kind,note){return _reportPackLine(key,label,value,{box:box,kind:kind,note:note||'',total:kind==='total'||kind==='result'});};
    const income=report.incomeLines.find(function(entry){return entry.key==='sales_receipts';});
    const other=report.incomeLines.find(function(entry){return entry.key==='supplier_refunds';});
    const out=[line('turnover','Turnover',income?income.value:0,short?'9':'15','income','Gross business sales receipts, including buyer-paid postage.'),line('other_income','Other business income',other?other.value:0,short?'10':'16','income','Supplier refunds and other recorded business income.')];
    defs.forEach(function(def){
      const components=report.entryLines.filter(function(entry){return entry.kind==='expense'&&entry[boxField]===def[0];});
      const amount=round(components.reduce(function(sum,entry){return sum+entry.value;},0));
      if(amount!==0)out.push(line(def[1],def[2],amount,def[0],'expense',components.map(function(entry){return entry.label;}).join('; ')));
    });
    out.push(line('total_expenses','Total allowable expenses',report.totalExpenses,short?'20':'31','total','Total of the expense boxes above; not an additional expense.'));
    out.push(line('profit','Net profit',Math.max(0,report.profit),short?'21':'47','result','Bookkeeping profit before any further tax adjustments.'));
    out.push(line('loss','Net loss',Math.max(0,-report.profit),short?'22':'48','result','Enter the loss as a positive amount when applicable.'));
    return out;
  };
  return {short:build('short',shortDefs),full:build('full',fullDefs)};
}
function _reportPackHmrcRows(report){
  const rows=[['HMRC — CASH-BASIS WORKING FIGURES'],['Period start',report.from],['Period end (inclusive)',report.to],['Reporting basis',report.scopeLabel],['Status',report.statusLabel],[],['Use the section for your form: SA103S or SA103F. The sections are alternatives, not two sets of expenses to add together.'],['Box references below use the published 2025/26 forms. Check the form for the tax year you file.']];
  [['short','SA103S — SHORT FORM WORKING ENTRIES'],['full','SA103F — FULL FORM WORKING ENTRIES']].forEach(function(form){
    rows.push([],[form[1]],['Category','Amount (GBP)','What is included']);
    report.filingLines[form[0]].forEach(function(line){rows.push(['Box '+line.box+' — '+line.label,line.value,line.note]);});
  });
  rows.push([],['WORKING CALCULATION'],['Total business income',report.income],['Total business expenses',report.totalExpenses],['Business profit / (loss)',report.profit],[],['REPORTING NOTES']);
  report.notes.forEach(function(note){rows.push([note]);});
  return rows;
}
function _reportPackEnrich(source,cash,options){
  const report=JSON.parse(JSON.stringify(source)),round=_reportPackMoney,uc=report.basis==='uc';
  report.entryLines=[];report.incomeLines=[];report.calculatedLines=[];
  report.assessmentConfirmed=uc&&!!options.assessmentConfirmed;
  report.isTaxYear=!uc&&/^\d{4}-04-06$/.test(report.from||'')&&report.to===(Number(report.from.slice(0,4))+1)+'-04-05';
  report.scopeLabel=uc?'One Universal Credit assessment period':report.isTaxYear?'Full tax year — cash-basis working figures':'Selected-period working figures — use the full tax year for filing';
  report.reviewItems=_reportPackReviewItems(report.reviewItems);
  report.statusLabel=(uc&&!report.assessmentConfirmed?'Draft — assessment dates unconfirmed':'Working figures')+(report.reviewItems.length?' — review '+report.reviewItems.length+' records':'');
  if(!report.valid){
    report.rows=[[uc?'UNIVERSAL CREDIT':'HMRC'],['Period start',report.from],['Period end (inclusive)',report.to],[],['NOT AVAILABLE']].concat(report.errors.map(function(error){return [error];}));
    return report;
  }
  const categories=_reportPackCategories(cash,report);
  if(Math.abs(round(categories.total+report.mileageCost-report.totalExpenses))>0.01){
    report.valid=false;report.errors.push('The reporting headings do not reconcile to the recorded expenses. Review the source records.');
    return report;
  }
  report.incomeLines=[_reportPackLine('sales_receipts','Sales receipts',cash.revenue,{kind:'income',shortBox:'9',fullBox:'15',note:'Includes buyer-paid postage; marketplace fees are shown as expenses.'})];
  if(cash.otherBusinessIncome)report.incomeLines.push(_reportPackLine('supplier_refunds','Supplier refunds and other business income',cash.otherBusinessIncome,{kind:'income',shortBox:'10',fullBox:'16',note:'Refunds of business purchases are separate from customer sales.'}));
  report.incomeLines.push(_reportPackLine('business_income','Total business income',report.income,{kind:'income',total:true,note:uc?'Income to reconcile to your Universal Credit reporting period.':'Turnover plus other recorded business income.'}));
  report.entryLines=categories.lines;
  if(uc){
    report.entryLines.push(_reportPackLine('business_miles','Business miles',report.mileageMiles,{kind:'mileage',unit:'miles',note:'Enter miles when UC asks for business travel. UC calculates the allowance; do not also enter it as an expense.'}));
    [['tax_paid','Income Tax paid','taxPaid'],['ni_paid','National Insurance paid','niPaid'],['pension_paid','Pension contributions paid','pensionPaid']].forEach(function(d){report.entryLines.push(_reportPackLine(d[0],d[1],report[d[2]],{kind:'deduction',note:'Eligible amount actually paid during these dates, entered separately.'}));});
  }else{
    const hmrcExpenses=_hmrcReportingExpenses(cash);report.entryLines=hmrcExpenses.lines;report.notes=report.notes.concat(hmrcExpenses.notes);
  }
  report.calculatedLines=[
    _reportPackLine('expenses_before_mileage','Expenses excluding mileage',report.expensesBeforeMileage,{kind:'calculated'}),
    _reportPackLine('mileage_allowance','Calculated mileage allowance',report.mileageCost,{kind:'calculated',note:uc?'For checking only. Enter the miles above, not this allowance again.':'Included once in allowable expenses.'}),
    _reportPackLine('total_expenses','Total business expenses',report.totalExpenses,{kind:'calculated',total:true}),
    _reportPackLine('business_profit','Business profit / (loss)',report.profit,{kind:'calculated',total:true})
  ];
  if(uc)report.calculatedLines.push(_reportPackLine('reportable_earnings','Income less expenses and paid deductions',report.reportableEarnings,{kind:'calculated',total:true,note:'This is a working earnings figure, not your UC award.'}));
  report.notes.unshift(uc?'Categories follow public UC guidance. Field wording in your signed-in account may differ; marketplace fees are a RETRADE breakdown of selling expenses.':'Box references follow the published 2025/26 SA103S and SA103F forms. Check the form for the tax year you file. Monthly figures are working records, not a separate return.');
  if(uc&&!report.assessmentConfirmed)report.notes.unshift('Assessment dates have not been confirmed. Check the exact start and end dates in your UC account before entering these figures.');
  if(categories.partsPostage)report.notes.push('Parts explicitly recorded as Return postage are shown under postage for reporting. Their saved amount and date are unchanged.');
  if(!uc){report.filingLines=_reportPackFilingLines(report);report.rows=_reportPackHmrcRows(report);return report;}
  const rows=[[uc?'UNIVERSAL CREDIT — ENTRY WORKSHEET':'HMRC — CASH-BASIS WORKING FIGURES'],['Period start',report.from],['Period end (inclusive)',report.to],['Reporting basis',report.scopeLabel],['Status',report.statusLabel],[],['INCOME'],['Category','Amount (GBP)','Reference / guidance']];
  report.incomeLines.forEach(function(line){rows.push([line.label,line.value,!uc&&line.shortBox?'SA103S '+line.shortBox+' / SA103F '+line.fullBox:line.note]);});
  rows.push([],['BUSINESS EXPENSES'],['Category','Amount (GBP)','Reference / guidance']);
  report.entryLines.filter(function(line){return line.kind==='expense';}).forEach(function(line){rows.push([line.label,line.value,!uc?'SA103S '+line.shortBox+' / SA103F '+line.fullBox:line.note]);});
  if(uc){
    rows.push([],['BUSINESS TRAVEL'],['Business miles',report.mileageMiles,'Enter miles. Do not enter the calculated allowance as another expense.']);
    rows.push(['Calculated mileage allowance',report.mileageCost,'For checking only; included in total business expenses.'],[],['PAYMENTS ENTERED SEPARATELY']);
    report.entryLines.filter(function(line){return line.kind==='deduction';}).forEach(function(line){rows.push([line.label,line.value,line.note]);});
  }
  rows.push([],['RESULT'],['Total business expenses',report.totalExpenses,uc?'Includes the calculated mileage allowance once.':'SA103S 20 / SA103F 31']);
  rows.push(['Business profit / (loss)',report.profit,uc?'Before the separate tax, NI and pension payments.':report.profit<0?'SA103S 22 / SA103F 48':'SA103S 21 / SA103F 47']);
  if(uc)rows.push(['Income less expenses and paid deductions',report.reportableEarnings,'Working earnings figure, not a benefit award.']);
  rows.push([],['REPORTING NOTES']);report.notes.forEach(function(note){rows.push([note]);});
  report.rows=rows;
  return report;
}
function _reportPackPnL(source){
  const round=_reportPackMoney;
  let customerRefunds=0,returnPostage=0;
  source.events.forEach(function(event){const b=_saleBreakdown(event);customerRefunds+=(Number(b.returnRefund)||0)+(Number(b.partialRefund)||0);returnPostage+=Number(b.returnPostage)||0;});
  customerRefunds=round(customerRefunds);returnPostage=round(returnPostage);
  const revenue=round(source.revenue-customerRefunds),grossProfit=round(revenue-source.cogs),sellingCosts=round(source.selling.total-customerRefunds);
  const report={valid:true,errors:[],basis:'pnl',title:'General profit and loss',from:source.from,to:source.to,scopeLabel:'Sales and costs matched to the items sold',revenue:revenue,grossReceipts:source.revenue,customerRefunds:customerRefunds,cogs:source.cogs,grossProfit:grossProfit,sellingCosts:sellingCosts,overheads:source.overheads.total,netProfit:source.netProfit,salesCardGrossProfit:round(source.operatingProfit+source.selling.manual),entryLines:[],notes:[]};
  const line=function(key,label,value,extra){return _reportPackLine(key,label,value,Object.assign({kind:'pnl'},extra||{}));};
  report.entryLines=[line('gross_receipts','Sales receipts',source.revenue),line('customer_refunds','Customer refunds',-customerRefunds),line('net_revenue','Net sales revenue',revenue,{total:true}),line('cogs','Cost of goods sold',-source.cogs),line('gross_profit','Gross profit before selling costs',grossProfit,{total:true}),line('platform_fees','Platform and promotion fees',-source.selling.platformFees),line('listing_fees','Listing fees matched to sales',-source.selling.listingFees),line('sale_shipping','Sale postage and packaging',-source.selling.postPkg),line('partner_costs','Partner and consignor costs',-source.selling.partner),line('return_postage','Return postage',-returnPostage),line('manual_selling','Other recorded selling costs',-source.selling.manual),line('operating_profit','Operating profit',source.operatingProfit,{total:true}),line('overheads','Overheads and stock write-offs',-source.overheads.total),line('net_profit','Net profit before tax',source.netProfit,{total:true})];
  const rowTotal=round(report.entryLines.filter(function(entry){return !entry.total;}).reduce(function(sum,entry){return sum+entry.value;},0));
  if(Math.abs(round(rowTotal-report.netProfit))>0.01){report.valid=false;report.errors.push('The profit and loss lines do not reconcile to the recorded net profit.');}
  report.notes=['Stock costs are matched to the sale. Buying unsold stock does not reduce this period\'s profit.','General P&L uses sale dates and includes actual recorded expenses and stock write-offs. Tax and UC use payment timing and their own mileage allowances.','The Sales card\'s gross profit is profit after item selling costs. The P&L gross profit above is before selling costs; both reach the same net profit.'];
  report.rows=[['GENERAL PROFIT AND LOSS'],['Period start',report.from],['Period end (inclusive)',report.to],['Basis',report.scopeLabel],[],['PROFIT AND LOSS'],['Line','Amount (GBP)','Explanation']];
  report.entryLines.filter(function(entry){return entry.value!==0||entry.total;}).forEach(function(entry){report.rows.push([entry.label,entry.value,entry.note]);});
  report.rows.push([],['SALES SCREEN COMPARISON'],['Sales card gross profit (after item selling costs)',report.salesCardGrossProfit],['Net profit on both views',report.netProfit],[],['NOTES']);
  report.notes.forEach(function(note){report.rows.push([note]);});
  return report;
}
function _reportPackBridge(management,cash,report){
  if(!report.valid)return {lines:[],total:null,difference:null,valid:false};
  const round=_reportPackMoney,uc=report.basis==='uc';
  const adjustments=[
    ['Receipt date and amount differences',round(cash.revenue-management.revenue)],
    ['Supplier refunds and other business income',round(cash.otherBusinessIncome)],
    ['Stock purchase payment timing',round(management.cogs-cash.cashGoodsPaid)],
    ['Partner payment timing',round(management.selling.partner-cash.cashPartnerPaid)],
    ['Remove stock write-offs already covered by purchases',round(management.archiveLoss)],
    ['Listing charge timing',round(management.selling.listingFees-cash.selling.listingFees)],
    ['Platform and promotion charge timing',round(management.selling.platformFees-cash.selling.platformFees)],
    ['Postage and packaging payment timing',round(management.selling.postPkg-cash.selling.postPkg)],
    ['Refund and return payment timing',round(management.selling.returns-cash.selling.returns)],
    ['Exclude vehicle running costs covered by mileage',round(uc||cash.motorMethod!=='actual'?management.motorActual:0)],
    ['Deduct mileage allowance',round(-report.mileageCost)],
    ['Apply UC business loan interest limit',round(uc?report.loanInterestExcluded:0)],
    ['Income Tax, NI and pension paid',round(uc?-report.taxPaid-report.niPaid-report.pensionPaid:0)]
  ];
  const lines=[{label:'Sales / P&L net profit',value:round(management.netProfit),total:true}];
  adjustments.forEach(function(row){if(row[1]!==0)lines.push({label:row[0],value:row[1]});});
  const calculated=round(lines.reduce(function(sum,line){return sum+line.value;},0)),total=round(uc?report.reportableEarnings:report.profit),difference=round(total-calculated);
  lines.push({label:uc?'Universal Credit working earnings':'HMRC cash-basis profit / (loss)',value:total,total:true});
  return {lines:lines,total:total,difference:difference,valid:Math.abs(difference)<=0.01};
}
function _buildReportPack(from,to,options){
  options=options||{};
  const pack={basis:'pack',title:'RETRADE report pack',from:from,to:to,generatedAt:new Date().toISOString(),valid:false,errors:[],uc:null,hmrc:null,pnl:null,reconciliation:{},sheets:[]};
  const hmrc=_buildPeriodReport('hmrc',from,to,options),uc=_buildPeriodReport('uc',from,to,options);
  if(!hmrc.valid){pack.errors=hmrc.errors.slice();pack.hmrc=hmrc;pack.uc=uc;return _freezeReport(pack);}
  const cash=_buildTaxCashSummary(from,to,'Report pack'),management=_buildPnLSummary(from,to,'Report pack');
  pack.hmrc=_reportPackEnrich(hmrc,cash,options);pack.uc=_reportPackEnrich(uc,cash,options);pack.pnl=_reportPackPnL(management);
  pack.reconciliation={hmrc:_reportPackBridge(management,cash,pack.hmrc),uc:_reportPackBridge(management,cash,pack.uc)};
  if(!pack.hmrc.valid)pack.errors=pack.errors.concat(pack.hmrc.errors);
  if(uc.valid&&!pack.uc.valid)pack.errors=pack.errors.concat(pack.uc.errors);
  if(!pack.pnl.valid)pack.errors=pack.errors.concat(pack.pnl.errors);
  ['hmrc','uc'].forEach(function(basis){const bridge=pack.reconciliation[basis];if(bridge.total!==null&&!bridge.valid)pack.errors.push('The '+basis.toUpperCase()+' reconciliation does not match its recorded result.');});
  const checkRows=[['REPORT CHECKS AND RECONCILIATION'],['Period start',from],['Period end (inclusive)',to],['Generated (UTC)',pack.generatedAt],[],['HOW TO USE THIS PACK'],['Universal Credit: use one exact assessment period. Enter the business miles, not the calculated allowance again.'],['HMRC: monthly figures support record keeping. File using the complete tax year and any required adjustments.'],['Profit and Loss: measures trading performance using the stock costs of items sold.'],[],['SALES TO HMRC']];
  pack.reconciliation.hmrc.lines.forEach(function(line){checkRows.push([line.label,line.value]);});
  checkRows.push(['Reconciliation difference',pack.reconciliation.hmrc.difference],[],['SALES TO UNIVERSAL CREDIT']);
  if(pack.uc.valid){pack.reconciliation.uc.lines.forEach(function(line){checkRows.push([line.label,line.value]);});checkRows.push(['Reconciliation difference',pack.reconciliation.uc.difference]);}
  else pack.uc.errors.forEach(function(error){checkRows.push([error]);});
  const review=pack.hmrc.reviewItems;
  checkRows.push([],['RECORDS TO REVIEW'],['Record','Amount (GBP)','Reason']);
  if(!review.length)checkRows.push(['No missing dates or estimated charges were flagged by the saved records.']);
  review.forEach(function(item){checkRows.push([item.itemName,_reportPackMoney(item.amount),item.reason]);});
  checkRows.push([],['CATEGORY GUIDANCE'],['https://www.gov.uk/government/publications/universal-credit-for-the-self-employed/business-expenses-you-can-report-to-universal-credit-if-you-are-self-employed'],['https://www.gov.uk/simpler-income-tax-cash-basis/income-and-expenses-under-cash-basis'],['https://www.gov.uk/simpler-income-tax-simplified-expenses/vehicles'],['https://www.gov.uk/government/publications/self-assessment-self-employment-short-sa103s'],['https://www.gov.uk/government/publications/self-assessment-self-employment-full-sa103f']);
  pack.sheets=[{name:'Universal Credit',title:'Universal Credit',rows:pack.uc.rows},{name:'HMRC',title:'HMRC working figures',rows:pack.hmrc.rows},{name:'Profit and Loss',title:'General profit and loss',rows:pack.pnl.rows},{name:'Checks',title:'Checks and reconciliation',rows:checkRows}].map(function(sheet){return Object.assign({moneyCols:[1],numberRows:sheet.rows.reduce(function(out,row,index){if(row[0]==='Business miles')out.push(index);return out;},[])},sheet);});
  pack.rows=pack.sheets.reduce(function(rows,sheet,index){if(index)rows.push([],[]);return rows.concat(sheet.rows);},[]);
  pack.valid=!pack.errors.length;
  return _freezeReport(pack);
}

