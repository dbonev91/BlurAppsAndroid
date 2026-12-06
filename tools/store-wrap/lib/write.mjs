// Writes a generated file map to a new folder. It never overwrites: the folder must be new or empty.

import { mkdirSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { TEMPLATE_VERSION, ANDROID, IOS } from './versions.mjs';

export function writeProject(outDir, files) {
  const root = resolve(outDir);
  if (existsSync(root) && readdirSync(root).length > 0) {
    throw new Error(`output folder is not empty: ${outDir} (store-wrap never overwrites; pick a new folder)`);
  }
  for (const [rel, content] of Object.entries(files)) {
    const full = resolve(root, rel);
    const back = relative(root, full);
    if (!back || back.startsWith('..') || isAbsolute(back)) throw new Error(`refusing to write outside the output folder: ${rel}`);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

// A record of what was generated, so a review can check a build came from a tag and a config.
export function lockFile(kind, configSha256, files) {
  const hashes = {};
  for (const rel of Object.keys(files).sort()) {
    hashes[rel] = createHash('sha256').update(files[rel]).digest('hex');
  }
  return `${JSON.stringify({
    generator: 'store-wrap',
    version: TEMPLATE_VERSION,
    kind,
    configSha256,
    tools: kind === 'android' ? ANDROID : kind === 'ios' ? IOS : {},
    files: hashes,
  }, null, 2)}\n`;
}

export function withLock(kind, configSha256, files) {
  return { ...files, 'store-wrap.lock.json': lockFile(kind, configSha256, files) };
}

