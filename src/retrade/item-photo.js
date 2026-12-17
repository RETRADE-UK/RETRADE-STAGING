// Read-only thumbnail matching for the dashboard.
(function(){
  // Local outlines for categories that share a broad icon elsewhere in the app.
  // The chosen path is always a constant, never an item or category string.
  const itemGlyphs=[
    [/\b(?:mobile|smart ?phones?|iphones?|phones?|handsets?)\b/,'M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2ZM10 5h4m-3 14h2'],
    [/\b(?:handbags?|bags?|backpacks?|rucksacks?)\b/,'M8 8V6a4 4 0 0 1 8 0v2M5 8h14l2 12H3ZM8 11v-1m8 1v-1'],
    [/\b(?:films?|dvd|cinema|movies?)\b/,'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2Zm6 4 5 3-5 3Z'],
    [/\b(?:audio|headphones|sound|hifi|speakers?)\b/,'M3 15v-3a9 9 0 0 1 18 0v3M3 13h5v7H6q-3 0-3-3Zm18 0h-5v7h2q3 0 3-3Z'],
    [/\b(?:watches|watch|smartwatch)\b/,'M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM7 7l2-5h6l2 5M7 17l2 5h6l2-5m-5-8v3l2 1'],
    [/\bjewell?ery\b/,'M3 9l4-5h10l4 5-9 11Zm0 0h18M10 4 8 9l4 11 4-11-2-5'],
    [/\b(?:trainers?|sneakers?|footwear)\b/,'M3 7q3 3 6 0l6 5 5 1q2 .4 2 3v2H2v-7ZM2 15h20M12 10l-2 2'],
    [/\b(?:sports?|sporting|fitness)\b/,'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3v18M5 6q6 6 0 12M19 6q-6 6 0 12'],
    [/\b(?:cards?|tcg)\b/,'M8 6h12v15H8ZM5 16 3 4l12-2m-4 8h6m-6 7h3'],
    [/\bcoins?\b/,'M18 13a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM9 5a8 8 0 0 1 10 12m-9-7v6m-2-4 2-2'],
    [/\bart\b/,'M3 4h18v16H3ZM3 17l6-6 4 4 3-3 5 5M15 8h.1'],
    [/\bstamps?\b/,'M5 3h3q1 3 2 0h4q1 3 2 0h3v18h-3q-1-3-2 0h-4q-1-3-2 0H5ZM9 8h6v8H9Z'],
    [/\bgarden\b/,'M4 20 15 9M6 18C0 7 12 6 20 4c0 10-3 18-14 14Z'],
    [/\b(?:health|beauty|cosmetics?)\b/,'M9 3h8m-5 0v4M9 7h6v3H9Zm0 3q-3 0-3 3v8h12v-8q0-3-3-3m-5 5h4'],
    [/\bbab(?:y|ies)\b/,'M3 10h18a9 7 0 0 1-18 0Zm11 0V3a7 7 0 0 1 7 7M8 19a1 1 0 1 0 0 2 1 1 0 1 0 0-2Zm8 0a1 1 0 1 0 0 2 1 1 0 1 0 0-2Z'],
    [/\bcrafts?\b/,'M9 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm0 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM8 9l12 10M8 15 20 5'],
    [/\btickets?\b/,'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4Zm12 0v3m0 3v2m0 3v3'],
    [/\bpets?\b/,'M12 12c-5 0-10 11-3 8q3-1 6 0c7 3 2-8-3-8ZM4 9v2m5-7v3m6-3v3m5 2v2'],
    [/\b(?:wholesale|bundles?|job ?lots?)\b/,'M8 3h8v8H8Zm-5 8h18v9H3Zm9 0v9m0-17v2m-4 6v2m8-2v2'],
    [/\b(?:memorials?|funerals?)\b/,'M8 10h8v11H8Zm4-2Q8 6 12 2q4 4 0 6ZM5 21h14'],
    [/\b(?:office|industrial|business)\b/,'M9 7V4h6v3M3 7h18v13H3Zm0 5q9 3 18 0m-9 1v2']
  ];
  function categoryArtwork(item,title){
    const node=document.createElement('span');
    node.className='rd-product rd-placeholder';
    node.setAttribute('aria-hidden','true');
    const category=String(item.category||'').trim();
    const key=category.toLowerCase();
    const vague=!key||key==='other'||key==='uncategorised';
    const words=vague?title:key;
    const accessory=(vague||/camera|photo|fashion|clothes/.test(key))&&/\b(?:handbags?|bags?|backpacks?|rucksacks?)\b/.test(title);
    let path=itemGlyphs.find(([test])=>test.test(accessory?'bag':words))?.[1];
    if(!path&&(vague||/camera|photo/.test(key))&&/\blens(es)?\b/.test(title)){
      path='M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0Z';
    }
    if(path){
      node.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+path+'"/></svg>';
    }else{
      const alias=/vehicle|automotive|motors/.test(words)?'trip':/camera|photo/.test(words)?'cat_camera':
        /electronic|tech|computer|laptop|tablet/.test(words)?'cat_tech':/book|comic|magazine/.test(words)?'cat_books':
        /cloth|fashion|apparel|shoes/.test(words)?'cat_fashion':/toys?|games?|consoles?/.test(words)?'cat_toys':
        /music|vinyl/.test(words)?'cat_audio':/home|furniture|diy/.test(words)?'cat_home':'';
      node.innerHTML=alias?icon(alias,22):(catIcon(category,22)||catIcon('Other',22));
    }
    return node;
  }

  // Local examples are decorative. No record or search term is sent to an image service.
  const artBase=new URL('../../assets/items/',document.currentScript.src);
  const examples=[
    ['camera-bag',/\b(?:(?:dslr|camera|lens) (?:kit )?(?:bag|backpack)|lowepro)\b/],
    ['gamepad',/\b(?:game ?pad|dualsense|dualshock|controller)\b/],
    ['earbuds',/\b(?:ear ?buds?|earphones?|air ?pods?(?! max)|galaxy buds|wf 1000xm\w*)\b/],
    ['headphones',/\b(?:headphones?|bose quiet\w*|wh 1000xm\w*|momentum 4|air ?pods max)\b/],
    ['smartwatch',/\b(?:(?:apple|galaxy|pixel|smart) ?watch|iwatch)\b/],
    ['e-reader',/\b(?:kindle(?! fire)|kobo|e ?reader)\b/],
    ['mac-mini',/\bmac ?mini\b/],
    ['laptop',/\b(?:mac ?book|thinkpad|latitude \d+|laptop|chromebook)\b/],
    ['tablet',/\b(?:ipad|galaxy tab|surface pro|fire tablet|kindle fire|tablet)\b/],
    ['smartphone',/\b(?:iphone|smart ?phone|galaxy (?:s|a|z)\d+|(?:google )?pixel \d+\w*|mobile phone)\b/],
    ['switch-lite',/\b(?:nintendo )?switch lite\b/],
    ['ps5',/\b(?:playstation 5|ps ?5)\b/],
    ['series-s',/\bxbox series s\b/],
    ['steam-deck',/\bsteam ?deck\b/],
    ['sonos',/\bsonos (?:one|play 1)\b/],
    ['speaker',/\b(?:jbl (?:charge|flip)\s*\d*|(?:bluetooth|portable) speaker)\b/],
    ['eos-m',/\b(?:eos m\s*\d*|canon m(?:50|100|200))\b/],
    ['nikon-dslr',/\bnikon (?:d\s*\d+|dslr)\b/],
    ['canon-dslr',/\b(?:(?:canon|eos) (?:eos )?(?:\d+ ?d|dslr|rebel|camera kit)|dslr camera)\b/],
    ['lumix',/\b(?:lumix (?:dc )?(?:tz|zs)\s*\d+|tz99|lumix compact)\b/],
    ['compact',/\b(?:rx ?100\w*|powershot|cyber ?shot|compact camera)\b/],
    ['zoom-lens',/\b(?:zoom lens|telephoto|\d{1,3} \d{2,3} ?mm)\b/],
    ['prime-lens',/\b(?:prime lens|(?:ef|rf|af|lens) \d+ ?mm|\d+ ?mm (?:f\d|lens))\b/],
    ['trainer',/\b(?:trainers?|sneakers?|air max|air force 1|air jordan|yeezy)\b/],
    ['boot',/\b(?:ankle boots?|chelsea boots?|leather boots?|dr martens|doc martens|timberland boots?)\b/],
    ['hoodie',/\bhoodies?\b/],
    ['puffer',/\b(?:puff(?:a|er)|quilted|down) (?:coat|jacket)s?\b/],
    ['t-shirt',/\b(?:t ?shirts?|tee shirts?|graphic tee)\b/],
    ['jumper',/\b(?:jumper|sweater|knitted pullover)s?\b/],
    ['jeans',/\bjeans\b/],
    ['dress',/\bdress(?:es)?\b(?! (?:shoes|shirt|trousers|watch|ring))/],
    ['backpack',/\b(?:back ?pack|rucksack)s?\b/],
    ['handbag',/\b(?:hand ?bag|shoulder bag|tote bag)s?\b/],
    ['cards',/\b(?:trading cards?|pokemon cards?|tcg|football cards?|baseball cards?)\b/],
    ['bricks',/\b(?:lego|duplo|building blocks?|building bricks?)\b/],
    ['teddy',/\b(?:tedd(?:y|ies)|plush bear|stuffed bear)\b/],
    ['books',/\b(?:books?|paperbacks?|hardbacks?|hardcovers?|novels?)\b/],
    ['vinyl',/\b(?:vinyl (?:records?|albums?|lp)|(?:album|lp) vinyl|12 inch vinyl)\b/],
    ['drill',/\b(?:cordless drill|combi drill|drill driver|power drill)\b/],
    ['coffee',/\b(?:espresso|coffee|nespresso) (?:maker|machine)\b/],
    ['perfume',/\b(?:perfume|eau de (?:toilette|parfum)|parfum)s?\b/],
    ['vase',/\bvases?\b/],
    ['football',/\b(?:match (?:foot)?ball|soccer ball|football(?: size [345])?$)\b/]
  ];
  function exampleFor(title,category){
    // Match the main item in a kit. Avoid showing the device for its accessories.
    if(category==='Video Games')return;
    const main=title.split(/\b(?:with|includes?|including|for)\b|\+/,1)[0].trim();
    if(/\b(?:cases?|covers?|protector|straps?|chargers?|cables?|box(?:es)? only|adapter|battery|batteries|replacement|manual|spares|parts|game discs?|video games?|poster|skin|lens cap|screen|dock|stand|mount|cartridge|sleeve|remote|drill bits?|sim card|refill)\b/.test(main))return;
    if(/\b(?:bag|backpack)\b/.test(main)&&/\b(?:camera|dslr|lens|lowepro)\b/.test(main))return 'camera-bag';
    if(/\b(?:laptop|phone|tablet|macbook) bag\b/.test(main))return;
    if(/\b(?:games?|disc|download code)\b/.test(main)&&!/\b(?:game ?pad|controller)\b/.test(main))return;
    return examples.find(([,test])=>test.test(main))?.[0];
  }

  function artwork(item,onFallback){
    const title=String(item.item||item.title||item.name||'').toLowerCase().normalize('NFKD')
      .replace(/[\u0300-\u036f]/g,'').replace(/\bw\//g,' with ').replace(/[^a-z0-9+]+/g,' ').trim();
    const name=(!onFallback&&navigator.connection?.saveData)?null:exampleFor(title,item.category);
    onFallback?.(name?'an example image':'a category icon');
    if(!name)return categoryArtwork(item,title);
    const image=new Image();
    image.className='rd-product';
    image.alt='';
    image.width=image.height=224;
    image.loading=onFallback?'eager':'lazy';
    image.decoding='async';
    image.fetchPriority='low';
    image.onerror=()=>{
      if(!image.parentNode)return;
      image.replaceWith(categoryArtwork(item,title));
      onFallback?.('a category icon');
    };
    image.src=new URL(name+'.webp',artBase).href;
    return image;
  }

  function visual(item,onFallback){
    if(!item.photo)return artwork(item,onFallback);
    const image=new Image();
    image.className='ip-photo-img';
    image.decoding='async';
    image.loading=onFallback?'eager':'lazy';
    image.alt='';
    image.onerror=()=>{
      if(image.parentNode)image.replaceWith(artwork(item,onFallback));
    };
    image.src=item.photo;
    return image;
  }

  window.itemPhoto={visual};
})();
