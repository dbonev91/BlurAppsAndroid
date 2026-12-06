import { test } from 'node:test';
import assert from 'node:assert/strict';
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
