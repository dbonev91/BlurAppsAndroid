import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../lib/config.mjs';
import { androidProject } from '../lib/android.mjs';
import { sampleConfig, configDir } from './helpers.mjs';
import { androidReleaseWorkflow, RELEASE_SECRETS } from '../lib/android-release.mjs';

// Cloud signing for Android: one manual workflow builds signed bundles for the chosen apps. The upload key is
// only in a protected environment (owner = the only required reviewer), restored to a private temp file, never
// printed, and deleted at the end; every APK's certificate is checked against the app's config before upload.
const APPS = ['reader', 'notes-app'];
const wf = () => androidReleaseWorkflow(APPS);

test('release: started only by hand, read-only token, no pull-request triggers', () => {
  const w = wf();
  assert.match(w, /^on:\n  workflow_dispatch:/m);
  assert.doesNotMatch(w, /pull_request|push:|schedule:|workflow_run/);
  assert.match(w, /^permissions:\n  contents: read$/m);
});

test('release: the signing job runs in the protected "release" environment; the plan job has no secrets', () => {
  const w = wf();
  const [plan, build] = w.split(/\n  build:\n/);
  assert.match(build, /environment: release/);
  assert.doesNotMatch(plan, /secrets\./);
  assert.doesNotMatch(plan, /environment:/);
});

test('release: all signing jobs reach the approval together, so one approval covers the run (0.23.0)', () => {
  // An approval covers only the jobs already waiting. With a limit on parallel jobs the key holder was asked again for
  // every batch (seen 2026-12-15: nine apps, five approvals).
  const build = wf().split(/\n  build:\n/)[1];
  assert.match(build, /environment: release/);
  assert.doesNotMatch(build, /max-parallel/);
  assert.match(build, /fail-fast: false/); // one app's failure does not cancel the others that were approved with it
});

const jobsOf = (w) => Object.fromEntries(w.split(/^jobs:\n/m)[1].split(/^  (?=[a-z][\w-]*:\n)/m).filter((b) => /^[a-z]/.test(b)).map((b) => [b.slice(0, b.indexOf(':')), b]));

test('release: every job that reads a secret is itself in the release environment, and no secret is named outside one', () => {
  for (const w of [wf(), androidReleaseWorkflow(APPS, { vendored: 'tools/store-wrap' })]) {
    const jobs = jobsOf(w);
    assert.deepEqual(Object.keys(jobs), ['plan', 'build']);
    assert.doesNotMatch(w.split(/^jobs:\n/m)[0], /secrets\s*[.[]|secrets:/);
    for (const [name, job] of Object.entries(jobs)) {
      if (/secrets\s*[.[]|secrets:/.test(job)) assert.match(job, /^    environment: release$/m, name);
    }
    assert.match(jobs.build, /secrets\./);
  }
});

test('release: the plan job shows each chosen app, its id, versionCode and the commit before the approval (0.23.0)', () => {
  for (const w of [wf(), androidReleaseWorkflow(APPS, { vendored: 'tools/store-wrap' })]) {
    const { plan, build } = jobsOf(w);
    assert.match(plan, /name: Show what is waiting for approval/);
    assert.match(plan, /CHOSEN: \$\{\{ steps\.pick\.outputs\.apps \}\}/);
    assert.ok(plan.indexOf('actions/checkout@') < plan.indexOf('Show what is waiting'), 'the files are there');
    // The build takes the plan's list and the run's own commit: nothing can be added or swapped after the approval.
    assert.match(build, /app: \$\{\{ fromJSON\(needs\.plan\.outputs\.apps\) \}\}/);
    assert.doesNotMatch(w, /^\s+ref:/m);
  }
});

test('release: the approval summary reads the real build files, and stops when one has no version', { skip: spawnSync('bash', ['-c', 'exit 0']).status === 0 ? false : 'needs bash' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'sw-plan-'));
  const script = wf().split('name: Show what is waiting for approval')[1].split('        run: |\n')[1].split('\n\n  build:')[0].replace(/^ {10}/gm, '');
  const gradle = (a, text) => { mkdirSync(join(dir, 'apps', a, 'android/app'), { recursive: true }); writeFileSync(join(dir, 'apps', a, 'android/app/build.gradle'), text); };
  const run = () => spawnSync('bash', ['-c', script], { cwd: dir, encoding: 'utf8', env: { ...process.env, CHOSEN: '["reader","notes-app"]', GITHUB_SHA: 'a'.repeat(40), GITHUB_STEP_SUMMARY: 'summary.md' } });
  const t = configDir(sampleConfig());
  let base; try { base = androidProject(loadConfig(t.file))['app/build.gradle']; } finally { t.cleanup(); }
  const real = (code) => { assert.match(base, /versionCode = \d+/); return base.replace(/versionCode = \d+/, `versionCode = ${code}`); };
  gradle('reader', real(7)); gradle('notes-app', real(12));
  const ok = run();
  assert.equal(ok.status, 0, ok.stderr);
  const out = readFileSync(join(dir, 'summary.md'), 'utf8');
  assert.match(out, /\| reader \| [\w.]+ \| 7 \|/);
  assert.match(out, /\| notes-app \| [\w.]+ \| 12 \|/);
  assert.match(out, /a{40}/);
  gradle('notes-app', 'android {}\n');
  assert.notEqual(run().status, 0);
  rmSync(dir, { recursive: true, force: true });
});

