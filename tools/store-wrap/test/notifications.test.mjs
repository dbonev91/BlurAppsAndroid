import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../lib/config.mjs';
import { androidProject } from '../lib/android.mjs';
import { sampleConfig, configDir } from './helpers.mjs';

function project(android) {
  const t = configDir(sampleConfig({ android: { ...sampleConfig().android, ...android } }));
  try { return androidProject(loadConfig(t.file)); } finally { t.cleanup(); }
}
const MANIFEST = 'app/src/main/AndroidManifest.xml';
const ICON = 'app/src/main/res/drawable/ic_notification.xml';

test('android: no notification parts unless the config asks for them', () => {
  const p = project({});
  assert.doesNotMatch(p[MANIFEST], /POST_NOTIFICATIONS|DelegationService|NotificationPermissionRequestActivity/);
  assert.equal(p[ICON], undefined);
});

test('android: notifications delegate the site\'s web push to the app', () => {
  const p = project({ notifications: true });
  const m = p[MANIFEST];
  assert.match(m, /<uses-permission android:name="android\.permission\.POST_NOTIFICATIONS" \/>/);
  const service = m.match(/<service\s+android:name="com\.google\.androidbrowserhelper\.trusted\.DelegationService"[\s\S]*?<\/service>/);
  assert.ok(service, 'declares the delegation service');
  assert.match(service[0], /android:exported="true"/);
  assert.match(service[0], /android:enabled="true"/);
  assert.match(service[0], /<action android:name="android\.support\.customtabs\.trusted\.TRUSTED_WEB_ACTIVITY_SERVICE" \/>/);
  assert.match(service[0], /<category android:name="android\.intent\.category\.DEFAULT" \/>/);
  assert.match(service[0], /android\.support\.customtabs\.trusted\.SMALL_ICON" android:resource="@drawable\/ic_notification"/);
  assert.match(m, /<activity\s+android:name="com\.google\.androidbrowserhelper\.trusted\.NotificationPermissionRequestActivity"\s+android:exported="false"/);
  assert.ok(m.indexOf('DelegationService') < m.indexOf('</application>'), 'inside <application>');
});

test('android: the notification icon is a plain white vector (Android shows small icons as a silhouette)', () => {
  const icon = project({ notifications: true })[ICON];
  assert.ok(icon && icon.startsWith('<vector'), 'a vector drawable');
  assert.match(icon, /android:fillColor="#FFFFFFFF"/);
  assert.match(icon, /android:viewportWidth="24"/);
});

test('config: android.notifications must be true or false', () => {
  const t = configDir(sampleConfig({ android: { ...sampleConfig().android, notifications: 'yes' } }));
  try { assert.throws(() => loadConfig(t.file), /config\.android\.notifications: must be true or false/); } finally { t.cleanup(); }
});

const LAUNCHER = 'app/src/main/java/test/example/reader/StoreLauncherActivity.java';

test('android: notifications use the library\'s high-priority channel (pop-up, sound), not the default one', () => {
  // androidbrowserhelper re-creates its channel at DEFAULT importance on every notification unless the service
  // carries this flag; with it, the channel is HIGH and an older DEFAULT channel is replaced.
  const service = project({ notifications: true })[MANIFEST]
    .match(/<service\s+android:name="com\.google\.androidbrowserhelper\.trusted\.DelegationService"[\s\S]*?<\/service>/)[0];
  assert.match(service, /<meta-data android:name="androidx\.browser\.trusted\.USE_HIGH_PRI_NOTIFICATIONS" android:value="true" \/>/);
  assert.doesNotMatch(project({})[MANIFEST], /USE_HIGH_PRI_NOTIFICATIONS/);
});

test('android: with notifications, the app asks for the notification permission once, on its first start', () => {
  // The site may already hold the permission in the browser, so it never asks, and Android 13+ would then drop
  // every notification silently. The app asks itself, once, before opening the site.
  const java = project({ notifications: true })[LAUNCHER];
  assert.match(java, /protected boolean shouldLaunchImmediately\(\)/);
  assert.match(java, /Build\.VERSION\.SDK_INT < 33/);
  assert.match(java, /checkSelfPermission\(POST_NOTIFICATIONS\) == PackageManager\.PERMISSION_GRANTED/);
  assert.match(java, /getSharedPreferences\("store-wrap", MODE_PRIVATE\)/);
  assert.match(java, /getBoolean\(ASKED, false\)/);
  assert.match(java, /putBoolean\(ASKED, true\)\.apply\(\)/);
  assert.match(java, /requestPermissions\(new String\[\] \{ POST_NOTIFICATIONS \}, ASK_NOTIFICATIONS\)/);
  // The site opens whatever the answer is.
  assert.match(java, /public void onRequestPermissionsResult\(int requestCode, String\[\] permissions, int\[\] grantResults\) \{[\s\S]*?if \(requestCode == ASK_NOTIFICATIONS && askingNotifications\) \{\s*askingNotifications = false;\s*launchTwa\(\);/);
  // Asked flag is stored before asking, so a crash or rotation can never ask twice.
  assert.ok(java.indexOf('putBoolean(ASKED, true)') < java.indexOf('requestPermissions('));
});

test('android: without notifications, the launcher never asks for anything', () => {
  const java = project({})[LAUNCHER];
  assert.doesNotMatch(java, /shouldLaunchImmediately|requestPermissions|POST_NOTIFICATIONS|onRequestPermissionsResult/);
});

test('android: a screen rebuilt while the question is open (rotation, dark mode) does not open the site twice', () => {
  // The rebuilt activity finds the flag already set and launches at once; the answer then arrives at that new
  // activity, which did not ask, so it must not launch again.
  const java = project({ notifications: true })[LAUNCHER];
  assert.match(java, /private boolean askingNotifications;/);
  assert.ok(java.indexOf('askingNotifications = true;') > -1 && java.indexOf('askingNotifications = true;') < java.indexOf('requestPermissions('));
  assert.match(java, /if \(requestCode == ASK_NOTIFICATIONS && askingNotifications\) \{\s*askingNotifications = false;\s*launchTwa\(\);\s*\}/);
});
