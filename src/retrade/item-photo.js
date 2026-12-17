// Read-only thumbnail matching for the dashboard.
(function(){
  // Background tiles are local, decorative stand-ins only. They never enter a record.
  const products=[
    /nikon|dslr/,/macbook|thinkpad|latitude|laptop/,/canon eos m|eos m200|olympus pen/,
    /rx100|sony (alpha|a\d|cyber)|powershot|cyber shot/,/ipad|tablet|surface pro/,
    /bose quiet|headphone|wh 1000|momentum 4/,/canon|eos|fujifilm|olympus|mirrorless/,
    /lumix|compact camera/,/nintendo switch|switch (lite|oled|console)/
  ];
  const extras=[
    /camera.*bag|lowepro/,/ef 50mm|^lens |50mm.*lens$/,/(55 250|telephoto|zoom lens)/,
    /playstation 5|ps5/,/xbox series s/,/sonos one/,/jbl charge/,/mac mini/,/steam deck/
  ];
  function artwork(item){
    const title=String(item.item||item.title||item.name||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
    const node=document.createElement('span');
    node.setAttribute('aria-hidden','true');
    const extra=extras.findIndex(re=>re.test(title));
    let tile=extra>=0?extra:products.findIndex(re=>re.test(title));
    if(extra===-1){
      if(/canon.*(700d|dslr|kit)/.test(title))tile=6;
      if(/bag|lens$|speaker|beam gen|soundlink|sony wh 1000xm. case/.test(title))tile=-1;
    }
    if(tile>=0){
      node.className=extra>=0?'rd-product ri-extra':'rd-product';
      node.style.backgroundPosition=(tile%3)*50+'% '+Math.floor(tile/3)*50+'%';
    }else{
      const paths=/bag/.test(title)?'<path d="M8 8V6a4 4 0 0 1 8 0v2"/><rect x="3" y="8" width="18" height="13" rx="3"/><path d="M3 13h18m-10-1v3h2v-3"/>':/lens/.test(title)?'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="6"/><path d="M9 12a3 3 0 0 1 3-3"/>':'<path d="m12 2 9 5v10l-9 5-9-5V7zm0 20V12m9-5-9 5-9-5m4.5-2.5 9 5"/>';
      node.className='rd-product rd-placeholder';
      node.innerHTML='<svg viewBox="0 0 24 24" width="45%" height="45%" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5">'+paths+'</svg>';
    }
    return node;
  }

  function visual(item){
    if(!item.photo)return artwork(item);
    const image=new Image();
    image.className='ip-photo-img';
    image.decoding='async';
    image.loading='lazy';
    image.alt='';
    image.onerror=()=>{
      if(!image.parentNode)return;
      image.replaceWith(artwork(item));
    };
    image.src=item.photo;
    return image;
  }

  window.itemPhoto={visual};
})();
