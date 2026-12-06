// store-check: a read-only look at a live site before it goes into the stores. GET requests only, no sign-in,
// one request at a time with a pause between them. Each item says PASS, WARN, FAIL, SKIP or OWNER and the store
// rule it maps to. OWNER items are things only the app's owner can confirm; they never fail the check.

import { pngSize, pngCornerColour, pngReach } from './png.mjs';
import { TEMPLATE_VERSION } from './versions.mjs';

const USER_AGENT = `store-wrap-store-check/${TEMPLATE_VERSION}`;
const MAX_BYTES = 5 * 1024 * 1024;
const SAFE_ZONE = 0.4; // a maskable icon keeps its drawing within 40% of the width from the centre

const RULES = {
  https: 'Play: Trusted Web Activity needs https; Apple: App Transport Security',
  manifest: 'Play: a Trusted Web Activity is built from the web app manifest',
  icon: 'Play: store icon 512x512; Apple: app icon from a square source',
  maskable: 'Android adaptive icons crop to the middle; maskable icon safe zone (40% radius)',
  assetlinks: 'Android App Links: Digital Asset Links file (verified links, full screen without the URL bar)',
  aasa: 'Apple: universal links need apple-app-site-association',
  privacy: 'Play User Data policy; Apple 5.1.1(i): a privacy policy link',
  deletion: 'Play account-deletion requirement; Apple 5.1.1(v): account deletion',
  ugc: 'Apple 1.2 / Play User Generated Content: report, block, rules, act within 24 hours',
  reviewer: 'Apple 2.1 / Play App access: a working reviewer account and notes',
  digital: 'Apple 3.1.1 / Play Payments: digital goods bought in the app use store billing, or are not sold in the app',
};

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// One GET with a timeout and a size cap. redirect: 'manual' for files that must not redirect.
export async function get(url, { fetchImpl, timeoutMs, redirect = "follow" }) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: 'GET', redirect, signal: ctl.signal, headers: { 'user-agent': USER_AGENT } });
    const chunks = []; let size = 0;
    if (res.body && res.status < 300) {
      for await (const c of res.body) {
        size += c.length;
        if (size > MAX_BYTES) { ctl.abort(); throw new Error(`more than ${MAX_BYTES} bytes`); }
        chunks.push(Buffer.from(c));
      }
    }
    return { status: res.status, type: (res.headers.get('content-type') || '').toLowerCase(), url: res.url || url,
      location: res.headers.get('location'), body: Buffer.concat(chunks) };
  } finally {
    clearTimeout(t);
  }
}

export function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[2] ?? m[3] ?? m[4]) : null;
}

function links(html) {
  return [...html.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/gi)].map((m) => ({
    href: attr(m[0], 'href'), text: m[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
  })).filter((l) => l.href);
}

const PRIVACY_WORDS = /privacy|privacidad|confidential|datenschutz|поверителност|poveritelnost|конфиденциал/i;
const DELETION_WORDS = /delet|erase|remove.{0,12}account|изтрий|изтриване|iztriv|data-deletion|account-deletion/i;

