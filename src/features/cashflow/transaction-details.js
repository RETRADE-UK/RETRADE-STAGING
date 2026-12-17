/* Cashflow is a view of source records. Inspect any movement; edit its owner
   so the ledger, item costs and partner allocations continue to reconcile. */
(function(){
  'use strict';
  function e(value){return esc(String(value==null?'':value));}
  function row(label,value){return '<div class="rt-transaction-fact"><dt>'+e(label)+'</dt><dd>'+e(value)+'</dd></div>';}
  function typeLabel(value){return (typeof CASH_TYPES!=='undefined'&&CASH_TYPES[value]&&CASH_TYPES[value].label)||String(value||'Cash movement').replace(/_/g,' ');}
  function button(label,id,primary){return '<button type="button" class="btn '+(primary?'btn-primary':'btn-secondary')+'" id="'+id+'">'+e(label)+'</button>';}

  window.openCashflowTransaction=function(eventId){
    function returnToTransaction(){openCashflowTransaction(eventId);}
    var movement=_cashEventsAll().find(function(x){return String(x.id)===String(eventId);});
    if(!movement){toast('This movement has changed. Cashflow has been refreshed.');renderCash();return;}
    if(movement.source==='settlement'){
      var matches=[];
      (_accounts||[]).forEach(function(account){(account.settlements||[]).forEach(function(tx){
        if('settlement:'+tx.id===String(eventId))matches.push({account:account,tx:tx});
      });});
      if(matches.length===1){_openSettlementDetail(matches[0].account.id,matches[0].tx.id);return;}
    }
    var action=null,actionLabel='',details='',explanation='',purchaseItems='',purchaseIds=[];
    if(movement.source==='purchase'&&movement.purchaseGroupId){
      details+=row('Items in this payment',(movement.itemIds||[]).length);
      // Use this dated movement's members, not every item in the wider group.
      purchaseIds=Array.from(new Set(movement.itemIds||[]));
      purchaseItems='<section class="rt-transaction-items" aria-label="Items in this payment"><h3>Items in this payment</h3>'+purchaseIds.map(function(id,index){
        var record=_findItemRecordById(id),item=record&&record.item;
        if(!item)return '<div class="rt-transaction-item is-unavailable">'+e('Item unavailable · '+id)+'</div>';
        return '<button type="button" class="btn btn-secondary rt-transaction-item" data-cash-purchase-item="'+index+'"><span class="rt-transaction-item-name">'+e(item.item||'Untitled item')+'<small>'+e([item.gid,item.state].filter(Boolean).join(' · '))+'</small></span><span class="rt-transaction-item-cost">'+e(fmt(item.costPrice||0))+'<small>View item →</small></span></button>';
      }).join('')+'</section>';
      actionLabel='View purchase';action=function(){openPurchaseGroup(movement.purchaseGroupId,returnToTransaction);};
      explanation='One purchase, with its cost allocated across separate stock items.'+(movement.dateEstimated?' This payment date uses the sourced date as an estimate for at least one item.':'');
    }else if(movement.editableId){
      actionLabel='Edit entry';action=function(){editCashMove(movement.editableId);};
      explanation='This is a manually recorded cash movement.';
    }else if(movement.itemId){
      var record=_findItemRecordById(movement.itemId);
      if(record){
        details+=row('Item',record.item.item||'Untitled item');
        if(movement.saleNo)details+=row('Sale cycle',movement.saleNo);
        actionLabel='View / edit item';action=function(){closePanel(true);openItemPage(record.month,record.item.id,'p-cash',returnToTransaction);};
        explanation='This movement follows the item record. Open the item to review its costs, sale or return and make changes there.';
      }
    }else if(movement.type==='expense'){
      var expenseIndex=(DB.expenses||[]).findIndex(function(x){return 'expense:'+x.id===String(eventId);});
      if(expenseIndex>=0){
        var expense=DB.expenses[expenseIndex];details+=row('Category',typeof _expenseCanonLabel==='function'?_expenseCanonLabel(expense.category):expense.category);
        actionLabel='Edit expense';action=function(){editExpense(expenseIndex);};
        explanation='Changes to this expense also update Cashflow.';
      }
    }else if(movement.type==='trip_expense'){
      (DB.trips||[]).forEach(function(trip,index){(trip.expenses||[]).forEach(function(extra,extraIndex){
        if('tripexp:'+trip.id+':'+extraIndex!==String(eventId))return;
        details+=row('Trip',trip.description||'Sourcing trip')+row('Cost',extra.desc||extra.description||'Trip expense');
        actionLabel='Edit trip costs';action=function(){editTrip(index);};
        explanation='This is a cash cost recorded on the trip. Open the trip to amend its costs.';
      });});
    }
    if(!action)explanation='The source record is unavailable. These recorded details are shown for reference.';
    if(movement.type==='stock_purchase'&&movement.source==='item'){
      details+=row('Payment date',movement.dateEstimated?'Estimated from date sourced':movement.date?'Recorded':'Unknown');
      if(movement.dateEstimated)explanation='This purchase uses the date sourced because no payment date is recorded. For an item you already owned, change its purchase setting under Cost & profit.';
    }
    if(_cashIsFuture(movement.date,_cashToday()))details+=row('Cash held','Excluded until the date shown');
    var isOut=movement.direction==='out';
    var html='<div class="rt-transaction-hero"><div class="rt-transaction-eyebrow">'+(isOut?'Money out':'Money in')+'</div><div class="rt-transaction-amount '+(isOut?'out':'in')+'">'+(isOut?'−':'+')+e(fmt(movement.amount))+'</div><div class="rt-transaction-description">'+e(movement.description||typeLabel(movement.type))+'</div></div>'+
      '<dl class="rt-transaction-facts">'+row('Date',movement.date||'Not recorded')+row('Type',typeLabel(movement.type))+details+'</dl>'+
      purchaseItems+'<p class="rt-transaction-help">'+e(explanation)+'</p><div class="rt-transaction-actions">'+(action?button(actionLabel,'cash-transaction-edit',true):'')+button('Close','cash-transaction-close',false)+'</div>';
    openPanel('Transaction details',html);
    document.querySelectorAll('#panel-content [data-cash-purchase-item]').forEach(function(button){button.onclick=function(){
      var record=_findItemRecordById(purchaseIds[Number(button.dataset.cashPurchaseItem)]);
      if(!record){toast('This item is no longer available.');return;}
      closePanel(true);openItemPage(record.month,record.item.id,'p-cash',returnToTransaction);
    };});
    document.getElementById('cash-transaction-close').onclick=closePanel;
    if(action)document.getElementById('cash-transaction-edit').onclick=action;
  };
})();
