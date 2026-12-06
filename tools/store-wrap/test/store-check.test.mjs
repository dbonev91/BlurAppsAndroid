import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { deflateSync } from 'node:zlib';
import { storeCheck, formatReport } from '../lib/store-check.mjs';
import { pngPixels, pngReach } from '../lib/png.mjs';
import { main } from '../bin/store-wrap.mjs';
import { FP1 } from './helpers.mjs';

// A small RGB PNG: background colour everywhere, a square "drawing" of the given half-size in the middle.
function crc(b) {
  let c; const t = [];
  for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const l = Buffer.alloc(4); l.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([l, td, c]);
}
function icon(size, half, filter = 0) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = [];
  let prev = Buffer.alloc(size * 3);
  for (let y = 0; y < size; y++) {
    const line = Buffer.alloc(size * 3);
    for (let x = 0; x < size; x++) {
      const inside = Math.abs(x - size / 2) < half && Math.abs(y - size / 2) < half;
      line.set(inside ? [255, 255, 255] : [0, 198, 207], x * 3);
    }
    // filter 2 (Up) stores the difference to the row above, to exercise unfiltering
    const stored = filter === 2 ? Buffer.from(line.map((v, i) => (v - prev[i]) & 0xff)) : line;
    rows.push(Buffer.from([filter]), stored);
    prev = line;
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

const PKG = 'com.example.reader';
function site(over = {}) {
  const files = {
    '/': ['text/html', `<html><head><link rel="manifest" href="/app.webmanifest"></head><body>
      <a href="/privacy">Privacy</a> <a href="/account/delete">Delete my account</a></body></html>`],
    '/app.webmanifest': ['application/manifest+json', JSON.stringify({ name: 'Sample Reader', short_name: 'Reader', start_url: '/',
      display: 'standalone', theme_color: '#101317', background_color: '#101317',
      icons: [{ src: '/icon-512.png', sizes: '512x512', purpose: 'any' }, { src: '/icon-maskable-512.png', sizes: '512x512', purpose: 'maskable' }] })],
    '/icon-512.png': ['image/png', icon(512, 150)],
    '/icon-maskable-512.png': ['image/png', icon(512, 120)],
    '/.well-known/assetlinks.json': ['application/json', JSON.stringify([{ relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: PKG, sha256_cert_fingerprints: [FP1] } }])],
    '/privacy': ['text/html', 'privacy'],
    '/account/delete': ['text/html', 'delete'],
    ...over,
  };
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    const f = files[req.url];
    if (f === 'REDIRECT') { res.writeHead(301, { location: '/elsewhere' }); return res.end(); }
    if (!f) { res.writeHead(404); return res.end('no'); }
    res.writeHead(200, { 'content-type': f[0] }); res.end(f[1]);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${server.address().port}/`, seen, close: () => server.close() })));
}
const CFG = { android: { packageId: PKG, signingFingerprints: [FP1] }, ios: { bundleId: PKG } };
const byId = (r) => Object.fromEntries(r.items.map((i) => [i.id, i]));

test('png: rows stored with the Up filter read back the same as unfiltered rows', () => {
  assert.deepEqual(pngPixels(icon(16, 4, 2)).rgba, pngPixels(icon(16, 4, 0)).rgba);
  assert.ok(Math.abs(pngReach(icon(100, 10)) - 0.13) < 0.02);
});

test('store-check: a good site passes every checked item; owner items are listed, never failed', async () => {
  const s = await site();
  try {
    const r = await storeCheck(s.url, { config: CFG, delayMs: 0 });
    const i = byId(r);
    for (const id of ['manifest', 'icon', 'maskable', 'assetlinks', 'privacy', 'deletion']) assert.equal(i[id].status, 'PASS', `${id}: ${i[id].detail}`);
    assert.equal(i.https.status, 'FAIL', 'a plain-http test site is not https');
    assert.equal(i.aasa.status, 'SKIP');
    for (const id of ['ugc', 'reviewer', 'digital']) assert.equal(i[id].status, 'OWNER');
    for (const it of r.items) assert.ok(it.rule && it.rule.length > 10, `${it.id} names its store rule`);
    assert.match(formatReport(r), /PASS  manifest/);
    assert.match(formatReport(r), /rule: Android App Links/);
  } finally { s.close(); }
});

test('store-check: only GET requests are sent', async () => {
  const s = await site();
  try {
    await storeCheck(s.url, { config: CFG, delayMs: 0 });
    assert.ok(s.seen.length >= 7 && s.seen.length <= 12, `request count ${s.seen.length}`);
    assert.ok(s.seen.every((x) => x.startsWith('GET ')), s.seen.join(', '));
  } finally { s.close(); }
});

test('store-check: missing maskable, a redirecting link file and a wrong package fail; a big glyph warns', async () => {
  const s1 = await site({ '/.well-known/assetlinks.json': 'REDIRECT', '/icon-maskable-512.png': ['image/png', icon(512, 200)] });
  try {
    const i = byId(await storeCheck(s1.url, { config: CFG, delayMs: 0 }));
    assert.equal(i.assetlinks.status, 'FAIL'); assert.match(i.assetlinks.detail, /301/);
    assert.equal(i.maskable.status, 'WARN'); assert.match(i.maskable.detail, /safe zone 40%/);
  } finally { s1.close(); }
  const s2 = await site();
  try {
    const i = byId(await storeCheck(s2.url, { config: { android: { packageId: 'com.example.other', signingFingerprints: [FP1] } }, delayMs: 0 }));
    assert.equal(i.assetlinks.status, 'FAIL'); assert.match(i.assetlinks.detail, /no entry for com\.example\.other/);
  } finally { s2.close(); }
  const s3 = await site({ '/app.webmanifest': ['application/json', JSON.stringify({ name: 'X', icons: [] })] });
  try {
    const i = byId(await storeCheck(s3.url, { delayMs: 0 }));
    assert.equal(i.manifest.status, 'FAIL'); assert.equal(i.icon.status, 'FAIL'); assert.equal(i.maskable.status, 'FAIL');
  } finally { s3.close(); }
});

test('store-check: privacy and deletion pages can be given; a missing one fails', async () => {
  const s = await site({ '/': ['text/html', '<html><head><link rel="manifest" href="/app.webmanifest"></head><body>no links</body></html>'] });
  try {
    let i = byId(await storeCheck(s.url, { delayMs: 0 }));
    assert.equal(i.privacy.status, 'FAIL'); assert.equal(i.deletion.status, 'FAIL');
    i = byId(await storeCheck(s.url, { delayMs: 0, privacyUrl: `${s.url}privacy`, deletionUrl: `${s.url}account/delete` }));
    assert.equal(i.privacy.status, 'PASS'); assert.equal(i.deletion.status, 'PASS');
  } finally { s.close(); }
});

test('store-check: a pause between requests keeps the rate modest', async () => {
  const s = await site();
  try {
    const t0 = Date.now();
    await storeCheck(s.url, { delayMs: 40 });
    assert.ok(Date.now() - t0 >= 40 * 6, 'at least six pauses');
  } finally { s.close(); }
});

test('cli: store-check prints the report and exits 1 when an item fails', async () => {
  const s = await site();
  try {
    const out = [];
    const code = await main(['store-check', s.url, '--delay', '0'], (x) => out.push(x), (x) => out.push(x));
    assert.equal(code, 1, 'the http test site fails the https item');
    assert.match(out.join('\n'), /FAIL  https/);
  } finally { s.close(); }
});
