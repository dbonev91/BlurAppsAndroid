import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateConfig, loadConfig, DEFAULT_OFFLINE } from '../lib/config.mjs';
import { pngSize } from '../lib/png.mjs';
import { sampleConfig, configDir, makePng } from './helpers.mjs';

const has = (errors, part) => errors.some((e) => e.includes(part));

test('the sample config is valid', () => {
  assert.deepEqual(validateConfig(sampleConfig()), []);
});

test('an android-only or ios-only config is valid, neither is not', () => {
  assert.deepEqual(validateConfig(sampleConfig({ ios: undefined })), []);
  assert.deepEqual(validateConfig(sampleConfig({ android: undefined })), []);
  assert.ok(has(validateConfig(sampleConfig({ android: undefined, ios: undefined })), 'needs an android or an ios section'));
});

test('the start URL must be https, on hosts[0], without the marker', () => {
  assert.ok(has(validateConfig(sampleConfig({ startUrl: 'http://shop.example.test/' })), 'must use https'));
  assert.ok(has(validateConfig(sampleConfig({ startUrl: 'https://other.example.test/' })), 'its host must be hosts[0]'));
  assert.ok(has(validateConfig(sampleConfig({ startUrl: 'https://shop.example.test/?store_app=android' })), 'must not contain store_app'));
  assert.ok(has(validateConfig(sampleConfig({ startUrl: 'https://shop.example.test:8443/' })), 'port'));
  assert.ok(has(validateConfig(sampleConfig({ startUrl: 'not a url' })), 'not a valid URL'));
});

test('hosts are bare lower-case host names without duplicates', () => {
  assert.ok(has(validateConfig(sampleConfig({ hosts: [] })), 'config.hosts: required'));
  assert.ok(has(validateConfig(sampleConfig({ hosts: ['https://shop.example.test'] })), 'host name only'));
  assert.ok(has(validateConfig(sampleConfig({ hosts: ['Shop.Example.test'] })), 'lower-case'));
  assert.ok(has(validateConfig(sampleConfig({ hosts: ['shop.example.test', 'shop.example.test'] })), 'duplicates'));
});

test('colours, names and IDs are checked', () => {
  assert.ok(has(validateConfig(sampleConfig({ themeColor: 'red' })), 'config.themeColor'));
  assert.ok(has(validateConfig(sampleConfig({ name: 'x'.repeat(31) })), 'at most 30'));
  assert.ok(has(validateConfig(sampleConfig({ shortName: 'x'.repeat(13) })), 'at most 12'));
  assert.ok(has(validateConfig(sampleConfig({ name: 'a\nb' })), 'control characters'));
  const a = sampleConfig().android;
  assert.ok(has(validateConfig(sampleConfig({ android: { ...a, packageId: 'Reader' } })), 'packageId'));
  assert.ok(has(validateConfig(sampleConfig({ android: { ...a, packageId: 'test.new.app' } })), 'reserved Java word'));
  assert.ok(has(validateConfig(sampleConfig({ android: { ...a, versionCode: 0 } })), 'versionCode'));
  assert.ok(has(validateConfig(sampleConfig({ android: { ...a, signingFingerprints: ['aa:bb'] } })), 'fingerprint'));
  const o = sampleConfig().ios;
  assert.ok(has(validateConfig(sampleConfig({ ios: { ...o, teamId: 'abc' } })), 'teamId'));
  assert.ok(has(validateConfig(sampleConfig({ ios: { ...o, linkExclude: ['manage'] } })), 'linkExclude[0]'));
});

test('unknown settings are refused, so typos do not pass silently', () => {
  assert.ok(has(validateConfig(sampleConfig({ startURL: 'https://shop.example.test/' })), 'config.startURL: unknown setting'));
});

test('secrets are refused by key name and by value', () => {
  const a = { ...sampleConfig().android, keystorePassword: 'x' };
  assert.ok(has(validateConfig(sampleConfig({ android: a })), 'secrets never go in app.config.json'));
  assert.ok(has(validateConfig(sampleConfig({ apiKey: 'x' })), 'secrets never go in app.config.json'));
  const pem = '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----';
  assert.ok(has(validateConfig(sampleConfig({ offline: { title: pem } })), 'looks like a key'));
});

test('pngSize reads the header and rejects other files', () => {
  assert.deepEqual(pngSize(makePng(640, 320)), { width: 640, height: 320 });
  assert.throws(() => pngSize(Buffer.from('GIF89a................')), /not a PNG/);
});

test('loadConfig reads icons, fills offline defaults and hashes the file', () => {
  const t = configDir();
  try {
    const { config, icons, sha256 } = loadConfig(t.file);
    assert.equal(config.offline.retry, DEFAULT_OFFLINE.retry);
    assert.deepEqual(pngSize(icons.icon), { width: 512, height: 512 });
    assert.ok(icons.maskableIcon);
    assert.match(sha256, /^[0-9a-f]{64}$/);
  } finally { t.cleanup(); }
});

test('loadConfig refuses small, non-square, missing or outside icons', () => {
  for (const [cfg, size, msg] of [
    [sampleConfig(), 256, 'at least 512x512'],
    [sampleConfig({ icon: 'missing.png' }), 512, 'file not found'],
    [sampleConfig({ icon: '../icon-512.png' }), 512, "inside the config's folder"],
  ]) {
    const t = configDir(cfg, { iconSize: size });
    try { assert.throws(() => loadConfig(t.file), (e) => e.message.includes(msg)); } finally { t.cleanup(); }
  }
  const t = configDir();
  try {
    writeFileSync(join(t.dir, 'icon-512.png'), makePng(512, 500));
    assert.throws(() => loadConfig(t.file), /must be square/);
  } finally { t.cleanup(); }
});

test('loadConfig reports bad JSON clearly', () => {
  const t = configDir();
  try {
    writeFileSync(t.file, '{ nope');
    assert.throws(() => loadConfig(t.file), /not valid JSON/);
  } finally { t.cleanup(); }
});
