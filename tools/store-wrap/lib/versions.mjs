// Every build tool the generated projects fetch, with exact versions.
// Nothing else is downloaded. Change these only together with a CHANGELOG line and a new tag.

export const TEMPLATE_VERSION = '0.19.2';

export const ANDROID = Object.freeze({
  // Gradle wrapper; the checksum is Gradle's published sha256 of the -bin.zip.
  gradle: '9.8.2',
  gradleSha256: '21bd5da2de49b642904077f38c0efdc7778e92b3ed0889392dca61b97e389607',
  // Gradle's published sha256 of gradle-<version>-wrapper.jar (the jar that runs before the distribution check).
  gradleWrapperJarSha256: '3b8a25775a69158b5ad2b1d17a80a88dc7b40a352a73eb27d06c612a7ce68e98',
  // sha256 of the gradlew and gradlew.bat (carriage returns removed) that `gradle wrapper` for this version writes.
  gradlewSha256: 'a5a5c199ba02189ae8c46a334223371a20599d9c298ef65e7540ede4a3f72d59',
  gradlewBatSha256: '31ec098bd961c460b62875950c3eff5c8213bcb0bbde38d769b88512877fd21f',
  // Android Gradle plugin (9.5 needs Gradle >= 9.6.0; supports up to API 37).
  agp: '9.5.1',
  // Trusted Web Activity launcher library (com.google.androidbrowserhelper).
  browserHelper: '2.7.4',
  compileSdk: 36,
  targetSdk: 36,
  minSdk: 24, // androidbrowserhelper 2.7.x declares minSdk 24 (found by the first real build)
  javaVersion: 17,
});

export const IOS = Object.freeze({
  // Capacitor packages, installed with exact versions (no ^ or ~).
  capacitor: '8.5.3',
  minIos: '16.0',
  // Optional native plugins an app may turn on with ios.plugins (same major as Capacitor, exact versions).
  plugins: Object.freeze({ share: '8.0.3' }),
  // Compile check on GitHub Actions (manual runs only).
  runner: 'macos-15',
  node: '22.23.5',
  xcodeprojGem: '1.28.1',
  actions: Object.freeze({
    checkout: { repo: 'actions/checkout', sha: '3d3c42e5aac5ba805825da76410c181273ba90b1', tag: 'v7.0.1' },
    setupNode: { repo: 'actions/setup-node', sha: '949feb2413d6458794dcd2491c4babbbce0c15c1', tag: 'v7.1.0' },
  }),
});
