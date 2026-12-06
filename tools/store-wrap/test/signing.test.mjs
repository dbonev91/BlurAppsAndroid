import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { certFingerprint } from '../lib/fingerprint.mjs';
import { loadConfig } from '../lib/config.mjs';
import { androidProject, SIGNING_ENV } from '../lib/android.mjs';
import { main } from '../bin/store-wrap.mjs';
import { sampleConfig, configDir } from './helpers.mjs';

// A made-up, public test certificate (its private key was never kept).
const PEM = join(import.meta.dirname, 'fixtures', 'example-cert.pem');
const DER = join(import.meta.dirname, 'fixtures', 'example-cert.der');
const FP = '86:60:B2:A3:41:C5:E7:17:05:85:4C:16:35:65:85:61:CF:4B:42:8E:3C:CE:64:78:72:7A:73:41:16:4E:BA:8C';

test('fingerprint: SHA-256 of a public certificate, PEM or DER', () => {
  assert.equal(certFingerprint(readFileSync(PEM)), FP);
  assert.equal(certFingerprint(readFileSync(DER)), FP);
  assert.throws(() => certFingerprint(Buffer.from('not a certificate')), /not a certificate/);
});

test('fingerprint: refuses anything holding a private key', () => {
  const withKey = `${readFileSync(PEM, 'utf8')}\n-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n`;
  assert.throws(() => certFingerprint(Buffer.from(withKey)), /private key/);
  // A key store (PKCS#12) is binary and not a certificate; we never open those.
  assert.throws(() => certFingerprint(Buffer.from([0x30, 0x82, 0x0a, 0x00, 0x02, 0x01, 0x03])), /not a certificate|key store/);
});

test('cli fingerprint: prints the fingerprint and whether the config has it', () => {
  const out = []; const err = [];
  assert.equal(main(['fingerprint', PEM], (s) => out.push(s), (s) => err.push(s)), 0, err.join('\n'));
  assert.equal(out[0], FP);
  const t = configDir(sampleConfig({ android: { ...sampleConfig().android, signingFingerprints: [FP] } }));
  try {
    const o2 = [];
    assert.equal(main(['fingerprint', PEM, '--config', t.file], (s) => o2.push(s), () => {}), 0);
    assert.ok(o2.some((l) => l.includes('already in')));
  } finally { t.cleanup(); }
  const t2 = configDir(sampleConfig());
  try {
    const o3 = [];
    assert.equal(main(['fingerprint', PEM, '--config', t2.file], (s) => o3.push(s), () => {}), 1);
    assert.ok(o3.some((l) => l.includes('not yet in')));
  } finally { t2.cleanup(); }
});

function signScript() {
  const t = configDir();
  try { return androidProject(loadConfig(t.file))['scripts/build-signed.ps1']; } finally { t.cleanup(); }
}

test('android: build-signed.ps1 asks for the password hidden and keeps it out of files', () => {
  const ps = signScript();
  assert.ok(ps, 'generated');
  assert.ok(ps.includes('Read-Host -AsSecureString'));
  for (const name of Object.values(SIGNING_ENV)) {
    assert.ok(ps.includes(`$env:${name} =`), `sets ${name}`);
    assert.ok(ps.includes(`Remove-Item Env:${name}`), `clears ${name}`);
  }
  assert.ok(ps.includes('finally'), 'clears even when the build fails');
  assert.doesNotMatch(ps, /Write-(Host|Output)[^\n]*\$(pw|plain|password)/i, 'never prints the password');
  assert.doesNotMatch(ps, /Set-Content|Out-File|Add-Content|setx/i, 'never writes it anywhere');
  assert.ok(ps.includes('inside this project'), 'refuses a key store inside the project');
  assert.ok(ps.includes('assembleRelease') && ps.includes('bundleRelease'));
  assert.ok(ps.includes("$Alias = 'upload'"));
});

test('android: build-signed.ps1 parses as PowerShell', () => {
  const dir = mkdtempSync(join(tmpdir(), 'store-wrap-ps-'));
  try {
    const p = join(dir, 'build-signed.ps1'); writeFileSync(p, signScript());
    const r = spawnSync('powershell', ['-NoProfile', '-Command',
      `$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile('${p}',[ref]$null,[ref]$e); $e.Count`], { encoding: 'utf8' });
    if (r.error) return; // no PowerShell here
    assert.equal(r.stdout.trim(), '0', r.stdout + r.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Runs the generated script up to its checks. The "key store" is an empty dummy file, never a real key.
function runSignChecks(layout) {
  const root = mkdtempSync(join(tmpdir(), 'store-wrap-sign-'));
  try {
    const project = join(root, 'project');
    mkdirSync(join(project, 'scripts'), { recursive: true });
    const script = join(project, 'scripts', 'build-signed.ps1');
    writeFileSync(script, signScript());
    const keystore = layout(root, project);
    const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
      '-Keystore', keystore], { encoding: 'utf8', timeout: 60000 });
    if (r.error?.code === 'ENOENT') return null; // no PowerShell here
    return r.stdout + r.stderr;
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('android: build-signed.ps1 control: a key store in a plain outside folder passes the location checks', (t) => {
  const out = runSignChecks((root) => { mkdirSync(join(root, 'keys')); writeFileSync(join(root, 'keys', 'k.p12'), ''); return join(root, 'keys', 'k.p12'); });
  if (out === null) return t.skip('no PowerShell');
  assert.match(out, /gradlew\.bat is missing/, out);
});

test('android: build-signed.ps1 refuses a key store anywhere inside a git working tree', (t) => {
  const out = runSignChecks((root) => {
    mkdirSync(join(root, 'repo', '.git'), { recursive: true }); mkdirSync(join(root, 'repo', 'deep', 'keys'), { recursive: true });
    writeFileSync(join(root, 'repo', 'deep', 'keys', 'k.p12'), ''); return join(root, 'repo', 'deep', 'keys', 'k.p12');
  });
  if (out === null) return t.skip('no PowerShell');
  assert.match(out, /inside a git repo/, out);
  assert.doesNotMatch(out, /gradlew\.bat is missing/);
});

test('android: build-signed.ps1 resolves junctions before the outside-the-project check', (t) => {
  if (process.platform !== 'win32') return t.skip('junctions are a Windows feature');
  const out = runSignChecks((root, project) => {
    mkdirSync(join(project, 'keys')); writeFileSync(join(project, 'keys', 'k.p12'), '');
    const link = join(root, 'looks-outside');
    const mk = spawnSync('cmd', ['/c', 'mklink', '/J', link, join(project, 'keys')], { encoding: 'utf8' });
    assert.equal(mk.status, 0, mk.stdout + mk.stderr);
    return join(link, 'k.p12');
  });
  if (out === null) return t.skip('no PowerShell');
  assert.match(out, /inside this project folder/, out);
});
