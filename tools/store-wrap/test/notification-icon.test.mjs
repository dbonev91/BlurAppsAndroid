// The notification small icon is the app's own mark, drawn as a white silhouette (Android shows small icons
// that way). Falls back to the plain bell when the icon has no clear mark on a flat background.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { loadConfig } from '../lib/config.mjs';
import { androidProject } from '../lib/android.mjs';
import { pngPixels, pngSize } from '../lib/png.mjs';
import { sampleConfig } from './helpers.mjs';

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}
// An RGBA PNG drawn by fn(x, y) -> [r, g, b, a].
function draw(size, fn) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let x = 0; x < size; x++) row.set(fn(x, y), 1 + x * 4);
    rows.push(row);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
const BG = [0x2a, 0x6c, 0xd8, 255], WHITE = [255, 255, 255, 255], CLEAR = [0, 0, 0, 0];
// An "L": a tall bar on the left and a foot to the right, in the safe zone of a full-bleed icon.
const L = (s) => draw(s, (x, y) => {
  const u = x / s, v = y / s;
  return (u > 0.3 && u < 0.42 && v > 0.25 && v < 0.75) || (u > 0.3 && u < 0.7 && v > 0.63 && v < 0.75) ? WHITE : BG;
});
const FLAT = (s) => draw(s, () => BG);
const NOISE = (s) => draw(s, (x, y) => { const n = (x * 73856093 ^ y * 19349663) >>> 0; return [n & 255, (n >> 8) & 255, (n >> 16) & 255, 255]; });

