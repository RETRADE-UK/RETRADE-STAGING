import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraMarket, classifyCamera, assessCameraOpportunity } from '../../worker/monitors/src/engine/camera-economics.mjs';
import { createRecipe } from '../../worker/monitors/src/contracts.mjs';
import { matchListing } from '../../worker/monitors/src/engine/match.mjs';

globalThis.fetch = () => { throw new Error('Network forbidden in camera context tests'); };

const listing = title => ({
  platform: 'vinted', id: '123', title, brand: null, currency: 'GBP', itemPricePence: 8000,
  description: 'Tested and working. Includes battery and charger.',
  detailComplete: true, condition: 'good'
});
const nonCameras = [
  'Aputure Amaran 200d S LED Video Light 5600K',
  'Amaran 200D S COB studio light',
  '200D S LED video light Aputure Amaran',
  'Aputure Amaran 200D S LED video light with softbox',
  'Aputure Amaran 200D S LED video light for Canon 200D camera',
  'Aputure and Amaran 200d S LED video light',
  'Aputure Amaran LED video light compatible with Canon EOS 200D body only',
  'Canon 200D compatible Aputure Amaran LED video light',
  'Canon 200D camera compatible with Aputure Amaran LED video light',
  'Canon 200D camera light Aputure Amaran 200d S',
  'Aputure Amaran 200D body only LED video light',
  'Haynes Mercedes-Benz W123 Diesel Workshop Manual 200D, 240D, 300D 1976-1985 Used',
  'Haynes workshop and service manual Mercedes 200D',
  'Mercedes-Benz 200D service manual',
  'W123 200D repair manual with diagrams',
  'Corsair Obsidian 750D Airflow Edition Full Tower PC Case'
];

test('Ricoh FF-700D and contradictory unbranded aliases never inherit a Canon identity', () => {
  const legacy = createRecipe({ kind: 'canon', models: ['700D'], minPricePence: 0, maxPricePence: 50000 });
  const searchUrl = 'https://www.vinted.co.uk/catalog?catalog[]=3075&price_to=500&currency=GBP&order=newest_first';
  const models = createRecipe({ kind: 'custom', cameraMode: 'models', searchUrl });
  const review = createRecipe({ kind: 'custom', cameraMode: 'review', searchUrl });
  for (const [title, brand] of [
    ['Ricoh FF-700D film camera', 'Ricoh'],
    ['Ricoh FF-700D film camera', null],
    ['Ricoh FF-700D film camera', 'Canon'],
    ['Ricoh FF 700D compact camera', null],
    ['700D camera', 'Ricoh']
  ]) {
    const item = { ...listing(title), brand };
    const identity = classifyCamera(item);
    assert.equal(identity.modelId, null, title);
    assert.equal(identity.reason, 'brand_conflict', title);
    assert.equal(identity.confidence, 'unknown', title);
    assert.equal(matchListing(item, legacy).status, 'reject', title);
    assert.equal(matchListing(item, models).status, 'reject', title);
    const visible = matchListing(item, review);
    assert.equal(visible.status, 'match', title);
    assert.deepEqual(visible.matchedModels, [], title);
    assert.equal(visible.opportunity.eligibleForProfitAlert, false, title);
    assert.equal(visible.opportunity.estimatedProfitPence, null, title);
  }
});

test('genuine Canon titles survive absent or wrong brand tags and bundled brands', () => {
  const legacy = createRecipe({ kind: 'canon', models: ['700D'], maxPricePence: 50000 });
  for (const [title, brand] of [
    ['700D body only', null],
    ['Canon EOS 700D body only', 'Ricoh'],
    ['EOS700D camera', 'Sony'],
    ['Canon Rebel T5i camera', 'Ricoh'],
    ['Canon 700D with Ricoh strap', 'Canon'],
    ['Sony battery with Canon 700D camera', 'Sony'],
    ['700D camera with Sony tripod', null]
  ]) {
    const item = { ...listing(title), brand };
    assert.equal(classifyCamera(item).modelId, 'canon_700d', title);
    assert.equal(matchListing(item, legacy).status, 'match', title);
  }
  const mixed = classifyCamera(listing('Canon 700D camera and Ricoh GR II camera'));
  assert.equal(mixed.reason, 'multiple_camera_models');
  assert.equal(mixed.modelId, null);
});

