import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyCamera, assessCameraOpportunity } from '../../worker/monitors/src/engine/camera-economics.mjs';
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