function project({ icon, maskable, notifications = true, notificationIcon, extra = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'store-wrap-ni-'));
  try {
    writeFileSync(join(dir, 'icon-512.png'), icon ?? FLAT(512));
    const cfg = sampleConfig();
    if (maskable === null) delete cfg.maskableIcon; else writeFileSync(join(dir, 'icon-maskable.png'), maskable ?? FLAT(512));
    cfg.android = { ...cfg.android, notifications, ...extra };
    if (notificationIcon) { writeFileSync(join(dir, 'bell.png'), notificationIcon); cfg.android.notificationIcon = 'bell.png'; }
    writeFileSync(join(dir, 'app.config.json'), JSON.stringify(cfg));
    return androidProject(loadConfig(join(dir, 'app.config.json')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const PNG = 'app/src/main/res/drawable-nodpi/ic_notification.png';
const XML = 'app/src/main/res/drawable/ic_notification.xml';
const at = (img, x, y) => img.rgba.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4);

test('notification icon: the app\'s own mark from the maskable icon, white on transparent, 96x96', () => {
  const p = project({ maskable: L(512) });
  assert.equal(p[XML], undefined, 'no bell');
  assert.ok(Buffer.isBuffer(p[PNG]), 'a PNG');
  assert.deepEqual(pngSize(p[PNG]), { width: 96, height: 96 });
  const img = pngPixels(p[PNG]);
  let marked = 0;
  for (let i = 0; i < img.rgba.length; i += 4) {
    if (img.rgba[i + 3] > 0) { marked++; assert.deepEqual([...img.rgba.subarray(i, i + 3)], [255, 255, 255], 'only white'); }
  }
  assert.ok(marked > 96 * 96 * 0.1 && marked < 96 * 96 * 0.6, `the mark fills a fair part (${marked})`);
  assert.equal(at(img, 0, 0)[3], 0, 'corners are clear');
});

test('notification icon: the shape is kept and fills the canvas (cropped to the mark, square)', () => {
  const img = pngPixels(project({ maskable: L(512) })[PNG]);
  // The L's bar is on the left and its foot at the bottom: top-left is drawn, top-right is not.
  assert.ok(at(img, 30, 12)[3] > 200, 'bar, top left');
  assert.equal(at(img, 80, 12)[3], 0, 'nothing top right');
  assert.ok(at(img, 70, 84)[3] > 200, 'foot, bottom right');
  // Cropped: the mark reaches near the top and bottom edges (a small margin only).
  const rows = [...Array(96).keys()].filter((y) => [...Array(96).keys()].some((x) => at(img, x, y)[3] > 0));
  assert.ok(rows[0] <= 10 && rows.at(-1) >= 85, `top ${rows[0]}, bottom ${rows.at(-1)}`);
});

test('notification icon: no maskable icon, so the plain icon is used', () => {
  const p = project({ icon: L(512), maskable: null });
  assert.ok(Buffer.isBuffer(p[PNG]));
});

test('notification icon: the maskable icon is preferred over the plain icon', () => {
  const a = project({ icon: FLAT(512), maskable: L(512) });
  assert.ok(Buffer.isBuffer(a[PNG]), 'from the maskable icon');
});

test('notification icon: a flat icon (no mark) or a photo-like icon falls back to the bell', () => {
  for (const icon of [FLAT(512), NOISE(512)]) {
    const p = project({ icon, maskable: icon });
    assert.equal(p[PNG], undefined);
    assert.match(p[XML], /^<vector/);
  }
});

test('notification icon: android.notificationIcon names the silhouette itself (any colour on transparent)', () => {
  const mark = draw(128, (x, y) => (Math.hypot(x - 64, y - 64) < 40 ? [200, 30, 30, 255] : CLEAR));
  const p = project({ maskable: FLAT(512), notificationIcon: mark });
  const img = pngPixels(p[PNG]);
  assert.deepEqual([...at(img, 48, 48)], [255, 255, 255, 255], 'the centre is white');
  assert.equal(at(img, 0, 0)[3], 0);
});

test('notification icon: the same input gives the same bytes', () => {
  assert.ok(project({ maskable: L(512) })[PNG].equals(project({ maskable: L(512) })[PNG]));
});

test('notification icon: none without notifications; the manifest keeps @drawable/ic_notification', () => {
  const off = project({ maskable: L(512), notifications: false });
  assert.equal(off[PNG], undefined); assert.equal(off[XML], undefined);
  assert.match(project({ maskable: L(512) })['app/src/main/AndroidManifest.xml'], /SMALL_ICON" android:resource="@drawable\/ic_notification"/);
});

test('config: android.notificationIcon is a relative, square PNG of at least 96px, and needs notifications on', () => {
  const bad = (notificationIcon, extra = {}) => assert.throws(() => project({ notificationIcon, extra }), /notificationIcon/);
  bad(draw(64, () => CLEAR));
  bad(Buffer.from('not a png'));
  assert.throws(() => project({ notifications: false, notificationIcon: draw(128, () => WHITE) }), /notificationIcon.*notifications/);
  assert.throws(() => project({ extra: { notificationIcon: '../x.png' } }), /notificationIcon/);
  assert.throws(() => project({ extra: { notificationIcon: 'x.svg' } }), /notificationIcon/);
});

test('config: an icon that is a link pointing outside the config folder is refused', (t) => {
  const outside = mkdtempSync(join(tmpdir(), 'store-wrap-out-'));
  const dir = mkdtempSync(join(tmpdir(), 'store-wrap-ln-'));
  try {
    writeFileSync(join(outside, 'secret.png'), L(512));
    writeFileSync(join(dir, 'icon-512.png'), FLAT(512));
    writeFileSync(join(dir, 'icon-maskable.png'), FLAT(512));
    try { symlinkSync(join(outside, 'secret.png'), join(dir, 'mark.png'), 'file'); } catch { return t.skip('this machine cannot make file links'); }
    const cfg = sampleConfig(); cfg.android = { ...cfg.android, notifications: true, notificationIcon: 'mark.png' };
    writeFileSync(join(dir, 'app.config.json'), JSON.stringify(cfg));
    assert.throws(() => loadConfig(join(dir, 'app.config.json')), /notificationIcon: must stay inside the config's folder/);
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); }
});
