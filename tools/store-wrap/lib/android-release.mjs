// Cloud signing for Android: a manual GitHub Actions workflow that builds signed release bundles for chosen apps.
// Repo layout it expects: apps/<app>/app.config.json and apps/<app>/android/ (a store-wrap Android project).
// The upload key lives only as secrets of the protected environment "release" (the owner is its only required
// reviewer). It is restored to a private temporary file, read by Gradle through the store-wrap signing variables,
// never printed, and deleted at the end. Play App Signing keeps the real app-signing key.

import { SIGNING_ENV } from './signing-env.mjs';
import { TEMPLATE_VERSION, IOS, ANDROID } from './versions.mjs';

// Names only; the values are pasted into GitHub by the key holder.
export const RELEASE_SECRETS = Object.freeze({
  keystoreB64: 'UPLOAD_KEYSTORE_B64',
  keystorePassword: 'UPLOAD_KEYSTORE_PASSWORD',
  keyAlias: 'UPLOAD_KEY_ALIAS',
  keyPassword: 'UPLOAD_KEY_PASSWORD',
});

export const RELEASE_ACTIONS = Object.freeze({
  checkout: IOS.actions.checkout,
  setupJava: { repo: 'actions/setup-java', sha: 'd1374f8ac74474200d16ef8ecee22c7ae7a51880', tag: 'v6.3.0' },
  uploadArtifact: { repo: 'actions/upload-artifact', sha: 'cf430e030ddbb5b0abf93d22962f4752f3646cd9', tag: 'v7.0.2' },
});

const APP_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const VENDORED = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/;

// Bash run in the plan job (no secrets): regenerate every app's Android project and this workflow with the vendored
// store-wrap and fail on any difference, so only reviewed generator output reaches the job that holds the key.
// It catches drift and unreviewed edits; it is not a lock against someone who can also change the vendored copy.
// __SW__ = the vendored folder.
const DRIFT_SCRIPT = String.raw`set -euo pipefail
fail=0
for a in $(echo "$APP_LIST" | tr , " "); do
  node __SW__/bin/store-wrap.mjs android "apps/$a/app.config.json" --out "$RUNNER_TEMP/gen/$a" > /dev/null
  (cd "$RUNNER_TEMP/gen/$a" && find . -type f | LC_ALL=C sort) > "$RUNNER_TEMP/want"
  # The Gradle wrapper comes from 'gradle wrapper', not the generator: exactly these three files, with pinned hashes.
  WRAP="$RUNNER_TEMP/wrap-$a"
  (cd "apps/$a/android" && find . -type f | LC_ALL=C sort) > "$WRAP"
  grep -vxF -e './gradlew' -e './gradlew.bat' -e './gradle/wrapper/gradle-wrapper.jar' "$WRAP" > "$RUNNER_TEMP/have" || true
  (cd "apps/$a/android" && echo "__GW__  gradlew" | sha256sum -c --quiet - \
    && [ "$(tr -d '\r' < gradlew.bat | sha256sum | cut -c1-64)" = "__GWB__" ] \
    && echo "__GWJ__  gradle/wrapper/gradle-wrapper.jar" | sha256sum -c --quiet -) \
    || { echo "apps/$a/android: the Gradle wrapper files are missing or not the pinned ones" >&2; fail=1; }
  if ! cmp -s "$RUNNER_TEMP/want" "$RUNNER_TEMP/have"; then
    echo "apps/$a/android: files added or missing:" >&2; diff "$RUNNER_TEMP/want" "$RUNNER_TEMP/have" >&2 || true; fail=1
  fi
  while read -r f; do
    [ -f "apps/$a/android/$f" ] || continue
    cmp -s "$RUNNER_TEMP/gen/$a/$f" "apps/$a/android/$f" || { echo "apps/$a/android/$f differs from the generator" >&2; fail=1; }
  done < "$RUNNER_TEMP/want"
  extra=$(cd "apps/$a/android" && find . -type f \( -name '*.gradle' -o -name '*.kts' -o -name 'gradle.properties' -o -path './gradle/*' -o -name 'gradlew*' \) | LC_ALL=C sort | LC_ALL=C comm -23 - "$RUNNER_TEMP/want" | { grep -vxF -e './gradlew' -e './gradlew.bat' -e './gradle/wrapper/gradle-wrapper.jar' || true; })
  [ -z "$extra" ] || { echo "apps/$a/android: build files the generator does not write: $extra" >&2; fail=1; }
done
node __SW__/bin/store-wrap.mjs release-workflow --apps "$APP_LIST" --vendored __SW__ --out "$RUNNER_TEMP/wf" > /dev/null
cmp -s "$RUNNER_TEMP/wf/.github/workflows/android-release.yml" .github/workflows/android-release.yml || { echo "the workflow differs from the vendored generator" >&2; fail=1; }
VER=$(node -p "require('./__SW__/package.json').version")
TREE=$(git rev-parse HEAD:__SW__)
SUM=$(cd __SW__ && find . -type f | LC_ALL=C sort | xargs sha256sum | sha256sum | cut -c1-64)
{
  echo "### Build files"
  echo "store-wrap $VER (vendored), git tree $TREE, files sha256 $SUM"
  if [ "$fail" = 0 ]; then echo "All build files and the workflow match the generator."; else echo "**Drift found: the build stops here.**"; fi
} >> "$GITHUB_STEP_SUMMARY"
exit $fail`;

