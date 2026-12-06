import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../lib/config.mjs';
import { androidProject } from '../lib/android.mjs';
import { sampleConfig, configDir } from './helpers.mjs';

function script(cfg = sampleConfig({ android: { ...sampleConfig().android, linkExclude: ['/manage'] } })) {
  const t = configDir(cfg);
  try { return androidProject(loadConfig(t.file))['scripts/device-check.sh']; } finally { t.cleanup(); }
}

test('android: device-check script is generated and valid bash', () => {
  const sh = script();
  assert.ok(sh && sh.startsWith('#!/usr/bin/env bash\nset -uo pipefail'));
  const dir = mkdtempSync(join(tmpdir(), 'store-wrap-dc-'));
  try {
    const p = join(dir, 'device-check.sh'); writeFileSync(p, sh);
    const r = spawnSync('bash', ['-n', p], { encoding: 'utf8' });
    if (!r.error) assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('android: device-check checks verified links, exclusions and launch for this app', () => {
  const sh = script();
  assert.ok(sh.includes("PKG='test.example.reader'"));
  assert.ok(sh.includes("HOSTS=('shop.example.test' 'login.example.test')"));
  assert.ok(sh.includes("EXCLUDE=('/manage')"));
  assert.ok(sh.includes('pm get-app-links'), 'reads the verification state');
  assert.ok(sh.includes('am start -W -a android.intent.action.VIEW'), 'opens each link to see which app takes it');
  assert.ok(!sh.includes('pm resolve-activity'), 'resolve-activity ignores link verification on Android 15');
  assert.ok(sh.includes('ro.build.version.sdk'), 'exclusions only expected on Android 15+');
  assert.ok(sh.includes('-ge 35'));
  assert.ok(sh.includes('am start -W -n "$PKG/$PKG.StoreLauncherActivity"'));
  assert.ok(sh.includes('exit "$FAIL"'));
  assert.doesNotMatch(sh, /emulator|avdmanager/, 'real devices only');
});

// A fake phone that answers like a real Android 15 phone with verified links: `pm resolve-activity`
// returns the system chooser (it does not apply link verification), while really opening a link
// starts the app, or the browser for an excluded path.
const FAKE_ADB = `#!/usr/bin/env bash
args="$*"
case "$args" in
  devices*) printf 'List of devices attached\\nphone1\\tdevice\\n' ;;
  *getprop*) echo 35 ;;
  *"pm path"*) echo package:/data/app/base.apk ;;
  *get-app-links*) printf '  shop.example.test: verified\\n  login.example.test: verified\\n' ;;
  *resolve-activity*) printf 'priority=0 isDefault=false\\nandroid/com.android.internal.app.ResolverActivity\\n' ;;
  *"am start"*" -d "*)
    [ "\${FAKE_AM:-}" = hang ] && sleep 30
    [ "\${FAKE_AM:-}" = silent ] && { echo 'Error: Activity not started'; exit 0; }
    url="\${args##* -d }"; url="\${url%% *}"; path="/\${url#https://*/}"
    if [ "$path" = /manage ] || [ "\${path#/manage/}" != "$path" ]; then act=browser.example/.Main
    else act=test.example.reader/.StoreLauncherActivity; fi
    printf 'Starting: Intent\\nStatus: ok\\nActivity: %s\\nComplete\\n' "$act" ;;
  *"am start"*) printf 'Status: ok\\n' ;;
  *) : ;;
esac
`;

test('android: device-check follows what really opens a link (Android 15, verified links)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'store-wrap-dc-'));
  try {
    const sh = join(dir, 'device-check.sh'); writeFileSync(sh, script());
    const adb = join(dir, 'fake-adb'); writeFileSync(adb, FAKE_ADB, { mode: 0o755 });
    const r = spawnSync('bash', [sh], { encoding: 'utf8', env: { ...process.env, ADB: adb } });
    if (r.error) return; // no bash on this machine
    assert.doesNotMatch(r.stdout, /FAIL/, r.stdout);
    assert.match(r.stdout, /OK {4}https:\/\/shop\.example\.test\/ opens the app/);
    assert.match(r.stdout, /OK {4}https:\/\/shop\.example\.test\/manage\/x is left to the browser/);
    assert.match(r.stdout, /OK {4}https:\/\/shop\.example\.test\/managex opens the app/);
    assert.equal(r.status, 0, r.stdout);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

function runFake(env) {
  const dir = mkdtempSync(join(tmpdir(), 'store-wrap-dc-'));
  try {
    const sh = join(dir, 'device-check.sh'); writeFileSync(sh, script());
    const adb = join(dir, 'fake-adb'); writeFileSync(adb, FAKE_ADB, { mode: 0o755 });
    return spawnSync('bash', [sh], { encoding: 'utf8', timeout: 60000, env: { ...process.env, ADB: adb, ...env } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('android: device-check fails, not passes, when it cannot tell which app opened a link', () => {
  const r = runFake({ FAKE_AM: 'silent' });
  if (r.error?.code === 'ENOENT') return; // no bash on this machine
  assert.ifError(r.error);
  assert.doesNotMatch(r.stdout, /is left to the browser/, 'no answer must not count as the browser');
  assert.match(r.stdout, /FAIL {2}could not tell which app opens https:\/\/shop\.example\.test\/manage /);
  assert.equal(r.status, 1, r.stdout);
});

test('android: device-check gives up on a link that hangs (locked phone)', () => {
  const t0 = Date.now();
  const r = runFake({ FAKE_AM: 'hang', DEVICE_CHECK_TIMEOUT: '1' });
  if (r.error?.code === 'ENOENT') return; // no bash on this machine
  assert.ifError(r.error);
  assert.ok(Date.now() - t0 < 45000, 'each link is cut off after the timeout');
  assert.match(r.stdout, /FAIL {2}could not tell which app opens https:\/\/shop\.example\.test\/ /);
  assert.equal(r.status, 1, r.stdout);
});

test('android: device-check says it closes the app, and that links inside the app stay in it', () => {
  const sh = script();
  assert.match(sh, /closes the app before each link/);
  assert.match(sh, /links tapped inside the app stay in the app/);
  assert.doesNotMatch(sh, /admin links open a Chrome tab/);
  assert.ok(!sh.includes(String.fromCharCode(13)), 'no raw carriage return in the generated script');
  assert.ok(sh.includes("2>/dev/null \\\n    | tr -d '\\r' | sed"), 'the opener keeps its line continuation and escapes');
  assert.match(sh, /a redirect to a page that is not excluded \(such as a login page\)/, 'hints at site redirects');
});

test('android: device-check without exclusions has an empty list', () => {
  const sh = script(sampleConfig());
  assert.ok(sh.includes('EXCLUDE=()'));
});

test('android: device-check explains when adb itself cannot start', () => {
  const sh = script();
  assert.ok(sh.includes('if ! DEVICES=$("$ADB" devices 2>&1); then'));
  assert.ok(sh.includes('ANDROID_ADB_SERVER_PORT='));
});
