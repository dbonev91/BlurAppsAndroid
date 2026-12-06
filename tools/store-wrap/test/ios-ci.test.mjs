import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../lib/config.mjs';
import { iosProject } from '../lib/ios.mjs';
import { IOS } from '../lib/versions.mjs';
import { sampleConfig, configDir } from './helpers.mjs';

function files(cfg = sampleConfig()) {
  const t = configDir(cfg);
  try { return iosProject(loadConfig(t.file)); } finally { t.cleanup(); }
}

test('ios: the compile-check workflow is manual, read-only, pinned and unsigned', () => {
  const wf = files()['.github/workflows/ios-check.yml'];
  assert.ok(wf, 'workflow generated');
  assert.match(wf, /^on:\n  workflow_dispatch:/m, 'manual runs only, so it never spends minutes on its own');
  assert.doesNotMatch(wf, /^\s+(push|pull_request|schedule):/m);
  assert.match(wf, /^permissions:\n  contents: read$/m);
  assert.ok(wf.includes(`runs-on: ${IOS.runner}`));
  assert.notEqual(IOS.runner, 'macos-latest');
  assert.match(wf, /timeout-minutes: \d+/);
  const uses = [...wf.matchAll(/uses: ([^\s]+)/g)].map((m) => m[1]);
  assert.ok(uses.length >= 2);
  for (const u of uses) assert.match(u, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, `${u} pinned by commit`);
  assert.ok(wf.includes(`node-version: '${IOS.node}'`));
  assert.match(IOS.node, /^\d+\.\d+\.\d+$/);
  assert.ok(wf.includes('npm ci'));
  assert.ok(wf.includes('CODE_SIGNING_ALLOWED=NO'));
  assert.ok(wf.includes("-destination 'generic/platform=iOS Simulator'"));
  assert.doesNotMatch(wf, /\$\{\{\s*secrets\./, 'the check needs no secrets');
});

test('ios: setup script wires the shell into the Xcode project', () => {
  const f = files();
  const sh = f['scripts/setup-ios.sh'];
  const rb = f['scripts/setup-ios.rb'];
  assert.ok(sh && rb);
  assert.ok(sh.startsWith('#!/usr/bin/env bash\nset -euo pipefail'));
  assert.ok(sh.includes('npx cap add ios'));
  assert.ok(sh.includes(`gem install xcodeproj -v ${IOS.xcodeprojGem}`));
  assert.ok(sh.includes('customClass="StoreAppViewController" customModuleProvider="target"'));
  assert.ok(sh.includes('WKAppBoundDomains'));
  for (const [i, h] of ['shop.example.test', 'login.example.test'].entries()) {
    assert.ok(sh.includes(`'Add :WKAppBoundDomains:${i} string ${h}'`), h);
  }
  assert.ok(sh.includes('ITSAppUsesNonExemptEncryption'));
  assert.ok(rb.includes("StoreAppViewController.swift"));
  assert.ok(rb.includes("CODE_SIGN_ENTITLEMENTS"));
  assert.ok(rb.includes("App/App.entitlements"));
});

test('ios: setup script is valid bash', () => {
  const dir = mkdtempSync(join(tmpdir(), 'store-wrap-sh-'));
  try {
    const p = join(dir, 'setup-ios.sh');
    writeFileSync(p, files()['scripts/setup-ios.sh']);
    const r = spawnSync('bash', ['-n', p], { encoding: 'utf8' });
    if (r.error) return; // no bash on this machine
    assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('ios: host names in the setup script are quoted safely', () => {
  // Hosts are validated to [a-z0-9.-], so they can never break out of single quotes.
  const sh = files()['scripts/setup-ios.sh'];
  assert.doesNotMatch(sh, /\$\(|`/);
});

test('ios: the check proves the store view controller was compiled, not just that the build passed', () => {
  const wf = files()['.github/workflows/ios-check.yml'];
  assert.ok(wf.includes("-name 'StoreAppViewController.o'"), 'looks for the compiled object file');
  assert.match(wf, /StoreAppViewController was not compiled/);
  assert.ok(wf.includes('-derivedDataPath build/dd'), 'build output in a known place');
});