// Bash run in the plan job (no secrets), so the key holder sees what an approval covers: read from the build files
// themselves, not from the config. CHOSEN is the checked list the build job takes.
const SHOW_SCRIPT = String.raw`set -euo pipefail
ROWS=""
for a in $(echo "$CHOSEN" | tr -d '[]"' | tr , " "); do
  G="apps/$a/android/app/build.gradle"
  ID=$(sed -nE "s/^ *applicationId = '([A-Za-z0-9_.]+)'$/\1/p" "$G")
  CODE=$(sed -nE 's/^ *versionCode = ([0-9]+)$/\1/p' "$G")
  [ -n "$ID" ] && [ -n "$CODE" ] || { echo "$G: no applicationId or versionCode" >&2; exit 1; }
  ROWS="$ROWS| $a | $ID | $CODE |"$'\n'
done
{
  echo "### Waiting for approval: one approval signs all of these"
  echo "Commit $GITHUB_SHA"
  echo
  echo "| App | Id | versionCode |"
  echo "|---|---|---|"
  printf %s "$ROWS"
} | tee -a "$GITHUB_STEP_SUMMARY"`;

function showSteps() {
  return [
    '      - name: Show what is waiting for approval',
    '        shell: bash',
    '        env:',
    '          CHOSEN: ${{ steps.pick.outputs.apps }}',
    '        run: |',
    ...SHOW_SCRIPT.split('\n').map((l) => `          ${l}`),
  ];
}

function driftSteps(apps, vendored) {
  const { setupNode } = IOS.actions;
  return [
    `      - uses: ${setupNode.repo}@${setupNode.sha} # ${setupNode.tag}`,
    '        with:',
    `          node-version: '${IOS.node}'`,
    '      - name: Check the build files match the vendored store-wrap',
    '        shell: bash',
    '        env:',
    `          APP_LIST: '${apps.join(',')}'`,
    '        run: |',
    ...DRIFT_SCRIPT.replaceAll('__SW__', vendored).replaceAll('__GWB__', ANDROID.gradlewBatSha256)
      .replaceAll('__GWJ__', ANDROID.gradleWrapperJarSha256).replaceAll('__GW__', ANDROID.gradlewSha256).split('\n').map((l) => `          ${l}`),
  ];
}

