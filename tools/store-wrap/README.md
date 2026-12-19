# store-wrap

Puts a web app into the app stores from **one `app.config.json`**:

- **Android:** a Trusted Web Activity (TWA) Gradle project. The app opens the site full screen in the
  phone's Chrome engine (not a plain web view).
- **iOS:** a thin Capacitor shell that loads the live site, ready to build on a Mac.
- **Windows:** the settings for PWABuilder's Microsoft Store package (Microsoft's documented route for web apps),
  and a check of the package it returns before upload.
- **The site's `.well-known` files:** `assetlinks.json` (Android) and `apple-app-site-association` (iOS).

No dependencies; Node 22+. Each app keeps its own config (name, icons, address, colours, store IDs);
this repo holds no app names, addresses or keys. Apps use a pinned tag.

## Use

```
node bin/store-wrap.mjs check         app.config.json
node bin/store-wrap.mjs android       app.config.json --out <new folder>
node bin/store-wrap.mjs ios           app.config.json --out <new folder>
node bin/store-wrap.mjs windows       app.config.json --out <new folder>
node bin/store-wrap.mjs well-known    app.config.json --out <new folder>
node bin/store-wrap.mjs check-windows app.config.json <downloaded PWABuilder zip>
```

Exit codes: `0` ok, `1` config or package problem (every problem is listed), `2` usage or other error.
It never overwrites: `--out` must be a new or empty folder. Each project gets a `store-wrap.lock.json`
with the template version, the config's sha256 and every generated file's sha256.

## app.config.json

See [`examples/app.config.example.json`](examples/app.config.example.json).

