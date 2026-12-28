#!/usr/bin/env node
// Regenerate the `advisories` array in src/data/profile.json from the live GitHub
// advisory API. Only touches `advisories`; run alongside sync-profile.mjs.
//
// Usage:  node scripts/sync-advisories.mjs        # `gh` auth optional (published
//         advisories are world-readable; drafts/closed 404 and are skipped)
//
// The section is self-maintaining: list every advisory you file in ADVISORY_SOURCES
// below (even before it's public). Each one is fetched every sync; a source that isn't
// `published` yet returns 404 and is skipped, so it appears on the site the day it goes
// public, and the CVE id / severity fill in automatically once assigned. When you file
// a new advisory, add ONE line here; nothing else needs editing.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { DOMAIN_BY_REPO } from './domains.mjs';
import { recordHistory, seedFirstSeen } from './history.mjs';
import { advisoryFromApi } from './sync-lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FILE = resolve(here, '../src/data/profile.json');

const GH_TIMEOUT_MS = 20_000;

// Every advisory kanywst has reported, one line each, even before it's public.
// `domain` comes from the shared DOMAIN_BY_REPO table (same source contributions/issues
// use, so a repo never shows two labels); `title` overrides the API summary; `cve` pins
// a CVE the upstream GHSA doesn't carry, since a downstream vendor's own CNA can assign one
// under its product name while the upstream advisory stays cve=null (kuma's finding is
// CVE-2026-18677 via Kong Mesh, but kumahq's GHSA shows no cve). A GitHub-assigned CVE
// fills in automatically from the API; only downstream ones need pinning.
// Published → rendered; draft / triage / closed → 404 → skipped.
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
  // Filed, not yet public; auto-appear once published:
  { repo: 'zalando/skipper', ghsa: 'GHSA-7g9f-57qp-jhgx' },
  { repo: 'zalando/skipper', ghsa: 'GHSA-v9vv-w45w-rppw' },
  { repo: 'aquasecurity/trivy', ghsa: 'GHSA-mx8c-3cph-89vq' },
  { repo: 'coder/coder', ghsa: 'GHSA-j58h-457w-w698' },
  { repo: 'notaryproject/notation-go', ghsa: 'GHSA-8879-53fh-v6x7' },
  { repo: 'notaryproject/ratify', ghsa: 'GHSA-88jq-fv55-rqr7' },
  { repo: 'cerbos/cerbos', ghsa: 'GHSA-rm2r-9fq8-vvj4' },
  { repo: 'netbirdio/netbird', ghsa: 'GHSA-gvrx-7qv5-hmff' },
  { repo: 'ferriskey/ferriskey', ghsa: 'GHSA-jg3w-w3jj-3fj9' },
];

const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 };

function fetchAdvisory({ repo, ghsa, title, cve }) {
  let data;
  try {
    const out = execFileSync('gh', ['api', `repos/${repo}/security-advisories/${ghsa}`], {
      encoding: 'utf8',
      timeout: GH_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    data = JSON.parse(out);
  } catch (err) {
    const msg = String(err.stderr || err.message || '');
    // A 404 is the benign case: the advisory is draft/triage/closed or not visible to us
    // yet, so skip it. Anything else (rate limit, 5xx, timeout, auth) must NOT be silently
    // read as "not published", which would drop a real published row from the site, so
    // abort the whole run and leave the existing list untouched.
    if (/HTTP 404|Not Found/i.test(msg)) return null;
    // Same benign case, different status code. In Actions `gh` runs on GITHUB_TOKEN, an
    // App installation token, and this endpoint answers 403 rather than 404 when the
    // advisory isn't visible to the caller. Skipping it cannot hide a published row: a
    // published advisory is world-readable (it returns 200 unauthenticated), so any token
    // that gets 403 here would have got 200 had it been published. Matched on the
    // integration message specifically; a rate-limit 403 still aborts.
    if (/Resource not accessible by integration/i.test(msg)) return null;
    throw new Error(`advisory fetch failed for ${repo} ${ghsa}: ${msg.trim() || err}`);
  }
  return advisoryFromApi(data, { repo, ghsa, title, cve }, DOMAIN_BY_REPO);
}

const advisories = ADVISORY_SOURCES.map(fetchAdvisory)
  .filter(Boolean)
  // CVE-bearing first (the headline), then by severity, then filing order preserved
  .sort((a, b) => {
    const cve = (a.cve ? 0 : 1) - (b.cve ? 0 : 1);
    if (cve) return cve;
    return (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9);
  });

const profile = JSON.parse(readFileSync(FILE, 'utf8'));

// A network hiccup makes every fetch 404; don't wipe a real list on a bad run.
if (!advisories.length && profile.advisories?.length) {
  throw new Error('No published advisories returned; keeping the existing list.');
}
profile.advisories = advisories;
writeFileSync(FILE, JSON.stringify(profile, null, 2) + '\n');
// An advisory added here late is not news: date it by its publication, not by this run.
seedFirstSeen(Object.fromEntries(advisories.map((a) => [a.url, a.published])));
recordHistory(profile);

const cves = advisories.filter((a) => a.cve).length;
console.log(
  `synced advisories: ${advisories.length} published (${cves} with a CVE) ` +
    `from ${ADVISORY_SOURCES.length} sources`,
);
for (const a of advisories) {
  console.log(`    ${a.severity.padEnd(8)} ${a.owner}/${a.repo}  ${a.cve ?? a.ghsa}`);
}
const untagged = advisories.filter((a) => !a.domain);
if (untagged.length) {
  console.log(`! ${untagged.length} untagged, add their repo to scripts/domains.mjs:`);
  for (const a of untagged) console.log(`    ${a.owner}/${a.repo}`);
}
const unknownSev = advisories.filter((a) => a.severity === 'unknown');
if (unknownSev.length) {
  console.log(`! ${unknownSev.length} with an unrecognized severity from the API, check:`);
  for (const a of unknownSev) console.log(`    ${a.owner}/${a.repo} ${a.ghsa}`);
}