export function androidReleaseWorkflow(apps, opts = {}) {
  if (!Array.isArray(apps) || apps.length === 0 || !apps.every((a) => APP_NAME.test(a))) {
    throw new Error('app names: a non-empty list of lower-case folder names (a-z, 0-9, -)');
  }
  const { vendored } = opts;
  if (vendored !== undefined && (typeof vendored !== 'string' || !VENDORED.test(vendored)
    || vendored.split('/').some((p) => p === '..' || p === '.'))) {
    throw new Error('vendored: a relative folder inside the repo, like tools/store-wrap');
  }
  const S = RELEASE_SECRETS;
  const { checkout, setupJava, uploadArtifact } = RELEASE_ACTIONS;
  const sec = (n) => '${{ secrets.' + n + ' }}';
  return [
    `# Generated by store-wrap ${TEMPLATE_VERSION}. Manual release: signed Android bundles for the chosen apps.`,
    '# Secrets live only in the protected environment "release"; its required reviewer approves each run.',
    'name: android-release',
    '',
    'on:',
    '  workflow_dispatch:',
    '    inputs:',
    '      apps:',
    "        description: 'Apps to build, separated by spaces, or all'",
    '        required: true',
    "        default: 'all'",
    '',
    'permissions:',
    '  contents: read',
    '',
    'jobs:',
    '  plan:',
    '    runs-on: ubuntu-24.04',
    '    outputs:',
    '      apps: ${{ steps.pick.outputs.apps }}',
    '    steps:',
    '      - id: pick',
    '        shell: bash',
    '        env:',
    '          APPS_INPUT: ${{ inputs.apps }}',
    '        run: |',
    `          ALLOWED='${apps.join(' ')}'`,
    '          if [ "$APPS_INPUT" = "all" ]; then WANT="$ALLOWED"; else WANT="$APPS_INPUT"; fi',
    '          LIST=""',
    '          for a in $WANT; do',
    '            case " $ALLOWED " in *" $a "*) LIST="$LIST\\"$a\\",";; *) echo "unknown app: $a" >&2; exit 1;; esac',
    '          done',
    '          [ -n "$LIST" ] || { echo "no apps chosen" >&2; exit 1; }',
    '          echo "apps=[${LIST%,}]" >> "$GITHUB_OUTPUT"',
    `      - uses: ${checkout.repo}@${checkout.sha} # ${checkout.tag}`,
    '        with:',
    '          persist-credentials: false',
    ...(vendored ? driftSteps(apps, vendored) : []),
    ...showSteps(),
    '',
    '  build:',
    '    needs: plan',
    '    runs-on: ubuntu-24.04',
    '    environment: release',
    '    timeout-minutes: 40',
    // No max-parallel here: an approval covers only the jobs already waiting, so a limit would ask once per batch.
    '    strategy:',
    '      fail-fast: false',
    '      matrix:',
    '        app: ${{ fromJSON(needs.plan.outputs.apps) }}',
    '    defaults:',
    '      run:',
    '        shell: bash',
    '        working-directory: apps/${{ matrix.app }}',
    '    steps:',
    `      - uses: ${checkout.repo}@${checkout.sha} # ${checkout.tag}`,
    '        with:',
    '          persist-credentials: false',
    `      - uses: ${setupJava.repo}@${setupJava.sha} # ${setupJava.tag}`,
    '        with:',
    '          distribution: temurin',
    "          java-version: '17'",
    '      - name: Check the Gradle wrapper jar (before any Gradle run and before the key is on disk)',
    '        working-directory: apps/${{ matrix.app }}/android',
    `        run: echo "${ANDROID.gradleWrapperJarSha256}  gradle/wrapper/gradle-wrapper.jar" | sha256sum -c -`,
    '      - name: Restore the upload key (private file, never printed)',
    '        env:',
    `          KEY_B64: ${sec(S.keystoreB64)}`,
    '        run: |',
    '          umask 077',
    '          printf %s "$KEY_B64" | base64 -d > "$RUNNER_TEMP/upload.jks"',
    '      - name: Build the signed bundle and APK',
    '        working-directory: apps/${{ matrix.app }}/android',
    '        env:',
    `          ${SIGNING_ENV.keystore}: \${{ runner.temp }}/upload.jks`,
    `          ${SIGNING_ENV.keystorePassword}: ${sec(S.keystorePassword)}`,
    `          ${SIGNING_ENV.keyAlias}: ${sec(S.keyAlias)}`,
    `          ${SIGNING_ENV.keyPassword}: ${sec(S.keyPassword)}`,
    '        run: |',
    '          chmod +x gradlew',
    '          ./gradlew --no-daemon --console=plain bundleRelease assembleRelease',
    '      - name: Remove the upload key',
    '        if: always()',
    '        run: rm -f "$RUNNER_TEMP/upload.jks"',
    "      - name: Check the APK's certificate against the app config",
    '        run: |',
    '          BT=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)',
    '          GOT=$("$BT/apksigner" verify --print-certs android/app/build/outputs/apk/release/app-release.apk | grep -m1 "SHA-256 digest" | awk \'{print toupper($NF)}\')',
    '          WANT=$(node -e "const c=require(\'./app.config.json\');console.log(((c.android||{}).signingFingerprints||[]).map(f=>f.replace(/:/g,\'\')).join(\' \'))")',
    '          case " $WANT " in *" $GOT "*) echo "certificate matches the config";; *) echo "certificate does not match signingFingerprints" >&2; exit 1;; esac',
    `      - uses: ${uploadArtifact.repo}@${uploadArtifact.sha} # ${uploadArtifact.tag}`,
    '        with:',
    '          name: ${{ matrix.app }}-release',
    '          path: |',
    '            apps/${{ matrix.app }}/android/app/build/outputs/bundle/release/*.aab',
    '            apps/${{ matrix.app }}/android/app/build/outputs/apk/release/*.apk',
    '          retention-days: 7',
    '          if-no-files-found: error',
    '',
  ].join('\n');
}
