import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, validateConfig } from '../lib/config.mjs';
import { windowsProject, checkWindowsPackage } from '../lib/windows.mjs';
import { readZip } from '../lib/zip.mjs';
import { main } from '../bin/store-wrap.mjs';
import { sampleConfig, configDir } from './helpers.mjs';
import { makeZip } from './zipwriter.mjs';

const WIN = {
  packageName: 'ExampleCo.SampleReader',
  publisher: 'CN=1A2B3C4D-0000-4000-8000-123456789ABC',
  publisherDisplayName: 'Example Co',
  version: '1.2.0.0',
};
const winConfig = (over = {}) => sampleConfig({ windows: { ...WIN, ...over } });

function load(cfg = winConfig()) {
  const t = configDir(cfg);
  try { return loadConfig(t.file); } finally { t.cleanup(); }
}

function manifestXml({ name = WIN.packageName, publisher = WIN.publisher, version = WIN.version,
  display = 'Sample Reader', pubDisplay = WIN.publisherDisplayName,
  startUrl = 'https://shop.example.test/?from=app&amp;store_app=windows#top' } = {}) {
  return `<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10">
  <Identity Name="${name}" Publisher="${publisher}" Version="${version}" ProcessorArchitecture="neutral" />
  <Properties><DisplayName>${display}</DisplayName><PublisherDisplayName>${pubDisplay}</PublisherDisplayName></Properties>
  <Applications><Application Id="App"><Extensions><uap3:Extension Category="windows.appExtension">
    <uap3:AppExtension Name="com.ms.webapp.internals.4" Description="parameters?;start-url?${startUrl}" />
  </uap3:Extension></Extensions></Application></Applications>
</Package>`;
}

function pwabuilderZip(opts = {}, { zip64 = true, extra = {} } = {}) {
  const msix = makeZip({ 'AppxManifest.xml': manifestXml(opts), 'Images/StoreLogo.png': Buffer.alloc(10) }, { zip64, deflate: true });
  const bundle = makeZip({ 'AppxMetadata/AppxBundleManifest.xml': '<Bundle/>', 'App_x64.msix': msix }, { zip64 });
  return makeZip({ 'Sample Reader.msixbundle': bundle, 'Sample Reader.sideload.msix': msix, 'Next steps.html': 'x', ...extra });
}

test('config: windows settings are checked', () => {
  assert.deepEqual(validateConfig(winConfig()), []);
  const has = (o, part) => validateConfig(winConfig(o)).some((e) => e.includes(part));
  assert.ok(has({ packageName: 'bad name!' }, 'config.windows.packageName'));
  assert.ok(has({ publisher: 'Example Co' }, 'config.windows.publisher'));
  assert.ok(has({ version: '1.2.0' }, 'config.windows.version'));
  assert.ok(has({ version: '1.2.0.3' }, 'last part must be 0'));
  assert.ok(has({ publisherDisplayName: '' }, 'config.windows.publisherDisplayName'));
  assert.ok(has({ language: 'Bulgarian' }, 'config.windows.language'));
  // A config can still carry only a reserved storeId, without the package values.
  assert.deepEqual(validateConfig(sampleConfig({ windows: { storeId: '9NABCDEFGHIJ' } })), []);
});

test('windows: PWABuilder settings come from the config, with the windows marker', () => {
  const files = windowsProject(load());
  const o = JSON.parse(files['pwabuilder-windows.json']);
  assert.equal(o.packageId, WIN.packageName);
  assert.equal(o.name, 'Sample Reader');
  assert.equal(o.url, 'https://shop.example.test/');
  assert.equal(new URL(o.startUrl).searchParams.get('store_app'), 'windows');
  assert.equal(new URL(o.startUrl).searchParams.get('from'), 'app');
  assert.equal(o.version, WIN.version);
  assert.equal(o.allowSigning, true, 'needed for a Store upload');
  assert.deepEqual(o.publisher, { displayName: WIN.publisherDisplayName, commonName: WIN.publisher });
  assert.equal(o.generateModernPackage, true);
  assert.deepEqual(o.classicPackage, { generate: false });
  assert.deepEqual(o.edgeHtmlPackage, { generate: false });
  assert.equal(o.resourceLanguage, 'en-us');
  assert.ok(files['README.md'].includes('check-windows'));
  assert.ok(files['README.md'].includes('.sideload.msix'));
});

test('windows: needs the package values', () => {
  assert.throws(() => windowsProject(load(sampleConfig({ windows: { storeId: '9NABCDEFGHIJ' } }))), /packageName/);
  assert.throws(() => windowsProject(load(sampleConfig())), /no windows section/);
});

