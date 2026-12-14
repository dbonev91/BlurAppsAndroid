// Reads PNG headers and 8-bit RGB/RGBA pixels. No image library needed.
import { inflateSync, deflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Icons are small; a bigger inflated image is refused rather than read into memory.
const MAX_INFLATED = 64 * 1024 * 1024;

export function pngSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) throw new Error('not a PNG file (too short)');
  if (!buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG file (bad signature)');
  if (buf.toString('latin1', 12, 16) !== 'IHDR') throw new Error('not a PNG file (no IHDR)');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function inflated(buf) {
  const idat = [];
  for (let p = 8; p + 8 <= buf.length;) {
    const len = buf.readUInt32BE(p), kind = buf.toString('latin1', p + 4, p + 8);
    if (kind === 'IDAT') idat.push(buf.subarray(p + 8, p + 8 + len));
    if (kind === 'IEND') break;
    p += 12 + len;
  }
  return inflateSync(Buffer.concat(idat), { maxOutputLength: MAX_INFLATED });
}

function readable(buf) {
  const { width, height } = pngSize(buf);
  const depth = buf[24], type = buf[25], interlace = buf[28];
  if (depth !== 8 || (type !== 2 && type !== 6) || interlace !== 0) return null;
  return { width, height, channels: type === 6 ? 4 : 3 };
}

// The top-left pixel of an 8-bit RGB or RGBA PNG as #RRGGBB, or null (other kinds, see-through, unreadable).
// The first pixel of the first row is stored as is under every PNG filter, so no unfiltering is needed.
export function pngCornerColour(buf) {
  try {
    const info = readable(buf);
    if (!info) return null;
    const px = inflated(buf).subarray(1, 1 + info.channels);
    if (info.channels === 4 && px[3] !== 255) return null;
    return '#' + [px[0], px[1], px[2]].map((v) => v.toString(16).padStart(2, '0').toUpperCase()).join('');
  } catch {
    return null;
  }
}

// All pixels of an 8-bit RGB/RGBA non-interlaced PNG as RGBA, or null for other kinds. Undoes the five row filters.
export function pngPixels(buf) {
  const info = readable(buf);
  if (!info) return null;
  const { width, height, channels } = info;
  const raw = inflated(buf);
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) throw new Error('PNG image data is too short');
  const out = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? line[i - channels] : 0, b = prev[i], c = i >= channels ? prev[i - channels] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`unknown PNG filter ${filter}`);
      line[i] = (line[i] + add) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4, s = x * channels;
      out[o] = line[s]; out[o + 1] = line[s + 1]; out[o + 2] = line[s + 2]; out[o + 3] = channels === 4 ? line[s + 3] : 255;
    }
    prev = line;
  }
  return { width, height, rgba: out };
}

// How far the drawing reaches from the centre, as a share of the width (0.5 = the edge of the inscribed circle).
// "Drawing" is any pixel that differs clearly from the top-left (background) pixel.
export function pngReach(buf) {
  const img = pngPixels(buf);
  if (!img) return null;
  const { width, height, rgba } = img;
  const bg = [rgba[0], rgba[1], rgba[2], rgba[3]];
  const cx = (width - 1) / 2, cy = (height - 1) / 2;
  let far = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const diff = Math.abs(rgba[o] - bg[0]) + Math.abs(rgba[o + 1] - bg[1]) + Math.abs(rgba[o + 2] - bg[2]) + Math.abs(rgba[o + 3] - bg[3]);
      if (diff > 48) far = Math.max(far, Math.hypot(x - cx, y - cy));
    }
  }
  return far / width;
}

// CRC-32 as PNG chunks use it (zlib.crc32 is missing before Node 22.2).
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

// An 8-bit RGBA PNG from raw pixels (filter 0 on every row). Deterministic: the same pixels give the same bytes.
export function pngEncode(width, height, rgba) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) rgba.copy(raw, y * (1 + width * 4) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// The icon's mark as a white silhouette on transparent, size x size, cropped to the mark with a small margin.
// The mark is every opaque pixel when the corner is see-through; otherwise every opaque pixel that differs
// clearly from the background, the commonest colour on a ring 8% in from the edge (a full-bleed icon's
// background). Returns null when there is no clear mark: unreadable, or the mark covers under 0.5% or over 60%.
export function pngSilhouette(buf, size = 96) {
  let img;
  try { img = pngPixels(buf); } catch { return null; }
  if (!img || img.width !== img.height) return null;
  const { width: w, rgba } = img;
  const px = (x, y) => (y * w + x) * 4;
  const seeThrough = rgba[3] < 128;
  let bg = null;
  if (!seeThrough) {
    const inset = Math.floor(w * 0.08), seen = new Map();
    const count = (x, y) => {
      const o = px(x, y); if (rgba[o + 3] < 128) return;
      const k = ((rgba[o] >> 3) << 10) | ((rgba[o + 1] >> 3) << 5) | (rgba[o + 2] >> 3);
      const e = seen.get(k); if (e) e.n++; else seen.set(k, { n: 1, o });
    };
    for (let i = inset; i < w - inset; i++) { count(i, inset); count(i, w - 1 - inset); count(inset, i); count(w - 1 - inset, i); }
    let best = null; for (const e of seen.values()) if (!best || e.n > best.n) best = e;
    if (!best) return null;
    bg = [rgba[best.o], rgba[best.o + 1], rgba[best.o + 2]];
  }
  const mask = new Uint8Array(w * w);
  let marked = 0, x0 = w, y0 = w, x1 = -1, y1 = -1;
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      const o = px(x, y);
      if (rgba[o + 3] < 128) continue;
      if (bg && Math.abs(rgba[o] - bg[0]) + Math.abs(rgba[o + 1] - bg[1]) + Math.abs(rgba[o + 2] - bg[2]) <= 64) continue;
      mask[y * w + x] = 1; marked++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  const share = marked / (w * w);
  if (share < 0.005 || share > 0.6) return null;
  const side = Math.max(x1 - x0 + 1, y1 - y0 + 1) * 1.08;
  const left = (x0 + x1 + 1) / 2 - side / 2, top = (y0 + y1 + 1) / 2 - side / 2;
  const out = Buffer.alloc(size * size * 4);
  const N = 4; // samples per axis in each output pixel
  for (let oy = 0; oy < size; oy++) {
    for (let ox = 0; ox < size; ox++) {
      let hits = 0;
      for (let sy = 0; sy < N; sy++) {
        for (let sx = 0; sx < N; sx++) {
          const x = Math.floor(left + ((ox + (sx + 0.5) / N) * side) / size);
          const y = Math.floor(top + ((oy + (sy + 0.5) / N) * side) / size);
          if (x >= 0 && y >= 0 && x < w && y < w && mask[y * w + x]) hits++;
        }
      }
      if (hits) { const o = (oy * size + ox) * 4; out[o] = out[o + 1] = out[o + 2] = 255; out[o + 3] = Math.round((hits * 255) / (N * N)); }
    }
  }
  return pngEncode(size, size, out);
}