test('standalone flashes and tripods stay out of both camera feeds and legacy alerts', () => {
  const titles = [
    'Canon Speedlite 430EX II flash',
    'Neewer camera flash',
    'Yongnuo YN560 flashgun',
    'Manfrotto camera tripod with ball head',
    'Tripod for Canon EOS 700D camera',
    'Flash compatible with Canon EOS 700D',
    'Canon 700D Speedlite flash',
    'Canon 700D camera tripod',
    'Sony ZV-1 tripod',
    'Sony ZV-1 flash only',
    'Tripod with Canon 700D mount',
    'Canon Speedlite 430EX flash, tripod and stand',
    'Canon 700D camera flash, tripod and stand',
    'Canon 700D tripod bundle'
  ];
  const searchUrl = 'https://www.vinted.co.uk/catalog?catalog[]=3075&price_to=500&currency=GBP&order=newest_first';
  const recipes = [
    createRecipe({ kind: 'canon', models: ['700D'], maxPricePence: 50000 }),
    ...['models', 'review'].map(cameraMode => createRecipe({ kind: 'custom', cameraMode, searchUrl }))
  ];
  for (const title of titles) {
    assert.equal(classifyCamera(listing(title)).status, 'reject', title);
    for (const recipe of recipes) assert.equal(matchListing(listing(title), recipe).status, 'reject', title);
  }
});

test('camera bundles and built-in flash descriptions keep their camera identity', () => {
  const cases = [
    ['Canon 700D camera with tripod and flash', 'canon_700d'],
    ['Canon 700D + Speedlite 430EX II flash', 'canon_700d'],
    ['Tripod and Canon 700D body only', 'canon_700d'],
    ['Speedlite flash with Canon 700D camera', 'canon_700d'],
    ['Sony ZV-1 camera with tripod', 'sony_zv1'],
    ['Canon EOS 6D with 24-105mm lens and tripod', 'canon_6d'],
    ['Canon EOS 6D DSLR camera, tripod and charger', 'canon_6d'],
    ['Canon 700D body only; tripod and charger', 'canon_700d'],
    ['Canon 700D bundle tripod and bag', 'canon_700d'],
    ['Canon 700D camera with built-in flash', 'canon_700d'],
    ['Canon 700D pop-up flash', 'canon_700d'],
    ['Canon 700D no flash', 'canon_700d']
  ];
  for (const [title, expected] of cases) {
    const result = classifyCamera(listing(title));
    assert.notEqual(result.status, 'reject', title);
    assert.equal(result.modelId, expected, title);
  }
  const unknown = classifyCamera(listing('Old film camera with flash and tripod'));
  assert.equal(unknown.status, 'review');
  assert.equal(unknown.modelId, null);
});

