// The two files the site serves so the stores' apps may open it full screen:
// /.well-known/assetlinks.json (Android) and /.well-known/apple-app-site-association (iOS).
// Both hold only public values (package/bundle IDs and certificate fingerprints), never keys.

export function assetLinks(cfg) {
  const a = cfg.android;
  if (!a) return null;
  if (!a.signingFingerprints || a.signingFingerprints.length === 0) {
    throw new Error('config.android.signingFingerprints is empty: add the SHA-256 fingerprints of the Play app-signing key and the upload key (Play Console > App integrity)');
  }
  return [{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: a.packageId,
      sha256_cert_fingerprints: [...a.signingFingerprints],
    },
  }];
}

export function appleAppSiteAssociation(cfg) {
  const o = cfg.ios;
  if (!o) return null;
  if (!o.teamId) throw new Error('config.ios.teamId is missing: add the 10-character Apple team ID');
  const appId = `${o.teamId}.${o.bundleId}`;
  const components = [
    ...(o.linkExclude || []).map((p) => ({ '/': p, exclude: true })),
    { '/': '/*' },
  ];
  return {
    applinks: { details: [{ appIDs: [appId], components }] },
    webcredentials: { apps: [appId] },
  };
}

// Returns { files: { relativePath: string }, skipped: [reason] }. A platform whose values are not
// known yet (no fingerprints before the Play app exists, no team ID) is skipped with its reason.
export function wellKnownFiles(cfg) {
  const files = {};
  const skipped = [];
  const builders = [
    ['.well-known/assetlinks.json', assetLinks],
    ['.well-known/apple-app-site-association', appleAppSiteAssociation],
  ];
  for (const [name, make] of builders) {
    try {
      const body = make(cfg);
      if (body) files[name] = `${JSON.stringify(body, null, 2)}\n`;
    } catch (e) {
      skipped.push(`${name}: ${e.message}`);
    }
  }
  return { files, skipped };
}
