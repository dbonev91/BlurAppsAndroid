import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../lib/config.mjs';
import { iosProject } from '../lib/ios.mjs';
import { sampleConfig, configDir } from './helpers.mjs';

// Extra hosts the iOS web view may show (a shared sign-in host, a separate file host), without app links.
function files(ios) {
  const t = configDir(sampleConfig({ ios: { ...sampleConfig().ios, ...ios } }));
  try { return iosProject(loadConfig(t.file)); } finally { t.cleanup(); }
}
function configErrors(ios) {
  const t = configDir(sampleConfig({ ios: { ...sampleConfig().ios, ...ios } }));
  try { loadConfig(t.file); return ''; } catch (e) { return e.message; } finally { t.cleanup(); }
}
const EXTRA = ['signin.example.test', 'files.example.test'];

test('ios: without extraHosts the web view allows only the app hosts', () => {
  const f = files({});
  const hosts = sampleConfig().hosts;
  assert.deepEqual(JSON.parse(f['capacitor.config.json']).server.allowNavigation, hosts);
  for (const h of EXTRA) assert.ok(!f['native/Info.plist.additions.xml'].includes(h));
});

test('ios: extraHosts may run in the web view (allowNavigation and App-Bound Domains)', () => {
  const f = files({ extraHosts: EXTRA });
  const nav = JSON.parse(f['capacitor.config.json']).server.allowNavigation;
  for (const h of [...sampleConfig().hosts, ...EXTRA]) assert.ok(nav.includes(h), `allowNavigation has ${h}`);
  for (const h of EXTRA) {
    assert.ok(f['native/Info.plist.additions.xml'].includes(`<string>${h}</string>`), `plist has ${h}`);
    assert.match(f['scripts/setup-ios.sh'], new RegExp(`Add :WKAppBoundDomains:\\d+ string ${h.replace(/\./g, '\\.')}'`));
    assert.ok(f['README.md'].includes(h), `README names ${h}`);
  }
});

test('ios: extraHosts get no app links, shared credentials or store header', () => {
  const f = files({ extraHosts: EXTRA });
  for (const h of EXTRA) {
    assert.ok(!f['native/App.entitlements'].includes(h), `no applinks/webcredentials for ${h}`);
    assert.ok(!f['native/StoreAppViewController.swift'].includes(h), `header and open-outside stay on the app hosts (${h})`);
  }
});

test('config: ios.extraHosts must be host names, not the app hosts, and fit the App-Bound limit of 10', () => {
  assert.match(configErrors({ extraHosts: ['https://x.example.test/'] }), /config\.ios\.extraHosts\[0\]: must be a lower-case host name/);
  assert.match(configErrors({ extraHosts: [sampleConfig().hosts[0]] }), /config\.ios\.extraHosts\[0\]: is already in config\.hosts/);
  assert.match(configErrors({ extraHosts: 'files.example.test' }), /config\.ios\.extraHosts: must be a list of host names/);
  const many = Array.from({ length: 11 - sampleConfig().hosts.length }, (_, i) => `h${i}.example.test`);
  assert.match(configErrors({ extraHosts: many }), /at most 10 App-Bound Domains/);
  assert.equal(configErrors({ extraHosts: EXTRA }), '');
});

test('ios: the StoreApp/ios user-agent token covers extraHosts too (whole web view, not per host)', () => {
  const cap = JSON.parse(files({ extraHosts: EXTRA })['capacitor.config.json']);
  assert.equal(cap.appendUserAgent, 'StoreApp/ios', 'set once for the web view');
  assert.equal(cap.server.appendUserAgent, undefined);
  assert.match(files({ extraHosts: EXTRA })['README.md'], /extraHosts[^\n]*user-agent token|user-agent token[^\n]*extra hosts/i);
});
