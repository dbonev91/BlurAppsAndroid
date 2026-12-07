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

test('android: verification covers the metadata files a Linux build machine also resolves (Gradle module files, other variants)', () => {
  const xml = metadata();
  const pins = {
    'bc-jdk18on-bom-1.80.2.module': 'dd652f7a3141dd8ad81406ae5efc9ebeb47c99c0ab136931d1cd087bccd80474',
    'groovy-bom-4.0.29.pom': 'c24277dec93f146bcda25f5ae4391d6527e384e2132efa32184c1e852b42bca9',
    'guava-parent-33.4.0-jre.pom': '3a499ed34a0d9ee0f1bcc39230021a1cd4e2f7dd0426ab6844f585465d41dcd7',
    'guava-parent-33.4.8-android.pom': '297e815c21907da2994a00743191709e0abbe5e9d204eb106ec0b88bfaa963db',
    'junit-bom-5.10.2.module': 'de23b114b3e4119a8fe6eb17bed5a3852816698bace67071579d6d927ebb080a',
    'junit-bom-5.11.0-M2.module': '86477abcf490d6ca059aa9973cb108d22a506f49d1a5569bb32cc6cbf43c2cce',
    'kotlinx-coroutines-bom-1.6.4.pom': 'ab2614855fba66aa8a42514dbe3d5a884315ffe1ed63f5932e710a8006245ce1',
  };
  for (const [file, sum] of Object.entries(pins)) {
    assert.ok(xml.includes(`<artifact name="${file}">\n            <sha256 value="${sum}"`), `${file} pinned`);
  }
});
