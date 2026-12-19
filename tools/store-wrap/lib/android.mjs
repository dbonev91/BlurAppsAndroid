// Generates an Android Trusted Web Activity (TWA) Gradle project from one config.
// The app opens the site in the user's Chrome engine, full screen, once the site's
// /.well-known/assetlinks.json names this app (see wellknown.mjs).

import { readFileSync } from 'node:fs';
import { ANDROID, TEMPLATE_VERSION } from './versions.mjs';
import { launchUrl, MARKER_PARAM } from './marker.mjs';
import { xml, androidString, groovy } from './escape.mjs';
import { deviceCheckScript } from './device-check.mjs';
import { buildSignedScript } from './build-signed.mjs';
import { SIGNING_ENV } from './signing-env.mjs';
import { pngCornerColour, pngSilhouette } from './png.mjs';

export { SIGNING_ENV };

function assetStatements(hosts) {
  return JSON.stringify(hosts.map((h) => ({
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'web', site: `https://${h}` },
  })));
}

// Paths that links must not open in the app. Android 15+ honours these groups; older versions ignore
// them and the app claims every path, so the site must still send those pages outside (store mode).
// Whole path segments only: "/manage" leaves out /manage and /manage/..., not /managed. Every rule inside one
// group must match, so the exact path and the subtree each get their own group.
// Android 15 checks the groups in order, takes the first that matches, and refuses a link that matches none,
// so an allow-all group closes the list. Without it no link would open the app.
function excludeGroup(paths) {
  if (!paths || paths.length === 0) return '';
  const group = (allow, attr, value) => `
                <uri-relative-filter-group android:allow="${allow}">
                    <data android:${attr}="${xml(value)}" />
                </uri-relative-filter-group>`;
  return paths.map((p) => group('false', 'path', p) + group('false', 'pathPrefix', `${p}/`)).join('')
    + group('true', 'pathPattern', '.*');
}

// Web push from the site, shown as this app's notifications (Android 13+ asks the user first).
// The library's delegation service lets Chrome hand notifications and the permission question to the app.
// USE_HIGH_PRI_NOTIFICATIONS: without it the library re-creates its channel at DEFAULT importance on every
// notification (no pop-up); with it the channel is HIGH and an older DEFAULT channel is replaced.
function notifyPermission(a) {
  return a.notifications ? `
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />` : '';
}

function notifyParts(a) {
  if (!a.notifications) return '';
  return `

        <service
            android:name="com.google.androidbrowserhelper.trusted.DelegationService"
            android:enabled="true"
            android:exported="true">
            <meta-data android:name="android.support.customtabs.trusted.SMALL_ICON" android:resource="@drawable/ic_notification" />
            <meta-data android:name="androidx.browser.trusted.USE_HIGH_PRI_NOTIFICATIONS" android:value="true" />
            <intent-filter>
                <action android:name="android.support.customtabs.trusted.TRUSTED_WEB_ACTIVITY_SERVICE" />
                <category android:name="android.intent.category.DEFAULT" />
            </intent-filter>
        </service>

        <activity
            android:name="com.google.androidbrowserhelper.trusted.NotificationPermissionRequestActivity"
            android:exported="false" />`;
}

// A plain bell, used only when the app's icons have no clear mark. Android draws small notification icons as a
// white silhouette, so a colour icon would show as a blob.
function notificationIcon() {
  return `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#FFFFFFFF"
        android:pathData="M12,22a2,2 0,0 0,2 -2h-4a2,2 0,0 0,2 2zM18,16v-5a6,6 0,0 0,-12 0v5l-2,2v1h16v-1z" />
</vector>
`;
}

// The share sheet: the library reads the share target from this string and sends what was shared to the site's
// action address as a POST form (the config refuses GET). Text and links come as text/plain; files only when the site takes them.
function shareTargetJson(cfg) {
  const st = cfg.android.shareTarget;
  // Only ever the main host (the config refuses anything but a path), with the store-app marker like the launch URL.
  const out = { action: launchUrl(`https://${cfg.hosts[0]}${st.action}`, 'android'), method: 'POST' };
  if (st.enctype) out.enctype = st.enctype;
  out.params = st.params;
  return JSON.stringify(out);
}

