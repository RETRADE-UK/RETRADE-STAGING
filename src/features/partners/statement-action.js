/* RETRADE partner statement action v1.5.00
 * Keeps Statement in the same top navigation row as the live ← Accounts control.
 * Lazily loads the statement engine plus adjustment-aware PDF/Excel/CSV output.
 */
(function(){
  'use strict';

  var activeAccountId=null;
  var statementLoader=null;
  var repairQueued=false;

  function compact(el){return String(el&&el.textContent||'').replace(/\s+/g,' ').trim();}
  function accountById(id){try{return (_accounts||[]).find(function(a){return a&&String(a.id)===String(id);})||null;}catch(_){return null;}}
  function normaliseBackLabel(value){return String(value||'').replace(/\s+/g,' ').trim().toLowerCase().replace(/^[←‹<]\s*/, '');}
  function findBackControl(page){
    if(!page)return null;
    var controls=page.querySelectorAll('button,a');
    for(var i=0;i<controls.length;i++){
      var raw=compact(controls[i]).toLowerCase(),clean=normaliseBackLabel(raw),meta=(raw+' '+String(controls[i].getAttribute('aria-label')||'')+' '+String(controls[i].getAttribute('title')||'')).toLowerCase();
      if(clean==='accounts'||clean==='account'||clean==='partners'||clean==='partner')return controls[i];
      if(raw==='back to accounts'||raw==='back to account'||raw==='back to partners'||raw==='back to partner')return controls[i];
      if(/\bback\b/.test(meta)&&/\b(account|accounts|partner|partners)\b/.test(meta))return controls[i];
    }
    return null;
  }
  function isAccountDetail(page){if(!page||!page.classList.contains('on'))return false;try{if(typeof _itemPageOrigin!=='undefined'&&_itemPageOrigin==='p-account-detail')return false;}catch(_){}return !!(findBackControl(page)||page.querySelector('.account-group'));}
  function accountFromPage(page){
    var known=accountById(activeAccountId);if(known)return known;if(!page)return null;
    var tagged=page.querySelector('[data-account-id],[data-accountid]');if(tagged){var taggedId=tagged.getAttribute('data-account-id')||tagged.getAttribute('data-accountid'),taggedAcct=accountById(taggedId);if(taggedAcct)return taggedAcct;}
    var link=page.querySelector('.account-group [data-itemid][data-month]');if(link){try{var month=link.getAttribute('data-month'),itemId=link.getAttribute('data-itemid'),list=(typeof DB!=='undefined'&&DB&&Array.isArray(DB[month]))?DB[month]:[],item=list.find(function(x){return x&&String(x.id)===String(itemId);});if(item&&item.accountId!=null){var a=accountById(item.accountId);if(a)return a;}}catch(_){} }
    var heading=page.querySelector('.page-title,h1,h2,h3'),headingText=compact(heading).toLowerCase();if(headingText){try{var matches=(_accounts||[]).filter(function(a){var name=String(a&&a.name||'').replace(/\s+/g,' ').trim().toLowerCase();return !!name&&(headingText===name||headingText.indexOf(name)!==-1||name.indexOf(headingText)!==-1);});if(matches.length===1)return matches[0];}catch(_){} }
    return null;
  }

  function installStyle(){if(document.getElementById('rt-partner-statement-nav-style'))return;var s=document.createElement('style');s.id='rt-partner-statement-nav-style';s.textContent='.rt-partner-v4-navrow{display:flex!important;align-items:center!important;justify-content:space-between!important;gap:12px!important;width:100%!important;box-sizing:border-box!important;margin:0 0 12px!important}.rt-partner-v4-navrow>.rt-partner-statement-btn{margin:0 0 0 auto!important;flex:0 0 auto!important}';document.head.appendChild(s);}
  function ensureNavRow(page,back){if(!page||!back)return null;var row=back.closest('.rt-partner-v4-navrow');if(row)return row;var host=back.parentElement;if(!host)return null;row=document.createElement('div');row.className='rt-partner-v4-navrow';host.insertBefore(row,back);row.appendChild(back);return row;}

  // Resolve against the workspace root even when launched at /dashboard/ or /login/.
  function loadPart(id,file,ready){
    if(ready())return Promise.resolve();
    return new Promise(function(resolve,reject){
      var script=document.createElement('script');
      script.id=id;
      script.src='/src/features/partners/'+file+'?v='+encodeURIComponent(window.__rtBuildId||RT_ASSETS.build);
      function fail(){script.remove();reject(new Error('Could not load '+file));}
      script.onload=function(){if(ready())resolve();else fail();};
      script.onerror=fail;
      document.head.appendChild(script);
    });
  }
  async function loadStatements(){
    if(!statementLoader)statementLoader=(async function(){
      await loadPart('rt-partner-statements-script','statements.js',function(){return typeof window.openPartnerStatement==='function';});
      await loadPart('rt-partner-statements-accounting-v3-script','statements-accounting-v3.js',function(){return window.__rtPartnerStatementAccountingV3Ready;});
      await loadPart('rt-partner-adjustment-statement-exporters','account-adjustment-statements.js',function(){return window.__rtPartnerAdjustmentStatementExportersReady;});
    })().catch(function(err){statementLoader=null;throw err;});
    return statementLoader;
  }

  // Both the account page and a restored item-navigation button use this path.
  // Don't let a late response open a statement for a different account or user.
  var pendingOpen=null;
  var openError='Could not open the statement. Please try again.';
  window.__rtOpenStatementForAccount=async function(accountId){
    var page=document.getElementById('p-item');
    var owner=typeof _currentUserId==='undefined'?null:_currentUserId;
    var button=page&&page.querySelector('.rt-partner-statement-btn');
    if(pendingOpen&&pendingOpen.owner===owner&&pendingOpen.id===accountId&&pendingOpen.button===button)return;
    var request=pendingOpen={id:accountId,owner:owner,button:button};
    function current(){
      return pendingOpen===request&&isAccountDetail(page)
        &&String(page.dataset.rtAccountId||activeAccountId)===String(accountId)
        &&(typeof _currentUserId==='undefined'||owner===_currentUserId);
    }
    if(button){button.disabled=true;button.setAttribute('aria-busy','true');}
    try{
      await loadStatements();
      if(!current())return;
      window.openPartnerStatement(accountId);
      var message=document.getElementById('toast');
      if(message&&message.textContent===openError)message.classList.remove('on','err');
    }catch(err){
      console.warn('[RETRADE] partner statement failed',err);
      if(current())toast(openError,'error');
    }finally{
      if(button&&(!pendingOpen||pendingOpen===request||pendingOpen.button!==button)){
        button.disabled=false;button.removeAttribute('aria-busy');
      }
      if(pendingOpen===request)pendingOpen=null;
    }
  };

  function makeButton(acct){var btn=document.createElement('button');btn.type='button';btn.className='btn btn-secondary rt-partner-statement-btn';btn.setAttribute('data-rt-statement-owner','v1500');btn.title='Payment by date or full account statement';btn.innerHTML='<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 2.5h5l3 3V13.5H4z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M9 2.5v3h3M6 8h4M6 10.5h4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg><span>Statement</span>';btn.addEventListener('click',function(ev){ev.preventDefault();ev.stopPropagation();window.__rtOpenStatementForAccount(btn.dataset.accountId);});btn.dataset.accountId=acct.id;return btn;}

  function placeStatementAction(acct){var page=document.getElementById('p-item');if(!acct||!isAccountDetail(page))return;activeAccountId=acct.id;installStyle();var btn=page.querySelector('.rt-partner-statement-btn');if(!btn)btn=makeButton(acct);btn.dataset.accountId=acct.id;btn.style.display='inline-flex';btn.style.alignItems='center';btn.style.justifyContent='center';btn.style.gap='5px';btn.style.fontSize='12px';btn.style.padding='7px 10px';btn.style.minHeight='36px';btn.style.whiteSpace='nowrap';var back=findBackControl(page),row=ensureNavRow(page,back);if(row){if(btn.parentElement!==row)row.appendChild(btn);btn.style.setProperty('margin-left','auto','important');page.querySelectorAll('.rt-partner-statement-fallback').forEach(function(el){if(!el.children.length)el.remove();});return;}var toolbar=page.querySelector('.rt-partner-v2-toolbar');if(toolbar&&toolbar.parentNode){var fallback=page.querySelector('.rt-partner-statement-fallback');if(!fallback){fallback=document.createElement('div');fallback.className='rt-partner-statement-fallback';fallback.style.cssText='display:flex;justify-content:flex-end;margin:0 0 10px;';toolbar.parentNode.insertBefore(fallback,toolbar);}fallback.appendChild(btn);}}
  function repair(){repairQueued=false;var page=document.getElementById('p-item');if(!isAccountDetail(page))return;var acct=accountFromPage(page);if(acct)placeStatementAction(acct);}
  function scheduleRepair(acct){if(acct&&acct.id!=null)activeAccountId=acct.id;if(repairQueued)return;repairQueued=true;requestAnimationFrame(repair);}
  if(typeof _renderAccountPage==='function'){var baseRenderAccountPage=_renderAccountPage;_renderAccountPage=function(acct){if(acct&&acct.id!=null)activeAccountId=acct.id;var result=baseRenderAccountPage.apply(this,arguments);placeStatementAction(acct);return result;};}
  scheduleRepair();console.info('[RETRADE] v1.5.00 adjustment-aware partner Statement action loaded');
  (window.__rtPartnerRenderFinalizers=window.__rtPartnerRenderFinalizers||[]).push(repair);
})();