import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../lib/config.mjs';
import { androidProject } from '../lib/android.mjs';
import { sampleConfig, configDir } from './helpers.mjs';

function load(android) {
  const t = configDir(sampleConfig({ android: { ...sampleConfig().android, ...android } }));
  try { return loadConfig(t.file); } finally { t.cleanup(); }
}
const project = (android) => androidProject(load(android));
const MANIFEST = 'app/src/main/AndroidManifest.xml';
const STRINGS = 'app/src/main/res/values/strings.xml';

const FILES = {
  action: '/inbox/share', method: 'POST', enctype: 'multipart/form-data',
  params: { title: 'title', text: 'text', url: 'url', files: [{ name: 'files', accept: ['*/*'] }] },
};
const TEXT_ONLY = { action: '/inbox/share', method: 'POST', enctype: 'application/x-www-form-urlencoded', params: { title: 't', text: 'x', url: 'u' } };

function launcher(m) {
  return m.match(/<activity\s+android:name="[^"]*\.StoreLauncherActivity"[\s\S]*?<\/activity>/)[0];
}
function shareFilters(m) {
  return [...launcher(m).matchAll(/<intent-filter>[\s\S]*?<\/intent-filter>/g)].map((x) => x[0])
    .filter((f) => f.includes('android.intent.action.SEND'));
}

test('android: no share target unless the config asks for one', () => {
  const p = project({});
  assert.doesNotMatch(p[MANIFEST], /METADATA_SHARE_TARGET|android\.intent\.action\.SEND/);
  assert.doesNotMatch(p[STRINGS], /shareTarget/);
});

