import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { loadConfig } from '../lib/config.mjs';
import { iosProject } from '../lib/ios.mjs';
import { sampleConfig, configDir } from './helpers.mjs';

// iOS push: a web view gets no web push, so the shell registers with Apple, hands the page its token and keys
// through a "storePush" message handler, and a Notification Service Extension decrypts each push (RFC 8291
// aes128gcm, the web-push scheme) on the phone. No Apple key is in the shell; the site holds that.
function files(ios) {
  const t = configDir(sampleConfig({ ios: { ...sampleConfig().ios, ...ios } }));
  try { return iosProject(loadConfig(t.file)); } finally { t.cleanup(); }
}
function configErrors(ios) {
  const t = configDir(sampleConfig({ ios: { ...sampleConfig().ios, ...ios } }));
  try { loadConfig(t.file); return ''; } catch (e) { return e.message; } finally { t.cleanup(); }
}
const PUSH = { push: { fallback: 'New notification' } };
const EXT = ['native/StorePush/NotificationService.swift', 'native/StorePush/Info.plist', 'native/StorePush/StorePush.entitlements'];
const SHARED = ['native/StorePushCrypto.swift', 'native/StorePushKeys.swift'];

test('ios: without push the shell has no push parts', () => {
  const f = files({});
  for (const p of [...EXT, ...SHARED, 'native/StorePushHandler.swift', 'native/push-vector.json', 'native/Localizable.strings']) assert.equal(f[p], undefined, p);
  assert.doesNotMatch(f['native/StoreAppViewController.swift'], /storePush/);
  assert.doesNotMatch(f['native/App.entitlements'], /aps-environment/);
  assert.doesNotMatch(f['scripts/setup-ios.sh'], /StorePush/);
  assert.doesNotMatch(f['scripts/setup-ios.rb'], /StorePush/);
});

test('ios: push adds the extension, the shared crypto, the handler and the test vector', () => {
  const f = files(PUSH);
  for (const p of [...EXT, ...SHARED, 'native/StorePushHandler.swift', 'native/push-vector.json', 'native/push-check/main.swift']) assert.ok(f[p], p);
  assert.match(f['native/StorePush/Info.plist'], /<string>com\.apple\.usernotifications\.service<\/string>/);
  assert.match(f['native/StorePush/Info.plist'], /<string>\$\(PRODUCT_MODULE_NAME\)\.NotificationService<\/string>/);
  assert.match(f['native/App.entitlements'], /<key>aps-environment<\/key>/);
  assert.match(f['native/App.entitlements'], /<key>keychain-access-groups<\/key>/);
  assert.match(f['native/StorePush/StorePush.entitlements'], /<key>keychain-access-groups<\/key>/);
  // Shown by iOS when the extension cannot open the push: never partial or raw content.
  assert.match(f['native/Localizable.strings'], /^"STORE_PUSH" = "New notification";$/m);
});

test('ios: the page reaches push only through "storePush", main frame, https, the app\'s own hosts', () => {
  const f = files({ ...PUSH, extraHosts: ['signin.example.test'] });
  assert.match(f['native/StoreAppViewController.swift'], /addScriptMessageHandler\(StorePushHandler\.shared, contentWorld: \.page, name: "storePush"\)/);
  const h = f['native/StorePushHandler.swift'];
  assert.match(h, /message\.frameInfo\.isMainFrame/);
  assert.match(h, /securityOrigin\.protocol == "https"/);
  assert.match(h, /static let hosts: Set<String> = \["shop\.example\.test"\]/);
  assert.doesNotMatch(h, /signin\.example\.test/, 'extra hosts never reach push');
  for (const op of ['"get"', '"forget"']) assert.ok(h.includes(`case ${op}:`), op);
  assert.match(h, /"denied": true/);
  assert.match(h, /"error": "unknown op"/);
  // A tap opens only a same-site path in the app.
  assert.match(h, /path\.hasPrefix\("\/"\) && !path\.hasPrefix\("\/\/"\)/);
});

