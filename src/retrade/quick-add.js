// Floating Add shares the existing page actions on all screen sizes.
(function(){
  const dial=document.getElementById('fab-dial');
  // Keep one launcher at the document root. Navigation can be used while
  // its menu is open, so dismiss the menu before a different action starts.
  function dismissAdd(){
    if(dial.classList.contains('open'))closeFabDial();
  }
  for(const nav of document.querySelectorAll('#nav,#side-nav')){
    nav.addEventListener('pointerdown',dismissAdd);
  }
  document.addEventListener('focusin',event=>{
    if(!dial.contains(event.target))dismissAdd();
  });
  dial.addEventListener('keydown',ev=>{
    if(ev.key==='Escape'&&dial.classList.contains('open'))dial.querySelector('.fab-main').focus({preventScroll:true});
    if(!['ArrowDown','ArrowUp'].includes(ev.key)||!dial.classList.contains('open'))return;
    ev.preventDefault();
    const choices=Array.from(dial.querySelectorAll('.fab-dial-btn,.fab-main'));
    const next=(choices.indexOf(ev.target)+(ev.key==='ArrowDown'?1:-1)+choices.length)%choices.length;
    choices[next].focus();
  });
})();
