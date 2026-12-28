#!/usr/bin/env node
// Refresh the *security advisories* section of src/data/profile.json.
//
// Usage:  node scripts/sync-advisories.mjs     # requires `gh` authenticated
//
// Rows are discovered: every repo the site already knows is scanned, and each published
// advisory that credits kanywst is shown. The section used to come from a hand-kept list of ids,
// which went stale silently: a report closed into someone else's advisory is published under an
// id nobody had added.
//
// A repo known only from a private report must not be named in this public file. Pass those in
// ADVISORY_WATCH (owner/repo or links). Their names are never printed, only counts. A row found
// that way stays, because the repos of rows already on the site are scanned too.

import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { promisify } from 'node:util';
import { DOMAIN_BY_REPO } from './domains.mjs';
import { recordHistory, seedFirstSeen } from './history.mjs';
import { mergeAdvisories, repoSlugs } from './sync-lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FILE = resolve(here, '../src/data/profile.json');

const LOGIN = 'kanywst';
const GH_TIMEOUT_MS = 20_000;
const SCAN_PARALLEL = 8;

// Optional details for an advisory the scan finds. An entry here is needed only to override the
// API summary (`title`), to show one that carries no credit, or to pin a CVE (`cve`) the
// upstream GHSA doesn't have: a downstream vendor's own CNA can assign one under its product
// name (kuma's finding is CVE-2026-18677 via Kong Mesh, but kumahq's GHSA shows no cve). A
// GitHub-assigned CVE fills in by itself. The order here breaks ties between equal rows.
const ADVISORY_SOURCES = [
  { repo: 'kubewarden/policies', ghsa: 'GHSA-8p62-9vh2-272p' },
  { repo: 'kumahq/kuma', ghsa: 'GHSA-744g-c785-x65q', cve: 'CVE-2026-18677',
    title: "Dataplane token without a workload binding can claim any workload's SPIFFE identity" },
  { repo: 'falcosecurity/plugins', ghsa: 'GHSA-jhjp-4c2q-xmx4',
    title: 'k8saudit rules miss privileged settings on init / ephemeral containers' },
  { repo: 'authzed/spicedb', ghsa: 'GHSA-5784-6qcr-48fq' },
  { repo: 'zitadel/zitadel', ghsa: 'GHSA-93hm-8q29-c8cr',
    title: 'SSRF in organization domain HTTP verification' },
  { repo: 'projectcontour/contour', ghsa: 'GHSA-g6qh-g3pq-5cpm' },
  { repo: 'kcp-dev/kcp', ghsa: 'GHSA-xp5w-5hxg-r7wq' },
  { repo: 'higress-group/higress', ghsa: 'GHSA-83f7-p8g7-q5c3' },
  { repo: 'teamhanko/hanko', ghsa: 'GHSA-5q99-9mgg-pcwh' },
  { repo: 'kgateway-dev/kgateway', ghsa: 'GHSA-pq3m-fxpf-hx83' },
  { repo: 'bank-vaults/secrets-webhook', ghsa: 'GHSA-hm59-7739-f2wf' },
  // Closed into another report of the same bug; the published one credits kanywst:
  { repo: 'goauthentik/authentik', ghsa: 'GHSA-cqj8-fxxf-9pg7' },
  { repo: 'theagentrouter/agent-router', ghsa: 'GHSA-qcwp-vgvh-h3cm',
    title: 'CEL evaluation errors in MCP authorization silently bypass Deny rules' },
  { repo: 'theagentrouter/agent-router', ghsa: 'GHSA-953h-535j-jg2v',
    title: 'MCP session resume does not verify the embedded anti-hijacking subject' },
  { repo: 'theagentrouter/agent-router', ghsa: 'GHSA-q522-4f3c-h4g8',
    title: 'MCP authorization installs scope and claim rules without enforcing JWT validation' },
  { repo: 'bank-vaults/vault-secrets-webhook', ghsa: 'GHSA-j7wx-fmwm-j5hc',
    title: 'SSRF through the Pod image reference in the webhook image-config fetch' },
  { repo: 'oras-project/oras-go', ghsa: 'GHSA-mm27-wq9c-mxxr',
    title: 'validateRealm only classifies IP-literal realm hosts, so a localhost realm still reaches loopback' },
  { repo: 'zalando/skipper', ghsa: 'GHSA-7g9f-57qp-jhgx' },
  { repo: 'zalando/skipper', ghsa: 'GHSA-v9vv-w45w-rppw' },
  { repo: 'ferriskey/ferriskey', ghsa: 'GHSA-jg3w-w3jj-3fj9' },
];