test('observed SB-700 and GorillaPod short titles are accessories without requiring generic product words', () => {
  const searchUrl = 'https://www.vinted.co.uk/catalog?catalog[]=3075&price_to=500&currency=GBP&order=newest_first';
  const recipes = ['models', 'review'].map(cameraMode => createRecipe({ kind: 'custom', cameraMode, searchUrl }));
  for (const [title, brand] of [
    ['Nikon sb-700', 'Nikon'], ['SB700', 'Nikon'], ['Nikon SB 700', null],
    ['Joby gorillapod', 'JOBY'], ['JOBY GorillaPod 3K Kit', 'JOBY'], ['Gorilla Pod', null],
    ['Nikon SB-700 for Nikon D5300', 'Nikon'], ['Joby GorillaPod compatible with Sony ZV-1', 'JOBY']
  ]) {
    const item = { ...listing(title), brand };
    assert.equal(classifyCamera(item).status, 'reject', title);
    for (const recipe of recipes) assert.equal(matchListing(item, recipe).status, 'reject', title);
  }
  for (const [title, brand, model] of [
    ['Nikon D5300 camera with SB-700', 'Nikon', 'nikon_d5300'],
    ['Nikon SB-700 with Nikon D5300 camera', 'Nikon', 'nikon_d5300'],
    ['Sony ZV-1 with Joby GorillaPod', 'Sony', 'sony_zv1'],
    ['Joby GorillaPod and Canon 700D body only', 'JOBY', 'canon_700d'],
    ['Canon 700D camera, Joby GorillaPod and charger', 'Canon', 'canon_700d'],
    ['Nikon D5300 body only; Nikon SB - 700 and bag', 'Nikon', 'nikon_d5300']
  ]) {
    const item = { ...listing(title), brand };
    assert.equal(classifyCamera(item).modelId, model, title);
    for (const recipe of recipes) assert.equal(matchListing(item, recipe).status, 'match', title);
    if (model === 'canon_700d') {
      const legacy = createRecipe({ kind: 'canon', models: ['700D'], maxPricePence: 50000 });
      assert.equal(matchListing(item, legacy).status, 'match', title);
    }
  }
});

test('newly observed cameras have separate exact identities without invented resale values', () => {
  const cases = [
    ['Canon EOS 6D body only', 'canon_6d', 'body_only'],
    ['Canon 6D Mark II body only', 'canon_6d_m2', 'body_only'],
    ['Canon EOS6DII body only', 'canon_6d_m2', 'body_only'],
    ['Canon 6D mk2 camera', 'canon_6d_m2', 'unknown'],
    ['Canon EOS R100 camera', 'canon_r100', 'unknown'],
    ['Sony ZV-1 camera', 'sony_zv1', 'integrated_lens'],
    ['Sony ZV-1 II camera', 'sony_zv1_m2', 'integrated_lens'],
    ['Sony ZV-1M2 camera', 'sony_zv1_m2', 'integrated_lens'],
    ['Sony ZV1 mark 2 camera', 'sony_zv1_m2', 'integrated_lens'],
    ['Sony ZV-1F camera', 'sony_zv1f', 'integrated_lens'],
    ['Sony ZV1 F camera', 'sony_zv1f', 'integrated_lens'],
    ['Sony ZV-1A camera', 'sony_zv1a', 'integrated_lens']
  ];
  const searchUrl = 'https://www.vinted.co.uk/catalog?catalog[]=3075&price_to=500&currency=GBP&order=newest_first';
  const recipe = createRecipe({ kind: 'custom', cameraMode: 'models', searchUrl });
  for (const [title, expected, configuration] of cases) {
    const item = listing(title);
    const result = classifyCamera(item);
    assert.equal(result.modelId, expected, title);
    assert.equal(result.configuration, configuration, title);
    assert.equal(result.confidence, 'exact', title);
    const match = matchListing(item, recipe);
    assert.equal(match.status, 'match', title);
    assert.deepEqual(match.matchedModels, [expected], title);
    assert.equal(match.opportunity.estimatedProfitPence, null, title);
    assert.equal(match.opportunity.eligibleForProfitAlert, false, title);
    assert.equal(cameraMarket.estimates.some(estimate => estimate.modelId === expected), false, title);
  }
  for (const title of [
    'Canon EOS 6D Mark III camera', 'Canon EOS R100 Mark II camera',
    'Sony ZV-1 Mark III camera', 'Sony ZV-E1 camera', 'Sony ZV-E10 camera', 'Canon R10 camera'
  ]) assert.equal(classifyCamera(listing(title)).modelId, null, title);
  assert.equal(classifyCamera(listing('Canon 6D and 6D Mark II cameras')).modelId, null);
});

test('explicit lighting and vehicle-manual contexts do not inherit a Canon model number', () => {
  for (const title of nonCameras) {
    const result = classifyCamera(listing(title));
    assert.equal(result.status, 'reject', title);
    assert.equal(result.reason, 'accessory_or_non_camera', title);
    assert.equal(result.modelId, null, title);
    assert.equal(result.confidence, 'unknown', title);
  }
});

