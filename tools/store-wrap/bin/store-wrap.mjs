#!/usr/bin/env node
// store-wrap: puts a web app into the app stores from one app.config.json.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadConfig } from '../lib/config.mjs';
import { androidProject } from '../lib/android.mjs';
import { iosProject } from '../lib/ios.mjs';
import { windowsProject, checkWindowsPackage } from '../lib/windows.mjs';
import { wellKnownFiles } from '../lib/wellknown.mjs';
import { launchUrl } from '../lib/marker.mjs';
import { writeProject, withLock } from '../lib/write.mjs';
import { TEMPLATE_VERSION } from '../lib/versions.mjs';
import { certFingerprint } from '../lib/fingerprint.mjs';
import { storeCheck, formatReport } from '../lib/store-check.mjs';
import { newAppFiles } from '../lib/new-app.mjs';
import { androidReleaseWorkflow, RELEASE_SECRETS } from '../lib/android-release.mjs';

const USAGE = `store-wrap ${TEMPLATE_VERSION}

  store-wrap check         <app.config.json>
  store-wrap android       <app.config.json> --out <new folder>
  store-wrap ios           <app.config.json> --out <new folder>
  store-wrap windows       <app.config.json> --out <new folder>
  store-wrap well-known    <app.config.json> --out <new folder>
  store-wrap check-windows <app.config.json> <downloaded PWABuilder zip>
  store-wrap fingerprint   <public certificate .pem/.cer> [--config <app.config.json>]
  store-wrap store-check   <https start URL> [--config <app.config.json>] [--privacy <url>] [--deletion <url>] [--delay <ms>]
  store-wrap new           <https page URL> --id <com.example.app> --out <new folder> [--fingerprint <SHA-256>] [--delay <ms>]
  store-wrap release-workflow --apps <app,app,...> --out <new folder> [--vendored <repo folder>]
  store-wrap --version

Exit codes: 0 ok, 1 config or package problem, 2 usage or other error.`;

const COMMANDS = ['check', 'android', 'ios', 'windows', 'well-known', 'check-windows'];

// SHA-256 of a public certificate; with --config, says whether android.signingFingerprints has it (exit 1 if not).
function fingerprintCommand(rest, out, err) {
  const [certPath, ...opts] = rest;
  if (!certPath || (opts.length && (opts[0] !== '--config' || opts.length !== 2))) { err(USAGE); return 2; }
  let fp;
  try { fp = certFingerprint(readFileSync(certPath)); } catch (e) { err(e.message); return 2; }
  out(fp);
  if (!opts.length) return 0;
  let loaded;
  try { loaded = loadConfig(opts[1]); } catch (e) { err(e.message); return e.problems ? 1 : 2; }
  const list = (loaded.config.android && loaded.config.android.signingFingerprints) || [];
  if (list.includes(fp)) { out('already in android.signingFingerprints'); return 0; }
  out('not yet in android.signingFingerprints: add it there');
  return 1;
}

// Read-only look at a live site; returns a promise of the exit code (0 nothing failed, 1 an item failed, 2 error).
async function storeCheckCommand(rest, out, err) {
  const [url, ...opts] = rest;
  if (!url) { err(USAGE); return 2; }
  const o = {};
  for (let i = 0; i < opts.length; i += 2) {
    const [k, v] = [opts[i], opts[i + 1]];
    if (v === undefined) { err(USAGE); return 2; }
    if (k === '--config') {
      try { o.config = loadConfig(v).config; } catch (e) { err(e.message); return e.problems ? 1 : 2; }
    } else if (k === '--privacy') o.privacyUrl = v;
    else if (k === '--deletion') o.deletionUrl = v;
    else if (k === '--delay' && /^\d+$/.test(v)) o.delayMs = Number(v);
    else { err(USAGE); return 2; }
  }
  try {
    const r = await storeCheck(url, o);
    out(formatReport(r));
    return r.failed ? 1 : 0;
  } catch (e) {
    err(`store-check: ${e.message}`);
    return 2;
  }
}

// A draft app.config.json + icons from a live site's manifest, for review. Exit 1 when the draft breaks a rule.
async function newCommand(rest, out, err) {
  const [url, ...opts] = rest;
  if (!url) { err(USAGE); return 2; }
  const o = {}; let outDir;
  for (let i = 0; i < opts.length; i++) {
    const k = opts[i];
    if (k === '--allow-http-for-tests') { o.allowHttpForTests = true; continue; }
    const v = opts[++i];
    if (v === undefined) { err(USAGE); return 2; }
    if (k === '--id') o.id = v;
    else if (k === '--out') outDir = v;
    else if (k === '--fingerprint') o.fingerprint = v;
    else if (k === '--delay' && /^\d+$/.test(v)) o.delayMs = Number(v);
    else { err(USAGE); return 2; }
  }
  if (!outDir) { err(`new needs --out <new folder>\n\n${USAGE}`); return 2; }
  try {
    const r = await newAppFiles(url, o);
    const root = writeProject(outDir, r.files);
    out(`Wrote a DRAFT app.config.json and ${Object.keys(r.files).length - 1} icon(s) to ${root}`);
    for (const n of r.notes) out(`note: ${n}`);
    for (const p of r.problems) out(`fix: ${p}`);
    out('Next: review linkExclude, extraHosts, push and usage texts; then run store-check with --config.');
    return r.problems.length ? 1 : 0;
  } catch (e) {
    err(`new: ${e.message}`);
    return 2;
  }
}

