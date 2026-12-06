// store-wrap new: a draft app.config.json from a live site's web app manifest and icons. GET only, a pause between
// requests. The draft is for a person to review: link exclusions, extra hosts, push and permission texts are left
// empty on purpose, and any rule the draft breaks is listed rather than guessed around.

import { get, attr } from './store-check.mjs';
import { validateConfig } from './config.mjs';
import { pngSize } from './png.mjs';
import { TEMPLATE_VERSION } from './versions.mjs';
import { MARKER_PARAM } from './marker.mjs';

const ID = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function fullColour(c) {
  if (typeof c !== 'string') return c;
  const m = c.trim().match(/^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/);
  return m ? `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`.toLowerCase() : c.trim();
}

export async function newAppFiles(url, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const delayMs = opts.delayMs ?? 300;
  const timeoutMs = opts.timeoutMs ?? 15000;
  if (!opts.id || !ID.test(opts.id)) throw new Error('--id is required: a package/bundle ID like com.example.app (lower case)');
  if (opts.fingerprint && !FINGERPRINT.test(opts.fingerprint)) throw new Error('--fingerprint must be a SHA-256 certificate fingerprint (AA:BB:… upper case)');
  let page0;
  try { page0 = new URL(url); } catch { throw new Error(`not a URL: ${url}`); }
  if (page0.protocol !== 'https:' && !opts.allowHttpForTests) throw new Error('the site must use https');

  let first = true;
  const fetchOne = async (u) => { if (!first) await sleep(delayMs); first = false; return get(u, { fetchImpl, timeoutMs }); };
  const notes = [];

  const page = await fetchOne(page0.href);
  if (page.status !== 200) throw new Error(`the page answered ${page.status}`);
  const tag = (page.body.toString('utf8').match(/<link\b[^>]*\brel\s*=\s*["']?manifest["']?[^>]*>/i) || [])[0];
  if (!tag || !attr(tag, 'href')) throw new Error('no <link rel="manifest"> on the page');
  const manifestUrl = new URL(attr(tag, 'href'), page.url).href;
  const m = await fetchOne(manifestUrl);
  let manifest;
  try { manifest = JSON.parse(m.body.toString('utf8')); } catch { throw new Error(`${manifestUrl} is not JSON (${m.status})`); }

  const start = new URL(manifest.start_url || '/', manifestUrl);
  start.searchParams.delete(MARKER_PARAM);
  start.hash = '';
  if (start.host !== new URL(page.url).host) notes.push(`start_url is on ${start.host}, not the page's host: check hosts`);

  const files = {};
  const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
  const pick = (purpose) => icons.find((i) => String(i.sizes || '').split(/\s+/).includes('512x512')
    && String(i.purpose || 'any').split(/\s+/).includes(purpose));
  for (const [purpose, name] of [['any', 'icons/icon-512.png'], ['maskable', 'icons/icon-maskable-512.png']]) {
    const icon = pick(purpose);
    if (!icon) { notes.push(`no 512x512 "${purpose}" icon in the manifest${purpose === 'maskable' ? ': Android uses the plain icon' : ''}`); continue; }
    const r = await fetchOne(new URL(icon.src, manifestUrl).href);
    let ok = false; try { const s = pngSize(r.body); ok = r.status === 200 && s.width === 512 && s.height === 512; } catch { ok = false; }
    if (ok) files[name] = r.body;
    else notes.push(`${icon.src} is not a 512x512 PNG (${r.status})`);
  }

  const date = new Date().toISOString().slice(0, 10);
  const cfg = {
    $comment: `DRAFT from ${start.origin} by store-wrap new ${TEMPLATE_VERSION}, ${date}. Review before the first build: `
      + 'android/ios linkExclude (sign-in, admin, embeds), ios.openOutside, ios.extraHosts (sign-in hosts), push, usage texts.',
    schema: 1,
    name: manifest.name,
    shortName: manifest.short_name || manifest.name,
    startUrl: start.href,
    hosts: [start.hostname],
    themeColor: fullColour(manifest.theme_color),
    backgroundColor: fullColour(manifest.background_color),
    ...(files['icons/icon-512.png'] ? { icon: 'icons/icon-512.png' } : {}),
    ...(files['icons/icon-maskable-512.png'] ? { maskableIcon: 'icons/icon-maskable-512.png' } : {}),
    android: { packageId: opts.id, versionCode: 1, versionName: '1.0.0',
      ...(opts.fingerprint ? { signingFingerprints: [opts.fingerprint] } : {}), notifications: false },
    ios: { bundleId: opts.id, version: '1.0.0', build: 1, plugins: ['share'] },
  };
  files['app.config.json'] = `${JSON.stringify(cfg, null, 2)}\n`;
  const problems = validateConfig(cfg);
  return { files, notes, problems };
}
