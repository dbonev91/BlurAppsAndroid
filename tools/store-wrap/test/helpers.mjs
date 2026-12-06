// Test helpers: a made-up app config and real PNG files built in a temp folder.
// Every name, host and ID here is invented; none belongs to a real app.

import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

export function makePng(width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const row = Buffer.alloc(1 + width * 3, 0x40); row[0] = 0;
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

export const FP1 = Array.from({ length: 32 }, (_, i) => (i * 7 % 256).toString(16).padStart(2, '0').toUpperCase()).join(':');
export const FP2 = Array.from({ length: 32 }, (_, i) => ((i * 13 + 5) % 256).toString(16).padStart(2, '0').toUpperCase()).join(':');

export function sampleConfig(over = {}) {
  return {
    schema: 1,
    name: 'Sample Reader',
    shortName: 'Reader',
    startUrl: 'https://shop.example.test/?from=app#top',
    hosts: ['shop.example.test', 'login.example.test'],
    themeColor: '#101317',
    backgroundColor: '#202428',
    icon: 'icon-512.png',
    maskableIcon: 'icon-maskable.png',
    android: {
      packageId: 'test.example.reader',
      versionCode: 3,
      versionName: '1.2.0',
      signingFingerprints: [FP1, FP2],
    },
    ios: {
      bundleId: 'test.example.reader',
      teamId: 'ABCDE12345',
      version: '1.2.0',
      build: 7,
      linkExclude: ['/manage/*'],
    },
    ...over,
  };
}

// Writes the config and its icons to a fresh temp folder; returns paths and a cleanup.
export function configDir(cfg = sampleConfig(), { iconSize = 512 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'store-wrap-test-'));
  writeFileSync(join(dir, 'icon-512.png'), makePng(iconSize, iconSize));
  writeFileSync(join(dir, 'icon-maskable.png'), makePng(512, 512));
  const file = join(dir, 'app.config.json');
  writeFileSync(file, JSON.stringify(cfg, null, 2));
  return { dir, file, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
