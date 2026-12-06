import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newAppFiles } from '../lib/new-app.mjs';
import { loadConfig } from '../lib/config.mjs';
import { main } from '../bin/store-wrap.mjs';
import { makePng, FP1 } from './helpers.mjs';

// `store-wrap new` reads a live site's manifest and icons and writes a draft app.config.json for review.
function site(manifest, extra = {}) {
  const files = {
    '/start': ['text/html', '<html><head><link rel="manifest" href="/m.json"></head><body></body></html>'],
    '/m.json': ['application/manifest+json', JSON.stringify(manifest)],
    '/i512.png': ['image/png', makePng(512, 512)],
    '/m512.png': ['image/png', makePng(512, 512)],
    ...extra,
  };
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.method);
    const f = files[req.url];
    if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': f[0] }); res.end(f[1]);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ base: `http://127.0.0.1:${server.address().port}`, seen, close: () => server.close() })));
}
const GOOD = { name: 'Sample Reader', short_name: 'Reader', start_url: '/start?from=pwa', display: 'standalone',
  theme_color: '#abc', background_color: '#202428',
  icons: [{ src: '/i512.png', sizes: '512x512', purpose: 'any' }, { src: '/m512.png', sizes: '512x512', purpose: 'maskable' }] };

test('new: a draft config from the manifest, with icons, the given IDs and room for the reviewer', async () => {
  const s = await site(GOOD);
  try {
    const r = await newAppFiles(`${s.base}/start`, { id: 'com.example.reader', fingerprint: FP1, delayMs: 0, allowHttpForTests: true });
    const cfg = JSON.parse(r.files['app.config.json']);
    assert.equal(cfg.name, 'Sample Reader');
    assert.equal(cfg.shortName, 'Reader');
    assert.equal(cfg.startUrl, `${s.base}/start?from=pwa`);
    assert.deepEqual(cfg.hosts, ['127.0.0.1']);
    assert.equal(cfg.themeColor, '#aabbcc', 'short colours are written in full');
    assert.equal(cfg.android.packageId, 'com.example.reader');
    assert.deepEqual(cfg.android.signingFingerprints, [FP1]);
    assert.equal(cfg.ios.bundleId, 'com.example.reader');
    assert.match(cfg.$comment, /DRAFT/);
    assert.match(cfg.$comment, /linkExclude/);
    assert.ok(r.files['icons/icon-512.png'] && r.files['icons/icon-maskable-512.png']);
    assert.equal(cfg.maskableIcon, 'icons/icon-maskable-512.png');
    assert.ok(s.seen.every((m) => m === 'GET'));
  } finally { s.close(); }
});

test('new: without a maskable icon the config has none, and the report says so', async () => {
  const s = await site({ ...GOOD, icons: [GOOD.icons[0]] });
  try {
    const r = await newAppFiles(`${s.base}/start`, { id: 'com.example.reader', delayMs: 0, allowHttpForTests: true });
    const cfg = JSON.parse(r.files['app.config.json']);
    assert.equal(cfg.maskableIcon, undefined);
    assert.equal(r.files['icons/icon-maskable-512.png'], undefined);
    assert.ok(r.notes.some((n) => /maskable/.test(n)));
  } finally { s.close(); }
});

test('new: problems the reviewer must fix are listed (too-long short name), not hidden', async () => {
  const s = await site({ ...GOOD, short_name: 'A very long short name' });
  try {
    const r = await newAppFiles(`${s.base}/start`, { id: 'com.example.reader', delayMs: 0, allowHttpForTests: true });
    assert.ok(r.problems.some((p) => /shortName/.test(p)));
  } finally { s.close(); }
});

test('new: an ID is required and must be a valid package; plain http is refused outside tests', async () => {
  await assert.rejects(newAppFiles('https://app.example.test/', { delayMs: 0 }), /--id/);
  await assert.rejects(newAppFiles('https://app.example.test/', { id: 'Not An Id', delayMs: 0 }), /--id/);
  await assert.rejects(newAppFiles('http://app.example.test/', { id: 'com.example.reader', delayMs: 0 }), /https/);
});

test('cli: new writes the draft folder and loads as a config once fixed; a non-empty folder is refused', async () => {
  const s = await site(GOOD);
  const dir = mkdtempSync(join(tmpdir(), 'sw-new-'));
  try {
    const out = join(dir, 'app');
    const lines = [];
    const code = await main(['new', `${s.base}/start`, '--id', 'com.example.reader', '--out', out, '--delay', '0', '--allow-http-for-tests'], (x) => lines.push(x), (x) => lines.push(x));
    // The plain-http test site breaks the https rule: the draft is written, the problem listed, exit 1.
    assert.equal(code, 1, lines.join('\n'));
    assert.match(lines.join('\n'), /config\.startUrl: must use https/);
    assert.match(lines.join('\n'), /review/i);
    const file = join(out, 'app.config.json');
    assert.ok(existsSync(file));
    // As if the site were on its real https host (the test site has a port and plain http).
    writeFileSync(file, readFileSync(file, 'utf8').replace(/http:\/\/127\.0\.0\.1:\d+/g, 'https://app.example.test').replace(/127\.0\.0\.1/g, 'app.example.test'));
    assert.equal(loadConfig(file).config.android.packageId, 'com.example.reader');
    const again = await main(['new', `${s.base}/start`, '--id', 'com.example.reader', '--out', out, '--delay', '0', '--allow-http-for-tests'], () => {}, (x) => lines.push(x));
    assert.equal(again, 2);
    assert.ok(JSON.parse(readFileSync(join(out, 'app.config.json'), 'utf8')).name);
  } finally { s.close(); rmSync(dir, { recursive: true, force: true }); }
});