export async function storeCheck(startUrl, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const delayMs = opts.delayMs ?? 300;
  const timeoutMs = opts.timeoutMs ?? 15000;
  const cfg = opts.config || null;
  const items = [];
  const add = (id, status, detail) => items.push({ id, status, rule: RULES[id], detail });
  let first = true;
  const fetchOne = async (url, o = {}) => {
    if (!first) await sleep(delayMs);
    first = false;
    return get(url, { fetchImpl, timeoutMs, ...o });
  };

  let start;
  try { start = new URL(startUrl); } catch { throw new Error(`not a URL: ${startUrl}`); }
  add('https', start.protocol === 'https:' ? 'PASS' : 'FAIL', start.protocol === 'https:' ? 'https' : `uses ${start.protocol}`);

  const page = await fetchOne(start.href);
  if (page.status !== 200) throw new Error(`the start page answered ${page.status}`);
  const html = page.body.toString('utf8');
  const base = page.url;

  // Manifest
  const manifestTag = (html.match(/<link\b[^>]*\brel\s*=\s*["']?manifest["']?[^>]*>/i) || [])[0];
  let manifest = null; let manifestUrl = null;
  if (!manifestTag || !attr(manifestTag, 'href')) add('manifest', 'FAIL', 'no <link rel="manifest"> on the start page');
  else {
    manifestUrl = new URL(attr(manifestTag, 'href'), base).href;
    const m = await fetchOne(manifestUrl);
    try { manifest = JSON.parse(m.body.toString('utf8')); } catch { manifest = null; }
    if (m.status !== 200 || !manifest) add('manifest', 'FAIL', `${manifestUrl} answered ${m.status} or is not JSON`);
    else {
      const missing = ['name', 'short_name', 'start_url', 'theme_color', 'background_color'].filter((k) => !manifest[k]);
      const display = ['standalone', 'fullscreen', 'minimal-ui'].includes(manifest.display);
      if (!display) missing.push('display (standalone)');
      add('manifest', missing.length ? 'FAIL' : 'PASS', missing.length ? `missing: ${missing.join(', ')}` : `${manifest.name} (${manifest.short_name})`);
    }
  }

  // Icons
  const icons = (manifest && Array.isArray(manifest.icons)) ? manifest.icons : [];
  const pick = (purpose) => icons.find((i) => String(i.sizes || '').split(/\s+/).includes('512x512')
    && String(i.purpose || 'any').split(/\s+/).includes(purpose));
  const anyIcon = pick('any');
  if (!anyIcon) add('icon', 'FAIL', 'no 512x512 icon with purpose "any" in the manifest');
  else {
    const r = await fetchOne(new URL(anyIcon.src, manifestUrl).href);
    let ok = false; try { const s = pngSize(r.body); ok = s.width === 512 && s.height === 512; } catch { ok = false; }
    add('icon', r.status === 200 && ok ? 'PASS' : 'FAIL', r.status === 200 && ok ? anyIcon.src : `${anyIcon.src}: not a 512x512 PNG (${r.status})`);
  }
  const maskIcon = pick('maskable');
  if (!maskIcon) add('maskable', 'FAIL', 'no 512x512 icon with purpose "maskable" in the manifest');
  else {
    const r = await fetchOne(new URL(maskIcon.src, manifestUrl).href);
    let size = null; try { size = pngSize(r.body); } catch { size = null; }
    if (r.status !== 200 || !size || size.width !== 512 || size.height !== 512) add('maskable', 'FAIL', `${maskIcon.src}: not a 512x512 PNG (${r.status})`);
    else {
      const corner = pngCornerColour(r.body);
      let reach = null; try { reach = pngReach(r.body); } catch { reach = null; }
      if (!corner) add('maskable', 'WARN', 'corner is see-through or the PNG kind is not 8-bit RGB/RGBA: the Android margin uses backgroundColor');
      else if (reach !== null && reach > SAFE_ZONE) add('maskable', 'WARN', `the drawing reaches ${(reach * 100).toFixed(0)}% from the centre (safe zone 40%): launchers may cut it`);
      else add('maskable', 'PASS', `corner ${corner}${reach !== null ? `, drawing within ${(reach * 100).toFixed(0)}%` : ''}`);
    }
  }

  // Digital Asset Links: no redirect, JSON, the app's package and fingerprint when a config is given.
  const al = await fetchOne(new URL('/.well-known/assetlinks.json', start.origin).href, { redirect: 'manual' });
  let alJson = null; try { alJson = JSON.parse(al.body.toString('utf8')); } catch { alJson = null; }
  if (al.status !== 200) add('assetlinks', 'FAIL', `answered ${al.status}${al.location ? ` (redirect to ${al.location})` : ''}`);
  else if (!al.type.startsWith('application/json')) add('assetlinks', 'FAIL', `content-type ${al.type || 'missing'}, needs application/json`);
  else if (!Array.isArray(alJson)) add('assetlinks', 'FAIL', 'not a JSON list');
  else if (cfg && cfg.android) {
    const t = alJson.map((s) => s && s.target).find((x) => x && x.package_name === cfg.android.packageId);
    const want = cfg.android.signingFingerprints || [];
    if (!t) add('assetlinks', 'FAIL', `no entry for ${cfg.android.packageId}`);
    else if (!want.every((f) => (t.sha256_cert_fingerprints || []).includes(f))) add('assetlinks', 'FAIL', 'a signing fingerprint from the config is missing');
    else add('assetlinks', 'PASS', `${cfg.android.packageId}, ${want.length} fingerprint(s)`);
  } else add('assetlinks', 'PASS', `${alJson.length} entr${alJson.length === 1 ? 'y' : 'ies'} (no config given to match)`);

  // apple-app-site-association: only once a Team ID exists.
  if (!(cfg && cfg.ios && cfg.ios.teamId)) add('aasa', 'SKIP', 'no ios.teamId in the config yet');
  else {
    const a = await fetchOne(new URL('/.well-known/apple-app-site-association', start.origin).href, { redirect: 'manual' });
    let j = null; try { j = JSON.parse(a.body.toString('utf8')); } catch { j = null; }
    const id = `${cfg.ios.teamId}.${cfg.ios.bundleId}`;
    const found = j && j.applinks && Array.isArray(j.applinks.details)
      && j.applinks.details.some((d) => d.appID === id || (Array.isArray(d.appIDs) && d.appIDs.includes(id)));
    add('aasa', a.status === 200 && found ? 'PASS' : 'FAIL', a.status === 200 ? (found ? id : `no entry for ${id}`) : `answered ${a.status}`);
  }

  // Privacy and account deletion: given URLs, else a link on the start page.
  const pageLinks = links(html);
  for (const [id, given, words] of [['privacy', opts.privacyUrl, PRIVACY_WORDS], ['deletion', opts.deletionUrl, DELETION_WORDS]]) {
    const l = given ? null : pageLinks.find((x) => words.test(x.href) || words.test(x.text));
    const url = given || (l && new URL(l.href, base).href);
    if (!url) { add(id, 'FAIL', `no ${id} link found on the start page (or pass --${id} <url>)`); continue; }
    const r = await fetchOne(url);
    add(id, r.status === 200 ? 'PASS' : 'FAIL', `${url} answered ${r.status}`);
  }

  // Only the owner can confirm these.
  add('ugc', 'OWNER', 'if people can post or message: report, block, rules acceptance and a 24-hour moderator alert');
  add('reviewer', 'OWNER', 'a test account and notes for the store reviewer (no real customer data)');
  add('digital', 'OWNER', 'no in-app purchase prompts or shop links for digital goods in the store build');

  return { items, failed: items.some((i) => i.status === 'FAIL') };
}

export function formatReport({ items }) {
  return items.map((i) => `${i.status.padEnd(5)} ${i.id.padEnd(10)} ${i.detail}\n      rule: ${i.rule}`).join('\n');
}