test('release: the chosen apps come in through env and are checked against the fixed list (no script injection)', () => {
  const w = wf();
  assert.doesNotMatch(w, /run:[^\n]*\$\{\{\s*(inputs|github\.event)/);
  assert.match(w, /APPS_INPUT: \$\{\{ inputs\.apps \}\}/);
  assert.match(w, /ALLOWED='reader notes-app'/);
  assert.throws(() => androidReleaseWorkflow(['ok', 'bad name']), /app names/);
  assert.throws(() => androidReleaseWorkflow([]), /app names/);
});

test('release: the key is written privately, never printed, and removed even on failure', () => {
  const w = wf();
  for (const s of Object.values(RELEASE_SECRETS)) assert.match(w, new RegExp(`\\$\\{\\{ secrets\\.${s} \\}\\}`));
  assert.match(w, /umask 077/);
  assert.match(w, /base64 -d > "\$RUNNER_TEMP\/upload\.jks"/);
  assert.doesNotMatch(w, /(echo|cat|printf '%s\\n')[^\n]*(KEYSTORE|PASSWORD|upload\.jks)/i);
  assert.doesNotMatch(w, /set -x/);
  assert.match(w, /if: always\(\)\n\s+run: rm -f "\$RUNNER_TEMP\/upload\.jks"/);
  // Secrets only on the steps that need them, not on the job.
  assert.doesNotMatch(w, /^    env:\n[^\n]*secrets\./m);
});

test('release: every APK\'s certificate must match the app config before anything is uploaded', () => {
  const w = wf();
  const check = w.indexOf('apksigner');
  const upload = w.indexOf('upload-artifact');
  assert.ok(check > 0 && upload > check);
  assert.match(w, /signingFingerprints/);
  assert.match(w, /retention-days: 7/);
});

test('release: actions are pinned by full commit SHA; Linux runner', () => {
  const w = wf();
  for (const m of w.matchAll(/uses: ([^\s@]+)@(\S+)/g)) assert.match(m[2], /^[0-9a-f]{40}$/, m[1]);
  assert.match(w, /runs-on: ubuntu-24\.04/);
  assert.doesNotMatch(w, /macos/);
});

test('cli: release-workflow writes only the workflow file and names the secrets', async () => {
  const { main } = await import('../bin/store-wrap.mjs');
  const { mkdtempSync, readFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'sw-rel-'));
  try {
    const lines = [];
    assert.equal(main(['release-workflow', '--apps', 'reader,notes-app', '--out', join(dir, 'r')], (x) => lines.push(x), (x) => lines.push(x)), 0);
    assert.match(readFileSync(join(dir, 'r', '.github/workflows/android-release.yml'), 'utf8'), /ALLOWED='reader notes-app'/);
    assert.match(lines.join('\n'), /UPLOAD_KEYSTORE_B64/);
    assert.equal(main(['release-workflow', '--apps', 'Bad', '--out', join(dir, 's')], () => {}, () => {}), 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('release: the Gradle wrapper jar is checked against Gradle\'s published sha256 before Gradle runs (0.18.0 review)', async () => {
  const { ANDROID } = await import('../lib/versions.mjs');
  assert.match(ANDROID.gradleWrapperJarSha256, /^[0-9a-f]{64}$/);
  const w = wf();
  const check = w.indexOf(`${ANDROID.gradleWrapperJarSha256}  gradle/wrapper/gradle-wrapper.jar`);
  assert.ok(check > 0, 'the check names the pinned hash');
  assert.match(w, /sha256sum -c -/);
  assert.ok(check < w.indexOf('./gradlew'), 'before the first Gradle run');
  assert.ok(check < w.indexOf('Restore the upload key'), 'before the key is on disk');
});

test('release: with a vendored store-wrap, the secret-free plan job regenerates and fails on any drift (0.19.0)', () => {
  const w = androidReleaseWorkflow(APPS, { vendored: 'tools/store-wrap' });
  const [plan, build] = w.split(/\n  build:\n/);
  // In the plan job (no secrets, no environment), before the build job can start.
  assert.match(plan, /name: Check the build files match the vendored store-wrap/);
  assert.match(plan, /node tools\/store-wrap\/bin\/store-wrap\.mjs android "apps\/\$a\/app\.config\.json" --out "\$RUNNER_TEMP\/gen\/\$a"/);
  assert.match(plan, /cmp -s/);
  // Extra Gradle files the generator does not write are refused (an added init script, a .kts file).
  assert.match(plan, /-name '\*\.gradle' -o -name '\*\.kts' -o -name 'gradle\.properties'/);
  // The workflow itself is regenerated and compared.
  assert.match(plan, /release-workflow --apps "\$APP_LIST" --vendored tools\/store-wrap --out "\$RUNNER_TEMP\/wf"/);
  assert.match(plan, /cmp -s "\$RUNNER_TEMP\/wf\/\.github\/workflows\/android-release\.yml" \.github\/workflows\/android-release\.yml/);
  // The vendored tree hash and version are shown in the run summary (seen on the approval screen).
  assert.match(plan, /GITHUB_STEP_SUMMARY/);
  assert.match(plan, /sha256sum/);
  assert.doesNotMatch(plan, /secrets\./);
  assert.match(build, /needs: plan/);
  for (const m of w.matchAll(/uses: ([^\s@]+)@(\S+)/g)) assert.match(m[2], /^[0-9a-f]{40}$/, m[1]);
});

test('release: without a vendored store-wrap there is no drift step (older repos keep working)', () => {
  assert.doesNotMatch(wf(), /vendored store-wrap/);
  assert.throws(() => androidReleaseWorkflow(APPS, { vendored: '../outside' }), /vendored/);
});

test('release: the Gradle wrapper files (made by `gradle wrapper`, not the generator) pass the drift check only with pinned hashes (0.19.1)', async () => {
  const { ANDROID } = await import('../lib/versions.mjs');
  for (const k of ['gradlewSha256', 'gradlewBatSha256']) assert.match(ANDROID[k], /^[0-9a-f]{64}$/, k);
  const plan = androidReleaseWorkflow(APPS, { vendored: 'tools/store-wrap' }).split(/\n  build:\n/)[0];
  assert.match(plan, new RegExp(`${ANDROID.gradlewSha256}  gradlew`));
  assert.ok(plan.includes(`[ "$(tr -d '\\r' < gradlew.bat | sha256sum | cut -c1-64)" = "${ANDROID.gradlewBatSha256}" ]`));
  assert.doesNotMatch(plan, /sha256sum -c --quiet -; \}/, 'sha256sum -c cannot read the list and the file from one stdin');
  assert.match(plan, new RegExp(`${ANDROID.gradleWrapperJarSha256}  gradle/wrapper/gradle-wrapper\.jar`));
  // Exactly these three paths are taken out of the file-list comparison; nothing else.
  assert.match(plan, /grep -vxF -e '\.\/gradlew' -e '\.\/gradlew\.bat' -e '\.\/gradle\/wrapper\/gradle-wrapper\.jar'/);
});
