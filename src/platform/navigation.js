/* RETRADE navigation / spatial stability v1.0.3
 *
 * This layer deliberately makes ordinary navigation visually boring.
 * Pages should appear in their final geometry, not animate themselves into
 * place, and the browser must not second-guess scroll position while a route is
 * rebuilding. Purpose-built motion (sheets, confirmations, charts, explicit
 * collapsibles and the gesture layer) remains owned by those components.
 *
 * No accounting, lifecycle, persistence, sync or Supabase behaviour is changed.
 */
(function(){
  'use strict';


  // Route code owns scroll position. Native browser history restoration can run
  // after RETRADE has already painted a route and visibly move the interface.
  try{if('scrollRestoration' in history)history.scrollRestoration='manual';}catch(_){}

  var old=document.getElementById('rt-navigation-stability-css');
  if(old)old.remove();
  var style=document.createElement('style');
  style.id='rt-navigation-stability-css';
  style.textContent=[
    'html{-webkit-text-size-adjust:100%;text-size-adjust:100%;scroll-behavior:auto!important;overflow-anchor:none;}',
    // Exclude the whole app, not only its pages: otherwise a footer/chrome
    // anchor outside the page can pull the document as a disclosure expands.
    '.rt,.rt .page{overflow-anchor:none;}',
    // Keep fixed app chrome on the browser hit-testing path. Explicit touch
    // handling prevents Safari/Android gesture arbitration from delaying or
    // retargeting taps after a scroll.
    '.rt #bottom-nav,.rt #bottom-nav button,.rt .fab-dial,.rt .fab-dial button,.rt #search-fab{touch-action:manipulation;-webkit-tap-highlight-color:transparent;}',
    '.rt #bottom-nav,.rt .fab-dial,.rt #search-fab{isolation:isolate;}',
    // Navigation stays reachable above dismissible menus and their backdrops,
    // but remains below form/confirmation dialogs (400+).
    '.rt #bottom-nav,.rt #side-nav,.rt nav:not(#bottom-nav),.rt #mobile-top-bar{z-index:350;}',
    '.rt .fab-dial{z-index:360;}',
    '.rt #nav-search-expand{z-index:370;}',
    // Normal route activation must not translate/fade the entire page. We only
    // suppress the route animation itself; transforms used by explicit swipe /
    // gesture handling are intentionally left alone.
    '.rt .page.on{animation:none!important;}'
  ].join('\n');
  document.head.appendChild(style);

  console.info('[RETRADE] navigation spatial stability v1.0.2 loaded');
})();

