#!/usr/bin/env node
// Keep the omega Helm chart index reachable at its old address.
//
// omega moved to the dyokto org, and GitHub Pages does not redirect project sites. Helm
// reads only index.yaml, so a forwarding page would not reach anyone running
// `helm repo update` against https://kanywst.github.io/omega. This copies the live index
// from the new address on every sync, so old-URL users keep getting new chart versions.
// On any failure the previous copy is kept: a stale index is better than an empty one.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE = 'https://dyokto.github.io/omega/index.yaml';
const here = dirname(fileURLToPath(import.meta.url));
const FILE = resolve(here, '../public/omega/index.yaml');
const HEADER =
  '# Moved: the omega chart repository is now https://dyokto.github.io/omega/ ' +
  '(helm repo add omega https://dyokto.github.io/omega).\n' +
  '# This copy is refreshed from there by scripts/sync-moved-pages.mjs so old repo URLs keep working.\n';

try {
  const res = await fetch(SOURCE, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.text();
  if (!body.startsWith('apiVersion:') || !body.includes('entries:')) {
    throw new Error('response does not look like a Helm index');
  }
  const next = HEADER + body;
  if (readFileSync(FILE, 'utf8') !== next) {
    writeFileSync(FILE, next);
    console.log('omega chart index refreshed');
  }
} catch (err) {
  console.warn(`! omega chart index not refreshed, keeping the previous copy: ${err.message}`);
}