test('android: a share target puts the app in the share sheet and hands the shared data to the site', () => {
  const p = project({ shareTarget: FILES });
  const l = launcher(p[MANIFEST]);
  assert.match(l, /<meta-data android:name="android\.support\.customtabs\.trusted\.METADATA_SHARE_TARGET" android:resource="@string\/shareTarget" \/>/);
  const json = p[STRINGS].match(/<string name="shareTarget" translatable="false">(.*)<\/string>/)[1]
    .replace(/\\(["@?'])/g, '$1').replace(/&amp;/g, '&');
  const st = JSON.parse(json);
  // The library posts to this exact address, so it is absolute, on the app's main host. It carries the store-app
  // marker like every other way into the app, so the page that takes the share still knows it is in the app.
  assert.equal(st.action, 'https://shop.example.test/inbox/share?store_app=android');
  assert.equal(st.method, 'POST');
  assert.equal(st.enctype, 'multipart/form-data');
  assert.deepEqual(st.params, FILES.params);
});

test('android: shared text and links reach the app, and with files, one or many files of the accepted types', () => {
  const f = shareFilters(project({ shareTarget: FILES })[MANIFEST]);
  const text = f.find((x) => x.includes('android:mimeType="text/plain"') && !x.includes('SEND_MULTIPLE'));
  assert.ok(text, 'a SEND filter for text/plain');
  const files = f.find((x) => x.includes('SEND_MULTIPLE'));
  assert.ok(files, 'a SEND + SEND_MULTIPLE filter for files');
  assert.match(files, /<action android:name="android\.intent\.action\.SEND" \/>/);
  assert.match(files, /<data android:mimeType="\*\/\*" \/>/);
  for (const x of f) assert.match(x, /<category android:name="android\.intent\.category\.DEFAULT" \/>/);
});

test('android: a text-only share target takes no files', () => {
  const f = shareFilters(project({ shareTarget: TEXT_ONLY })[MANIFEST]);
  assert.equal(f.length, 1);
  assert.match(f[0], /android:mimeType="text\/plain"/);
  assert.doesNotMatch(f[0], /SEND_MULTIPLE/);
});

test('android: each accepted file type gets its own data line', () => {
  const st = { ...FILES, params: { files: [{ name: 'f', accept: ['image/*', 'application/pdf'] }] } };
  const files = shareFilters(project({ shareTarget: st })[MANIFEST]).find((x) => x.includes('SEND_MULTIPLE'));
  assert.match(files, /<data android:mimeType="image\/\*" \/>/);
  assert.match(files, /<data android:mimeType="application\/pdf" \/>/);
});

test('config: android.shareTarget is checked', () => {
  const bad = (st, re) => assert.throws(() => load({ shareTarget: st }), re);
  bad('yes', /config\.android\.shareTarget: must be an object/);
  bad({ ...FILES, action: 'https://elsewhere.test/x' }, /config\.android\.shareTarget\.action: must be a path/);
  bad({ ...FILES, action: '/' }, /config\.android\.shareTarget\.action: must be a path/);
  bad({ ...FILES, action: '//elsewhere.test/x' }, /config\.android\.shareTarget\.action: must be a path/);
  bad({ ...FILES, action: '/x?next=https://elsewhere.test' }, /config\.android\.shareTarget\.action: must be a path/);
  // GET would put shared text, titles and links in the query string, and so in server and proxy logs.
  bad({ ...FILES, method: 'PUT' }, /config\.android\.shareTarget\.method: must be POST/);
  bad({ ...TEXT_ONLY, method: 'GET' }, /config\.android\.shareTarget\.method: must be POST/);
  bad({ ...TEXT_ONLY, method: undefined }, /config\.android\.shareTarget\.method: must be POST/);
  bad({ ...FILES, enctype: 'text/plain' }, /config\.android\.shareTarget\.enctype/);
  bad({ ...FILES, enctype: 'application/x-www-form-urlencoded' }, /files need method POST and enctype multipart\/form-data/);
  bad({ ...FILES, params: { ...FILES.params, files: [{ name: 'f', accept: ['.pdf'] }] } }, /accept\[0\]: must be a MIME type/);
  bad({ ...FILES, params: { ...FILES.params, files: [{ name: 'f', accept: [] }] } }, /accept: must be a non-empty list/);
  bad({ ...FILES, params: { ...FILES.params, text: 'a b' } }, /params\.text: must be a form field name/);
  bad({ ...FILES, params: { ...FILES.params, extra: 'x' } }, /params\.extra: unknown setting/);
  bad({ ...FILES, params: {} }, /params: needs at least one of title, text, url or files/);
  bad({ ...FILES, more: 1 }, /shareTarget\.more: unknown setting/);
  assert.doesNotThrow(() => load({ shareTarget: TEXT_ONLY }));
  assert.doesNotThrow(() => load({ shareTarget: FILES }));
});

test('android: a files-only share target is not offered for plain text', () => {
  const st = { ...FILES, params: { files: [{ name: 'f', accept: ['image/*'] }] } };
  const f = shareFilters(project({ shareTarget: st })[MANIFEST]);
  assert.equal(f.length, 1);
  assert.match(f[0], /SEND_MULTIPLE/);
  assert.doesNotMatch(f[0], /text\/plain/);
});

test('android: shared files reach the browser read-only (reviewed library version; no file-handling filters)', async () => {
  // Reviewed: androidx.browser's TrustedWebActivityIntent grants each shared file URI to the browser package with
  // FLAG_GRANT_READ_URI_PERMISSION only, per intent, never persistable. It adds WRITE only for "open with" file
  // handling (VIEW with a file type), which this template never declares. Re-check both before changing the version.
  const { ANDROID } = await import('../lib/versions.mjs');
  assert.equal(ANDROID.browserHelper, '2.7.4', 'library version changed: re-check the share-target URI grants, then update this test');
  const l = launcher(project({ shareTarget: FILES })[MANIFEST]);
  for (const f of l.matchAll(/<intent-filter[^>]*>[\s\S]*?<\/intent-filter>/g)) {
    if (f[0].includes('android.intent.action.VIEW')) assert.doesNotMatch(f[0], /mimeType|scheme="(content|file)"/);
  }
  assert.doesNotMatch(project({ shareTarget: FILES })[MANIFEST], /WRITE_EXTERNAL_STORAGE|READ_EXTERNAL_STORAGE|READ_MEDIA/);
});
