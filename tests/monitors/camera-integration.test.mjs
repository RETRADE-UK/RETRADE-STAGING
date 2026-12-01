import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecipe } from '../../worker/monitors/src/contracts.mjs';
import { matchListing } from '../../worker/monitors/src/engine/match.mjs';

globalThis.fetch = () => { throw new Error('Network forbidden in camera integration tests'); };
const searchUrl = 'https://www.vinted.co.uk/catalog?catalog[]=3075&price_from=51&price_to=100&currency=GBP&order=newest_first';
const listing = (title, price = 8000) => ({
  platform: 'vinted', id: '123', title, description: null, detailComplete: false,
  itemPricePence: price, currency: 'GBP', condition: 'very_good', brand: 'Canon',
});
const recipe = extra => createRecipe({ kind: 'custom', cameraMode: 'models', searchUrl, ...extra });

test('camera recognition cannot satisfy a different explicit Canon model whitelist', () => {
  for (const cameraMode of ['models', 'review']) {
    const rules = recipe({ kind: 'canon', models: ['600D'], cameraMode });
    const result = matchListing(listing('Canon EOS 700D body only'), rules);
    assert.notEqual(result.status, 'match');
    assert.equal(result.reason, 'model');
  }
});

test('camera recognition cannot bypass custom model words', () => {
  for (const cameraMode of ['models', 'review']) {
    const rules = recipe({ customModels: ['EOS 600D'], cameraMode });
    assert.equal(matchListing(listing('Canon EOS 700D body only'), rules).reason, 'model');
    assert.equal(matchListing(listing('Canon EOS 600D body only'), rules).status, 'match');
  }
});

test('selected exact Canon model still matches and gains classifier display identity', () => {
  const result = matchListing(listing('Canon EOS 600D body only'), recipe({ kind: 'canon', models: ['600D'] }));
  assert.equal(result.status, 'match');
  assert(result.matchedModels.includes('600D'));
  assert(result.matchedModels.includes('canon_600d'));
});

test('classifier display identity cannot bypass a selected Canon model price cap', () => {
  const rules = recipe({ kind: 'canon', models: ['600D'], modelMaxPricePence: { '600D': 7500 } });
  const tooExpensive = matchListing(listing('Canon EOS 600D body only', 7501), rules);
  assert.equal(tooExpensive.status, 'reject');
  assert.equal(tooExpensive.reason, 'model_price');
  assert.equal(matchListing(listing('Canon EOS 600D body only', 7500), rules).status, 'match');
});

test('review mode accepts an unidentified camera while known-model mode leaves it pending', () => {
  const unknown = listing('Vintage digital camera with unreadable model label');
  const review = matchListing(unknown, recipe({ cameraMode: 'review' }));
  assert.equal(review.status, 'match');
  assert.equal(review.camera.modelId, null);
  assert.equal(review.opportunity.eligibleForProfitAlert, false);
  const knownOnly = matchListing(unknown, recipe());
  assert.equal(knownOnly.status, 'pending');
  assert.equal(knownOnly.reason, 'camera_model_unknown');
});

test('camera modes reject accessory compatibility listings before accepting aliases', () => {
  for (const cameraMode of ['models', 'review']) {
    const result = matchListing(listing('Battery charger for Canon EOS 600D'), recipe({ cameraMode }));
    assert.equal(result.status, 'reject');
    assert.equal(result.reason, 'camera_accessory_or_non_camera');
  }
});

test('camera recognition preserves exact local saved-search price boundaries', () => {
  const rules = recipe();
  for (const price of [5100, 10000])
    assert.equal(matchListing(listing('Canon EOS 600D body only', price), rules).status, 'match');
  for (const price of [5099, 10001]) {
    const result = matchListing(listing('Canon EOS 600D body only', price), rules);
    assert.equal(result.status, 'reject');
    assert.equal(result.reason, 'price');
  }
});
