// Loads and checks one app.config.json. Every value an app supplies comes from here;
// the template itself holds no app names, addresses, colours or IDs.

import { readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve, isAbsolute, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { MARKER_PARAM } from './marker.mjs';
import { pngSize, pngSilhouette } from './png.mjs';

export const SCHEMA = 1;

const TOP_KEYS = ['$comment', 'schema', 'name', 'shortName', 'startUrl', 'hosts', 'themeColor', 'backgroundColor',
  'icon', 'maskableIcon', 'offline', 'android', 'ios', 'windows'];
const ANDROID_KEYS = ['packageId', 'versionCode', 'versionName', 'signingFingerprints', 'linkExclude', 'notifications', 'notificationIcon', 'shareTarget'];
const IOS_KEYS = ['bundleId', 'teamId', 'appStoreId', 'version', 'build', 'linkExclude', 'openOutside', 'extraHosts', 'usage', 'plugins', 'push', 'files', 'privacyCover'];
const IOS_PLUGINS = ['share'];
// Device permissions a page may ask for; iOS ends the app if the purpose text is missing.
export const IOS_USAGE_KEYS = { camera: 'NSCameraUsageDescription', microphone: 'NSMicrophoneUsageDescription', location: 'NSLocationWhenInUseUsageDescription' };
// The text sits inside quotes in the setup script and inside XML: no quotes, $, backticks, backslashes, <, >, & or line breaks.
const USAGE_TEXT = /^[^"'$`\\<>&\r\n]+$/;
const WINDOWS_KEYS = ['storeId', 'packageName', 'publisher', 'publisherDisplayName', 'version', 'language'];
// A share target, in the web manifest's share_target shape; the action is a path on hosts[0].
const SHARE_KEYS = ['action', 'method', 'enctype', 'params'];
const SHARE_PARAMS = ['title', 'text', 'url', 'files'];
const FIELD = /^[A-Za-z0-9_.-]{1,64}$/;
const MIME = /^(\*\/\*|[a-z0-9][a-z0-9!#$&^_.+-]*\/(\*|[a-z0-9][a-z0-9!#$&^_.+-]*))$/;
const ENCTYPES = ['application/x-www-form-urlencoded', 'multipart/form-data'];
const OFFLINE_KEYS = ['lang', 'title', 'message', 'retry'];

// Secrets never go in the config: refuse keys and values that look like them.
const SECRET_KEY = /(pass(word)?|secret|token|api[-_]?key|private|keystore|credential|p12|p8)/i;
const SECRET_VALUE = /-----BEGIN [A-Z ]*(PRIVATE KEY|CERTIFICATE)-----/;

const COLOUR = /^#[0-9a-fA-F]{6}$/;
const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
const ANDROID_PACKAGE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const IOS_BUNDLE = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const TEAM_ID = /^[A-Z0-9]{10}$/;
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;
const VERSION_NAME = /^\d+(\.\d+){0,3}$/;
// One or more path segments, matched whole: no empty segment, no trailing slash.
const PATH_PREFIX = /^(\/[A-Za-z0-9._~-]+)+$/;
const LINK_PATH = /^\/[A-Za-z0-9._~\-/*?]*$/;
const JAVA_WORDS = new Set(('abstract assert boolean break byte case catch char class const continue default do double else ' +
  'enum extends final finally float for goto if implements import instanceof int interface long native new package ' +
  'private protected public return short static strictfp super switch synchronized this throw throws transient try void ' +
  'volatile while true false null').split(' '));

export const DEFAULT_OFFLINE = Object.freeze({
  lang: 'en',
  title: 'No connection',
  message: 'Check your internet connection and try again.',
  retry: 'Try again',
});

function walkSecrets(value, path, errors) {
  if (Array.isArray(value)) {
    value.forEach((v, i) => walkSecrets(v, `${path}[${i}]`, errors));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEY.test(k)) errors.push(`${path}.${k}: secrets never go in app.config.json (keys and passwords stay outside any repo)`);
      walkSecrets(v, `${path}.${k}`, errors);
    }
  } else if (typeof value === 'string' && SECRET_VALUE.test(value)) {
    errors.push(`${path}: looks like a key or certificate; secrets never go in app.config.json`);
  }
}

function unknownKeys(obj, allowed, path, errors) {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k) && !SECRET_KEY.test(k)) errors.push(`${path}.${k}: unknown setting`);
  }
}

function text(obj, key, path, errors, { max, required = true } = {}) {
  const v = obj[key];
  if (v === undefined) {
    if (required) errors.push(`${path}.${key}: required`);
    return;
  }
  if (typeof v !== 'string' || v.trim() === '') return void errors.push(`${path}.${key}: must be a non-empty text`);
  if (/[\u0000-\u001f\u007f]/.test(v)) errors.push(`${path}.${key}: must not contain control characters`);
  if (max && [...v].length > max) errors.push(`${path}.${key}: at most ${max} characters`);
}

function positiveInt(obj, key, path, errors, max) {
  const v = obj[key];
  if (!Number.isInteger(v) || v < 1 || v > max) errors.push(`${path}.${key}: must be a whole number from 1 to ${max}`);
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function checkShareTarget(st, errors) {
  const p = 'config.android.shareTarget';
  if (!isObject(st)) return void errors.push(`${p}: must be an object ({ action, method, enctype, params })`);
  unknownKeys(st, SHARE_KEYS, p, errors);
  if (typeof st.action !== 'string' || !PATH_PREFIX.test(st.action)) errors.push(`${p}.action: must be a path on the main host, like /share (no scheme, host or query)`);
  // POST only, and stated: GET would put shared text, titles and links in the query string, and so in access logs.
  const method = st.method;
  if (method !== 'POST') errors.push(`${p}.method: must be POST (GET would put what was shared in the address and in server logs)`);
  if (st.enctype !== undefined && !ENCTYPES.includes(st.enctype)) errors.push(`${p}.enctype: must be ${ENCTYPES.join(' or ')}`);
  if (!isObject(st.params)) return void errors.push(`${p}.params: must be an object (title, text, url, files)`);
  unknownKeys(st.params, SHARE_PARAMS, `${p}.params`, errors);
  if (!SHARE_PARAMS.some((k) => st.params[k] !== undefined)) errors.push(`${p}.params: needs at least one of title, text, url or files`);
  for (const k of ['title', 'text', 'url']) {
    const v = st.params[k];
    if (v !== undefined && (typeof v !== 'string' || !FIELD.test(v))) errors.push(`${p}.params.${k}: must be a form field name (letters, digits, _ . -)`);
  }
  const files = st.params.files;
  if (files === undefined) return;
  if (!Array.isArray(files) || files.length === 0) return void errors.push(`${p}.params.files: must be a non-empty list of { name, accept }`);
  if (method !== 'POST' || st.enctype !== 'multipart/form-data') errors.push(`${p}: files need method POST and enctype multipart/form-data`);
  files.forEach((f, i) => {
    const q = `${p}.params.files[${i}]`;
    if (!isObject(f)) return void errors.push(`${q}: must be an object ({ name, accept })`);
    unknownKeys(f, ['name', 'accept'], q, errors);
    if (typeof f.name !== 'string' || !FIELD.test(f.name)) errors.push(`${q}.name: must be a form field name (letters, digits, _ . -)`);
    if (!Array.isArray(f.accept) || f.accept.length === 0) return void errors.push(`${q}.accept: must be a non-empty list of MIME types`);
    // Android picks apps for the share sheet by MIME type only, so file extensions can't be used here.
    f.accept.forEach((m, j) => { if (typeof m !== 'string' || !MIME.test(m)) errors.push(`${q}.accept[${j}]: must be a MIME type like image/* or application/pdf (not a file extension)`); });
  });
}

// Pure check of the parsed JSON. Returns a list of error lines (empty = valid).
export function validateConfig(cfg) {
  const errors = [];
  if (!isObject(cfg)) return ['config: must be a JSON object'];
  walkSecrets(cfg, 'config', errors);
  unknownKeys(cfg, TOP_KEYS, 'config', errors);

  if (cfg.schema !== SCHEMA) errors.push(`config.schema: must be ${SCHEMA}`);
  text(cfg, 'name', 'config', errors, { max: 30 });
  text(cfg, 'shortName', 'config', errors, { max: 12 });

  if (!Array.isArray(cfg.hosts) || cfg.hosts.length === 0) {
    errors.push('config.hosts: required, a list of host names (the first is the main one)');
  } else {
    cfg.hosts.forEach((h, i) => {
      if (typeof h !== 'string' || !HOST.test(h)) errors.push(`config.hosts[${i}]: must be a lower-case host name only (no scheme, port or path)`);
    });
    if (new Set(cfg.hosts).size !== cfg.hosts.length) errors.push('config.hosts: has duplicates');
  }

  if (typeof cfg.startUrl !== 'string') {
    errors.push('config.startUrl: required');
  } else {
    let url;
    try { url = new URL(cfg.startUrl); } catch { errors.push('config.startUrl: not a valid URL'); }
    if (url) {
      if (url.protocol !== 'https:') errors.push('config.startUrl: must use https');
      if (url.port || url.username || url.password) errors.push('config.startUrl: must not have a port or user info');
      if (Array.isArray(cfg.hosts) && url.hostname !== cfg.hosts[0]) errors.push('config.startUrl: its host must be hosts[0]');
      if (url.searchParams.has(MARKER_PARAM)) errors.push(`config.startUrl: must not contain ${MARKER_PARAM}; the wrapper adds it to the launch URL itself`);
    }
  }

  for (const key of ['themeColor', 'backgroundColor']) {
    if (typeof cfg[key] !== 'string' || !COLOUR.test(cfg[key])) errors.push(`config.${key}: must be a colour like #101317`);
  }

  for (const key of ['icon', 'maskableIcon']) {
    const v = cfg[key];
    if (v === undefined && key === 'maskableIcon') continue;
    if (typeof v !== 'string' || !v.toLowerCase().endsWith('.png') || isAbsolute(v)) {
      errors.push(`config.${key}: must be a relative path to a .png file`);
    }
  }

  if (cfg.offline !== undefined) {
    if (!isObject(cfg.offline)) errors.push('config.offline: must be an object');
    else {
      unknownKeys(cfg.offline, OFFLINE_KEYS, 'config.offline', errors);
      for (const k of OFFLINE_KEYS) text(cfg.offline, k, 'config.offline', errors, { max: 200, required: false });
    }
  }

  if (cfg.android === undefined && cfg.ios === undefined) errors.push('config: needs an android or an ios section');

  if (cfg.android !== undefined) {
    const a = cfg.android;
    if (!isObject(a)) errors.push('config.android: must be an object');
    else {
      unknownKeys(a, ANDROID_KEYS, 'config.android', errors);
      if (typeof a.packageId !== 'string' || !ANDROID_PACKAGE.test(a.packageId)) {
        errors.push('config.android.packageId: must look like com.example.app (lower case, at least two parts)');
      } else if (a.packageId.split('.').some((p) => JAVA_WORDS.has(p))) {
        errors.push('config.android.packageId: a part is a reserved Java word');
      }
      positiveInt(a, 'versionCode', 'config.android', errors, 2100000000);
      if (typeof a.versionName !== 'string' || !VERSION_NAME.test(a.versionName)) errors.push('config.android.versionName: must look like 1.0.0');
      if (a.signingFingerprints !== undefined) {
        if (!Array.isArray(a.signingFingerprints)) errors.push('config.android.signingFingerprints: must be a list');
        else a.signingFingerprints.forEach((f, i) => {
          if (typeof f !== 'string' || !FINGERPRINT.test(f)) errors.push(`config.android.signingFingerprints[${i}]: must be a SHA-256 certificate fingerprint (AA:BB:… 32 pairs, upper case)`);
        });
      }
      if (a.linkExclude !== undefined) {
        if (!Array.isArray(a.linkExclude)) errors.push('config.android.linkExclude: must be a list of path prefixes');
        else a.linkExclude.forEach((p, i) => {
          if (typeof p !== 'string' || !PATH_PREFIX.test(p)) errors.push(`config.android.linkExclude[${i}]: must be a path prefix like /admin (no wildcards, not just /)`);
        });
      }
      if (a.notifications !== undefined && typeof a.notifications !== 'boolean') {
        errors.push('config.android.notifications: must be true or false');
      }
      if (a.notificationIcon !== undefined) {
        const v = a.notificationIcon;
        if (typeof v !== 'string' || !v.toLowerCase().endsWith('.png') || isAbsolute(v)) errors.push('config.android.notificationIcon: must be a relative path to a .png file');
        else if (a.notifications !== true) errors.push('config.android.notificationIcon: only with config.android.notifications: true');
      }
      if (a.shareTarget !== undefined) checkShareTarget(a.shareTarget, errors);
    }
  }

  if (cfg.ios !== undefined) {
    const o = cfg.ios;
    if (!isObject(o)) errors.push('config.ios: must be an object');
    else {
      unknownKeys(o, IOS_KEYS, 'config.ios', errors);
      if (typeof o.bundleId !== 'string' || !IOS_BUNDLE.test(o.bundleId)) errors.push('config.ios.bundleId: must look like com.example.app');
      if (o.teamId !== undefined && (typeof o.teamId !== 'string' || !TEAM_ID.test(o.teamId))) errors.push('config.ios.teamId: must be the 10-character Apple team ID');
      if (o.appStoreId !== undefined && !/^\d{6,12}$/.test(String(o.appStoreId))) errors.push('config.ios.appStoreId: must be the numeric App Store ID');
      if (typeof o.version !== 'string' || !/^\d+(\.\d+){0,2}$/.test(o.version)) errors.push('config.ios.version: must look like 1.0.0');
      positiveInt(o, 'build', 'config.ios', errors, 999999);
      if (o.linkExclude !== undefined) {
        if (!Array.isArray(o.linkExclude)) errors.push('config.ios.linkExclude: must be a list of paths');
        else o.linkExclude.forEach((p, i) => {
          if (typeof p !== 'string' || !LINK_PATH.test(p)) errors.push(`config.ios.linkExclude[${i}]: must be a path starting with /`);
        });
      }
      if (o.openOutside !== undefined) {
        if (!Array.isArray(o.openOutside)) errors.push('config.ios.openOutside: must be a list of path prefixes');
        else o.openOutside.forEach((p, i) => {
          if (typeof p !== 'string' || !PATH_PREFIX.test(p)) errors.push(`config.ios.openOutside[${i}]: must be a path prefix like /admin (no wildcards, not just /)`);
        });
      }
      if (o.extraHosts !== undefined) {
        if (!Array.isArray(o.extraHosts)) errors.push('config.ios.extraHosts: must be a list of host names');
        else {
          const appHosts = Array.isArray(cfg.hosts) ? cfg.hosts : [];
          o.extraHosts.forEach((h, i) => {
            if (typeof h !== 'string' || !HOST.test(h)) errors.push(`config.ios.extraHosts[${i}]: must be a lower-case host name only (no scheme, port or path)`);
            else if (appHosts.includes(h)) errors.push(`config.ios.extraHosts[${i}]: is already in config.hosts`);
          });
          if (new Set(o.extraHosts).size !== o.extraHosts.length) errors.push('config.ios.extraHosts: has duplicates');
          if (appHosts.length + o.extraHosts.length > 10) errors.push('config.ios.extraHosts: iOS allows at most 10 App-Bound Domains (hosts + extraHosts)');
        }
      }
      if (o.push !== undefined) {
        if (!isObject(o.push)) errors.push('config.ios.push: must be an object ({ fallback, timeSensitive })');
        else {
          unknownKeys(o.push, ['fallback', 'timeSensitive', 'hosts'], 'config.ios.push', errors);
          if (o.push.hosts !== undefined) {
            if (!Array.isArray(o.push.hosts) || o.push.hosts.length === 0) errors.push('config.ios.push.hosts: must be a non-empty list of app hosts');
            else o.push.hosts.forEach((h, i) => { if (!Array.isArray(cfg.hosts) || !cfg.hosts.includes(h)) errors.push(`config.ios.push.hosts[${i}]: must be one of config.hosts`); });
          }
          const fb = o.push.fallback;
          if (typeof fb !== 'string' || [...fb].length < 2 || [...fb].length > 80) errors.push('config.ios.push.fallback: must be 2 to 80 characters');
          else if (!USAGE_TEXT.test(fb)) errors.push('config.ios.push.fallback: plain text only (no quotes, $, backticks, backslashes, <, >, & or line breaks)');
          if (o.push.timeSensitive !== undefined && typeof o.push.timeSensitive !== 'boolean') errors.push('config.ios.push.timeSensitive: must be true or false');
        }
      }
      if (o.privacyCover !== undefined && typeof o.privacyCover !== 'boolean') {
        errors.push('config.ios.privacyCover: must be true or false');
      }
      if (o.files !== undefined) {
        if (!isObject(o.files)) errors.push('config.ios.files: must be an object ({ hosts })');
        else {
          unknownKeys(o.files, ['hosts'], 'config.ios.files', errors);
          if (o.files.hosts !== undefined) {
            const shown = [...(Array.isArray(cfg.hosts) ? cfg.hosts : []), ...(Array.isArray(o.extraHosts) ? o.extraHosts : [])];
            if (!Array.isArray(o.files.hosts) || o.files.hosts.length === 0) errors.push('config.ios.files.hosts: must be a non-empty list of hosts the app shows');
            else o.files.hosts.forEach((h, i) => {
              const own = Array.isArray(cfg.hosts) ? cfg.hosts : [];
              if (!shown.includes(h)) errors.push(`config.ios.files.hosts[${i}]: must be one of config.hosts or config.ios.extraHosts`);
              // Third-party pages (sign-in, payment, CDN) never get downloads or print: an extra host must sit under an app host.
              else if (!own.includes(h) && !own.some((a) => h.endsWith(`.${a}`))) errors.push(`config.ios.files.hosts[${i}]: an extra host here must be a subdomain of one of config.hosts (third-party hosts never download or print)`);
            });
          }
        }
      }
      if (o.plugins !== undefined) {
        if (!Array.isArray(o.plugins)) errors.push('config.ios.plugins: must be a list (share)');
        else {
          o.plugins.forEach((p, i) => { if (!IOS_PLUGINS.includes(p)) errors.push(`config.ios.plugins[${i}]: unknown plugin (share)`); });
          if (new Set(o.plugins).size !== o.plugins.length) errors.push('config.ios.plugins: has duplicates');
        }
      }
      if (o.usage !== undefined) {
        if (!isObject(o.usage)) errors.push('config.ios.usage: must be an object (camera, microphone, location)');
        else for (const [k, v] of Object.entries(o.usage)) {
          if (!(k in IOS_USAGE_KEYS)) { errors.push(`config.ios.usage.${k}: unknown setting (camera, microphone, location)`); continue; }
          if (typeof v !== 'string' || [...v].length < 10 || [...v].length > 200) errors.push(`config.ios.usage.${k}: must be 10 to 200 characters`);
          else if (!USAGE_TEXT.test(v)) errors.push(`config.ios.usage.${k}: plain text only (no quotes, $, backticks, backslashes, <, >, & or line breaks)`);
        }
      }
    }
  }

  if (cfg.windows !== undefined) {
    if (!isObject(cfg.windows)) errors.push('config.windows: must be an object');
    else {
      unknownKeys(cfg.windows, WINDOWS_KEYS, 'config.windows', errors);
      const w = cfg.windows;
      text(w, 'storeId', 'config.windows', errors, { max: 20, required: false });
      // Values from Partner Center > Product identity; all public. Each is optional here,
      // and the windows command needs packageName, publisher, publisherDisplayName and version.
      if (w.packageName !== undefined && (typeof w.packageName !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9.-]{2,49}$/.test(w.packageName))) {
        errors.push('config.windows.packageName: must be the Package/Identity/Name from Partner Center (letters, digits, . and -)');
      }
      if (w.publisher !== undefined && (typeof w.publisher !== 'string' || !/^CN=[^\n]{1,250}$/.test(w.publisher))) {
        errors.push('config.windows.publisher: must be the Package/Identity/Publisher from Partner Center, starting with CN=');
      }
      text(w, 'publisherDisplayName', 'config.windows', errors, { max: 256, required: false });
      if (w.version !== undefined) {
        if (typeof w.version !== 'string' || !/^\d{1,5}\.\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(w.version)) {
          errors.push('config.windows.version: must look like 1.0.0.0');
        } else if (!w.version.endsWith('.0')) {
          errors.push('config.windows.version: the last part must be 0 (Store rule)');
        }
      }
      if (w.language !== undefined && (typeof w.language !== 'string' || !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(w.language))) {
        errors.push('config.windows.language: must be a language tag like en-us or bg-bg');
      }
    }
  }
  return errors;
}

function readIcon(baseDir, rel, key, errors, min = 512) {
  const full = resolve(baseDir, rel);
  const back = relative(baseDir, full);
  if (back.startsWith('..') || isAbsolute(back) || back.split(sep).includes('..')) {
    errors.push(`config.${key}: must stay inside the config's folder`);
    return undefined;
  }
  // A link inside the folder may point outside it: check where it really leads, too.
  let real;
  try { real = relative(realpathSync(baseDir), realpathSync(full)); } catch { errors.push(`config.${key}: file not found`); return undefined; }
  if (real.startsWith('..') || isAbsolute(real) || real.split(sep).includes('..')) {
    errors.push(`config.${key}: must stay inside the config's folder`);
    return undefined;
  }
  let buf;
  try { buf = readFileSync(full); } catch { errors.push(`config.${key}: file not found`); return undefined; }
  try {
    const { width, height } = pngSize(buf);
    if (width !== height) errors.push(`config.${key}: must be square (is ${width}x${height})`);
    else if (width < min) errors.push(`config.${key}: must be at least ${min}x${min} (is ${width}x${height})`);
  } catch (e) {
    errors.push(`config.${key}: ${e.message}`);
  }
  return buf;
}

// Reads, checks and normalises a config file. Throws one error listing every problem.
export function loadConfig(file) {
  const raw = readFileSync(file);
  let cfg;
  try { cfg = JSON.parse(raw.toString('utf8').replace(/^﻿/, '')); } catch (e) {
    throw new Error(`app.config.json is not valid JSON: ${e.message}`);
  }
  const errors = validateConfig(cfg);
  const baseDir = dirname(resolve(file));
  const icons = {};
  if (errors.length === 0) {
    icons.icon = readIcon(baseDir, cfg.icon, 'icon', errors);
    if (cfg.maskableIcon) icons.maskableIcon = readIcon(baseDir, cfg.maskableIcon, 'maskableIcon', errors);
    if (cfg.android && cfg.android.notificationIcon) {
      icons.notificationIcon = readIcon(baseDir, cfg.android.notificationIcon, 'android.notificationIcon', errors, 96);
      if (icons.notificationIcon && !errors.some((e) => e.startsWith('config.android.notificationIcon')) && !pngSilhouette(icons.notificationIcon)) {
        errors.push('config.android.notificationIcon: needs one clear mark (an 8-bit RGBA PNG, the mark on a transparent or flat background)');
      }
    }
  }
  if (errors.length) {
    const err = new Error(`app.config.json has ${errors.length} problem(s):\n- ${errors.join('\n- ')}`);
    err.problems = errors;
    throw err;
  }
  const config = {
    ...cfg,
    offline: { ...DEFAULT_OFFLINE, ...(cfg.offline || {}) },
  };
  return {
    config,
    icons,
    sha256: createHash('sha256').update(raw).digest('hex'),
  };
}
