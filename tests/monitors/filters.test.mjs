import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const context = vm.createContext({window:{}});
vm.runInContext(await readFile(new URL('../../src/features/monitors/filters.js', import.meta.url), 'utf8'), context);
const filters = context.window.RT_MONITOR_FILTERS;
const plain = value => JSON.parse(JSON.stringify(value));
const now = Date.parse('2026-12-05T12:00:00Z');
const row = (id, price = 10000, extra = {}) => ({
  listing:{id, itemPricePence:price, currency:'GBP', brand:'Canon', condition:'good'},
  observed_at:'2026-12-05T11:30:00Z', ...extra,
});
const ids = rows => Array.from(rows, value => value.listing.id);

test('default filters retain unknown fields and create independent state', () => {
  const first = filters.defaults(), second = filters.defaults();
  first.brand = 'canon';
  assert.equal(second.brand, 'all');
  assert.deepEqual(plain(second), {brand:'all',minPrice:'',maxPrice:'',condition:'all',foundWithin:'all',sort:'newest'});
  assert.equal(filters.matches({listing:{id:'1'}}, second, now), true);
  assert.equal(filters.matches(null, second, now), false);
  assert.equal(filters.matches({listing:null}, second, now), false);
});

test('price validation keeps exact pennies and distinguishes zero from no bound', () => {
  for (const [input, expected] of [['0','0.00'],['0001.2','1.20'],['.5','0.50'],['100.01','100.01'],['1.','1.00'],['1000000','1000000.00'],['  ','']]) {
    const result = filters.validate({minPrice:input});
    assert.equal(result.error, null, input);
    assert.equal(result.value.minPrice, expected);
  }
  assert.equal(filters.validate({minPrice:'0',maxPrice:'0'}).value.maxPrice, '0.00');
  for (const input of ['-1','1.001','1e2','Infinity','NaN','£50','1,000','1000000.01',false,0,NaN,{},[]]) {
    const result = filters.validate({minPrice:input});
    assert.equal(result.value, null, String(input));
    assert.match(result.error, /price|pounds/);
  }
  assert.match(filters.validate({minPrice:'100.01',maxPrice:'100'}).error, /Minimum price/);
});

test('stored corrupt preferences recover safely without accepting prototype fields', () => {
  const bad = filters.normalize({brand:'<script>bad()</script>',minPrice:'-1',maxPrice:'oops',condition:'perfect',foundWithin:'forever',sort:'random',owner:'private'});
  assert.deepEqual(plain(bad), plain(filters.defaults()));
  const inherited = Object.create({brand:'canon',minPrice:'200',condition:'new'});
  assert.deepEqual(plain(filters.normalize(inherited)), plain(filters.defaults()));
  assert.deepEqual(plain(filters.normalize({minPrice:'500',maxPrice:'20'})), plain(filters.defaults()));
  for (const input of [null,[],false,'all']) assert.deepEqual(plain(filters.normalize(input)), plain(filters.defaults()));
  assert.equal(filters.normalize({minPrice:'bad',maxPrice:'200'}).maxPrice, '200.00');
  assert.equal(filters.normalize({brand:'  '}).brand, 'all');
  assert.equal(Object.prototype.polluted, undefined);
});

test('invalid user choices are rejected instead of silently applying different filters', () => {
  for (const value of [{brand:{}},{brand:'<img onerror=alert(1)>'},{condition:'best'},{sort:'profit'},{foundWithin:'tomorrow'},null,[]]) {
    assert.equal(filters.validate(value).value, null);
    assert.equal(typeof filters.validate(value).error, 'string');
  }
});

test('recognized model brand wins over seller metadata and names are never guessed from titles', () => {
  assert.equal(filters.brand(row('1',100,{listing:{id:'1',brand:'Nikon'},result:{camera:{model:{brand:'CANON'}}}})), 'canon');
  assert.equal(filters.brand({listing:{brand:'Sony'},result:{camera:{model:{brand:null}}}}), 'sony');
  assert.equal(filters.brand({listing:{title:'Canon EOS 700D camera'}}), 'unknown');
  for (const [input, expected] of [[' Canon ','canon'],['FUJI FILM','fujifilm'],['Fuji','fujifilm'],['Panasonic  Lumix','panasonic'],['OM System','olympus'],['Unbranded','unknown']])
    assert.equal(filters.brand({listing:{brand:input}}), expected);
  assert.equal(filters.brand({listing:{brand:{toString(){throw new Error('Must not coerce');}}}}), 'unknown');
});

test('brand options deduplicate aliases and retain a selection absent from this page', () => {
  const options = plain(filters.brands([{listing:{brand:'fuji'}},{listing:{brand:'Fujifilm'}},{listing:{brand:'CANON'}},{listing:{}}], 'sony'));
  assert.deepEqual(options, [{value:'all',label:'All brands'},{value:'canon',label:'Canon'},
    {value:'fujifilm',label:'Fujifilm'},{value:'sony',label:'Sony'},{value:'unknown',label:'Unknown brand'}]);
  assert.equal(filters.brands([], 'constructor')[1].label, 'Constructor');
  assert.equal(filters.brands([{listing:{brand:'<svg onload=bad()>'}}], 'all').length, 2);
});

