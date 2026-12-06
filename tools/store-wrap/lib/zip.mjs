// Minimal ZIP reader (stored and deflated entries, ZIP64), enough to look inside MSIX packages.
// MSIX and .msixbundle files are ZIP archives, and MakeAppx writes ZIP64 records.

import { inflateRawSync } from 'node:zlib';

const EOCD = 0x06054b50;
const EOCD64 = 0x06064b50;
const EOCD64_LOCATOR = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
export const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;

function findEocd(buf) {
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === EOCD) return i;
  }
  throw new Error('not a ZIP archive (no end record)');
}

function zip64Extra(extra, need) {
  // need: which of [size, compressed, offset] were 0xffffffff, in that order.
  for (let p = 0; p + 4 <= extra.length;) {
    const id = extra.readUInt16LE(p); const len = extra.readUInt16LE(p + 2);
    if (id === 1) {
      const out = {}; let q = p + 4;
      for (const key of need) { out[key] = Number(extra.readBigUInt64LE(q)); q += 8; }
      return out;
    }
    p += 4 + len;
  }
  throw new Error('ZIP64 entry without its size record');
}

export function readZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('not a ZIP archive (too short)');
  const e = findEocd(buf);
  let count = buf.readUInt16LE(e + 10);
  let cdSize = buf.readUInt32LE(e + 12);
  let cdOffset = buf.readUInt32LE(e + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const loc = e - 20;
    if (loc < 0 || buf.readUInt32LE(loc) !== EOCD64_LOCATOR) throw new Error('not a ZIP archive (bad ZIP64 locator)');
    const e64 = Number(buf.readBigUInt64LE(loc + 8));
    if (buf.readUInt32LE(e64) !== EOCD64) throw new Error('not a ZIP archive (bad ZIP64 end record)');
    count = Number(buf.readBigUInt64LE(e64 + 32));
    cdSize = Number(buf.readBigUInt64LE(e64 + 40));
    cdOffset = Number(buf.readBigUInt64LE(e64 + 48));
  }
  const entries = new Map();
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== CENTRAL) throw new Error('not a ZIP archive (bad central record)');
    const method = buf.readUInt16LE(p + 10);
    let compressed = buf.readUInt32LE(p + 20);
    let size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    let offset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const need = [];
    if (size === 0xffffffff) need.push('size');
    if (compressed === 0xffffffff) need.push('compressed');
    if (offset === 0xffffffff) need.push('offset');
    if (need.length) {
      const x = zip64Extra(buf.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen), need);
      size = x.size ?? size; compressed = x.compressed ?? compressed; offset = x.offset ?? offset;
    }
    entries.set(name, { method, compressed, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return {
    names: () => [...entries.keys()],
    // Reads one entry into memory (never to disk). The declared size must be within maxBytes,
    // and inflating stops at the declared size, so a broken or hostile archive can't balloon.
    read(name, { maxBytes = DEFAULT_MAX_BYTES } = {}) {
      const en = entries.get(name);
      if (!en) throw new Error(`not in archive: ${name}`);
      if (en.size > maxBytes) throw new Error(`entry too large: ${name} (${en.size} bytes, limit ${maxBytes})`);
      if (buf.readUInt32LE(en.offset) !== LOCAL) throw new Error(`bad local record: ${name}`);
      const start = en.offset + 30 + buf.readUInt16LE(en.offset + 26) + buf.readUInt16LE(en.offset + 28);
      const body = buf.subarray(start, start + en.compressed);
      let out;
      if (en.method === 0) out = Buffer.from(body);
      else if (en.method === 8) {
        try {
          out = inflateRawSync(body, { maxOutputLength: Math.max(en.size, 1) });
        } catch (e) {
          if (e.code === 'ERR_BUFFER_TOO_LARGE' || e instanceof RangeError) throw new Error(`entry larger than declared: ${name}`);
          throw e;
        }
      } else throw new Error(`unsupported compression ${en.method}: ${name}`);
      if (out.length !== en.size) throw new Error(`entry size differs from its header: ${name}`);
      return out;
    },
  };
}
