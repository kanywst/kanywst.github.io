#!/usr/bin/env node
// Compare the *sites* section with the GitHub Pages sites that are actually published.
//
// The section is curated (name, blurb and mark need a person), so this never edits it. It
// records the difference in meta.unlistedSites / meta.goneSites, and check-attention.mjs fails
// the daily run until each one is listed in profile.json or excluded in scripts/sites.mjs.
//
// Usage:  node scripts/sync-sites.mjs        # requires `gh` authenticated

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { SITE_EXCLUDE, SITE_OWNERS, SITE_RULES } from './sites.mjs';
import { siteDrift } from './sync-lib.mjs';

const FILE = new URL('../src/data/profile.json', import.meta.url);
const profile = JSON.parse(readFileSync(FILE, 'utf8'));

try {
  const pages = SITE_OWNERS.flatMap((owner) => {
    const out = execFileSync(
      'gh',
      ['api', '--paginate', `users/${owner}/repos?per_page=100&type=owner`, '--jq',
        // public only: this repo is public, so a private repo's name must not reach the data
        '.[] | select(.has_pages and (.private | not) and (.fork | not)) | {slug: .full_name, archived}'],
      { encoding: 'utf8', timeout: 60_000, maxBuffer: 5 * 1024 * 1024 },
    );
    const rows = out.split('\n').filter(Boolean).map((line) => JSON.parse(line));
    // every owner has at least its own landing page
    if (!rows.length) throw new Error(`no Pages sites returned for ${owner}`);
    return rows;
  });
  const { unlisted, gone } = siteDrift(pages, profile.sites, { rules: SITE_RULES, exclude: SITE_EXCLUDE });
  delete profile.meta.unlistedSites;
  delete profile.meta.goneSites;
  if (unlisted.length) profile.meta.unlistedSites = unlisted;
  if (gone.length) profile.meta.goneSites = gone;
  profile.meta.sitesCheckedAt = new Date().toISOString().slice(0, 10);
  writeFileSync(FILE, JSON.stringify(profile, null, 2) + '\n');
  console.log(`${pages.length} Pages sites: ${profile.sites.length} listed, ${unlisted.length} undecided, ${gone.length} listed but gone`);
} catch (err) {
  // sitesCheckedAt stays put, so check-attention.mjs notices when this keeps failing
  console.warn(`! sites check skipped: ${err.message}`);
}