test('inclusive asking-price bounds handle penny edges, free listings and unknown amounts', () => {
  const rows = [row('1',0),row('2',9999),row('3',10000),row('4',10001),row('5',20000),row('6',null),row('7','10000'),row('8',-1),row('9',Infinity)];
  assert.equal(filters.apply(rows, filters.defaults(), now).length, rows.length);
  assert.deepEqual(ids(filters.apply(rows,{minPrice:'0',maxPrice:'0'},now)), ['1']);
  assert.deepEqual(ids(filters.apply(rows,{maxPrice:'100'},now)), ['3','2','1']);
  assert.deepEqual(ids(filters.apply(rows,{minPrice:'100.01',maxPrice:'200'},now)), ['5','4']);
  assert.equal(filters.matches(row('10',100,{listing:{id:'10',itemPricePence:100,currency:'EUR'}}), {maxPrice:'200'}, now), false);
});

test('reported-condition filters use exact supplied values and keep unknowns distinct', () => {
  const rows = ['new','very_good','good','satisfactory',null,'all','excellent'].map((condition, index) =>
    row(String(index + 1),100,{listing:{id:String(index + 1),condition}}));
  assert.equal(filters.apply(rows,{condition:'all'},now).length, 7);
  assert.deepEqual(ids(filters.apply(rows,{condition:'good'},now)), ['3']);
  assert.deepEqual(ids(filters.apply(rows,{condition:'unknown'},now)), ['7','6','5']);
});

test('found-age filtering uses RETRADE observation time with inclusive boundaries', () => {
  for (const [choice, duration] of [['1h',3600000],['24h',86400000],['3d',259200000],['7d',604800000]]) {
    const make = milliseconds => row('1',100,{observed_at:new Date(milliseconds).toISOString()});
    assert.equal(filters.matches(make(now),{foundWithin:choice},now), true);
    assert.equal(filters.matches(make(now-duration),{foundWithin:choice},now), true);
    assert.equal(filters.matches(make(now-duration-1),{foundWithin:choice},now), false);
    assert.equal(filters.matches(make(now+1),{foundWithin:choice},now), false);
  }
  const old = row('2',100,{observed_at:'2026-12-01T12:00:00Z',confirmed_at:new Date(now).toISOString(),listing:{id:'2',observedAt:new Date(now).toISOString(),sourceUpdatedAt:new Date(now).toISOString()}});
  assert.equal(filters.matches(old,{foundWithin:'1h'},now), false);
  for (const observed_at of [null,undefined,'bad',now]) {
    const missing = row('3',100,{observed_at});
    assert.equal(filters.matches(missing,{foundWithin:'1h'},now), false);
    assert.equal(filters.matches(missing,{foundWithin:'all'},now), true);
  }
  assert.equal(filters.matches(row('4'),{foundWithin:'1h'},NaN), false);
});

test('price sorts always put unknowns last with newest and exact-ID tie breakers', () => {
  const rows = [row('1',null),row('2',20000),row('3',10000,{observed_at:'2026-12-05T11:00:00Z'}),
    row('9007199254740992',10000),row('9007199254740993',10000),row('4',0),row('5',null,{observed_at:'2026-12-05T10:00:00Z'})];
  assert.deepEqual(ids(filters.apply(rows,{sort:'price-asc'},now)), ['4','9007199254740993','9007199254740992','3','2','1','5']);
  assert.deepEqual(ids(filters.apply(rows,{sort:'price-desc'},now)), ['2','9007199254740993','9007199254740992','3','4','1','5']);
});

test('date sorts retain missing dates last and never mutate rows or the caller array', () => {
  const rows = [row('10',10),row('9',10),row('8',10,{observed_at:'2026-12-05T10:00:00Z'}),row('7',10,{observed_at:null})];
  const before = structuredClone(rows);
  rows.forEach(value => {Object.freeze(value.listing);Object.freeze(value);}); Object.freeze(rows);
  assert.deepEqual(ids(filters.apply(rows,{sort:'newest'},now)), ['10','9','8','7']);
  assert.deepEqual(ids(filters.apply(rows,{sort:'oldest'},now)), ['8','10','9','7']);
  assert.deepEqual(rows,before);
  assert.equal(filters.apply(rows,{sort:'oldest'},now)[0], rows[2]);
  const duplicate = row('10',10);
  assert.equal(filters.apply([duplicate,rows[0]],filters.defaults(),now)[0], duplicate);
});

test('combined filters narrow only their supplied rows without reading other account state', () => {
  const keep = row('1',15000), over = row('2',20001), wrongBrand = row('3',10000,{listing:{id:'3',brand:'Nikon',condition:'good',itemPricePence:10000}});
  assert.deepEqual(ids(filters.apply([keep,over,wrongBrand],{brand:'CANON',minPrice:'100',maxPrice:'200',condition:'good',foundWithin:'1h'},now)), ['1']);
  assert.deepEqual(ids(filters.apply([null,undefined,{listing:null},keep],filters.defaults(),now)), ['1']);
  assert.deepEqual(Array.from(filters.apply(null,filters.defaults(),now)), []);
});