test('camera bodies and kits retain manual and light accessories, including bare model aliases', () => {
  const cameras = [
    ['Canon EOS 200D camera', 'canon_200d', 'unknown'],
    ['Canon 200D body only', 'canon_200d', 'body_only'],
    ['200D body only', 'canon_200d', 'body_only'],
    ['Canon 200D with 18-55mm lens', 'canon_200d', 'kit_18_55'],
    ['Canon 200D camera with original manual', 'canon_200d', 'unknown'],
    ['Canon 200D body only with LED video light', 'canon_200d', 'body_only'],
    ['Canon 200D body only with Aputure Amaran 200D S LED video light', 'canon_200d', 'body_only'],
    ['Aputure Amaran 200D S LED video light and Canon 200D body only', 'canon_200d', 'body_only'],
    ['Aputure and Amaran 200D S LED video light with Canon EOS 200D camera', 'canon_200d', 'unknown'],
    ['Canon 200D camera + Aputure Amaran 200D S LED video light', 'canon_200d', 'unknown'],
    ['Canon 200D DSLR camera, Aputure Amaran 200D S LED video light', 'canon_200d', 'unknown'],
    ['Canon 200D with 18-55mm lens, original manual and LED light', 'canon_200d', 'kit_18_55'],
    ['600D body only', 'canon_600d', 'body_only'],
    ['600D with 18-55mm lens and instruction manual', 'canon_600d', 'kit_18_55'],
    ['600D body only with Amaran LED video light and original manual', 'canon_600d', 'body_only'],
    ['Canon 200D camera with Haynes Mercedes workshop manual', 'canon_200d', 'unknown']
  ];
  for (const [title, modelId, configuration] of cameras) {
    const result = classifyCamera(listing(title));
    assert.notEqual(result.status, 'reject', title);
    assert.equal(result.modelId, modelId, title);
    assert.equal(result.confidence, 'exact', title);
    assert.equal(result.configuration, configuration, title);
  }
});

test('mixed camera and lighting model numbers remain ambiguous instead of asserting a wrong exact camera', () => {
  for (const title of [
    'Canon 600D body only with Aputure Amaran 200D S LED video light',
    'Aputure Amaran 200D S LED video light and Canon 600D body only'
  ]) {
    const result = classifyCamera(listing(title));
    assert.equal(result.status, 'review', title);
    assert.equal(result.reason, 'multiple_camera_models', title);
    assert.equal(result.modelId, null, title);
    assert.equal(result.confidence, 'ambiguous', title);
    assert.deepEqual(new Set(result.modelIds), new Set(['canon_600d', 'canon_200d']), title);
    const opportunity = assessCameraOpportunity(listing(title), { now: '2026-12-03T12:00:00Z' });
    assert.equal(opportunity.eligibleForProfitAlert, false, title);
  }
});

test('both camera feed modes reject conflicting product titles before matching aliases', () => {
  const searchUrl = 'https://www.vinted.co.uk/catalog?catalog[]=3075&price_from=51&price_to=100&currency=GBP&order=newest_first';
  for (const cameraMode of ['models', 'review']) {
    const recipe = createRecipe({ kind: 'custom', cameraMode, searchUrl });
    for (const title of nonCameras) {
      const result = matchListing(listing(title), recipe);
      assert.equal(result.status, 'reject', `${cameraMode}: ${title}`);
      assert.equal(result.reason, 'camera_accessory_or_non_camera', `${cameraMode}: ${title}`);
    }
    assert.equal(matchListing(listing('600D body only with LED video light and manual'), recipe).status, 'match');
  }
});

test('conflicting product contexts cannot produce profit estimates or alerts', () => {
  for (const title of nonCameras) {
    const result = assessCameraOpportunity(listing(title), { now: '2026-12-03T12:00:00Z' });
    assert.equal(result.decision, 'reject', title);
    assert.equal(result.estimatedProfitPence, null, title);
    assert.equal(result.eligibleForProfitAlert, false, title);
  }
});
