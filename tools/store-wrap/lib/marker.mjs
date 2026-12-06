// The store-app marker: `?store_app=<platform>` on the wrapper's launch URL only.
// It is a display hint for the site, never a security boundary.
// It must never be in the web manifest's start_url (a plain web install must not enter store mode).

export const MARKER_PARAM = 'store_app';
export const PLATFORMS = Object.freeze(['android', 'ios', 'windows']);

// Returns the launch URL for one platform: the start URL with the marker set
// (replacing any existing value, keeping every other query parameter and the hash).
export function launchUrl(startUrl, platform) {
  if (!PLATFORMS.includes(platform)) throw new Error(`unknown platform: ${platform}`);
  const url = new URL(startUrl);
  url.searchParams.delete(MARKER_PARAM);
  url.searchParams.append(MARKER_PARAM, platform);
  return url.toString();
}

export function hasMarker(url) {
  return new URL(url).searchParams.has(MARKER_PARAM);
}
