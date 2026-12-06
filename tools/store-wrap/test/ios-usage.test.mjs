import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadConfig } from '../lib/config.mjs';
import { iosProject } from '../lib/ios.mjs';
import { sampleConfig, configDir } from './helpers.mjs';

// iOS ends an app at once when a page asks for the camera, microphone or location and the app has no
// purpose text for it. The app's config gives the texts; the shell puts them into Info.plist.
function files(ios) {
  const t = configDir(sampleConfig({ ios: { ...sampleConfig().ios, ...ios } }));
  try { return iosProject(loadConfig(t.file)); } finally { t.cleanup(); }
}
function configErrors(ios) {
  const t = configDir(sampleConfig({ ios: { ...sampleConfig().ios, ...ios } }));
  try { loadConfig(t.file); return ''; } catch (e) { return e.message; } finally { t.cleanup(); }
}
const USAGE = {
  camera: 'Camera for video in calls you join.',
  microphone: 'Microphone for your voice in calls.',
  location: 'Your location while the map is open, to show where you are.',
};
const KEYS = { camera: 'NSCameraUsageDescription', microphone: 'NSMicrophoneUsageDescription', location: 'NSLocationWhenInUseUsageDescription' };

test('ios: without usage texts the shell asks for no device permission', () => {
  const f = files({});
  for (const k of Object.values(KEYS)) {
    assert.ok(!f['native/Info.plist.additions.xml'].includes(k), `plist has no ${k}`);
    assert.ok(!f['scripts/setup-ios.sh'].includes(k), `setup has no ${k}`);
  }
});

test('ios: usage texts become the Info.plist purpose strings', () => {
  const f = files({ usage: USAGE });
  for (const [name, key] of Object.entries(KEYS)) {
    assert.ok(f['native/Info.plist.additions.xml'].includes(`<key>${key}</key>\n    <string>${USAGE[name]}</string>`), `plist additions have ${key}`);
    assert.ok(f['scripts/setup-ios.sh'].includes(`"$PB" -c 'Delete :${key}' "$PLIST" 2>/dev/null || true`), `setup replaces ${key}`);
    assert.ok(f['scripts/setup-ios.sh'].includes(`"$PB" -c 'Add :${key} string "${USAGE[name]}"' "$PLIST"`), `setup adds ${key}`);
  }
});

test('ios: only the usage texts given are added', () => {
  const f = files({ usage: { location: USAGE.location } });
  assert.ok(f['scripts/setup-ios.sh'].includes(KEYS.location));
  assert.ok(!f['scripts/setup-ios.sh'].includes(KEYS.camera));
  assert.ok(!f['scripts/setup-ios.sh'].includes(KEYS.microphone));
});

test('config: ios.usage takes only camera, microphone and location, each a plain one-line text', () => {
  assert.equal(configErrors({ usage: USAGE }), '');
  assert.match(configErrors({ usage: 'camera' }), /config\.ios\.usage: must be an object/);
  assert.match(configErrors({ usage: { contacts: 'Contacts for invitations.' } }), /config\.ios\.usage\.contacts: unknown/);
  assert.match(configErrors({ usage: { camera: 'short' } }), /config\.ios\.usage\.camera: must be 10 to 200 characters/);
  assert.match(configErrors({ usage: { camera: 'x'.repeat(201) } }), /config\.ios\.usage\.camera: must be 10 to 200 characters/);
  // The text sits inside single and double quotes in the setup script and inside XML.
  for (const bad of ['Camera for "calls" here', "Camera for the host's call", 'Camera for $HOME calls', 'Camera for `x` calls', 'Camera for a\\b calls', 'Camera for <b> calls', 'Camera for calls\nsecond line']) {
    assert.match(configErrors({ usage: { camera: bad } }), /config\.ios\.usage\.camera: plain text only/, JSON.stringify(bad));
  }
  // Bulgarian text is fine.
  assert.equal(configErrors({ usage: { microphone: 'Микрофонът е нужен за гласа ви в разговорите.' } }), '');
});

test('ios: the setup script with usage texts is valid bash', { skip: process.platform === 'win32' && !process.env.BASH_CHECK }, () => {
  const d = mkdtempSync(join(tmpdir(), 'sw-usage-'));
  try {
    const p = join(d, 'setup.sh');
    writeFileSync(p, files({ usage: USAGE })['scripts/setup-ios.sh']);
    execFileSync('bash', ['-n', p]);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