function shareParts(a) {
  const st = a.shareTarget;
  if (!st) return '';
  const types = st.params.files ? [...new Set(st.params.files.flatMap((f) => f.accept))] : [];
  const files = types.length ? `
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <action android:name="android.intent.action.SEND_MULTIPLE" />
                <category android:name="android.intent.category.DEFAULT" />${types.map((t) => `
                <data android:mimeType="${xml(t)}" />`).join('')}
            </intent-filter>` : '';
  // A site that takes only files would lose shared text, so the app is offered for text only when the site reads it.
  const takesText = ['title', 'text', 'url'].some((k) => st.params[k] !== undefined);
  const text = takesText ? `
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>` : '';
  return `
            <meta-data android:name="android.support.customtabs.trusted.METADATA_SHARE_TARGET" android:resource="@string/shareTarget" />${text}${files}`;
}

function manifest(cfg) {
  const a = cfg.android;
  const linkFilters = cfg.hosts.map((h) => `
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="${xml(h)}" />${excludeGroup(a.linkExclude)}
            </intent-filter>`).join('');
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by store-wrap ${TEMPLATE_VERSION}. Edit app.config.json and generate again instead of editing this file. -->
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />${notifyPermission(a)}

    <application
        android:label="@string/appName"
        android:icon="@mipmap/ic_launcher"
        android:allowBackup="false"
        android:supportsRtl="true"
        android:manageSpaceActivity="com.google.androidbrowserhelper.trusted.ManageDataLauncherActivity"
        android:theme="@android:style/Theme.Translucent.NoTitleBar">

        <meta-data android:name="asset_statements" android:resource="@string/assetStatements" />

        <!-- Required: the launcher enables this screen for its site-settings shortcut on first start. -->
        <activity
            android:name="com.google.androidbrowserhelper.trusted.ManageDataLauncherActivity"
            android:exported="false">
            <meta-data android:name="android.support.customtabs.trusted.MANAGE_SPACE_URL" android:value="@string/launchUrl" />
        </activity>

        <activity
            android:name="${xml(a.packageId)}.StoreLauncherActivity"
            android:label="@string/launcherName"
            android:exported="true"
            android:launchMode="singleTask">
            <meta-data android:name="android.support.customtabs.trusted.DEFAULT_URL" android:value="@string/launchUrl" />
            <meta-data android:name="android.support.customtabs.trusted.STATUS_BAR_COLOR" android:resource="@color/themeColor" />
            <meta-data android:name="android.support.customtabs.trusted.NAVIGATION_BAR_COLOR" android:resource="@color/backgroundColor" />
            <meta-data android:name="android.support.customtabs.trusted.SPLASH_IMAGE_DRAWABLE" android:resource="@drawable/splash" />
            <meta-data android:name="android.support.customtabs.trusted.SPLASH_SCREEN_BACKGROUND_COLOR" android:resource="@color/backgroundColor" />
            <meta-data android:name="android.support.customtabs.trusted.SPLASH_SCREEN_FADE_OUT_DURATION" android:value="300" />
            <meta-data android:name="android.support.customtabs.trusted.FALLBACK_STRATEGY" android:value="customtabs" />
            <meta-data android:name="android.support.customtabs.trusted.ADDITIONAL_TRUSTED_ORIGINS" android:resource="@array/additionalTrustedOrigins" />

            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>${linkFilters}${shareParts(a)}
        </activity>${notifyParts(a)}
    </application>

    <queries>
        <intent>
            <action android:name="android.support.customtabs.action.CustomTabsService" />
        </intent>
    </queries>
</manifest>
`;
}

// Adds the marker to every URL the app is opened with (the launcher and links into the app),
// so the site sees store mode even when the app starts from a link.
function launcherActivity(cfg) {
  const pkg = cfg.android.packageId;
  const hosts = cfg.hosts.map((h) => `"${h}"`).join(', ');
  const ask = Boolean(cfg.android.notifications);
  return `// Generated by store-wrap ${TEMPLATE_VERSION}. Edit app.config.json and generate again instead of editing this file.
package ${pkg};

${ask ? `import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
` : ''}import android.net.Uri;
import com.google.androidbrowserhelper.trusted.LauncherActivity;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

public class StoreLauncherActivity extends LauncherActivity {
    static final String MARKER = "${MARKER_PARAM}";
    static final String PLATFORM = "android";
    static final Set<String> HOSTS = new HashSet<>(Arrays.asList(${hosts}));

${ask ? `    // The site may already hold the notification permission in the browser, so it never asks, and Android 13+
    // then drops its notifications silently. So the app asks once, on its first start, and then opens the site
    // whatever the answer is. The flag is stored before asking, so the question never comes twice.
    static final String POST_NOTIFICATIONS = "android.permission.POST_NOTIFICATIONS";
    static final String ASKED = "askedNotifications";
    static final int ASK_NOTIFICATIONS = 4711;
    // Only the activity that asked opens the site with the answer: one rebuilt while the question is open
    // (rotation, dark mode) has already opened it.
    private boolean askingNotifications;

    @Override
    protected boolean shouldLaunchImmediately() {
        if (Build.VERSION.SDK_INT < 33) return true;
        if (checkSelfPermission(POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return true;
        SharedPreferences prefs = getSharedPreferences("store-wrap", MODE_PRIVATE);
        if (prefs.getBoolean(ASKED, false)) return true;
        prefs.edit().putBoolean(ASKED, true).apply();
        askingNotifications = true;
        requestPermissions(new String[] { POST_NOTIFICATIONS }, ASK_NOTIFICATIONS);
        return false;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == ASK_NOTIFICATIONS && askingNotifications) {
            askingNotifications = false;
            launchTwa();
        }
    }

` : ''}    @Override
    protected Uri getLaunchingUrl() {
        return withMarker(super.getLaunchingUrl());
    }

    // A display hint for the site only; it is never a security boundary.
    static Uri withMarker(Uri uri) {
        if (uri == null || !"https".equals(uri.getScheme()) || !HOSTS.contains(uri.getHost())) return uri;
        Uri.Builder b = uri.buildUpon().clearQuery();
        for (String name : uri.getQueryParameterNames()) {
            if (MARKER.equals(name)) continue;
            for (String value : uri.getQueryParameters(name)) b.appendQueryParameter(name, value);
        }
        return b.appendQueryParameter(MARKER, PLATFORM).build();
    }
}
`;
}

function strings(cfg) {
  return `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="appName">${androidString(cfg.name)}</string>
    <string name="launcherName">${androidString(cfg.shortName)}</string>
    <string name="launchUrl" translatable="false">${androidString(launchUrl(cfg.startUrl, 'android'))}</string>
    <string name="assetStatements" translatable="false">${androidString(assetStatements(cfg.hosts))}</string>${cfg.android.shareTarget ? `
    <string name="shareTarget" translatable="false">${androidString(shareTargetJson(cfg))}</string>` : ''}
</resources>
`;
}

function colors(cfg, icons) {
  // The adaptive icon's margin: the maskable icon's own corner colour, else the background colour.
  const iconBg = (icons && icons.maskableIcon && pngCornerColour(icons.maskableIcon)) || cfg.backgroundColor;
  return `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="themeColor">${cfg.themeColor}</color>
    <color name="backgroundColor">${cfg.backgroundColor}</color>
    <color name="ic_launcher_background">${iconBg}</color>
</resources>
`;
}

function arrays(cfg) {
  const items = cfg.hosts.slice(1).map((h) => `        <item>https://${xml(h)}</item>`).join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string-array name="additionalTrustedOrigins">${items ? `\n${items}\n    ` : ''}</string-array>
</resources>
`;
}

// A web maskable icon keeps its content in the middle 80% of the image; an adaptive icon shows only the middle
// 72 of its 108dp. So the whole image is inset by 18/108 (16.667%) to fill exactly the visible part, and the margin that some
// launchers show (moving layers, larger masks) is the icon's own corner colour, flat. A full-size copy of the image
// there showed slivers of a large glyph around the inset one. The inset is a share, not 18dp: a fixed one stays 18dp
// when the system draws the icon small (a brief notification pop-up), and the mark shrinks to a dot. A share needs
// Android 8 (API 26), so only the icon in mipmap-anydpi-v26 may use this drawable.
function adaptiveIcon() {
  return `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
</adaptive-icon>
`;
}

function adaptiveForeground() {
  return `<?xml version="1.0" encoding="utf-8"?>
<inset xmlns:android="http://schemas.android.com/apk/res/android"
    android:drawable="@drawable/ic_maskable"
    android:inset="16.667%" />
`;
}

function appBuildGradle(cfg) {
  const a = cfg.android;
  const e = SIGNING_ENV;
  return `// Generated by store-wrap ${TEMPLATE_VERSION}. Edit app.config.json and generate again instead of editing this file.
plugins {
    id 'com.android.application'
}

// The upload key is read from environment variables at build time (names only here).
// Without them the release bundle is built unsigned. With Play App Signing, Google holds the release key.
def uploadKeystore = System.getenv('${e.keystore}')

android {
    namespace = '${groovy(a.packageId)}'
    compileSdk = ${ANDROID.compileSdk}

    defaultConfig {
        applicationId = '${groovy(a.packageId)}'
        minSdk = ${ANDROID.minSdk}
        targetSdk = ${ANDROID.targetSdk}
        versionCode = ${a.versionCode}
        versionName = '${groovy(a.versionName)}'
    }

    signingConfigs {
        upload {
            if (uploadKeystore) {
                storeFile = file(uploadKeystore)
                storePassword = System.getenv('${e.keystorePassword}')
                keyAlias = System.getenv('${e.keyAlias}')
                keyPassword = System.getenv('${e.keyPassword}')
            }
        }
    }

    buildTypes {
        release {
            minifyEnabled = false
            if (uploadKeystore) {
                signingConfig = signingConfigs.upload
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_${ANDROID.javaVersion}
        targetCompatibility = JavaVersion.VERSION_${ANDROID.javaVersion}
    }
}

dependencies {
    implementation 'com.google.androidbrowserhelper:androidbrowserhelper:${ANDROID.browserHelper}'
}
`;
}

function rootBuildGradle() {
  return `// Generated by store-wrap ${TEMPLATE_VERSION}.
plugins {
    id 'com.android.application' version '${ANDROID.agp}' apply false
}
`;
}

function settingsGradle(cfg) {
  return `// Generated by store-wrap ${TEMPLATE_VERSION}.
pluginManagement {
    repositories {
        google()
        mavenCentral()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = '${groovy(cfg.android.packageId)}'
include ':app'
`;
}

// SHA-256 of every artifact the build downloads, from a real build of a generated project (plus aapt2 for every
// build OS). Regenerate it whenever ANDROID versions change: gradlew --write-verification-metadata sha256 ...
function verificationMetadata() {
  return readFileSync(new URL('./android-verification-metadata.xml', import.meta.url), 'utf8');
}

function wrapperProperties() {
  return `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-${ANDROID.gradle}-bin.zip
distributionSha256Sum=${ANDROID.gradleSha256}
validateDistributionUrl=true
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`;
}

function gradleProperties() {
  return `org.gradle.jvmargs=-Xmx2g -Dfile.encoding=UTF-8
android.useAndroidX=true
`;
}

function readme(cfg) {
  const e = SIGNING_ENV;
  return `# Android app (Trusted Web Activity)

Generated by store-wrap ${TEMPLATE_VERSION} for \`${cfg.android.packageId}\`. Don't edit by hand: change app.config.json and generate again.

## Build tools (exact versions, nothing else is fetched)
- JDK ${ANDROID.javaVersion} or newer, Android SDK platform ${ANDROID.compileSdk}
- Gradle ${ANDROID.gradle} (sha256 pinned in gradle/wrapper/gradle-wrapper.properties)
- Android Gradle plugin ${ANDROID.agp}, androidbrowserhelper ${ANDROID.browserHelper}

## Build
1. Create the wrapper once with a Gradle ${ANDROID.gradle} install:
   \`gradle wrapper --gradle-version ${ANDROID.gradle} --gradle-distribution-sha256-sum ${ANDROID.gradleSha256}\`
2. Unsigned bundle: \`./gradlew bundleRelease\`
3. Signed with the upload key: set ${e.keystore}, ${e.keystorePassword}, ${e.keyAlias} and ${e.keyPassword}
   in the shell (never in a file in this folder), then \`./gradlew bundleRelease\`.
   The bundle is in app/build/outputs/bundle/release/.

## Before the app opens full screen
The site must serve /.well-known/assetlinks.json on every host below, naming this package and the
SHA-256 fingerprints of the Play app-signing key and the upload key (\`store-wrap well-known\` writes it).
Until then Chrome shows an address bar.

Hosts: ${cfg.hosts.join(', ')}
Launch URL: ${launchUrl(cfg.startUrl, 'android')}
`;
}

// Returns { relativePath: string | Buffer } for the whole project.
export function androidProject({ config: cfg, icons }) {
  if (!cfg.android) throw new Error('config has no android section');
  const pkgPath = cfg.android.packageId.split('.').join('/');
  const res = 'app/src/main/res';
  const files = {
    'README.md': readme(cfg),
    '.gitignore': '.gradle/\nbuild/\nlocal.properties\n*.jks\n*.keystore\n',
    'settings.gradle': settingsGradle(cfg),
    'build.gradle': rootBuildGradle(),
    'gradle.properties': gradleProperties(),
    'gradle/wrapper/gradle-wrapper.properties': wrapperProperties(),
    'gradle/verification-metadata.xml': verificationMetadata(),
    'app/build.gradle': appBuildGradle(cfg),
    'scripts/device-check.sh': deviceCheckScript(cfg),
    'scripts/build-signed.ps1': buildSignedScript(cfg),
    'app/src/main/AndroidManifest.xml': manifest(cfg),
    [`app/src/main/java/${pkgPath}/StoreLauncherActivity.java`]: launcherActivity(cfg),
    [`${res}/values/strings.xml`]: strings(cfg),
    [`${res}/values/colors.xml`]: colors(cfg, icons),
    [`${res}/values/arrays.xml`]: arrays(cfg),
    [`${res}/mipmap-xxxhdpi/ic_launcher.png`]: icons.icon,
    [`${res}/drawable-nodpi/splash.png`]: icons.icon,
  };
  if (icons.maskableIcon) {
    files[`${res}/drawable-nodpi/ic_maskable.png`] = icons.maskableIcon;
    files[`${res}/mipmap-anydpi-v26/ic_launcher.xml`] = adaptiveIcon();
    files[`${res}/drawable/ic_launcher_foreground.xml`] = adaptiveForeground();
  }
  if (cfg.android.notifications) {
    // The app's own mark as the small icon: the named silhouette, else the maskable icon's mark, else the plain
    // icon's; the bell only when none has one clear mark.
    const sources = icons.notificationIcon ? [icons.notificationIcon] : [icons.maskableIcon, icons.icon];
    const mark = sources.filter(Boolean).map((b) => pngSilhouette(b)).find(Boolean);
    if (mark) files[`${res}/drawable-nodpi/ic_notification.png`] = mark;
    else files[`${res}/drawable/ic_notification.xml`] = notificationIcon();
  }
  return files;
}