test('ios: the extension shows only decrypted text, else the system falls back to STORE_PUSH', () => {
  const ext = files(PUSH)['native/StorePush/NotificationService.swift'];
  assert.match(ext, /userInfo\["enc"\]/);
  assert.match(ext, /StorePushCrypto\.decrypt\(/);
  assert.match(ext, /serviceExtensionTimeWillExpire/);
  // The encrypted record never stays in what is shown or handed on.
  assert.match(ext, /content\.userInfo = info/);
  const crypto = files(PUSH)['native/StorePushCrypto.swift'];
  for (const label of ['WebPush: info', 'Content-Encoding: aes128gcm', 'Content-Encoding: nonce']) assert.ok(crypto.includes(label), label);
  const keys = files(PUSH)['native/StorePushKeys.swift'];
  assert.match(keys, /kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly/);
});

test('ios: setup copies the push files and the Ruby step makes and embeds the extension target', () => {
  const f = files(PUSH);
  assert.match(f['scripts/setup-ios.sh'], /mkdir -p ios\/App\/StorePush/);
  assert.match(f['scripts/setup-ios.sh'], /Add :StorePushKeychainGroup string/);
  const rb = f['scripts/setup-ios.rb'];
  assert.match(rb, /new_target\(:app_extension, 'StorePush', :ios, '16\.0'/);
  assert.match(rb, /PRODUCT_BUNDLE_IDENTIFIER'\] = '[a-z0-9.]+\.push'/);
  assert.match(rb, /symbol_dst_subfolder_spec = :plug_ins/);
  assert.match(rb, /add_dependency\(ext\)/);
  // Without a product name Xcode builds ".appex" twice (found by the first Mac build).
  assert.match(rb, /c\.build_settings\['PRODUCT_NAME'\] = '\$\(TARGET_NAME\)'/);
});

test('ios: the compile check decrypts the shipped vector with the shell\'s own Swift code', () => {
  const wf = files(PUSH)['.github/workflows/ios-check.yml'];
  assert.match(wf, /name: Check the push extension opens the test vector/);
  assert.match(wf, /swiftc -O -o build\/push-check native\/StorePushCrypto\.swift native\/push-check\/main\.swift/);
  assert.match(wf, /build\/push-check native\/push-vector\.json/);
});

test('ios: the shipped vector really is RFC 8291 aes128gcm (checked here with node:crypto)', () => {
  const v = JSON.parse(files(PUSH)['native/push-vector.json']);
  const b = (s) => Buffer.from(s, 'base64url');
  const rec = b(JSON.parse(v.apns_body).enc);
  const salt = rec.subarray(0, 16), idlen = rec[20], sender = rec.subarray(21, 21 + idlen), ct = rec.subarray(21 + idlen);
  const ecdh = crypto.createECDH('prime256v1'); ecdh.setPrivateKey(b(v.install_private_key));
  assert.equal(ecdh.getPublicKey().toString('base64url'), v.p256dh);
  const hk = (s, i, info, n) => Buffer.from(crypto.hkdfSync('sha256', i, s, info, n));
  const ikm = hk(b(v.auth), ecdh.computeSecret(sender), Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), sender]), 32);
  const d = crypto.createDecipheriv('aes-128-gcm', hk(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hk(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12));
  d.setAuthTag(ct.subarray(ct.length - 16));
  const pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  assert.equal(pt.subarray(0, pt.length - 1).toString(), v.payload);
  assert.equal(pt[pt.length - 1], 2);
});

test('ios: timeSensitive adds the time-sensitive entitlement, only when asked', () => {
  assert.doesNotMatch(files(PUSH)['native/App.entitlements'], /time-sensitive/);
  assert.match(files({ push: { fallback: 'Incoming call', timeSensitive: true } })['native/App.entitlements'], /com\.apple\.developer\.usernotifications\.time-sensitive/);
});

test('config: ios.push needs a plain one-line fallback text and nothing unknown', () => {
  assert.equal(configErrors(PUSH), '');
  assert.match(configErrors({ push: true }), /config\.ios\.push: must be an object/);
  assert.match(configErrors({ push: {} }), /config\.ios\.push\.fallback: must be 2 to 80 characters/);
  assert.match(configErrors({ push: { fallback: 'A "quoted" text' } }), /config\.ios\.push\.fallback: plain text only/);
  assert.match(configErrors({ push: { fallback: 'New', timeSensitive: 'yes' } }), /config\.ios\.push\.timeSensitive: must be true or false/);
  assert.match(configErrors({ push: { fallback: 'New', sound: 'x' } }), /config\.ios\.push\.sound: unknown setting/);
});

test('ios: the notification delegate is set before launch ends, and a tap on a cold start waits for the web view', () => {
  const f = files(PUSH);
  const h = f['native/StorePushHandler.swift'];
  assert.match(h, /willFinishLaunchingWithOptions[\s\S]*?UNUserNotificationCenter\.current\(\)\.delegate = StorePushHandler\.shared/);
  assert.match(h, /pending = /, 'a tap before the web view exists is kept');
  assert.match(f['native/StoreAppViewController.swift'], /StorePushHandler\.shared\.attach\(webView\)/);
  assert.doesNotMatch(f['native/StoreAppViewController.swift'], /\.delegate = StorePushHandler\.shared/, 'not only in viewDidLoad');
});

test('ios: each token request has its own 20 s deadline', () => {
  const h = files(PUSH)['native/StorePushHandler.swift'];
  assert.match(h, /let id = UUID\(\)/);
  assert.match(h, /waiting\.removeValue\(forKey: id\)/);
});

test('ios: the README tells the site to drop the subscription on sign-out and how env is chosen', () => {
  const r = files(PUSH)['README.md'];
  assert.match(r, /delete the subscription on the server/i);
  assert.match(r, /env.*DEBUG/i);
  assert.match(r, /keychain-access-groups/);
});

test('ios: push answers only its push hosts (default: the first app host) on the default https port', () => {
  // SharedSecurity condition: script on another app host (user content, an XSS) must not register the phone.
  const two = files(PUSH)['native/StorePushHandler.swift'];
  assert.match(two, /static let hosts: Set<String> = \["shop\.example\.test"\]/);
  assert.match(two, /securityOrigin\.port == 0 \|\| message\.frameInfo\.securityOrigin\.port == 443/);
  const both = files({ push: { fallback: 'New notification', hosts: ['shop.example.test', 'login.example.test'] } })['native/StorePushHandler.swift'];
  assert.match(both, /static let hosts: Set<String> = \["shop\.example\.test", "login\.example\.test"\]/);
  assert.match(configErrors({ push: { fallback: 'New', hosts: ['other.example.test'] } }), /config\.ios\.push\.hosts\[0\]: must be one of config\.hosts/);
  assert.match(configErrors({ push: { fallback: 'New', hosts: [] } }), /config\.ios\.push\.hosts: must be a non-empty list/);
});

test('ios: the extension caps and cleans the shown text and refuses odd records', () => {
  const f = files(PUSH);
  const ext = f['native/StorePush/NotificationService.swift'];
  assert.match(ext, /clean\(title, 200\)/);
  assert.match(ext, /clean\(json\["body"\] as\? String \?\? "", 1000\)/);
  assert.match(ext, /\u\{202A\}/, 'bidi controls dropped');
  assert.match(ext, /\.controlCharacters/);
  assert.match(f['native/StorePushCrypto.swift'], /guard rs >= 18/);
  // Keys never fall back to the default Keychain group (the app and extension could split).
  assert.match(f['native/StorePushKeys.swift'], /guard let g = group else \{ return nil \}/);
});

test('ios: the compile check proves the test vector is not inside the built app', () => {
  const wf = files(PUSH)['.github/workflows/ios-check.yml'];
  assert.match(wf, /push-vector\.json is inside the app/);
});

test('ios: the app and the push extension target iOS 16 (form.requestSubmit, used by the sign-out hook)', async () => {
  const { IOS } = await import('../lib/versions.mjs');
  assert.equal(IOS.minIos, '16.0');
  const plain = files({})['scripts/setup-ios.rb'];
  assert.match(plain, /c\.build_settings\['IPHONEOS_DEPLOYMENT_TARGET'\] = '16\.0'/, 'the app target');
  const rb = files(PUSH)['scripts/setup-ios.rb'];
  assert.match(rb, /new_target\(:app_extension, 'StorePush', :ios, '16\.0'/);
  assert.doesNotMatch(rb, /'15\.0'/);
});

test('ios: the README names the push hosts, and the Arabic letter mark is dropped too (0.14.1 review)', () => {
  const f = files({ ...PUSH, extraHosts: ['signin.example.test'] });
  assert.match(f['README.md'], /Only main-frame https pages of\s+shop\.example\.test \(default https port\) are answered/);
  assert.ok(f['native/StorePush/NotificationService.swift'].includes(String.raw`"\u{061C}"`));
});

test('ios: with push, Capacitor does not take the notification delegate (it would replace ours when the bridge starts)', () => {
  // Capacitor's NotificationRouter sets itself as the delegate at bridge start unless
  // ios.handleApplicationNotifications is false; taps and foreground banners would then never reach the shell.
  assert.equal(JSON.parse(files(PUSH)['capacitor.config.json']).ios.handleApplicationNotifications, false);
  assert.equal(JSON.parse(files({})['capacitor.config.json']).ios.handleApplicationNotifications, undefined);
});
