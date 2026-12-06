import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../lib/config.mjs';
import { iosProject } from '../lib/ios.mjs';
import { IOS } from '../lib/versions.mjs';
import { sampleConfig, configDir } from './helpers.mjs';

// Native pieces a site may call from the app (Apple 4.2: more than a web page). Each is an exact, pinned
// Capacitor plugin; the page reaches it through window.Capacitor.Plugins.<Name>.
function files(ios) {
  const t = configDir(sampleConfig({ ios: { ...sampleConfig().ios, ...ios } }));
  try { return iosProject(loadConfig(t.file)); } finally { t.cleanup(); }
}
function configErrors(ios) {
  const t = configDir(sampleConfig({ ios: { ...sampleConfig().ios, ...ios } }));
  try { loadConfig(t.file); return ''; } catch (e) { return e.message; } finally { t.cleanup(); }
}

test('ios: without plugins the shell has only the Capacitor core packages', () => {
  const pkg = JSON.parse(files({})['package.json']);
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['@capacitor/core', '@capacitor/ios']);
});

test('ios: plugins ["share"] adds the share sheet plugin at its exact pinned version', () => {
  const f = files({ plugins: ['share'] });
  const pkg = JSON.parse(f['package.json']);
  assert.equal(pkg.dependencies['@capacitor/share'], IOS.plugins.share);
  assert.match(IOS.plugins.share, /^\d+\.\d+\.\d+$/, 'exact version, no ^ or ~');
  // Same major as Capacitor itself.
  assert.equal(IOS.plugins.share.split('.')[0], IOS.capacitor.split('.')[0]);
  // The README tells the site how to call it.
  assert.match(f['README.md'], /Capacitor\.Plugins\.Share\.share\(/);
});

test('config: ios.plugins is a list of known plugins, without duplicates', () => {
  assert.equal(configErrors({ plugins: ['share'] }), '');
  assert.equal(configErrors({ plugins: [] }), '');
  assert.match(configErrors({ plugins: 'share' }), /config\.ios\.plugins: must be a list/);
  assert.match(configErrors({ plugins: ['camera'] }), /config\.ios\.plugins\[0\]: unknown plugin/);
  assert.match(configErrors({ plugins: ['share', 'share'] }), /config\.ios\.plugins: has duplicates/);
});

test('ios: the compile check proves every plugin in package.json made it into the iOS project', () => {
  const wf = files({ plugins: ['share'] })['.github/workflows/ios-check.yml'];
  assert.match(wf, /name: Check the native plugins are in the iOS project/);
  assert.match(wf, /npx cap ls ios/);
  assert.ok(wf.indexOf('Check the native plugins') > wf.indexOf('Set up the store shell'), 'after setup');
});
