import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../lib/config.mjs';
import { iosProject } from '../lib/ios.mjs';
import { sampleConfig, configDir } from './helpers.mjs';

// ios.privacyCover: while the app is not active (app switcher, Home, the system's snapshot), a plain cover in the
// app's background colour lies over the whole window, so the snapshot shows no page content.
function files(ios, top = {}) {
  const t = configDir(sampleConfig({ ...top, ios: { ...sampleConfig().ios, ...ios } }));
  try { return iosProject(loadConfig(t.file)); } finally { t.cleanup(); }
}
function configErrors(ios) {
  const t = configDir(sampleConfig({ ios: { ...sampleConfig().ios, ...ios } }));
  try { loadConfig(t.file); return ''; } catch (e) { return e.message; } finally { t.cleanup(); }
}
const ctl = (f) => f['native/StoreAppViewController.swift'];

test('privacy cover: off by default, so the controller has no cover code', () => {
  assert.doesNotMatch(ctl(files({})), /PrivacyCover|willResignActiveNotification/);
});

test('privacy cover: on, the cover goes up before the app leaves the screen and comes down when it is back', () => {
  const c = ctl(files({ privacyCover: true }));
  assert.match(c, /UIApplication\.willResignActiveNotification/);
  assert.match(c, /UIApplication\.didEnterBackgroundNotification/);
  assert.match(c, /UIApplication\.didBecomeActiveNotification/);
  // Over the whole window (above share sheets and alerts), not only this view.
  assert.match(c, /view\.window \?\? view/);
  assert.match(c, /bringSubviewToFront/);
  // Observers are removed with the controller.
  assert.match(c, /deinit \{[\s\S]*removeObserver\(self\)/);
});

test('privacy cover: the cover uses the app\'s background colour, with no page content in it', () => {
  // #101317 -> 16/255, 19/255, 23/255
  const c = ctl(files({ privacyCover: true }, { backgroundColor: '#101317' }));
  assert.match(c, /UIColor\(red: 16 \/ 255, green: 19 \/ 255, blue: 23 \/ 255, alpha: 1\)/);
  assert.doesNotMatch(c.split('PrivacyCover')[1] || '', /snapshotView|UIImage/);
});

test('privacy cover: must be true or false; the README says what it does', () => {
  assert.match(configErrors({ privacyCover: 'yes' }), /config\.ios\.privacyCover: must be true or false/);
  assert.equal(configErrors({ privacyCover: false }), '');
  assert.match(files({ privacyCover: true })['README.md'], /## Privacy cover/);
  assert.doesNotMatch(files({})['README.md'], /## Privacy cover/);
});
