// Local, offline coverage of the photo → example → category path.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {root,assets}=require('../scripts/assets.cjs');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const src='https://example.invalid/app/src/retrade/item-photo.js?v=1';
class Element{
  setAttribute(k,v){this[k]=v;}
  replaceWith(node){this.replacement=node;}
}
const connection={saveData:false};
const ctx=vm.createContext({
  window:{},Image:Element,URL,navigator:{connection},
  document:{currentScript:{src},createElement:()=>new Element()}
});
const core=read(assets.core);
vm.runInContext(core.slice(core.indexOf('const _ICON_PATHS='),core.indexOf('\n',core.indexOf('function catIcon('))),ctx);
vm.runInContext(read('src/retrade/item-photo.js'),ctx);
const {visual}=ctx.window.itemPhoto;
const examples={
 'nikon-dslr':'Nikon D3500','canon-dslr':'Canon EOS 700D with 18-55mm lens',
 'eos-m':'Canon EOS M200 + EF-M 15-45mm + bag',lumix:'Panasonic Lumix DC-TZ99',
 compact:'Sony Cyber-shot RX100',laptop:'MacBook Air','mac-mini':'Mac Mini M2',
 tablet:'iPad mini',headphones:'Sony WH-1000XM4','switch-lite':'Nintendo Switch Lite',
 'camera-bag':'Lowepro camera bag for Nikon','prime-lens':'Canon EF 50mm lens',
 'zoom-lens':'Canon EF-S 55–250mm',ps5:'PS5 slim console','series-s':'Xbox Series S',
 sonos:'Sonos One',speaker:'JBL Charge 5','steam-deck':'Steam Deck OLED',
 trainer:'Nike Air Max trainers',hoodie:'Black hoodie',dress:'Summer dress',
 jeans:'Levi’s 501 jeans',handbag:'Brown handbag','t-shirt':'Cotton T-shirt',
 puffer:'Puffer jacket',boot:'Leather Chelsea boots',jumper:'Knitted jumper',
 backpack:'Rucksack',smartphone:'iPhone 15 Pro',smartwatch:'Apple Watch Series 8',
 earbuds:'AirPods Pro',gamepad:'PS5 controller','e-reader':'Kindle Paperwhite',
 books:'Hardback book',vinyl:'Vinyl LP',teddy:'Teddy bear',bricks:'LEGO set',
 cards:'Pokémon cards',coffee:'Espresso machine',drill:'Cordless drill',
 perfume:'Eau de parfum',vase:'Ceramic vase',football:'Match football'
};
const imagePaths=assets.images.filter(f=>f.startsWith('assets/items/'));
assert.deepEqual(imagePaths.sort(),Object.keys(examples).map(k=>'assets/items/'+k+'.webp').sort());
let bytes=0;
for(const [key,item] of Object.entries(examples)){
  const img=visual(Object.freeze({item}));
  const file='assets/items/'+key+'.webp';
  assert.equal(img.src,'https://example.invalid/app/'+file,item);
  assert.equal(img.loading,'lazy');assert.equal(img.decoding,'async');assert.equal(img.alt,'');
  const data=fs.readFileSync(path.join(root,file));
  assert.equal(data.toString('ascii',8,12),'WEBP');
  assert(data.length<=12*1024,file+' exceeds thumbnail budget');
  bytes+=data.length;
}
const categories=vm.runInContext('Object.keys(_CAT_ICON)',ctx);
const glyphs=new Set();
const generic=visual({category:'Other'}).innerHTML;
for(const category of categories){
  const el=visual({item:'Lot 402',category});
  assert(!el.src);assert.match(el.innerHTML,/^<svg/);
  if(category!=='Other')assert.notEqual(el.innerHTML,generic,category);
  glyphs.add(el.innerHTML);
}
for(const item of ['iPhone 15 Pro case','Sony WH-1000XM4 case','PS5 game','Football boots','SD card',
  'Canon 700D battery','Vinyl flooring','Lens cap for Canon EF 50mm','iPad charger','Dress shirt']){
  assert.match(visual({item}).className,/rd-placeholder/,item);
}
assert(!visual({title:'FC 26 PS5',category:'Video Games'}).src);
assert(!visual({category:'<img onerror=alert(1)>'}).innerHTML.includes('<img'));
const row=Object.freeze({item:'iPhone 14',category:'Mobile Phones (Handsets)',photo:'blob:uploaded'});
const failed=visual(row);
assert.equal(failed.src,row.photo);
failed.parentNode={};failed.onerror();
assert.match(failed.replacement.src,/smartphone\.webp$/);
failed.replacement.parentNode={};failed.replacement.onerror();
assert.equal(failed.replacement.replacement.innerHTML,visual({category:row.category}).innerHTML);
connection.saveData=true;
assert(!visual({item:'iPhone 14',category:row.category}).src);
assert.equal(visual(row).src,row.photo);
assert.equal(visual({item:'iPhone 14'},()=>{}).loading,'eager');
console.log('Item art passed',imagePaths.length,'images,',bytes,'bytes,',glyphs.size,'icons,',categories.length,'category names');
