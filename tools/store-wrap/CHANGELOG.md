# Changelog

## 0.23.0 (2026-12-19)

- `release-workflow`: no `max-parallel`, so all chosen apps wait for the `release` environment together and one approval
  covers the run. The plan job first shows each app's id and versionCode and the commit in the run summary. With the limit of 2, the key holder was asked again for every two apps. The environment, its reviewer,
  the secrets and every check are unchanged.

## 0.22.1 (2026-12-19)

- The Android adaptive icon's inset is a share of the icon (16.667%, 18 of 108dp) instead of a fixed 18dp. Where the
  system draws the icon small, such as Samsung's "Brief" notification pop-up, the fixed inset left a dot instead of the
  mark. At the full 108dp size nothing changes. 0.22.0 changed the notification small icon, which that pop-up does not
  use. Proven on a phone with two test apps that differed only in the inset.

## 0.22.0 (2026-12-15)

- Android notifications show the app's own mark as the small icon instead of a plain bell: a white silhouette made
  at generate time from the maskable icon (else the plain icon), cropped to the mark with a small margin, 96x96 in
  `drawable-nodpi/ic_notification.png`. The mark is every opaque pixel that differs clearly from the background (the
  commonest colour on a ring 8% in from the edge), or every opaque pixel of a see-through icon. With no clear mark
  (under 0.5% or over 60% of the icon) the plain bell stays. The manifest still names `@drawable/ic_notification`.
- `android.notificationIcon` (optional): the mark as its own PNG, for an icon with no single clear mark.
- `png.mjs`: `pngEncode` (deterministic 8-bit RGBA writer) and `pngSilhouette`.
- `store-wrap new` takes the site's manifest `share_target` over as `android.shareTarget` (POST on the main host with a
  plain path; file extensions dropped with a note). A GET one, one on another host or with a query is left out, and
  the notes say why. Only an https action is taken (SharedSecurity).
- `store-wrap new` always notes that `android.notifications` is off and when to turn it on, so a site that sends push
  is not wrapped with its notifications showing as the browser's (SharedOrchestrator).
- Icons and the notification mark that are links must also lead inside the config's folder (checked on the real path;
  SharedSecurity).

## 0.21.0 (2026-12-11, cleared by SharedOrchestrator and SharedSecurity)

- `android.shareTarget`: the app appears in the phone's share sheet and passes what was shared to the site. Same
  shape as the web manifest's `share_target` (`action` is a path on the main host; `method`, `enctype`, `params`
  with `title`, `text`, `url`, `files`). The project gets the library's share-target metadata, a `text/plain` SEND
  filter when the site reads title, text or url, and a SEND + SEND_MULTIPLE filter with the accepted MIME types when it
  takes files. Files need POST with multipart/form-data; file extensions are refused because Android matches MIME types only.
  The action is only ever the main host (anything but a plain path is refused) and carries the store-app marker, like
  the launch URL, so the page that takes the share still knows it is in the app.
  POST only: GET is refused, because it would put shared text and links in the query string and so in access logs.
  Shared files reach the browser read-only, per share (library reviewed at 2.7.4; a test stops a version change until
  that is re-checked).
- README: the iOS privacy cover also shows behind Control Centre, the notification shade and system prompts.

## 0.20.0 (2026-12-07, cleared)

- `ios.privacyCover`: the iOS shell covers its window with the app's background colour and icon when it leaves the
  foreground, so the app switcher shows no content.
- Android dependency verification: the Linux build's extra metadata files (7 BOM and parent poms), checked against
  Maven Central.

## 0.19.2 (2026-12-06, for review)

- Fix: 0.19.1's `gradlew.bat` check piped the file and the checksum list into one `sha256sum -c -`, so it always
  failed (safe: every app was refused). It now compares the hash directly. Found by running the check on a clean
  clone before first use.
- LICENSE: the shared licence block's new heading wording (terms unchanged).

## 0.19.1 (2026-12-06, superseded by 0.19.2)