// Search uses display-only copies. An active Job Lot owns its listing status,
// although its physical child records can still be in the sourced state.
let _searchResultsSort='relevance';
let _searchResultsStatus='all';
let _searchCurrentQuery='';
function _searchStatusLabel(i){
  const labels={listed:'Listed',relisted:'Relisted',sourced:'Unlisted',building:'Preparing',
    sold:'Sold',resold:'Resold',returned:'Returned',scrapped:'Scrapped',donated:'Donated'};
  return labels[i._searchStatus]||'Listed';
}
function _searchBadgeClass(i){
  const s=i._searchStatus||'listed';
  return s==='building'?'sourced':s;
}
function _searchGroupBadge(i){
  const lot=i._searchLot;
  if(lot)return '<button type="button" class="item-badge joblot search-group-link" title="Open the listing which owns this item" onclick="event.stopPropagation();openJobLotPage(\''+esc(lot.id)+'\')">Job lot: '+esc(lot.name||'Job Lot')+'</button>';
  if(i._searchBundleId)return '<button type="button" class="item-badge bundle search-group-link" title="Open the combined order" onclick="event.stopPropagation();openBundlePage(\''+esc(i._searchBundleId)+'\')">Bundle sale'+(i._searchBundleRef?' · '+esc(i._searchBundleRef):'')+'</button>';
  return '';
}
function _searchMatchesStatus(i,filter){
  const status=i._searchStatus;
  if(!filter||filter==='all')return true;
  if(filter==='bundle')return !!(i._searchLot||i._searchBundleId);
  if(filter==='listed')return status==='listed'||status==='relisted';
  if(filter==='sourced')return status==='sourced'||status==='building';
  if(filter==='sold')return status==='sold'||status==='resold';
  if(filter==='disposed')return status==='scrapped'||status==='donated';
  return status===filter;
}
function _searchRecentTime(i){
  const status=i._searchStatus,lot=i._searchLot;
  const returned=(i.returnHistory||[]).slice().reverse().find(function(r){return r&&(r.type==='full_seller'||r.type==='full_ebay');});
  const first=lot
    ? (lot.status==='listed'?(lot.dateListed||lot.createdAt):(lot.createdAt||lot.dateCreated))
    : status==='sold'||status==='resold' ? (i.resaleDateSold||i.dateSold)
    : status==='returned' ? (returned&&returned.loggedAt)
    : status==='scrapped'||status==='donated' ? i.scrappedAt
    : status==='sourced' ? i.dateSourced
    : (i._lastRelistAt||i.dateListed);
  const raw=first||i.dateSourced||i.dateListed||i.dateSold||'';
  const parsed=Date.parse(String(raw));
  return Number.isFinite(parsed)?parsed:0;
}
function _searchRelevance(i,q,terms){
  const title=String(i.item||'').toLowerCase(),id=String(i.gid||'').toLowerCase();
  const lotTitle=String(i._searchLot&&i._searchLot.name||'').toLowerCase();
  const bundle=String(i._searchBundleRef||'').toLowerCase();
  if(title===q||id===q)return 500;
  if(title.startsWith(q)||id.startsWith(q))return 420;
  if(title.includes(q))return 350;
  if(terms.every(function(t){return title.includes(t);}))return 300;
  if(lotTitle===q||bundle===q)return 270;
  if(lotTitle.includes(q)||bundle.includes(q))return 240;
  if(String(i.category||'').toLowerCase().includes(q))return 130;
  return 40;
}
function searchAllItems(q,options){
  const query=String(q||'').toLowerCase().trim();
  const terms=query.split(/\s+/).filter(Boolean);
  if(!terms.length)return[];
  options=options||{};
  const lotById=new Map(),itemLots=new Map();
  (_jobLots||[]).forEach(function(lot){
    if(lot&&(lot.status==='building'||lot.status==='listed'))lotById.set(lot.id,lot);
  });
  (_jobLotItems||[]).forEach(function(member){
    if(member&&!member.removedAt&&lotById.has(member.jobLotId))itemLots.set(member.itemId,lotById.get(member.jobLotId));
  });
  const results=[];
  allDBKeys().forEach(function(k){
    (DB[k]||[]).forEach(function(i){
      const lot=itemLots.get(i.id)||null;
      const saleBundleId=(i.resaleSalePrice&&i.resaleBundleId)?i.resaleBundleId:(i.bundleId||i.resaleBundleId||null);
      const saleBundleRef=(i.resaleSalePrice&&i.resaleBundleRef)?i.resaleBundleRef:(i.bundleRef||i.resaleBundleRef||'');
      const haystack=[
        i.item,i.category,i.gid,i.source,i.notes,i.bundleRef,i.resaleBundleRef,
        lot&&lot.name,lot&&lot.notes,lot&&lot.bundleRef
      ].map(function(x){return String(x||'').toLowerCase();}).join(' ');
      if(!terms.every(function(t){return haystack.includes(t);}))return;
      let status;
      if(i.scrappedAt)status=i.scrapReason==='donated'?'donated':'scrapped';
      else if(lot)status=lot.status==='listed'?'listed':'building';
      else if(i.isReturned)status='returned';
      else if(i.resaleSalePrice)status='resold';
      else if(i.dateSold)status='sold';
      else if(i.state==='sourced'||i.state==='stock')status='sourced';
      else if(i.state==='listed'&&Array.isArray(i.returnHistory)&&i.returnHistory.some(function(r){return r&&(r.type==='full_seller'||r.type==='full_ebay');}))status='relisted';
      else status='listed';
      const row=Object.assign({},i,{
        month:k,_searchStatus:status,_searchLot:lot,_searchBundleId:saleBundleId,
        _searchBundleRef:saleBundleRef
      });
      row._searchRecent=_searchRecentTime(row);
      row._searchRank=_searchRelevance(row,query,terms);
      results.push(row);
    });
  });
  const recent=options.sort==='recent';
  results.sort(function(a,b){
    if(!recent&&b._searchRank!==a._searchRank)return b._searchRank-a._searchRank;
    return b._searchRecent-a._searchRecent||
      String(a.item||'').localeCompare(String(b.item||''))||
      String(a.id||'').localeCompare(String(b.id||''));
  });
  return options.status&&options.status!=='all'
    ?results.filter(function(i){return _searchMatchesStatus(i,options.status);})
    :results;
}


/* Persistent results-page search. Keep this in the critical navigation layer so
 * Enter search works before deferred features finish loading. Presentation only:
 * the existing search, history, revenue and profit calculations remain owners. */
