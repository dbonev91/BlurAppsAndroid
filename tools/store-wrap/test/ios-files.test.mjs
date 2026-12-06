import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../lib/config.mjs';
import { iosProject } from '../lib/ios.mjs';
import { checkWorkflow } from '../lib/ios-ci.mjs';
import { sampleConfig, configDir } from './helpers.mjs';

// iOS files and print: WKWebView ignores window.print() and does not save <a download>, blob: or attachment
// responses by itself (a browser would). The shell saves them with WKDownload and hands the file to the share
// sheet ("Save to Files"), and prints the page with the system print dialog. Only the app's own hosts may ask.
function files(ios = {}, top = {}) {
  const t = configDir(sampleConfig({ ...top, ios: { ...sampleConfig().ios, ...ios } }));
  try { return iosProject(loadConfig(t.file)); } finally { t.cleanup(); }
}
const SF = 'native/StoreFiles.swift';
function configErrors(ios) {
  const t = configDir(sampleConfig({ ios: { ...sampleConfig().ios, ...ios } }));
  try { loadConfig(t.file); return ''; } catch (e) { return e.message; } finally { t.cleanup(); }
}

test('ios files: every shell gets StoreFiles.swift, copied and added to the Xcode project', () => {
  const f = files();
  assert.ok(f[SF], 'StoreFiles.swift is generated');
  assert.match(f['scripts/setup-ios.sh'], /cp native\/StoreFiles\.swift ios\/App\/App\//);
  assert.match(f['scripts/setup-ios.rb'], /StoreFiles\.swift/);
  assert.match(checkWorkflow(), /StoreFiles\.o/);
});

test('ios files: downloads go through WKDownload, for links, blob: URLs and responses the web view cannot show', () => {
  const s = files()[SF];
  assert.match(s, /navigationAction\.shouldPerformDownload/);
  assert.match(s, /decisionHandler\(\.download\)/);
  assert.match(s, /navigationResponse\.canShowMIMEType/);
  assert.match(s, /attachment/);
  assert.match(s, /didBecome download: WKDownload/);
  assert.match(s, /decideDestinationUsing response: URLResponse, suggestedFilename: String/);
  assert.match(s, /downloadDidFinish/);
  assert.match(s, /UIActivityViewController/);
});

test('ios files: only the app\'s own https hosts may download or print; a blob: is judged by the page that made it', () => {
  // Extra hosts (third-party sign-in or payment pages) are not in the list unless files.hosts names them.
  const f = files({ extraHosts: ['files.example.test'] });
  const s = f[SF];
  assert.match(s, /static let hosts: Set<String> = \["shop\.example\.test", "login\.example\.test"\]\n/);
  assert.match(s, /securityOrigin/);
  assert.match(s, /origin\.protocol == "https"/);
  assert.match(s, /origin\.port == 0 \|\| origin\.port == 443/);
  // Print: main frame only.
  assert.match(s, /message\.frameInfo\.isMainFrame/);
});

test('ios files: the saved name is cleaned (no folders, control or direction marks, capped) with a fallback', () => {
  const s = files()[SF];
  assert.match(s, /static func cleanName\(_ raw: String\) -> String/);
  assert.match(s, /lastPathComponent/);
  assert.match(s, /controlCharacters/);
  assert.match(s, /prefix\(120\)/);
  assert.match(s, /"download"/);
});

test('ios files: the controller wraps Capacitor\'s navigation delegate and wires window.print', () => {
  const c = files()['native/StoreAppViewController.swift'];
  assert.match(c, /StoreFiles\.shared\.attach\(webView\)/);
  assert.match(c, /name: "storePrint"/);
  assert.match(c, /window\.print = function/);
  const s = files()[SF];
  // Everything we do not handle still reaches Capacitor's own delegate.
  assert.match(s, /override func forwardingTarget\(for aSelector: Selector!\) -> Any\?/);
  assert.match(s, /override func responds\(to aSelector: Selector!\) -> Bool/);
  assert.match(s, /UIPrintInteractionController/);
  assert.match(s, /viewPrintFormatter\(\)/);
});

test('ios files: with push the controller still has one viewDidLoad that attaches both', () => {
  const c = files({ push: { fallback: 'New notification' } })['native/StoreAppViewController.swift'];
  assert.equal(c.match(/override func viewDidLoad\(\)/g).length, 1);
  assert.match(c, /StorePushHandler\.shared\.attach\(webView\)/);
  assert.match(c, /StoreFiles\.shared\.attach\(webView\)/);
});

test('ios files: the download gate also runs in the preferences variant, which WebKit prefers when present (0.15.0 review)', () => {
  const s = files()[SF];
  assert.match(s, /decidePolicyFor navigationAction: WKNavigationAction,\s+preferences: WKWebpagePreferences/);
  assert.match(s, /decisionHandler\(Self\.downloadPolicy\(navigationAction\), preferences\)/);
  assert.match(s, /inner\?\.webView\?\(webView, decidePolicyFor: navigationAction, preferences: preferences/);
  // A compile check with a fake inner delegate that has only the preferences variant.
  const f = files();
  assert.match(f['native/files-check/FakeInner.swift'], /final class FakeInner: NSObject, WKNavigationDelegate/);
  assert.match(f['native/files-check/FakeInner.swift'], /StoreFiles\.instancesRespond\(to: preferencesVariant\)/);
  assert.match(checkWorkflow(), /swiftc -typecheck[^\n]*native\/StoreFiles\.swift native\/files-check\/FakeInner\.swift/);
});

test('ios files: leftovers are cleared at start, and share sheets wait their turn (0.15.0 review)', () => {
  const s = files()[SF];
  assert.match(s, /func attach[\s\S]*removeItem\(at: Self\.folder\)/);
  assert.match(s, /private var queue: \[URL\]/);
  assert.match(s, /guard !showing, !queue\.isEmpty/);
  assert.match(s, /self\?\.showNext\(\)/);
});

test('ios files: the README says which hosts may download or print', () => {
  const r = files({ extraHosts: ['files.shop.example.test'], files: { hosts: ['shop.example.test', 'files.shop.example.test'] } })['README.md'];
  assert.match(r, /## Downloads and print/);
  assert.match(r, /Only pages on shop\.example\.test, files\.shop\.example\.test/);
});

test('ios files: files.hosts narrows or widens the list, only to hosts the web view may show (SharedSecurity C2)', () => {
  const s = files({ extraHosts: ['files.shop.example.test'], files: { hosts: ['shop.example.test', 'files.shop.example.test'] } })[SF];
  assert.match(s, /static let hosts: Set<String> = \["shop\.example\.test", "files\.shop\.example\.test"\]\n/);
  assert.match(configErrors({ files: { hosts: ['other.example.test'] } }), /config\.ios\.files\.hosts\[0\]: must be one of config\.hosts or config\.ios\.extraHosts/);
  assert.match(configErrors({ files: { hosts: [] } }), /config\.ios\.files\.hosts: must be a non-empty list/);
  assert.match(configErrors({ files: { size: 5 } }), /config\.ios\.files\.size: unknown setting/);
  assert.equal(configErrors({ files: { hosts: ['shop.example.test'] } }), '');
});

test('ios files: an extra host in files.hosts must be under one of the app hosts (third parties refused)', () => {
  assert.match(configErrors({ extraHosts: ['pay.other.test'], files: { hosts: ['shop.example.test', 'pay.other.test'] } }),
    /config\.ios\.files\.hosts\[1\]: an extra host here must be a subdomain of one of config\.hosts/);
  assert.match(configErrors({ extraHosts: ['example.test'], files: { hosts: ['example.test'] } }),
    /config\.ios\.files\.hosts\[0\]: an extra host here must be a subdomain/);
  assert.equal(configErrors({ extraHosts: ['files.shop.example.test'], files: { hosts: ['files.shop.example.test'] } }), '');
});

test('ios files: StoreFiles answers both decide-policy selectors itself and never hands them on (SharedSecurity C1)', () => {
  const s = files()[SF];
  assert.match(s, /static let ownSelectors: Set<Selector> = \[/);
  assert.match(s, /#selector\(WKNavigationDelegate\.webView\(_:decidePolicyFor:preferences:decisionHandler:\)\)/);
  assert.match(s, /if Self\.ownSelectors\.contains\(aSelector\) \{ return super\.responds\(to: aSelector\) \}/);
  assert.match(s, /if Self\.ownSelectors\.contains\(aSelector\) \{ return nil \}/);
  const check = files()['native/files-check/FakeInner.swift'];
  assert.match(check, /StoreFiles\.instancesRespond\(to: plainVariant\)/);
  assert.match(check, /StoreFiles\.instancesRespond\(to: preferencesVariant\)/);
});

test('ios files: the temporary folder is protected and a download over 200 MB is stopped (SharedSecurity nits)', () => {
  const s = files()[SF];
  assert.match(s, /\.protectionKey: FileProtectionType\.complete/);
  assert.match(s, /static let maxBytes: Int64 = 200 \* 1024 \* 1024/);
  assert.match(s, /expectedContentLength > Self\.maxBytes/);
  assert.match(s, /completedUnitCount > Self\.maxBytes/);
  assert.match(s, /download\.cancel/);
});