| Setting | Meaning |
|---|---|
| `schema` | Always `1`. |
| `name` | Store and app name, up to 30 characters. |
| `shortName` | Name under the icon, up to 12 characters. |
| `startUrl` | `https` address the app opens. Its host must be `hosts[0]`. Must **not** contain `store_app`. |
| `hosts` | Host names the app may open full screen; the first is the main one. Each needs the `.well-known` files. |
| `themeColor`, `backgroundColor` | `#RRGGBB`. Status bar, splash and offline page. |
| `icon` | Square PNG, at least 512×512, relative to the config file. |
| `maskableIcon` | Optional square PNG with a safe zone; used as the Android adaptive icon. |
| `offline` | Optional texts for the iOS "no connection" page: `lang`, `title`, `message`, `retry`. English by default. |
| `android.packageId` | Play package name, e.g. `com.example.app`. It can never change after the first upload. |
| `android.versionCode`, `versionName` | Raise `versionCode` for every upload. |
| `android.linkExclude` | Optional paths (e.g. `"/admin"`) that links must **not** open in the app, matched by whole segments (`/admin` and `/admin/...`, not `/administer`). Honoured on Android 15+; older Android ignores it, so the site must still send those pages outside. |
| `android.signingFingerprints` | SHA-256 fingerprints (public) of the Play app-signing key and the upload key, for `assetlinks.json`. |
| `ios.bundleId`, `version`, `build` | App Store bundle ID and version. |
| `ios.teamId` | 10-character Apple team ID, for `apple-app-site-association`. |
| `ios.appStoreId` | Optional, once the store gives one. |
| `android.notificationIcon` | Optional, with `notifications: true`: a relative path to a square PNG (at least 96x96, 8-bit RGBA) holding the mark for the small icon, in any colour on a transparent or flat background. Use it when the app icon has no single clear mark. |
| `android.notifications` | Optional `true`: the site's web push shows as the app's own notifications (Chrome hands them to the app; Android 13+ asks the user first). Adds the notification permission, the library's delegation service (high-priority channel: notifications pop up and sound) and permission screen, and the app's own mark as the small icon: a white silhouette made from the maskable icon (else the plain icon), cropped to the mark. The mark is what differs from the icon's flat background; a see-through icon uses its opaque pixels. When no icon has one clear mark (none, or a photo-like icon), a plain white bell is used. On its first start the app asks for the notification permission once itself, then opens the site whatever the answer is (the site may already hold the permission in the browser and never ask). The site still needs working web push. |
| `android.shareTarget` | Optional: the app shows in the phone's share sheet and passes what was shared to the site, like the web manifest's `share_target`. `{ "action": "/share", "method": "POST", "enctype": "multipart/form-data", "params": { "title": "title", "text": "text", "url": "url", "files": [{ "name": "files", "accept": ["image/*"] }] } }`. `action` is a path on the main host. `method` must be POST (GET would put what was shared in the address and in server logs); `enctype` is application/x-www-form-urlencoded or multipart/form-data, and files need multipart/form-data. Shared files reach the browser read-only, per share, and `accept` lists MIME types only (Android ignores file extensions). The site's action page must accept the request. A new or changed share target needs a new build. `store-wrap new` fills it from the site's manifest `share_target` when that is POST on the main host. |
| `ios.linkExclude` | Optional paths that links must **not** open in the app, e.g. `"/admin/*"`. |
| `ios.extraHosts` | Optional other hosts the iOS web view may show inside the app (a shared sign-in host, a separate file or download host). They join the App-Bound Domains and `allowNavigation`, but get no app links, no shared credentials and no store header on fetch/XHR. The user-agent token `StoreApp/ios` is set for the whole web view, so extra hosts see it on every request: a site shown there must refuse digital sales to that token (Apple 3.1.1), or stay off this list. At most 10 App-Bound Domains in all. Without it, pages on other hosts open in Safari. |
| `ios.usage` | Optional purpose texts for device permissions a page may ask for: `camera`, `microphone`, `location` (while the app is open). Each becomes the matching Info.plist text Apple shows in its question; without one, iOS ends the app when a page asks. 10 to 200 characters of plain text, in the app's main language. Give only what the site really uses (review checks it). |
| `ios.plugins` | Optional native pieces the site may call inside the app (Apple 4.2: more than a web page). Now: `share` (the iOS share sheet, `window.Capacitor.Plugins.Share.share({ title, text, url })`). Exact pinned versions; the compile check proves each is in the iOS project. |
| `ios.push` | Optional iOS push: `{ "fallback": "New notification", "timeSensitive": false, "hosts": ["<app host>"] }`. Only `hosts` (default: the first app host) may ask for the token, on the default https port. The page calls `window.webkit.messageHandlers.storePush.postMessage({ op: "get" })` for `{ token, env, p256dh, auth }` (or `{ denied: true }`) and `{ op: "forget" }` on sign-out. The site encrypts each push to p256dh/auth as for web push (RFC 8291 aes128gcm) and sends `{"aps":{"alert":{"loc-key":"STORE_PUSH"},"mutable-content":1},"enc":"<record>"}` to Apple with its own APNs key. The Notification Service Extension shows title and body; `fallback` is shown if it cannot open the push. `timeSensitive` adds that entitlement (calls only). |
| `ios.privacyCover` | Optional `true`: when the app leaves the foreground (app switcher, home, incoming call) a plain cover in `backgroundColor` is laid over the window, so the system snapshot shows no page content; it is removed when the app is active again. iOS also marks the app inactive behind Control Centre, the notification shade and system prompts (including the push permission alert), so the page is briefly covered behind those too. For apps showing sensitive data. Android has no equivalent here: a Trusted Web Activity is drawn by the browser, so the app cannot set FLAG_SECURE. |
| `ios.openOutside` | Optional paths (e.g. `"/admin"`) the shell opens in Safari, matched by whole segments like `android.linkExclude`: same-origin `window.open` calls and link clicks are caught, and the native side checks host and path again. |
| `windows.packageName`, `publisher`, `publisherDisplayName` | Copied exactly from Partner Center → Product identity (`Package/Identity/Name`, `Package/Identity/Publisher` = `CN=…`, `Package/Properties/PublisherDisplayName`). Public values. |
| `windows.version` | `x.y.z.0`; the Store needs the last part to be 0. |
| `windows.language` | Optional package language, e.g. `bg-bg`; default `en-us`. |
| `windows.storeId` | Optional Store ID, once Partner Center gives one. |

## Windows: how it works

