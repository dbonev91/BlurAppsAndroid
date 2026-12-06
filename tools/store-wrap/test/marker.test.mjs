import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchUrl, hasMarker, PLATFORMS } from '../lib/marker.mjs';

test('the marker is added for each platform, keeping other parameters and the hash', () => {
  for (const p of PLATFORMS) {
    const u = new URL(launchUrl('https://shop.example.test/books?from=app#top', p));
    assert.equal(u.searchParams.get('store_app'), p);
    assert.equal(u.searchParams.get('from'), 'app');
    assert.equal(u.hash, '#top');
    assert.equal(u.pathname, '/books');
  }
});

test('an existing marker is replaced, never doubled', () => {
  const u = new URL(launchUrl('https://shop.example.test/?store_app=ios&store_app=x', 'android'));
  assert.deepEqual(u.searchParams.getAll('store_app'), ['android']);
});

test('unknown platforms are refused', () => {
  assert.throws(() => launchUrl('https://shop.example.test/', 'web'), /unknown platform/);
});

test('hasMarker', () => {
  assert.equal(hasMarker('https://shop.example.test/?store_app=ios'), true);
  assert.equal(hasMarker('https://shop.example.test/'), false);
});
