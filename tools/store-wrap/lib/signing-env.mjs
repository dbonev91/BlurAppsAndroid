// Names of the environment variables the release build reads the upload key from.
// Only the names live here; the values stay with the key holder, outside any repo.
export const SIGNING_ENV = Object.freeze({
  keystore: 'STORE_WRAP_UPLOAD_KEYSTORE',
  keystorePassword: 'STORE_WRAP_UPLOAD_KEYSTORE_PASSWORD',
  keyAlias: 'STORE_WRAP_UPLOAD_KEY_ALIAS',
  keyPassword: 'STORE_WRAP_UPLOAD_KEY_PASSWORD',
});