(function(){
  'use strict';
  if(typeof window.renderSearchResults!=='function'||window.renderSearchResults.__rtEditableSearch)return;
  var nativeRender=window.renderSearchResults;
  var style=document.createElement('style');
  style.id='rt-editable-search-css';
  style.textContent=[
    '#p-search .rt-results-search{display:flex;align-items:center;gap:8px;width:100%;min-width:0;margin:14px 0;box-sizing:border-box}',
    '#p-search .rt-results-search input{flex:1 1 0;width:0;min-width:0;min-height:44px;box-sizing:border-box;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--surface);color:var(--text);font:inherit;font-size:16px;line-height:1.4;-webkit-appearance:none;appearance:none}',
    '#p-search .rt-results-search input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
    '#p-search .rt-results-search button{flex:0 0 auto;min-height:44px;box-sizing:border-box;padding:10px 14px;font-size:14px;white-space:nowrap}',
    '#p-search .rt-results-search-empty{padding:20px 24px 0}',
    '#p-search .rt-search-tools{display:flex;align-items:end;flex-wrap:wrap;gap:10px;margin:0 0 16px;min-width:0}',
    '#p-search .rt-search-tools label{display:flex;flex:1 1 145px;max-width:240px;min-width:0;flex-direction:column;gap:5px;font-size:12px;font-weight:600;color:var(--muted)}',
    '#p-search .rt-search-tools select{width:100%;min-width:0;min-height:44px;box-sizing:border-box;border:1px solid var(--border);border-radius:10px;background:var(--surface);color:var(--text);padding:9px 10px;font:inherit;font-size:16px}',
    '#p-search .rt-search-tools select:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
    '#p-search .rt-search-matchcount{margin-left:auto;font-size:12px;color:var(--muted);padding:0 0 10px}',
    '#p-search .rt-search-filter-empty{padding:40px 20px;text-align:center;color:var(--muted);font-size:14px}',
    '#p-search .rt-search-filter-empty button{display:block;margin:12px auto 0;min-height:42px}',
    '.rt .search-group-link{display:inline-flex;align-items:center;max-width:100%;width:auto;box-sizing:border-box;white-space:normal;line-height:1.3;text-align:left;cursor:pointer;border:1px solid var(--border);font-size:11px}',
    '.rt .search-group-link:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
    '@media(max-width:480px){#p-search .rt-search-tools{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px}#p-search .rt-search-tools label{width:100%;max-width:none}#p-search .rt-search-matchcount{grid-column:1/-1;margin:0;padding:0}}'
  ].join('\n');
  document.head.appendChild(style);

  function createForm(){
    var form=document.createElement('form');
    form.className='rt-results-search';
    form.setAttribute('role','search');
    form.setAttribute('aria-label','Search inventory');
    form.setAttribute('data-testid','search-results-form');
    var input=document.createElement('input');
    input.id='search-results-query';
    input.name='search-results-query';
    input.type='search';
    input.placeholder='Search items…';
    input.setAttribute('aria-label','Search items');
    input.setAttribute('enterkeyhint','search');
    input.setAttribute('autocomplete','off');
    input.setAttribute('autocorrect','off');
    input.setAttribute('autocapitalize','off');
    input.setAttribute('spellcheck','false');
    input.setAttribute('data-lpignore','true');
    input.setAttribute('data-form-type','other');
    var submit=document.createElement('button');
    submit.type='submit';
    submit.className='btn btn-secondary';
    submit.textContent='Search';
    form.appendChild(input);
    form.appendChild(submit);
    var composing=false;
    input.addEventListener('compositionstart',function(){composing=true;});
    input.addEventListener('compositionend',function(){composing=false;});
    form.addEventListener('submit',function(event){
      event.preventDefault();
      if(composing)return;
      var query=input.value.trim();
      if(!query){input.focus();return;}
      input.value=query;
      ['global-search','global-search-mobile','side-nav-global-search'].forEach(function(id){
        var field=document.getElementById(id);if(field)field.value=query;
      });
      // Re-use the real route: repeated searches keep the original Back target
      // and history, and calculate revenue/profit from the same filtered items.
      window.openSearchPage(query);
    });
    return form;
  }

  function render(q){
    var page=document.getElementById('p-search');
    if(!page)return nativeRender.apply(this,arguments);
    var source=document.getElementById('global-search');
    var query=q===undefined?(source?source.value.trim():''):String(q||'');
    var form=page.querySelector('[data-testid="search-results-form"]');
    var input=form&&form.querySelector('input');
    var focused=!!input&&document.activeElement===input;
    var selection=focused?[input.selectionStart,input.selectionEnd,input.selectionDirection]:null;
    var keepDraft=!!form&&form.dataset.query===query;
    var result=nativeRender.apply(this,arguments);
    form=form||createForm();
    input=form.querySelector('input');
    if(!keepDraft)input.value=query;
    form.dataset.query=query;
    var summary=page.querySelector('[data-testid="search-results-summary"]');
    if(summary){summary.parentNode.insertBefore(form,summary);}
    else{
      var holder=document.createElement('div');holder.className='rt-results-search-empty';
      holder.appendChild(form);page.insertBefore(holder,page.firstChild);
    }
    // A data refresh re-renders results; preserve the user's in-progress edit
    // and caret rather than replacing it with the last submitted query.
    if(focused){
      input.focus({preventScroll:true});
      if(keepDraft&&selection&&selection[0]!=null){
        try{input.setSelectionRange(selection[0],selection[1],selection[2]);}catch(_){}
      }
    }
    return result;
  }
  render.__rtEditableSearch=true;
  window.renderSearchResults=render;
  var page=document.getElementById('p-search');
  if(page&&page.classList.contains('on'))render();
})();
