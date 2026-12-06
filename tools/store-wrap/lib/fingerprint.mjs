// SHA-256 fingerprint of a PUBLIC certificate (PEM or DER), for assetlinks.json and the config.
// It never opens a key store and refuses any file that holds a private key.

import { X509Certificate } from 'node:crypto';

export function certFingerprint(buf) {
  if (buf.toString('latin1').includes('PRIVATE KEY')) {
    throw new Error('this file holds a private key; export only the public certificate (keytool -exportcert)');
  }
  let cert;
  try { cert = new X509Certificate(buf); } catch {
    throw new Error('not a certificate (export it with keytool -exportcert -rfc; never pass a key store)');
  }
  return cert.fingerprint256.toUpperCase();
}
