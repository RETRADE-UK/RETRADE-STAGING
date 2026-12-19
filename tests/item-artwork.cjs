// Studio pictures are local UI fallbacks. Never assign one to the record.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {root,assets}=require('../scripts/assets.cjs');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const site='https://example.invalid/app/';
const directory='assets/items/studio/';
class Element{
  replaceWith(node){this.replacement=node;}
}
const connection={saveData:false};
const ctx=vm.createContext({
  window:{},Image:Element,URL,navigator:{connection},
  document:{currentScript:{src:site+'src/retrade/item-photo.js?v=1'}}
});
const scripts=['src/retrade/item-match.js','src/retrade/item-photo.js'];
for(const order of [assets.entry,read('index.html')]){
  assert(order.indexOf(scripts[0])>=0&&order.indexOf(scripts[0])<order.indexOf(scripts[1]));
}
for(const file of scripts)vm.runInContext(read(file),ctx);
const {visual}=ctx.window.itemPhoto;
const {match,catalogue}=ctx.window.RETRADEMatch;
const imagePaths=assets.images.filter(f=>f.startsWith('assets/items/'));
assert.equal(imagePaths.length,150);
assert.deepEqual(imagePaths.sort(),Array.from(catalogue,x=>directory+x.id+'.webp').sort());
let bytes=0;
for(const {id,label} of catalogue){
  const file=directory+id+'.webp';
  const img=visual(Object.freeze({item:label}));
  assert.equal(img.src,site+file,label);
  assert.equal(img.loading,'lazy');assert.equal(img.decoding,'async');assert.equal(img.alt,'');
  const data=fs.readFileSync(path.join(root,file));
  assert.equal(data.toString('ascii',8,12),'WEBP');
  assert(data.length<=12*1024,file+' exceeds thumbnail budget');
  bytes+=data.length;
}
const core=read(assets.core);
vm.runInContext(core.slice(core.indexOf('const _ICON_PATHS='),core.indexOf('\n',core.indexOf('function catIcon('))),ctx);
const categories=vm.runInContext('Object.keys(_CAT_ICON)',ctx);
for(const category of categories){
  const pick=match('',category);
  if(category!=='Other')assert.notEqual(pick.id,'other',category);
  assert.equal(visual({item:'Unidentified item',category}).src,site+directory+pick.id+'.webp');
}
for(const [row,id] of [
 [{title:'Canon EOS 700D with charger'},'dslr'],
 [{name:'Charger for Canon EOS 700D',category:'Digital Cameras & Lenses'},'charger'],
 [{item:'Lens cap for Canon EF 50mm'},'lens-cap'],
 [{item:'No description',category:'Trainers'},'trainers'],
 [{item:'FC 26 PS5',category:'Video Games'},'video-game'],
 [{item:'../unexpected.jpg',category:'<img onerror=alert(1)>'},'other']
])assert.equal(visual(Object.freeze(row)).src,site+directory+id+'.webp');
const row=Object.freeze({item:'iPhone 14',category:'Mobile Phones (Handsets)',photo:'blob:uploaded'});
const failed=visual(row);
assert.equal(failed.src,row.photo);
failed.parentNode={};failed.onerror();
const replacement=failed.replacement;
assert.equal(replacement.src,site+directory+'smartphone.webp');
replacement.onerror();
assert.match(replacement.src,/^data:image\/webp;base64,/);
assert.equal(replacement.onerror,null,'No error loop while offline');
connection.saveData=true;
assert.equal(visual({item:'iPhone 14'}).src,replacement.src);
assert.equal(visual(row).src,row.photo);
const detail=visual({item:'iPhone 14'},()=>{});
assert.equal(detail.loading,'eager');
assert.equal(detail.src,site+directory+'smartphone.webp');
console.log('PASS',imagePaths.length,'Studio pictures,',bytes,'bytes,',categories.length,'category names, uploads and error paths');