- Found on the first real repo: the Gradle wrapper (`gradlew`, `gradlew.bat`, `gradle-wrapper.jar`) is written by
  `gradle wrapper`, not by the generator, so 0.19.0's drift check refused it. Exactly those three paths are now taken
  out of the file-list comparison and must match pinned sha256 values instead (`ANDROID.gradlewSha256`,
  `gradlewBatSha256` with carriage returns removed, and the jar's published hash).

## 0.19.0 (2026-12-06, superseded by 0.19.1)

- **`release-workflow --vendored <folder>`:** with a copy of store-wrap kept in the repo, the plan job (no secrets,
  no environment) regenerates every app's Android project and the workflow itself and fails on any difference: a
  changed file, a missing file, any added file, and by name any added Gradle file. The run summary shows the vendored
  version, its git tree hash and a sha256 over its files, so the approver can compare them with the reviewed tag.
  This catches drift and unreviewed edits; it is not a lock against someone who can also change the vendored copy.

## 0.18.1 (2026-12-06, cleared)

- From the 0.18.0 review: the release workflow checks `gradle/wrapper/gradle-wrapper.jar` against Gradle's published
  sha256 (`ANDROID.gradleWrapperJarSha256`, 9.8.2) before any Gradle run and before the key is on disk.
- README: «Prevent self-review» stays off (the key holder is the only reviewer).

## 0.18.0 (2026-12-06, cleared)

- **New `release-workflow --apps … --out …`:** a manual GitHub Actions workflow for signed Android builds. Plan job
  (no secrets) checks the chosen apps against a fixed list, input via env only; build job in the protected
  environment `release`; the key restored with umask 077 to the runner temp folder, never printed, removed with
  `if: always()`; each APK's certificate checked against the config before upload; artifacts 7 days; actions pinned
  by SHA; Linux runners. README has the key holder's one-time setup.

## 0.17.0 (2026-12-06, cleared)

- **New `new <url> --id <id> --out <folder>`:** a draft app.config.json + icons from a live site's manifest (GET only,
  paced). Leaves link exclusions, extra hosts, push and permission texts for review; prints `fix:` for broken rules
  (exit 1) and `note:` for missing icons. Refuses plain http (except an explicit test flag) and a non-empty folder.
- store-check exports its GET helper and attribute reader for reuse.

## 0.16.0 (2026-12-06, cleared)

- **New `store-check <url>`:** a read-only look at a live site before the stores (GET only, a pause between requests,
  no sign-in, timeout and size cap). PASS/WARN/FAIL/SKIP/OWNER per item with the store rule it maps to; exit 1 when
  an item failed, for CI. See the README section.
- `lib/png.mjs`: `pngPixels` (8-bit RGB/RGBA, all five row filters) and `pngReach` (how far the drawing reaches from
  the centre); inflate is capped at 64 MB (0.15.2 review nit).
- The CLI's `main` returns a promise for `store-check`; the bin waits for it.

## 0.15.2 (2026-12-06, cleared)

- **Android icon fix:** the adaptive icon's background layer was the full-size maskable image behind the inset copy.
  Launchers that show more than the middle 72dp (seen on a Samsung phone) showed slivers of a large glyph around the
  icon. The background is now a flat colour: the maskable icon's own top-left pixel (8-bit RGB/RGBA, opaque), else
  `backgroundColor`. New `pngCornerColour` in lib/png.mjs; tests for RGB, RGBA, see-through and other kinds.
- From the 0.15.1 review: an extra host in `ios.files.hosts` must be a subdomain of one of `config.hosts`
  (third-party sign-in, payment or CDN hosts are refused).

## 0.15.1 (2026-12-05, cleared)

- **SharedSecurity C1:** StoreFiles implements both decide-policy variants (plain and preferences) with the same
  download gate and never hands them, the response decision or the didBecome callbacks to Capacitor's delegate
  through responds/forwardingTarget. A compile check (FakeInner, only the preferences variant) is typechecked in CI.
- **SharedSecurity C2:** downloads and print are gated on the app's own hosts (`config.hosts`), not the extra hosts.
  New `ios.files.hosts` widens or narrows it, only to hosts the app shows. The README names the hosts.
- Nits: tmp/store-files is cleared at start; the folder is FileProtectionType.complete; a download over 200 MB is
  stopped (announced size, then while it arrives); share sheets queue, one at a time.