PWABuilder makes an MSIX that Windows opens through Edge (no program of its own). Only the **public** site
address and manifest go to PWABuilder; no key or password does. The Store re-signs the package on upload, so no
Windows signing key exists. `store-wrap windows` writes the PWABuilder settings and the steps;
`store-wrap check-windows` opens the downloaded zip and checks the name, publisher, version and display names
inside the package against the config, names the `.msixbundle` to upload, and warns never to upload the
`.sideload.msix`. The start URL carries `?store_app=windows`. Edge also sets `document.referrer` to
`app-info://platform/microsoft-store` on the first page load, so sites should accept either signal.

Unknown settings are refused, so typos can't pass. **Secrets are refused**: any setting named like a
password, token, key store or private key, and any value that looks like a key or certificate.

## The store-app marker

The wrapper adds `?store_app=<android|ios|windows>` to its **launch URL only**, never to the web
manifest's `start_url` (a plain web install must not enter store mode). On Android it is also added to
links that open the app. The site may keep it for the visit and hide what the store app should not show.
It is a display hint, **never a security boundary**: anything protected stays protected on the server.

The iOS shell also sends:
- the user-agent token `StoreApp/ios` on every request (page loads, form posts, images, API calls);
- the header `X-Store-App: ios` on the site's own `fetch`/`XMLHttpRequest` calls (same origin only, so
  other sites get no extra header and no CORS preflight). WKWebView can't add headers to page loads or
  form posts, so for those the site reads the user-agent token.

## store-check: a live site before the stores

    node bin/store-wrap.mjs store-check https://app.example.test/ --config app.config.json \
      [--privacy <url>] [--deletion <url>] [--delay <ms>]