const run = promisify(execFile);
const profile = JSON.parse(readFileSync(FILE, 'utf8'));
const previous = profile.advisories ?? [];

const known = new Set([
  ...ADVISORY_SOURCES.map((s) => s.repo),
  ...[...previous, ...profile.contributions, ...profile.issues].map((x) => `${x.owner}/${x.repo}`),
  ...Object.keys(DOMAIN_BY_REPO),
]);
const watched = new Set(repoSlugs(process.env.ADVISORY_WATCH).filter((r) => !known.has(r)));
const hasRows = new Set(previous.map((a) => `${a.owner}/${a.repo}`));
const missing = new Set();

/** A repo's published advisories, or null when the request failed twice. */
async function listPublished(repo) {
  const args = ['api', '--paginate', '--slurp', `repos/${repo}/security-advisories?state=published&per_page=100`];
  for (let attempt = 1; ; attempt++) {
    try {
      const { stdout } = await run('gh', args, { timeout: GH_TIMEOUT_MS, maxBuffer: 50 * 1024 * 1024 });
      return JSON.parse(stdout).flat();
    } catch (err) {
      // deleted, private or renamed away. A repo with rows on the site keeps them, with a
      // warning below, rather than losing them silently
      if (/HTTP 404/.test(String(err.stderr))) {
        missing.add(repo);
        return hasRows.has(repo) ? null : [];
      }
      if (attempt === 2) return null;
      await new Promise((done) => setTimeout(done, 3_000)); // most failures here are throttling
    }
  }
}

const queue = [...known, ...watched];
const total = queue.length;
const scans = [];
await Promise.all(
  Array.from({ length: SCAN_PARALLEL }, async () => {
    for (let repo = queue.shift(); repo; repo = queue.shift()) scans.push({ repo, found: await listPublished(repo) });
  }),
);

const advisories = mergeAdvisories({ scans, sources: ADVISORY_SOURCES, previous, login: LOGIN, domains: DOMAIN_BY_REPO });

const warn = (msg) => {
  console.warn(`! ${msg}`);
  if (process.env.GITHUB_ACTIONS) console.log(`::warning title=sync-advisories::${msg}`);
};
const failed = scans.filter((s) => !s.found || missing.has(s.repo));
if (failed.length) {
  // only known repos are named; a watched one may be private
  const names = failed.map((s) => s.repo).filter((r) => known.has(r)).slice(0, 5);
  warn(`${failed.length} repo scan(s) failed; kept the rows those repos had${names.length ? ` (${names.join(', ')}…)` : ''}`);
}
const missingWatched = [...missing].filter((r) => watched.has(r)).length;
if (missingWatched) warn(`${missingWatched} repo(s) in ADVISORY_WATCH not found, check the spelling`);

// A row that vanishes is far likelier a bad answer than a retracted advisory, so a large drop
// keeps the whole list. The sync date moves only on a good scan; check-attention.mjs fails the
// daily run once it is a few days old, so a dead scan can't stay green.
if (previous.length && advisories.length < previous.length / 2) {
  warn(`advisories fell from ${previous.length} to ${advisories.length}; keeping the previous list`);
} else {
  profile.advisories = advisories;
  if (failed.length <= total * 0.1) (profile.meta ??= {}).advisoriesSyncedAt = new Date().toISOString().slice(0, 10);
}
writeFileSync(FILE, JSON.stringify(profile, null, 2) + '\n');
// an advisory first noticed late is not news: date it by its publication, not by this run
seedFirstSeen(Object.fromEntries(profile.advisories.map((a) => [a.url, a.published])));
recordHistory(profile);

const cves = profile.advisories.filter((a) => a.cve).length;
console.log(`synced advisories: ${profile.advisories.length} published (${cves} with a CVE), scanned ${known.size} known repos`);
for (const a of profile.advisories) {
  console.log(`    ${a.severity.padEnd(8)} ${a.owner}/${a.repo}  ${a.cve ?? a.ghsa}`);
}
