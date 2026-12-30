#!/usr/bin/env node
// Copy each own repo's logo into public/logos/ and write src/data/logos.json (owner/repo → path).
//
// Copied rather than hotlinked: raw.githubusercontent.com rate-limits, and a repo that moves its
// logo would break a row until the next sync. Best-effort per repo: a failed request keeps the
// logo it had, and a repo with no logo is simply absent, so the page shows its owner's avatar.
//
// dyokto keeps every project's mark in one place, dyokto/.github assets/projects/, so those are
// read from there: a redrawn mark shows up here even when the project's own repo hasn't changed.
//
// Usage:  node scripts/sync-logos.mjs        # requires `gh` authenticated

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { LOGO_BY_REPO } from './logos.mjs';
import { pickLogo } from './sync-lib.mjs';

const run = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = resolve(root, 'public/logos');
const FILE = resolve(root, 'src/data/logos.json');
const opts = { timeout: 20_000, maxBuffer: 20 * 1024 * 1024 };

const profile = JSON.parse(readFileSync(resolve(root, 'src/data/profile.json'), 'utf8'));
const previous = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {};
const slugs = [
  ...new Set([...profile.flagships, ...profile.orgs.flatMap((o) => o.repos)].map((r) => new URL(r.url).pathname.slice(1))),
].sort();

const gitSha = (buf) => createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

const treeOf = async (slug) => JSON.parse((await run('gh', ['api', `repos/${slug}/git/trees/HEAD?recursive=1`], opts)).stdout);
const MARKS = 'dyokto/.github';
let marks;

async function logoFor(slug) {
  const [declared, ground] = LOGO_BY_REPO[slug]?.split('#') ?? [];
  const suffix = ground ? `#${ground}` : '';
  if (declared?.startsWith('/')) {
    if (existsSync(resolve(root, `public${declared}`))) return declared + suffix;
    throw new Error(`${declared} is declared in logos.mjs but not in public/`);
  }
  const [owner, repo] = slug.split('/');
  const mark =
    owner === 'dyokto' && !declared
      ? pickLogo((await (marks ??= treeOf(MARKS))).tree, `assets/projects/${repo}.png`)
      : undefined;
  const source = mark ? MARKS : slug;
  const { tree, truncated } = mark ? { tree: [mark], truncated: false } : await treeOf(slug);
  // GitHub cuts a very large tree short, and a logo missing from a partial list isn't gone
  if (truncated) throw new Error('the file list came back truncated');
  const blob = mark ?? pickLogo(tree, declared);
  if (declared && !blob) console.warn(`! ${slug}: ${declared} (logos.mjs) is gone or too big; using the avatar`);
  if (!blob) return null;
  const name = `${slug.replace('/', '--')}${extname(blob.path).toLowerCase()}`;
  const file = resolve(DIR, name);
  if (!existsSync(file) || gitSha(readFileSync(file)) !== blob.sha) {
    const { stdout: raw } = await run(
      'gh',
      ['api', `repos/${source}/git/blobs/${blob.sha}`, '-H', 'Accept: application/vnd.github.raw'],
      { ...opts, encoding: 'buffer' },
    );
    if (gitSha(raw) !== blob.sha) throw new Error(`${blob.path} arrived incomplete`);
    writeFileSync(file, raw);
  }
  return `/logos/${name}${suffix}`;
}

mkdirSync(DIR, { recursive: true });
const logos = {};
const queue = [...slugs];
await Promise.all(
  Array.from({ length: 6 }, async () => {
    for (let slug; (slug = queue.shift()); ) {
      try {
        const path = await logoFor(slug);
        if (path) logos[slug] = path;
      } catch (err) {
        console.warn(`! ${slug} logo not refreshed: ${err.message.split('\n')[0]}`);
        if (previous[slug]) logos[slug] = previous[slug];
      }
    }
  }),
);

const sorted = Object.fromEntries(Object.entries(logos).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(FILE, JSON.stringify(sorted, null, 2) + '\n');
// a repo that left the page, or changed its logo's file type, leaves a file nothing points at
const used = new Set(Object.values(sorted).map((p) => p.split('#')[0]));
for (const f of readdirSync(DIR)) if (!used.has(`/logos/${f}`)) rmSync(resolve(DIR, f));
const missing = slugs.filter((s) => !sorted[s]);
console.log(`${used.size} logos for ${slugs.length} repos${missing.length ? `; owner avatar for ${missing.join(', ')}` : ''}`);