Read-only: GET requests only, one at a time with a pause (300 ms by default), no sign-in, 15 s timeout and a 5 MB cap
per answer. One line per item: PASS, WARN, FAIL, SKIP or OWNER, with the store rule it maps to. Items: https, web
app manifest, 512 icon, maskable icon (corner colour, drawing within the 40% safe zone), assetlinks.json (no redirect,
JSON, the config's package and fingerprints), apple-app-site-association (once `ios.teamId` is set), privacy and
account-deletion pages (found on the start page or given), and three OWNER reminders (user content moderation,
reviewer account, digital goods). Exit 0 when nothing failed, 1 when an item failed, 2 on errors; usable in CI.

## new: a draft config from a live site

    node bin/store-wrap.mjs new https://app.example.test/ --id com.example.app --out <new folder> [--fingerprint <SHA-256>]

Reads the page's web app manifest (GET only, a pause between requests) and writes a DRAFT `app.config.json` plus the
512 and maskable icons: name, short name, start URL (store marker and #fragment removed), host, colours (#abc written
as #aabbcc), the given ID for Android and iOS, the share sheet. Link exclusions, extra hosts, push and permission
texts are left out on purpose for a person to add. Anything the draft breaks is printed as `fix:` (exit 1); missing
icons as `note:`. Then run `store-check` with `--config`.

## release-workflow: signed Android builds on GitHub

    node bin/store-wrap.mjs release-workflow --apps reader,notes --out <new folder>

Writes `.github/workflows/android-release.yml` for a private repo laid out as `apps/<app>/app.config.json` and
`apps/<app>/android/`. Started by hand only (Actions → android-release → Run, with `all` or a list of apps). A plan
job checks the list against the fixed app names; the build job runs in the environment **release**, restores the
upload key into a private temporary file, builds the signed AAB and APK, deletes the key (also on failure), checks
each APK's certificate against `android.signingFingerprints`, and keeps the files 7 days. Actions are pinned by
commit SHA; Linux runners.

One-time setup by the key holder (never through a session, a message or a log):
1. Repo Settings → Environments → New environment `release` → Required reviewers: only the key holder, with
   «Prevent self-review» left OFF (the key holder starts and approves the run); Deployment branches: the default
   branch only.
2. In that environment (not as repo secrets) add `UPLOAD_KEYSTORE_B64` (the keystore file, base64),
   `UPLOAD_KEYSTORE_PASSWORD`, `UPLOAD_KEY_ALIAS`, `UPLOAD_KEY_PASSWORD`.
3. Keep Play App Signing on: Google holds the app-signing key, so a leaked upload key can be reset.

One approval covers the whole run: every chosen app's signing job waits for `release` at the same time. The plan
job's summary lists the apps, their ids and versionCodes and the commit. Read it, and approve once all of them are
waiting. Re-running a failed app asks again.

With `--vendored tools/store-wrap` (a copy of the reviewed store-wrap tag in the repo, e.g. from `git archive`), the
plan job first regenerates each app's `android/` folder and the workflow with that copy and stops on any difference.
Its summary shows the vendored version and git tree hash: compare the tree with the reviewed tag's tree before
approving. Regenerate the projects with the same copy whenever it changes.


## Device checks (not covered by unit tests)

Before a release, on real phones. For Android, the generated `scripts/device-check.sh` does the measurable part over
USB (`adb`; one real phone, no emulator): verified links per host, which app opens each host and each `linkExclude`
path (strict on Android 15+; it really opens each link, closing the app first, so keep the phone unlocked), and launch. It then lists the checks to do by eye. If another program holds adb's port,
set `ANDROID_ADB_SERVER_PORT` to a free one.

Checks:
- **Android 15+ with `android.linkExclude`:** a link to an excluded path from another app opens Chrome, not the app.
  If the site redirects that path to one that is not excluded (such as a login page), Chrome hands it back to the
  app: keep such redirects inside the excluded paths.
- **Android 14 or older:** the same link opens the app (the exclusion is ignored); the site's store mode must then
  send the page outside. Check it lands in a Chrome tab, not a second copy of the app.
- **Inside the Android app:** `window.open(url, '_blank', 'noopener')` to an excluded path opens a Chrome tab,
  not a second copy of the app.
- **Links tapped inside the Android app** stay in the app, whatever `linkExclude` says (it only covers links from
  outside, such as e-mail). In store mode the site must hide those pages or open them with `window.open`.
- **iOS with `ios.openOutside`:** `window.open` and plain links to those paths open Safari; other pages stay in the app.
- Full screen (no address bar) once `assetlinks.json` is live; status bar icons readable on the theme colour.

## Signing

- **Android:** use Google Play App Signing: Google holds the release key. The release build reads the
  **upload** key from four environment variables (`STORE_WRAP_UPLOAD_KEYSTORE`,
  `STORE_WRAP_UPLOAD_KEYSTORE_PASSWORD`, `STORE_WRAP_UPLOAD_KEY_ALIAS`, `STORE_WRAP_UPLOAD_KEY_PASSWORD`).
  Without them it builds unsigned. Keys never go in a config, a generated folder or a repo.
- **Signed build by the key holder:** `scripts/build-signed.ps1` (generated) runs in the key holder's own PowerShell
  window. It asks for the password hidden, sets the four variables only for that build, removes them afterwards, and
  refuses a key store inside the project folder or inside any git working tree (junctions and symbolic links are
  resolved first). Output: a release APK (phone test) and an app bundle (Play).
- **Fingerprints:** `store-wrap fingerprint <public certificate> [--config app.config.json]` prints the SHA-256 for
  `android.signingFingerprints` / `assetlinks.json` from the **public** certificate only
  (`keytool -exportcert -rfc`). It refuses any file that holds a private key and never opens a key store.
- **iOS:** Xcode signs with the developer account; no certificate goes in the shell's folder.

## Build tools

Generated projects fetch only these, at exact versions (`lib/versions.mjs`):
Gradle 9.8.2 (sha256 pinned), Android Gradle plugin 9.5.1, androidbrowserhelper 2.7.4 (Android SDK 36, minSdk 24,
JDK 17). Every Gradle download (plugins, libraries, their POMs; aapt2 for Windows, macOS and Linux) must match a
SHA-256 in the generated `gradle/verification-metadata.xml`; a changed or unknown artifact stops the build.
Capacitor 8.5.3 (`@capacitor/core`, `@capacitor/ios`, `@capacitor/cli`).
iOS compile check (generated `.github/workflows/ios-check.yml`, manual runs only): runner macos-15, Node 22.23.5,
actions/checkout and actions/setup-node pinned by commit, xcodeproj gem 1.28.1.
Changing one is a new tag with a CHANGELOG line.

## Tests

```
npm test
```

Tests use made-up names, hosts and IDs only.

## Licence

See [LICENSE](LICENSE): use only, no resharing or resale.