## 0.15.0 (2026-12-05, use 0.15.1: two conditions)

- **iOS downloads:** WKWebView does not save `<a download>`, `blob:`/`data:` links or attachment responses by itself.
  Every shell now has `native/StoreFiles.swift`: it wraps Capacitor's navigation delegate (everything it does not
  handle is forwarded), turns those into WKDownloads, saves each into its own temporary folder under a cleaned name
  (last path part, no control or direction characters, no leading dots, at most 120 characters, else "download"),
  hands the file to the share sheet ("Save to Files") and deletes it when the sheet closes or the download fails.
  Only pages on the app's own https hosts (default port) may download; a `blob:` is judged by the page that made it.
- **iOS print:** `window.print()` does nothing in WKWebView. A main-frame user script points it at a `storePrint`
  handler, which opens the system print dialog for the page (main frame on the app's own hosts only, one at a time).
- The compile check also requires `StoreFiles.o`. Device proof (a blob download, an attachment, printing) waits for
  the first TestFlight build. Android needs nothing: the browser does both.

## 0.14.2 (2026-12-05, cleared)

- **Bug fix (iOS push):** Capacitor's NotificationRouter makes itself the notification delegate when the bridge starts
  (`ios.handleApplicationNotifications` defaults to true), replacing the shell's handler set in willFinishLaunching.
  Taps on a push and banners while the app is open would never reach the shell. With `ios.push`, the generated
  capacitor.config.json now sets `ios.handleApplicationNotifications: false`. Found by reading Capacitor 8.5.3's
  source (NotificationRouter.swift, CAPInstanceDescriptor.m). Test added; a device proof waits for TestFlight.
- From the 0.14.1 review: the README's Push section names the push hosts and the default port; U+061C is in the
  extension's direction-mark list (already covered by controlCharacters; harmless).

## 0.14.1 (2026-12-05, cleared; use 0.14.2)

- **SharedSecurity condition:** `storePush` now answers only the push hosts, `ios.push.hosts` (default: the first
  app host; each must be in `hosts`), and only on the default https port. Script on another app host can no longer
  register the phone.
- The extension cuts title (200) and body (1000) and drops control and direction-changing characters; records with
  rs < 18 are refused; keys are never read or written outside the shared Keychain group.
- Review notes from 0.14.0: the notification delegate is set in willFinishLaunching, and a tap on a cold start waits
  for the web view; each token request has its own 20 s deadline; the README tells the site to delete the server
  subscription on sign-out, how `env` is chosen, and that the app's default Keychain group changes.
- **Minimum iOS 16.0** for the app and the extension (form.requestSubmit, used by sites' sign-out code).
- Compile check: fails if the test vector is inside the built app.
- Proven on GitHub's Macs: 10/10 green; the five push apps each opened both test vectors.

## 0.14.0 (2026-12-05, cleared with conditions; use 0.14.1)

- iOS push (optional `ios.push`: `fallback` text, optional `timeSensitive`). A web view gets no web push, so the
  shell registers with Apple and answers the page through the `storePush` message handler (`{op:"get"}` gives
  `{ token, env, p256dh, auth }` or `{ denied: true }`; `{op:"forget"}` deletes the keys). Only main-frame https
  pages of the app's own hosts are answered; extra hosts are refused. The install's P-256 key and auth secret are
  made once and kept in the Keychain group shared with the extension (this device only, after first unlock).
- A Notification Service Extension target (`StorePush`, `<bundle>.push`) opens the push's `enc` record
  (RFC 8291 aes128gcm, the web-push scheme) on the phone and shows title and body; anything else falls back to the
  app's `STORE_PUSH` text, never partial or raw content. A tap opens a same-site path in the app. The encrypted
  record is dropped from what is shown. No Apple key is in the shell.
- Entitlements: `aps-environment`, the keychain group, and time-sensitive only when asked.
- Compile check: builds the extension, and opens a shipped test vector with the shell's own Swift decrypt code.
- Plugin check matches package names literally (`grep -qF`), from the 0.13.0 review.
- Proven on GitHub's Macs: 10 shells green, five with push; each opened its vector (and a second, independent one).

## 0.13.0 (2026-12-05, for review)

- iOS: new optional `ios.plugins`, a list of native pieces the site may call from the app. First one: `share`
  (`@capacitor/share` 8.0.3, exact pin, same major as Capacitor). The page calls
  `window.Capacitor.Plugins.Share.share({ title, text, url })` when it exists; the README says how. Unknown names and
  duplicates are refused; apps without the setting are unchanged.
- iOS compile check: a new step proves every plugin in package.json is in the iOS project (`npx cap ls ios`).
  Proven on GitHub's Macs with 10 shells (all green, plugin listed). Tests added.

## 0.12.0 (2026-12-05, for review)

- iOS: new optional `ios.usage` with purpose texts for `camera`, `microphone` and `location` (while in use). They go
  into Info.plist (`NSCameraUsageDescription`, `NSMicrophoneUsageDescription`, `NSLocationWhenInUseUsageDescription`)
  through the setup script and the plist additions. Without a text, iOS ends the app as soon as a page asks for that
  device. Texts are 10 to 200 characters of plain text (no quotes, `, backticks, backslashes, `<`, `>`, `&` or
  line breaks), so they are always safe inside the script and the XML. No text, no key: apps that need none are
  unchanged. Tests added.

## 0.11.1 (2026-12-05, for review)

- Review nit from 0.11.0: only the activity that asked for the notification permission opens the site with the
  answer. An activity rebuilt while the question is open (rotation, dark mode) has already opened it, so the site no
  longer opens twice. Test added.

## 0.11.0 (2026-12-05, for review)

- Android **notifications: the app asks for the permission itself**, once, on its first start (Android 13+), then
  opens the site whatever the answer is. Found on a real phone: when the browser already held the site's
  notification permission, the site never asked, the app never got Android's permission, and every notification was
  dropped silently. The "asked" flag is stored before asking, so the question never comes twice. Projects without
  `android.notifications` are unchanged.
- Android **notifications: high-priority channel** (`androidx.browser.trusted.USE_HIGH_PRI_NOTIFICATIONS` on the
  delegation service). Without it, androidbrowserhelper re-creates its channel at DEFAULT importance on every
  notification, so nothing pops up; with it the channel is HIGH, and the library replaces an older DEFAULT channel.
  Checked in androidbrowserhelper 2.7.4 (NotificationUtils).

## 0.10.1 (2026-12-03, for review)

- Docs and a test only: the `StoreApp/ios` user-agent token covers `ios.extraHosts` too (it is set for the whole web
  view), so a site shown as an extra host sees the token and must refuse digital sales to it. README and the generated
  shell README say so; the test pins the token as web-view-wide. No behaviour change.

## 0.10.0 (2026-12-03, for review)

- iOS **`ios.extraHosts`**: other hosts the web view may show inside the app (for example a shared sign-in host
  that must stay in one tab, or a separate download host). They are added to `allowNavigation`, the Info.plist
  App-Bound Domains and the Mac setup script, but not to the associated domains, the store header or open-outside.
  Checked: host names only, not already in `hosts`, at most 10 App-Bound Domains in all.
- Android **dependency verification**: generated projects carry `gradle/verification-metadata.xml` with the SHA-256
  of every artifact the build downloads (from a real build of a generated project, plus aapt2 for macOS and Linux
  from Google's Maven). Signatures are not checked; checksums are.
- `build-signed.ps1`: refuses a key store inside any git working tree (a `.git` in any parent folder), and resolves
  junctions and symbolic links before the outside-the-project check (review nits from 0.6.0).

## 0.9.0 (2026-12-03, for review)

- Android **notifications** (`android.notifications: true`): the site's web push shows as the app's own notifications.
  The manifest gets `POST_NOTIFICATIONS`, the library's `DelegationService` (exported, the Trusted Web Activity
  service action, a small icon) and `NotificationPermissionRequestActivity` (not exported); a plain white bell vector
  is the small icon. Off by default: projects without the setting are unchanged. Both classes checked present in
  androidbrowserhelper 2.7.4.
- Tidy: the device-check opener escapes its line continuation and `\r` like the rest of the script (same
  behaviour). Test: no raw carriage return in the generated script.

## 0.8.3 (2026-12-02, for review)

- Android device check: a link that gets no answer (a locked phone, a hang) is now a FAIL "could not tell which app
  opens …" instead of counting as the browser; each link is given up after 20 s (`DEVICE_CHECK_TIMEOUT`; uses
  `timeout` when present, otherwise a small watcher). The start line says the app is closed before each link.
- By-eye list and README: links tapped inside the Android app stay in the app (`linkExclude` only covers links from
  outside); the site's store mode must hide those pages or open them outside. The old text said admin links open
  a Chrome tab, which is only true for links from outside.
- When an excluded link still ends in the app, the FAIL line says to look for a site redirect to a page that is not
  excluded (such as a login page): Android gives the link to the browser, and the browser hands the redirect to the
  app. Found on a real Android 15 phone; the app's own exclusion was correct.

## 0.8.2 (2026-12-02, for review)

- Android **device check fix**: `scripts/device-check.sh` now opens each link on the phone (`am start -W`, then Home)
  and reads which app started. Before, it asked the package manager to resolve the link, which ignores link
  verification and names the system chooser on Android 15, so every "opens the app" check failed although a tap
  opened the app. The app itself is unchanged. Checked on a real Android 15 phone with a signed build and verified
  links: all checks OK, crash log empty. The phone must stay unlocked; browser tabs may stay open.

## 0.8.1 (2026-12-02, for review)

- Android **link fix**: with `linkExclude`, each host filter now ends with an allow-all group (`pathPattern=".*"`)
  after the exclusions. Android 15 takes the first matching group and refuses a link that matches none, so before
  this no link opened the app. Checked on a real Android 15 phone: /, /books, /adminx, /paper-x open the app;
  /admin, /admin/x, /paper, /author/x, /dokumenti, /write open the browser; no crash.

## 0.8.0 (2026-12-01, for review)

- Android **crash fix**: the manifest declares the library's `ManageDataLauncherActivity` (with `MANAGE_SPACE_URL`,
  not exported) and sets it as `manageSpaceActivity`. The launcher enables it for its site-settings shortcut on first
  start; without it the app stopped at once ("Component class … does not exist"). Found on a real Android 15 phone.
- Android adaptive icon: the maskable icon is inset by 18dp (of 108dp), so the whole image fills the visible 72dp
  and nothing in its safe zone is cut off by the launcher's mask. The same image, full size, is the background layer.

## 0.7.0 (2026-12-01, for review)

- `android.linkExclude` and `ios.openOutside` match whole path segments: `/manage` covers `/manage` and `/manage/...`
  (with any query), but no longer `/managed` or `/manage-x`. Android writes one filter group for the exact path and
  one for the subtree (rules inside a group must all match). Path prefixes may not end with `/` or contain `//`.
- Android device check: tests the exact path and a sub-path, and that a longer sibling (`<path>x`) still opens the app.

## 0.6.0 (2026-12-01, for review)

- Android: `scripts/build-signed.ps1` for the key holder: hidden password prompt, the signing variables live only for
  that build and are removed in `finally`; refuses a key store inside the project; builds the release APK and bundle.
- `store-wrap fingerprint <public certificate> [--config]`: SHA-256 for signingFingerprints / assetlinks.json from a
  public certificate (PEM or DER); refuses files with a private key; with --config says whether it is already listed.
- Trial 2026-12-01 on a real project (throwaway key, then deleted): APK and bundle signed through the script's
  variables; the `fingerprint` output equals the SHA-256 apksigner reads from the APK. The hidden prompt itself was not
  automated (by design it reads only typed input); the trial used a temporary copy that read the throwaway password.
- Internal: the signing variable names moved to `lib/signing-env.mjs` (still exported from android.mjs).

## 0.5.0 (2026-11-28, for review)

- Android: `scripts/device-check.sh` for one real phone over USB (adb, no emulator): verified links per host,
  which app opens each host and each excluded path (strict on Android 15+, a note on older phones), launch,
  then the by-eye checks. Exit 0 / 1 / 2. Tried on this PC without a phone: exits 2 with a clear message,
  including when adb's port is taken (`ANDROID_ADB_SERVER_PORT`). Not tried with a phone yet.

## 0.4.0 (2026-11-28, for review)

- `windows`: writes PWABuilder's Microsoft Store settings (package ID, publisher, version, start URL with
  `?store_app=windows`, modern package only) and the steps.
- `check-windows`: opens the downloaded zip (ZIP and ZIP64, no dependencies), checks Identity Name, Publisher, Version,
  PublisherDisplayName and DisplayName in every package against the config, names the .msixbundle to upload,
  and warns about the sideload-only package.
- Config: `windows.packageName`, `publisher`, `publisherDisplayName`, `version` (x.y.z.0), `language`.
- ZIP reads are capped (64 MB default, 16 MB for a manifest, nested packages at most the download's size);
  inflating stops at the declared size, and a size that differs from the header is refused. All in memory.
- Checked on a real third-party MSIX (ZIP64, 116 entries): all entries read and all five identity values found.
  Not verified: a real PWABuilder package (needs the Partner Center values).

## 0.3.1 (2026-11-28, for review)

- ios-check: builds into a known folder and fails unless the store view controller was compiled. The first real run
  (Xcode 16.4, macos-15) passed, but its shortened log could not prove that by itself.

## 0.3.0 (2026-11-28, for review)

- iOS shell: `scripts/setup-ios.sh` (+ `setup-ios.rb`) does the Mac-side setup in one step: adds the iOS project,
  sets the store view controller in the storyboard, writes App-Bound Domains and the export-compliance key, and adds
  the Swift file and entitlements to the Xcode project (xcodeproj gem 1.28.1, exact).
- iOS shell: `.github/workflows/ios-check.yml`, a manual-only compile check on GitHub Actions (macos-15, Node 22.23.5,
  actions pinned by commit, read-only token, simulator build without signing, no secrets).
- Verified 2026-11-28: the first real run passed on macos-15 / Xcode 16.4 (setup script, simulator build).

## 0.2.0 (2026-11-27, for review; tagged after the client-safety review)

- `android.linkExclude`: path prefixes left out of the app links (`<uri-relative-filter-group android:allow="false">`,
  Android 15+; older Android ignores it).
- `ios.openOutside`: path prefixes the iOS shell opens in Safari (same-origin `window.open` and link clicks,
  with a native host/path re-check).
- README: device checks to run before a release.
- Fix: Android minSdk 24 (androidbrowserhelper 2.7.x requires it; 23 failed the manifest merge). Found by the first real build.
- Generated Gradle files use `name = value` assignments (the old syntax is deprecated for Gradle 10).
- Build trial on this PC (JDK 17.0.21.1, SDK 36, Gradle 9.8.2): debug APK and release bundle build; the release bundle
  signs from the four environment variables (throwaway key, deleted). The built manifest keeps the /admin exclusion group.
- Not verified: Swift compile (needs a Mac); device checks (README) happen in the first app's release trial.

## 0.1.1 (2026-11-27)

- iOS offline page: text and button colours follow the config colours (dark text on light colours,
  light text on dark), so it stays readable on a white theme. Was always white text.

## 0.1.0 (2026-11-27)

First version.
- One `app.config.json`, checked strictly: https start URL on the main host, no `store_app` in it,
  bare host names, colours, square PNG icons of at least 512 px inside the config's folder, store IDs,
  unknown settings refused, anything that looks like a secret refused.
- `android`: Trusted Web Activity Gradle project (androidbrowserhelper 2.7.4, Android Gradle plugin 9.5.1,
  Gradle 9.8.2 with pinned sha256, SDK 36). Launch URL carries `?store_app=android`, also on links into
  the app. Verified links for every host. Upload key from environment variable names only.
- `ios`: Capacitor 8.5.3 shell loading `?store_app=ios`, navigation limited to the hosts (App-Bound
  Domains), user-agent token `StoreApp/ios`, header `X-Store-App: ios` on same-origin fetch/XHR, offline page,
  associated-domains entitlements.
- `well-known`: `assetlinks.json` and `apple-app-site-association` for the site.
- Never overwrites a folder; each project gets `store-wrap.lock.json` (version, config hash, file hashes).