test('zip: reads stored, deflated and ZIP64 archives', () => {
  for (const opts of [{}, { deflate: true }, { zip64: true }, { zip64: true, deflate: true }]) {
    const z = readZip(makeZip({ 'a.txt': 'hello', 'dir/b.bin': Buffer.from([1, 2, 3]) }, opts));
    assert.deepEqual(z.names(), ['a.txt', 'dir/b.bin'], JSON.stringify(opts));
    assert.equal(z.read('a.txt').toString(), 'hello');
    assert.deepEqual([...z.read('dir/b.bin')], [1, 2, 3]);
  }
  assert.throws(() => readZip(Buffer.from('not a zip at all, sorry')), /not a ZIP/);
});

test('check-windows: a matching package passes and names the file to upload', () => {
  const r = checkWindowsPackage(load().config, pwabuilderZip());
  assert.deepEqual(r.problems, []);
  assert.equal(r.upload, 'Sample Reader.msixbundle');
  assert.ok(r.notes.some((n) => n.includes('sideload')));
  assert.ok(r.notes.some((n) => n.includes('store_app=windows')));
});

test('check-windows: wrong identity values are problems', () => {
  const { config } = load();
  const r = checkWindowsPackage(config, pwabuilderZip({ name: 'Other.App', publisher: 'CN=OTHER', version: '1.0.0.0', pubDisplay: 'Someone' }));
  for (const part of ['Identity Name', 'Publisher', 'Version', 'PublisherDisplayName']) {
    assert.ok(r.problems.some((p) => p.includes(`: ${part} is "`)), part);
  }
  assert.equal(r.problems.length, 4, 'DisplayName matched, so exactly four problems');
});

test('check-windows: a launch URL without the marker is a note, not a failure', () => {
  const r = checkWindowsPackage(load().config, pwabuilderZip({ startUrl: 'https://shop.example.test/' }));
  assert.deepEqual(r.problems, []);
  assert.ok(r.notes.some((n) => n.includes('referrer')));
});

test('check-windows: no bundle, or only a sideload package, is a problem', () => {
  const { config } = load();
  const onlySide = makeZip({ 'x.sideload.msix': makeZip({ 'AppxManifest.xml': manifestXml() }) });
  assert.ok(checkWindowsPackage(config, onlySide).problems.some((p) => p.includes('no Store package')));
});

test('cli: windows writes the settings; check-windows exits 0 or 1', () => {
  const t = configDir(winConfig());
  try {
    const out = []; const err = [];
    assert.equal(main(['windows', t.file, '--out', join(t.dir, 'win')], (s) => out.push(s), (s) => err.push(s)), 0, err.join('\n'));
    const good = join(t.dir, 'good.zip'); writeFileSync(good, pwabuilderZip());
    const bad = join(t.dir, 'bad.zip'); writeFileSync(bad, pwabuilderZip({ version: '9.9.9.0' }));
    assert.equal(main(['check-windows', t.file, good], () => {}, () => {}), 0);
    assert.equal(main(['check-windows', t.file, bad], () => {}, () => {}), 1);
    assert.equal(main(['check-windows', t.file], () => {}, () => {}), 2);
  } finally { t.cleanup(); }
});

test('zip: refuses entries over the size cap, and output larger than declared', () => {
  const big = Buffer.alloc(5 * 1024 * 1024); // 5 MB of zeros deflates to a few KB
  const z = readZip(makeZip({ 'bomb.bin': big }, { deflate: true }));
  assert.throws(() => z.read('bomb.bin', { maxBytes: 1024 * 1024 }), /too large/);
  assert.equal(z.read('bomb.bin', { maxBytes: 8 * 1024 * 1024 }).length, big.length);
  // A header that lies about the size: declared 10 bytes, inflates to 5 MB.
  const lying = makeZip({ 'x.bin': big }, { deflate: true });
  const i = lying.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); // central record
  lying.writeUInt32LE(10, i + 24);
  assert.throws(() => readZip(lying).read('x.bin'), /larger than declared|too large/);
});

test('check-windows: caps nested reads by the download size', () => {
  const huge = Buffer.alloc(40 * 1024 * 1024);
  const msix = makeZip({ 'AppxManifest.xml': huge }, { deflate: true });
  const bundle = makeZip({ 'App.msix': msix });
  const outer = makeZip({ 'a.msixbundle': bundle });
  assert.throws(() => checkWindowsPackage(load().config, outer), /too large/);
});
