/* Choose a local studio image for a missing photo. This never sets the
 * listing category, writes to a record or sends the title anywhere. */
(function(global){
  'use strict';
  const catalogue=[], rules=[], categories=[], fallback=new Map(), byId=new Map();
  const clean=s=>String(s??'').slice(0,500).normalize('NFKD').toLowerCase()
    .replace(/[\u0300-\u036f'’]/g,'').replace(/α/g,'a').replace(/[^a-z0-9]+/g,' ').trim();
  const group=(category,defaultId,rows,aliases=[])=>{
    categories.push(category);
    for(const key of [category,...aliases])fallback.set(clean(key),defaultId);
    for(const [id,label,pattern,rank=5] of rows){
      const entry=Object.freeze({id,label,category});
      if(byId.has(id))throw new Error('Duplicate item type '+id);
      catalogue.push(entry);byId.set(id,entry);
      if(pattern)rules.push({id,rank,rx:new RegExp('\\b(?:'+pattern.source+')\\b')});
    }
  };
  // Specific accessories precede device models. Complete devices precede
  // components often present only as specifications, such as memory or SSDs.
  group('Digital Cameras & Lenses','camera',[
    ['dslr','DSLR camera',/dslr|digital slr|[1-9][0-9]{1,3}d|(?:canon |eos )[1-9]d(?:s|x)?(?: mark [ivx]+)?|nikon d ?[0-9]{1,4}[sx]?|d(?:3[0-5]00|5[0-6]00|7[0-5]00|750|850)|canon rebel|rebel t[0-9]i?/ ,4],
    ['mirrorless','Mirrorless camera',/mirrorless|eos (?:m|r)[0-9]*[a-z]?|canon (?:m[0-9]{2,3}|r[0-9]{1,2}[a-z]?)|sony (?:alpha |a ?)(?:a ?)?[0-9]{1,4}[a-z]{0,2}[0-9]*|a(?:6[0-7]00|[79][rsc]?(?:i{2,3}|iv|v))|sony zv e[0-9]+|(?:fuji(?:film)? )?x (?:t|h|s|e|pro) ?[0-9]{1,3}[a-z]?|nikon z ?[0-9]{1,2}[a-z]?|lumix (?:dc )?(?:g|gh|gx|s) ?[0-9]{1,3}[a-z]?|olympus (?:om d|pen)/,4],
    ['compact','Compact camera',/tz ?[0-9]{1,3}|lumix (?:dc |dmc )?(?:tz|zs|lx|fz) ?[0-9]{1,4}|powershot|ixus|cyber ?shot|coolpix|rx ?100[a-z0-9]*|ricoh gr|x100[a-z0-9]*|digital compact|compact (?:digital )?camera|point and shoot|digicam|canon g7 ?x|sony zv 1/,4],
    ['instant','Instant camera',/instant camera|instax|polaroid(?: go| now| 600)?/,4],
    ['action-camera','Action camera',/go ?pro|action cam(?:era)?|osmo action|insta360|hero ?[0-9]{1,2} black/,4],
    ['film-camera','Film camera',/35 ?mm (?:slr|camera)|film camera|disposable camera|analogue camera|canon ae 1|pentax k1000/,4],
    ['camcorder','Camcorder',/camcorder|video camera|handycam|osmo pocket|pocket cinema camera/,4],
    ['drone','Drone',/drone|quadcopter|dji (?:mini|mavic|air|avata|phantom)/,4],
    ['lens','Camera lens',/lens(?:es)?|(?:ef ?s?|ef m|rf|nikkor|tamron|sigma|nikon|sony|fuji(?:film)?|canon|olympus|pentax|leica) (?:[a-z ]{1,10} )?[0-9]{1,3}(?: [0-9]{1,3})? ?mm|[0-9]{1,3} [0-9]{1,3} ?mm (?:is|oss|stm|f|usm|vr)|[0-9]{1,3} ?mm f ?[0-9]|telephoto|teleconverter/,5],
    ['camera','Camera',/digital camera|camera|cameras|canon eos|lumix|fujifilm finepix|sony alpha|dsl m/,8]
  ],['Cameras & Photography','Cameras & lenses','Cameras','Photography','Digital Cameras']);
  group('Camera Accessories','camera-accessories',[
    ['camera-bag','Camera bag',/(?:dslr|camera|lens|photography) (?:kit |carry |shoulder |sling )?(?:cases?|bags?|backpacks?|pouch|rucksack)|lowepro|waterproof housing/,1],
    ['lens-cap','Lens cap',/(?:lens|body|rear|front|camera) (?:dust )?caps?|[0-9]+ ?mm (?:snap on )?cap|lens covers?/,1],
    ['lens-hood','Lens hood',/lens hood|lens shade|sun hood/,1],
    ['filter','Lens filter',/(?:nd[0-9]*|uv|lens|polarising|polarizing|cpl|[0-9]+ ?mm|camera) (?:lens )?filters?|neutral density|polariser|polarizer/,1],
    ['tripod','Tripod',/tripod|monopod|gorillapod|joby|manfrotto/,2],
    ['gimbal','Camera stabiliser',/gimbal|stabili[sz]er|dji ronin|osmo mobile|zhiyun/,2],
    ['flash','Camera flash',/speedli(?:te|ght)|flashgun|camera flash|external flash|godox|canon [0-9]{3}ex|flash unit|hot shoe flash/,2],
    ['camera-strap','Camera strap',/(?:camera|dslr|neck|wrist|lens) straps?|peak design slide/,1],
    ['memory-card','Memory card',/(?:micro ?)?sd(?:hc|xc)?(?: card)?|compact ?flash|cfexpress|memory cards?|cf card|sandisk extreme pro/,2],
    ['film','Camera film',/rolls? of film|film rolls?|instant film|instax (?:mini |wide |square )?film|35 ?mm (?:colour |color )?film|kodak gold|portra [0-9]+/,2],
    ['camera-accessories','Camera accessories',/camera accessories|camera (?:spares|parts)|shutter release|battery grip|hot shoe cover|lens mount adapt[eo]r|extension tubes?/ ,1]
  ]);
  group('Computer Accessories & Parts','components',[
    ['card-reader','Memory card reader',/(?:sd(?:hc|xc)?|micro ?sd|memory|usb|cf|multi|smart) (?:card )?reader|card reader/,1],
    ['cable','Cable',/cables?|lead|power cord|usb c to usb c|hdmi to hdmi/,1],
    ['adapter','Adapter',/adapters?|adaptors?|converter|dongle/,3],
    ['dock','Docking station',/docking station|dock|usb (?:c )?hub|port replicator/,2],
    ['monitor','Monitor',/monitor|ultrasharp|computer display|gaming display|odyssey g[0-9]/,3],
    ['printer','Printer',/printer|pixma|deskjet|laserjet|ecotank|officejet|label maker/,4],
    ['keyboard','Keyboard',/(?:computer |gaming |mechanical |magic |wireless )?keyboards?|keychron/,3],
    ['mouse','Mouse',/mouse|mice|mx master|superlight|trackpad/,3],
    ['gpu','Graphics card',/graphics cards?|video card|gpu|(?:nvidia |geforce )?(?:rtx|gtx|rx) ?[0-9]{3,4}(?:ti|xt|xtx)?|radeon|quadro/,6],
    ['cpu','Processor',/cpu|processor|ryzen|intel core|xeon|intel i[3579]|threadripper|i[3579] [0-9]{4,5}[a-z]{0,2}/,7],
    ['motherboard','Motherboard',/motherboard|mainboard|system board|logic board|mobo/,3],
    ['ram','Memory module',/(?:desktop |laptop )?(?:ram|sodimm|dimm|ddr[345])|memory modules?/,7],
    ['ssd','Solid state drive',/ssd|solid state drive|nvme|m 2 drive/,6],
    ['hard-drive','Hard drive',/hard dis[ck]|hard drive|hdd|wd my passport|seagate expansion/,6],
    ['usb-stick','USB stick',/usb (?:memory )?(?:drive|stick|key)|flash drive|thumb drive|pen drive/,2],
    ['router','Router',/routers?|wi ?fi (?:mesh|extender|access point)|network switch|ethernet switch|deco m[0-9]|broadband hub/,3],
    ['webcam','Webcam',/web ?cam|logitech c[0-9]{3}|brio 4k/,3],
    ['pc-case','PC case',/(?:pc|desktop|atx|computer|tower) (?:tower )?case|computer chassis/,1],
    ['psu','Power supply',/power supply|psu|sfx power|atx power/,2],
    ['cooling','Computer cooling',/cooling fan|cpu (?:fan|cooler)|water cooler|liquid cooler|noctua|heatsink|case fans?/,2],
    ['laptop-bag','Laptop bag',/(?:laptop|macbook|notebook) (?:carry |hard shell |protective )?(?:cases?|sleeve|bags?|backpack)|laptop sleeve/,1],
    ['drawing-tablet','Drawing tablet',/drawing tablet|graphics tablet|wacom|huion|xp pen/,3],
    ['stylus','Stylus',/apple pencil|stylus|surface pen|s pen/,1],
    ['components','Computer parts',/computer (?:parts|spares)|pc (?:parts|spares)|electronic components/,8]
  ],['Computer accessories','PC parts','Electronics & Tech','Electronics (banded)','Electronics','Technology']);
  group('Laptops, Desktops & Tablets','laptop',[
    ['laptop','Laptop',/mac ?book|laptops?|thinkpad|ideapad|chromebook|notebook pc|dell (?:xps|latitude|inspiron|precision)|hp (?:elitebook|probook|pavilion|omen|envy)|asus (?:vivobook|zenbook)|rog (?:zephyrus|strix)|zephyrus|lenovo legion|acer (?:swift|aspire)|surface laptop|razer blade/,4],
    ['mini-pc','Mini PC',/mac mini|mini pc|micro pc|intel nuc|mac studio|optiplex micro/,3],
    ['desktop','Desktop computer',/desktop (?:computer|pc)|imac|gaming pc|all in one pc|workstation|tower pc|optiplex|mac pro|desktop computer/,4],
    ['tablet','Tablet',/ipad|galaxy tab|surface (?:pro|go)|kindle fire|fire (?:hd|tablet)|android tablet|tablets?|lenovo tab|xiaomi pad/,4],
    ['e-reader','E-reader',/kindle|kobo|e ?reader|paperwhite|remarkable [12]/,5]
  ],['Computers & Tablets','Laptops','Computers']);
  group('Phone Accessories','phone-case',[
    ['charger','Charger',/chargers?|charging (?:dock|base|station|pad|stand)|power adap(?:ter|tor)|mains adap(?:ter|tor)|magsafe duo|battery charging unit|(?:canon )?lc e[0-9]{1,2}[a-z]?/,2],
    ['battery','Battery',/batter(?:y|ies)|battery pack|lp e[0-9]{1,2}[a-z]?|np (?:fw|fz|bx|bn|w)[0-9]+|en el[0-9]+[a-z]?/,3],
    ['power-bank','Power bank',/power ?banks?|portable power station|portable battery pack|portable charger/,1],
    ['phone-case','Phone case',/(?:phone|smartphone|iphone|mobile|pixel|galaxy) (?:cases?|covers?|wallet)|otterbox|spigen/,1],
    ['protector','Screen protector',/screen protectors?|tempered glass|protective film/,1],
    ['replacement-screen','Replacement screen',/(?:lcd|oled|screen|display) (?:assembly|only|replacement|digitizer|digitiser)|replacement (?:touch )?(?:lcd|oled|screen|display)|digitizer|digitiser/,1],
    ['holder','Device mount',/phone holder|phone stand|car mount|car holder|monitor arm|monitor stand|wall mount|mounting bracket|laptop stand|selfie stick|phone mount|tablet stand/,1],
    ['case','Protective case',/cases?|sleeve|flip cover|hard shell|protective cover|carrying pouch|carry bag|silicone cover|housing only/,2]
  ],['Mobile Phone Accessories']);
  group('Mobile Phones (Handsets)','smartphone',[
    ['smartphone','Smartphone',/iphones?|smart ?phones?|mobile phones?|handsets?|(?:samsung )?galaxy (?:s|a|z|m|note) ?(?:[0-9]{1,3}[a-z]*|fold|flip)|samsung (?:s|a|z) ?[0-9]{1,3}[a-z]*|(?:google )?pixel ?[0-9]{1,2}[a-z]?|oneplus [0-9]+|xperia|redmi note|nothing phone|huawei p[0-9]+/,5],
    ['feature-phone','Feature phone',/feature phone|flip phone|nokia [0-9]{4}|landline|cordless phone/,4]
  ],['Mobile Phones & Accessories','Mobile & Smart Phones','Phones','Smartphones','Mobile phones']);
  group('Audio & Video Accessories','speaker',[
    ['remote','Remote control',/remote control|remote|firestick remote|tv remote/,1],
    ['microphone','Microphone',/microphone|wireless mic|usb mic|blue yeti|rode nt|shure sm[0-9]+/,3],
    ['speaker','Speaker',/speakers?|sonos (?:one|play|roam|move)|jbl (?:flip|charge|go|xtreme|boombox)|homepod|echo dot/,4],
    ['radio','Radio',/(?:dab|portable|fm|am) radio|radio receiver|walkman|boombox|radio/,4],
    ['ear-pads','Replacement ear pads',/ear ?pads?|ear cushions?|ear ?tips?|replacement cushions?/,1],
    ['earbud-case','Earbud case',/charging case|earbuds? case|airpods? case/,1]
  ]);
  group('TVs, Headphones & HiFi','headphones',[
    ['headphones','Headphones',/head ?phones?|headset|wh ?1000xm[0-9]|bose (?:quietcomfort|qc ?[0-9]+)|air ?pods max|over ear|on ear|beats (?:solo|studio)|sennheiser hd ?[0-9]+|momentum 4/,4],
    ['earbuds','Earbuds',/ear ?buds?|earphones?|galaxy buds[0-9]*|wf ?1000xm[0-9]|air ?pods?|pixel buds|in ear/,5],
    ['tv','Television',/television|smart tv|oled tv|qled|led tv|tv|bravia/,6],
    ['amplifier','Amplifier',/amplifier|stereo amp|av receiver|hi ?fi system|integrated amp/,4],
    ['turntable','Turntable',/turntable|record player|vinyl player|decks/,4],
    ['soundbar','Soundbar',/sound ?bar|sonos (?:beam|arc)/,4],
    ['projector','Projector',/projector|home cinema projector/,4]
  ],['Sound & Vision','Audio & Music','Audio','Headphones']);
  group('Video Game Consoles','console',[
    ['controller','Game controller',/controllers?|game ?pad|dualsense|dualshock|joy ?cons?|wiimote|gamepad/,3],
    ['handheld','Handheld console',/nintendo (?:switch(?: lite)?|3ds|2ds|ds|dsi)|switch (?:lite|oled)|steam ?deck|rog ally|game ?boy|psp|ps vita|lenovo legion go/,4],
    ['console','Game console',/game console|consoles?|ps ?[1-5]|play ?station ?[1-5]?|xbox(?: series [xs]| one| 360)?|nintendo (?:wii|gamecube|64)|sega (?:saturn|mega drive|dreamcast)/,7],
    ['vr','VR headset',/vr headset|virtual reality|meta quest|oculus|psvr|valve index/,3],
    ['racing-wheel','Racing wheel',/racing wheel|steering wheel and pedals|logitech g(?:29|920|923)|thrustmaster/,2]
  ],['Video Games & Consoles','Consoles','Gaming']);
  group('Video Games','video-game',[
    ['video-game','Video game',/video games?|game (?:cartridge|disc|disk)|cartridge only|(?:ps ?[1-5]|play ?station [1-5]|xbox(?: series [xs]| one| 360)?|nintendo switch) games?(?! (?:controller|console|pad))|mario kart|the legend of zelda|grand theft auto|ea sports fc|fifa [0-9]+|call of duty|super mario|animal crossing/,3]
  ]);
  group('Books, Comics & Magazines','book',[
    ['book','Book',/books?|novel|paperback|hardback|hardcover|textbooks?|instruction manual|user manual|guide book|printed manual/,2],
    ['comic','Comic or magazine',/comic(?:s| book)?|magazines?|manga|graphic novel/,1]
  ],['Books & Media','Books']);
  group('Films & TV','dvd',[['dvd','DVD or Blu-ray',/dvd|blu ?ray|box set|vhs|film disc|4k uhd disc/,3]]);
  group('Music (CDs & Vinyl)','vinyl',[
    ['vinyl','Vinyl record',/vinyl(?! (?:flooring|stickers?|wrap|tiles?|figures?|decals?))|lp record|record album|album lp|12 inch single/,6],
    ['cd','CD',/cds?|compact disc|audio cd/,5],
    ['cassette','Cassette tape',/cassette(?: tapes?)?|audio tape/,5]
  ],['Music','Vinyl']);
  group('Trainers','trainers',[
    ['trainers','Trainers',/trainers?|sneakers?|running shoes?|air max|air force 1|air jordan|yeezy|ultraboost|dunk low|adidas (?:samba|gazelle|campus)|new balance [0-9]+/]
  ],['Sneakers & Trainers','Sneakers']);
  group('Clothes, Shoes & Accessories','shirt',[
    ['boot','Boots',/boots?|dr martens|doc martens|timberlands?|ugg boots/],
    ['shoes','Shoes',/shoes?|footwear|loafers?|sandals?|heels|slippers|crocs/,7],
    ['shirt','Top or shirt',/t ?shirts?|tees?|shirts?|tops?|blouse|polo shirt|polo top/,7],
    ['hoodie','Hoodie',/hoodies?|hooded sweatshirt/],
    ['jacket','Jacket or coat',/jackets?|coats?|puffer|parka|anorak|blazer|gilet/],
    ['jeans','Jeans or trousers',/jeans|trousers|pants|chinos|joggers|leggings/],
    ['dress','Dress',/dress(?:es)?(?! shoes| shirt| watch| ring)|gown/],
    ['jumper','Jumper',/jumpers?|sweaters?|cardigan|sweatshirt|pullover/,6],
    ['backpack','Backpack',/back ?packs?|rucksacks?/],
    ['sunglasses','Sunglasses',/sunglasses|ray ban|eyeglasses|spectacles/],
    ['hat','Hat',/hats?|baseball cap|beanie|snapback|flat cap/],
    ['scarf','Scarf',/scar(?:f|ves)|pashmina/]
  ],['Clothing & Fashion','Clothes','Clothing','Fashion']);
  group("Women's Bags & Handbags",'handbag',[
    ['handbag','Handbag',/hand ?bags?|shoulder bags?|tote(?: bag)?|clutch bag|crossbody bag|satchel/],
    ['wallet','Wallet or purse',/wallet|purse|card holder/]
  ],['Bags','Handbags']);
  group('Jewellery','necklace',[
    ['necklace','Necklace',/necklace|pendant|gold chain|silver chain|jewell?ery/],
    ['ring','Ring',/engagement ring|wedding band|diamond ring|gold ring|silver ring|signet ring/]
  ],['Jewellery & Watches','Jewelry']);
  group('Watches','watch',[
    ['smartwatch','Smartwatch',/(?:apple|galaxy|pixel|smart|fitness) ?watch[0-9]*|iwatch|fitbit|garmin (?:fenix|forerunner|vivoactive)/,4],
    ['watch','Watch',/watch(?:es)?|wristwatch|chronograph|seiko|casio|rolex|g shock/,6],
    ['watch-strap','Watch strap',/watch (?:straps?|bands?|bracelet)|milanese loop|sport loop/,1]
  ]);
  group('Toys & Games','toy',[
    ['toy','Toy',/toys?|playset|playmobil/,8],
    ['building-blocks','Building bricks',/lego|duplo|building (?:blocks|bricks)|mega bloks/,3],
    ['board-game','Board game',/board games?|monopoly|scrabble|chess set|jigsaw puzzle|tabletop game/,3],
    ['model-car','Model vehicle',/die ?cast|model (?:cars?|trains?)|toy car|hot wheels|matchbox car|scalextric/,3]
  ],['Toys']);
  group('Dolls & Bears','teddy',[
    ['doll','Doll',/dolls?|barbie|bratz|american girl/],
    ['teddy','Teddy or plush toy',/tedd(?:y|ies)|plush(?:ie)?|stuffed (?:animal|bear)|jellycat|squishmallow/]
  ]);
  group('Trading Cards','trading-cards',[
    ['trading-cards','Trading cards',/trading cards?|tcg|pokemon cards?|pokemon booster|magic the gathering|yu gi oh|panini|football cards?|sports cards?|baseball cards?|graded card/,3]
  ],['TCG']);
  group('Collectables','collectable',[
    ['collectable','Collectable',/collect[ai]bles?|souvenirs?|keepsake/,9],
    ['figure','Figurine',/action figures?|funko(?: pop)?|figurines?|statues?|miniatures?/],
    ['badge','Badge or pin',/pin badges?|lapel pin|enamel pins?|medals?/]
  ],['Collectibles','Collectibles & Vintage']);
  group('Antiques','antique',[['antique','Antique',/antiques?/,9]]);
  group('Coins','coin',[['coin','Coin',/coins?|sovereign|royal mint|krugerrand|50p piece/]]);
  group('Stamps','stamp',[['stamp','Stamp',/postage stamps?|stamps?|first day cover|philatelic/]]);
  group('Art','art',[['art','Artwork',/artwork|oil painting|watercolou?r|fine art|framed print|wall art|art print|painting|poster/,3]]);
  group('Pottery, Ceramics & Glass','vase',[['vase','Vase or ceramics',/vases?|pottery|porcelain|ceramic(?:s)?|china set|glassware/]]);
  group('Musical Instruments','guitar',[
    ['guitar','Guitar',/guitars?|ukulele|fender stratocaster|gibson les paul/],
    ['piano','Piano or music keyboard',/piano|synthesi[sz]er|midi keyboard|yamaha keyboard|musical keyboard/,1],
    ['drum','Drums',/drums?|drum kit|percussion|cymbal/]
  ]);
  group('Sporting Goods','sport',[
    ['sport','Sports equipment',/sporting goods|sports equipment|gym equipment|dumbbells?|weights|fitness equipment/,8],
    ['ball','Ball',/footballs?|basketballs?|soccer balls?|rugby balls?|golf balls?|tennis balls?/,7],
    ['bicycle','Bicycle',/bicycles?|mountain bikes?|road bikes?|e ?bikes?|bmx|cycling bike/],
    ['racket','Racket',/(?:tennis|badminton|squash) rac(?:k|qu)ets?/]
  ],['Sport','Sports']);
  group('Sports Memorabilia','jersey',[['jersey','Sports shirt',/(?:football|rugby|basketball|soccer|signed|match worn) (?:shirts?|jersey)|jerseys?/,3]]);
  group('Home, Furniture & DIY','home',[
    ['home','Homeware',/homeware|furniture|home decor|kitchenware/,8],
    ['drill','Power drill',/drill(?:s| driver)?|impact driver|rotary hammer/],
    ['tools','Tools',/tools?|tool ?box|drill bits?|screwdrivers?|wrenches?|spanners?|socket set|pliers/,4],
    ['coffee','Coffee machine',/(?:espresso|coffee|nespresso) (?:maker|machine)|bean to cup|nespresso|aeropress/],
    ['vacuum','Vacuum cleaner',/vacuum(?: cleaner)?|hoover|roomba|dyson v[0-9]+/],
    ['air-fryer','Air fryer',/air ?fryer|ninja foodi/],
    ['lamp','Lamp',/lamps?|desk light|lighting|light fitting/],
    ['chair','Chair',/chairs?|stools?|armchair|sofa/]
  ],['Home & Garden','Home','DIY']);
  group('Garden & Patio','garden',[['garden','Garden equipment',/garden equipment|garden tools?|lawn ?mower|hedge trimmer|strimmer|garden hose/,4]]);
  group('Health & Beauty','beauty',[
    ['perfume','Perfume',/perfumes?|cologne|parfum|eau de toilette|aftershave|fragrance/],
    ['beauty','Beauty products',/make ?up|skincare|cosmetics?|moisturiser|beauty products|hair ?dryer|airwrap/]
  ],['Beauty']);
  group('Baby','baby',[['baby','Baby equipment',/pram|stroller|pushchair|baby carrier|baby cot|baby monitor/,2]]);
  group('Vehicle Parts & Accessories','vehicle',[['vehicle','Vehicle parts',/vehicle parts?|car parts?|car stereo|alloy wheels?|car tyres?|dashboard camera|dash ?cam|automotive/,4]]);
  group('Business, Office & Industrial','office',[['office','Office equipment',/office equipment|briefcase|stationery|filing cabinet|shredder/] ],['Business & Industrial','Office']);
  group('Crafts','craft',[['craft','Craft supplies',/crafts?|sewing kit|sewing machine|knitting needles?|yarn|wool bundle|crochet/] ]);
  group('Event Tickets','ticket',[['ticket','Ticket',/tickets?|concert passes?|festival pass/] ],['Tickets']);
  group('Pet Supplies','pet',[['pet','Pet supplies',/pet supplies|dog (?:lead|collar|bed|toy)|cat (?:bed|tree|toy)|pet carrier/,1]]);
  group('Wholesale & Job Lots','bundle',[['bundle','Bundle',/bundles?|job ?lots?|wholesale|mixed lot|lot of [0-9]+|multiple items/,2]],['Bundles','Bundle','Job lot']);
  group('Memorials & Funerals','memorial',[['memorial','Memorial',/memorial|funeral|urns?|remembrance candle/] ]);
  group('Other','other',[
    ['packaging','Empty packaging',/empty box|box only|packaging only|original box no|box and manuals only/,0],
    ['spare','Replacement part',/replacement parts?|spare parts?|replacement housing|replacement buttons?|repair kit/,2],
    ['other','Other item']
  ],['Unknown','Uncategorised']);

  const canonical=new Map(catalogue.map(item=>[clean(item.label),item.id]));
  const camera=/\b(?:camera|d ?slr|lumix|eos|canon|nikon|gopro|fujifilm|sony alpha|sony a[0-9]+|dslr|cyber ?shot|lens|powershot|coolpix)\b/;
  const laptop=/\b(?:laptop|mac ?book|thinkpad|chromebook|notebook)\b/;
  const phone=/\b(?:phone|smartphone|iphone|galaxy (?:s|a|z)[0-9]*|pixel [0-9]+)\b/;
  const earbud=/\b(?:earbuds?|air ?pods?|galaxy buds)\b/;
  const watch=/\b(?:watch|smartwatch|fitbit|garmin)\b/;
  const output=(id,source,reason)=>({...byId.get(id),source,reason});
  function match(title,category){
    const fallbackId=fallback.get(clean(category))||'other';
    const full=clean(String(title??'').slice(0,500)
      .replace(/\b(iphone [0-9]+|s[0-9]{2})\+/gi,'$1')
      .replace(/\bw\s*\//gi,' with ').replace(/[+&]/g,' and '))
      .replace(/^for sale /,'')
      .replace(/\b(iphone [0-9]+|(?:galaxy |samsung )?s[0-9]+) plus\b/g,'$1');
    // Preserve an explicit lot. Otherwise identify what is actually for sale,
    // separating the device from included or missing extras and fitment text.
    const main=full.replace(/^for /,'').split(/\b(?:with|incl|includes?|including|plus|comes with|no(?! [0-9])|without|w o|excluding|except|and|for|fits?|suitable for|compatible with|to fit)\b/,1)[0].trim();
    const titleHit=(id,reason='Recognised in the title')=>output(id,'title',reason);
    const exact=canonical.get(full);
    if(exact&&exact!=='other')return titleHit(exact);
    if(/\b(?:job ?lots?|mixed lot|bundle of|lot of [0-9]+)\b/.test(main))return titleHit('bundle');
    if(/\b(?:box only|empty box|packaging only|box and manuals only)\b/.test(full)&&!/\b(?:with|no) (?:original )?box only\b/.test(full))return titleHit('packaging');
    if(/\b(?:strap|band)\b/.test(main)){
      if(watch.test(full))return titleHit('watch-strap');
      if(camera.test(full))return titleHit('camera-strap');
    }
    if(/\b(?:cases?|carry bag|covers?|sleeve|hard shell|pouch|housing)\b/.test(main)&&!/\b(?:pc case|case fans?|keyboard case|screen protector|hot shoe cover|lens cover)\b/.test(main)){
      if(earbud.test(full))return titleHit('earbud-case');
      if(laptop.test(full))return titleHit('laptop-bag');
      if(phone.test(full))return titleHit('phone-case');
      if(camera.test(full))return titleHit('camera-bag');
    }
    if(/\b(?:bag|backpack|rucksack)\b/.test(main)){
      if(camera.test(full))return titleHit('camera-bag');
      if(laptop.test(full))return titleHit('laptop-bag');
    }
    if(/\b(?:laptop|desktop) (?:ram|memory module|sodimm|dimm)\b/.test(main))return titleHit('ram');
    if(fallbackId==='video-game'&&/\b(?:ps[1-5]|xbox|nintendo switch)\b/.test(main)
      &&!/\b(?:consoles?|oled|lite|controllers?|dualsense|gamepad|cable|cases?|charger|headset|[0-9]+ ?(?:gb|tb))\b/.test(main))return output('video-game','category','Matched the category');
    let best=null;
    for(const rule of rules){
      if(best&&rule.rank>best.rank)continue;
      const found=rule.rx.exec(main);
      if(!found)continue;
      if(rule.id==='battery'&&/\bbattery (?:health|life|cycles?|condition|[0-9]{2,3}\b)/.test(main))continue;
      if(!best||rule.rank<best.rank||found.index<best.at||(found.index===best.at&&found[0].length>best.length)){
        best={id:rule.id,rank:rule.rank,at:found.index,length:found[0].length};
      }
    }
    if(best&&(!full.startsWith('for ')||best.rank<4))return titleHit(best.id);
    if(fallbackId!=='other')return output(fallbackId,'category','Matched the category');
    return output('other','generic','No confident match');
  }
  categories.sort((a,b)=>a==='Other'?1:b==='Other'?-1:a.localeCompare(b,'en-GB'));
  global.RETRADEMatch=Object.freeze({catalogue:Object.freeze(catalogue),categories:Object.freeze(categories),match});
})(window);