// The manual Android release workflow for a repo with apps/<app>/{app.config.json,android/}.
function releaseWorkflowCommand(rest, out, err) {
  let apps; let outDir; let vendored;
  for (let i = 0; i < rest.length; i += 2) {
    if (rest[i] === '--apps' && rest[i + 1]) apps = rest[i + 1].split(',').map((s) => s.trim()).filter(Boolean);
    else if (rest[i] === '--out' && rest[i + 1]) outDir = rest[i + 1];
    else if (rest[i] === '--vendored' && rest[i + 1]) vendored = rest[i + 1];
    else { err(USAGE); return 2; }
  }
  if (!apps || !outDir) { err(USAGE); return 2; }
  try {
    const root = writeProject(outDir, { '.github/workflows/android-release.yml': androidReleaseWorkflow(apps, { vendored }) });
    out(`Wrote .github/workflows/android-release.yml to ${root}`);
    out(`Secrets (names only, set by the key holder in the "release" environment): ${Object.values(RELEASE_SECRETS).join(', ')}`);
    return 0;
  } catch (e) {
    err(e.message);
    return 2;
  }
}

export function main(argv, out = console.log, err = console.error) {
  const args = [...argv];
  if (args[0] === '--version') { out(TEMPLATE_VERSION); return 0; }
  if (args[0] === 'store-check') return storeCheckCommand(args.slice(1), out, err);
  if (args[0] === 'new') return newCommand(args.slice(1), out, err);
  if (args[0] === 'release-workflow') return releaseWorkflowCommand(args.slice(1), out, err);
  if (args[0] === 'fingerprint') return fingerprintCommand(args.slice(1), out, err);
  const [cmd, configPath, ...rest] = args;
  if (!cmd || cmd === '--help' || cmd === '-h') { out(USAGE); return cmd ? 0 : 2; }
  if (!COMMANDS.includes(cmd) || !configPath) { err(USAGE); return 2; }

  let outDir; let packagePath;
  if (cmd === 'check-windows') {
    if (rest.length !== 1) { err(`check-windows needs the downloaded zip\n\n${USAGE}`); return 2; }
    [packagePath] = rest;
  } else {
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '--out' && rest[i + 1]) outDir = rest[++i];
      else { err(`unknown option: ${rest[i]}\n\n${USAGE}`); return 2; }
    }
    if (cmd !== 'check' && !outDir) { err(`${cmd} needs --out <new folder>`); return 2; }
  }

  let loaded;
  try { loaded = loadConfig(configPath); } catch (e) {
    err(e.message);
    return e.problems ? 1 : 2;
  }
  const { config } = loaded;

  try {
    if (cmd === 'check') {
      out(`OK: ${config.name}`);
      for (const p of ['android', 'ios', 'windows']) if (config[p]) out(`  ${p} launch URL: ${launchUrl(config.startUrl, p)}`);
      return 0;
    }
    if (cmd === 'check-windows') {
      const r = checkWindowsPackage(config, readFileSync(packagePath));
      for (const n of r.notes) out(`note: ${n}`);
      for (const p of r.problems) err(`problem: ${p}`);
      if (r.problems.length) return 1;
      out(`OK: upload ${r.upload}`);
      return 0;
    }
    let files;
    if (cmd === 'android') files = withLock('android', loaded.sha256, androidProject(loaded));
    if (cmd === 'ios') files = withLock('ios', loaded.sha256, iosProject(loaded));
    if (cmd === 'windows') files = withLock('windows', loaded.sha256, windowsProject(loaded));
    if (cmd === 'well-known') {
      const wk = wellKnownFiles(config);
      for (const s of wk.skipped) err(`skipped ${s}`);
      if (Object.keys(wk.files).length === 0) { err('nothing to write'); return 2; }
      files = wk.files;
    }
    const root = writeProject(outDir, files);
    out(`Wrote ${Object.keys(files).length} files to ${root}`);
    return 0;
  } catch (e) {
    err(e.message);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  Promise.resolve(main(process.argv.slice(2))).then((code) => { process.exitCode = code; });
}
