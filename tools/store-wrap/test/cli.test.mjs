import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../bin/store-wrap.mjs';
import { writeProject } from '../lib/write.mjs';
import { TEMPLATE_VERSION } from '../lib/versions.mjs';
import { sampleConfig, configDir } from './helpers.mjs';

function run(args) {
  const out = []; const err = [];
  const code = main(args, (s) => out.push(s), (s) => err.push(s));
  return { code, out: out.join('\n'), err: err.join('\n') };
}

test('check: ok config exits 0 and prints each launch URL', () => {
  const t = configDir();
  try {
    const r = run(['check', t.file]);
    assert.equal(r.code, 0);
    assert.ok(r.out.includes('store_app=android') && r.out.includes('store_app=ios'));
  } finally { t.cleanup(); }
});

test('check: config problems exit 1, usage errors exit 2', () => {
  const t = configDir(sampleConfig({ themeColor: 'blue' }));
  try {
    assert.equal(run(['check', t.file]).code, 1);
    assert.equal(run(['check']).code, 2);
    assert.equal(run(['android', t.file]).code, 2);
    assert.equal(run(['nope', t.file]).code, 2);
    assert.equal(run(['check', join(t.dir, 'missing.json')]).code, 2);
  } finally { t.cleanup(); }
});

test('android, ios and well-known write into a new folder', () => {
  const t = configDir();
  try {
    for (const [cmd, probe] of [['android', 'app/src/main/AndroidManifest.xml'], ['ios', 'capacitor.config.json'], ['well-known', '.well-known/assetlinks.json']]) {
      const out = join(t.dir, `out-${cmd}`);
      const r = run([cmd, t.file, '--out', out]);
      assert.equal(r.code, 0, r.err);
      assert.ok(existsSync(join(out, probe)), probe);
    }
    const lock = JSON.parse(readFileSync(join(t.dir, 'out-android', 'store-wrap.lock.json'), 'utf8'));
    assert.equal(lock.kind, 'android');
  } finally { t.cleanup(); }
});

test('never overwrites a non-empty folder', () => {
  const t = configDir();
  try {
    const out = join(t.dir, 'busy');
    mkdirSync(out); writeFileSync(join(out, 'keep.txt'), 'mine');
    const r = run(['android', t.file, '--out', out]);
    assert.equal(r.code, 2);
    assert.match(r.err, /not empty/);
    assert.equal(readFileSync(join(out, 'keep.txt'), 'utf8'), 'mine');
  } finally { t.cleanup(); }
});

test('refuses to write outside the output folder', () => {
  const t = configDir();
  try {
    assert.throws(() => writeProject(join(t.dir, 'o'), { '../escape.txt': 'x' }), /outside the output folder/);
  } finally { t.cleanup(); }
});

test('--version prints the template version', () => {
  assert.equal(run(['--version']).out, TEMPLATE_VERSION);
});
