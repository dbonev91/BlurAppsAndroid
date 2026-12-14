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

// The manifest's share_target as android.shareTarget, or null with a note saying why it was left out. Android needs
// POST on the main host with a plain path; file extensions are dropped (Android matches MIME types only).
function shareTargetOf(st, manifestUrl, host, notes, allowHttp = false) {
  if (!st || typeof st !== 'object') return null;
  const skip = (why) => { notes.push(`share_target not taken: ${why}`); return null; };
  let action;
  try { action = new URL(st.action || '.', manifestUrl); } catch { return skip('its action is not a URL'); }
  if (action.protocol !== 'https:' && !allowHttp) return skip('its action is not https');
  if (action.host !== host) return skip(`its action is on ${action.host}, not the main host ${host}`);
  if (action.search) return skip('its action has a query; use a plain path');
  const method = String(st.method || 'GET').toUpperCase();
  if (method !== 'POST') return skip('it uses GET; the app needs POST (GET puts what was shared in the address and in server logs)');
  const p = st.params && typeof st.params === 'object' ? st.params : {};
  const params = {};
  for (const k of ['title', 'text', 'url']) if (typeof p[k] === 'string') params[k] = p[k];
  if (p.files !== undefined) {
    const dropped = [];
    params.files = (Array.isArray(p.files) ? p.files : [p.files]).map((f) => {
      const accept = (Array.isArray(f && f.accept) ? f.accept : [f && f.accept]).filter((a) => typeof a === 'string');
      dropped.push(...accept.filter((a) => !a.includes('/')));
      return { name: f && f.name, accept: accept.filter((a) => a.includes('/')) };
    });
    if (dropped.length) notes.push(`share_target: file extensions dropped (${dropped.join(', ')}); Android matches MIME types only`);
  }
  const out = { action: action.pathname, method: 'POST', ...(st.enctype ? { enctype: st.enctype } : {}), params };
  const problems = validateConfig({ schema: 1, android: { shareTarget: out } }).filter((e) => e.startsWith('config.android.shareTarget'));
  return problems.length ? skip(problems.join('; ')) : out;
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

  const shareTarget = shareTargetOf(manifest.share_target, manifestUrl, start.host, notes, opts.httpShareForTests ?? Boolean(opts.allowHttpForTests));
  // Off by default, but never silently: an app whose site sends push and keeps this off shows them through the browser.
  notes.push('android.notifications is off: turn it on if the site sends web push, or its notifications show as the browser\'s, not the app\'s');

  const date = new Date().toISOString().slice(0, 10);
  const cfg = {
    $comment: `DRAFT from ${start.origin} by store-wrap new ${TEMPLATE_VERSION}, ${date}. Review before the first build: `
      + 'android/ios linkExclude (sign-in, admin, embeds), ios.openOutside, ios.extraHosts (sign-in hosts), push (android.notifications: true if the site sends web push), usage texts.',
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
      ...(opts.fingerprint ? { signingFingerprints: [opts.fingerprint] } : {}), notifications: false,
      ...(shareTarget ? { shareTarget } : {}) },
    ios: { bundleId: opts.id, version: '1.0.0', build: 1, plugins: ['share'] },
  };
  files['app.config.json'] = `${JSON.stringify(cfg, null, 2)}\n`;
  const problems = validateConfig(cfg);
  return { files, notes, problems };
}
