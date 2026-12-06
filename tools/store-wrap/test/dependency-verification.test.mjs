import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../lib/config.mjs';
import { androidProject } from '../lib/android.mjs';
import { ANDROID } from '../lib/versions.mjs';
import { configDir } from './helpers.mjs';

// Gradle dependency verification: every downloaded build artifact must match a pinned SHA-256.
function metadata() {
  const t = configDir();
  try { return androidProject(loadConfig(t.file))['gradle/verification-metadata.xml']; } finally { t.cleanup(); }
}
function component(xml, group, name, version) {
  const m = xml.match(new RegExp(`<component group="${group.replace(/\./g, '\\.')}" name="${name}" version="${version.replace(/\./g, '\\.')}">([\\s\\S]*?)</component>`));
  return m && m[1];
}

test('android: the project pins every build dependency by SHA-256 (Gradle verification metadata)', () => {
  const xml = metadata();
  assert.ok(xml, 'gradle/verification-metadata.xml is generated');
  assert.match(xml, /<verify-metadata>true<\/verify-metadata>/);
  assert.match(xml, /<verify-signatures>false<\/verify-signatures>/);
  const sums = xml.match(/<sha256 value="[^"]*"/g) || [];
  assert.ok(sums.length > 100, `many artifacts pinned (${sums.length})`);
  for (const s of sums) assert.match(s, /^<sha256 value="[0-9a-f]{64}"$/);
  assert.doesNotMatch(xml, /<trusted-artifacts>|<trust group/, 'nothing is trusted without a checksum');
});

test('android: verification covers the pinned plugin and launcher library', () => {
  const xml = metadata();
  const agp = component(xml, 'com.android.tools.build', 'gradle', ANDROID.agp);
  assert.ok(agp && /gradle-[\d.]+\.jar/.test(agp), `Android Gradle plugin ${ANDROID.agp}`);
  const helper = component(xml, 'com.google.androidbrowserhelper', 'androidbrowserhelper', ANDROID.browserHelper);
  assert.ok(helper, `androidbrowserhelper ${ANDROID.browserHelper}`);
});

test('android: verification holds on Windows, macOS and Linux build machines (aapt2 is per platform)', () => {
  const xml = metadata();
  const aapt2 = xml.match(/<component group="com\.android\.tools\.build" name="aapt2" version="[^"]*">([\s\S]*?)<\/component>/);
  assert.ok(aapt2, 'aapt2 listed');
  for (const os of ['windows', 'osx', 'linux']) assert.match(aapt2[1], new RegExp(`<artifact name="aapt2-[^"]*-${os}\\.jar">\\s*<sha256 value="[0-9a-f]{64}"`), `aapt2 for ${os}`);
});
