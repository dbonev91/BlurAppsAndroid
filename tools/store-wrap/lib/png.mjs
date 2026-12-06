// Reads PNG headers and 8-bit RGB/RGBA pixels. No image library needed.
import { inflateSync } from 'node:zlib';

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
