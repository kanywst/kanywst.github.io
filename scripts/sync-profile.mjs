#!/usr/bin/env node
// Refresh the live parts of src/data/profile.json (selected work, upstream PRs, issues)
// while preserving the curated blurbs (org sections, profile).
//
// Usage:  node scripts/sync-profile.mjs        # requires `gh` authenticated
//
// The *selected work* list is discovered, not hand-picked: every public, non-fork,
// non-archived repo of kanywst or the dyokto org with at least one star, ranked by stars. TAGLINE_BY_REPO /
// LANG_BY_REPO only refine how a discovered repo reads.
//
// Domain tags are assigned from DOMAIN_BY_REPO below (stable, repo-keyed) so re-syncs
// never lose them and new contributions get tagged automatically.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { DOMAIN_BY_REPO, LISTING, LISTING_REPOS, REACH_REVIEWED } from './domains.mjs';
import { LANG_BY_REPO, ORGS, TAGLINE_BY_REPO } from './taglines.mjs';
import { recordHistory, seedFirstSeen } from './history.mjs';
import { normalizeVersion, orgRows, upstreamRows } from './sync-lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FILE = resolve(here, '../src/data/profile.json');

const GH_TIMEOUT_MS = 20_000;
const GH_MAX_BUFFER = 5 * 1024 * 1024;

const OWN_OWNERS = ['kanywst', '0-draft', 'dyokto'];
// owners whose starred repos are candidates for selected work. dyokto also has its own
// section (every repo, most stars first); its starred ones rank here as well, since that is
// where the ranked, flagship work lives. 0-draft is research and stays in its section only.
const FLAGSHIP_OWNERS = ['kanywst', 'dyokto'];
const FLAGSHIP_LIMIT = 300;
const isOwn = (nameWithOwner) => OWN_OWNERS.includes(nameWithOwner.split('/')[0]);

// Items that exist upstream but don't belong in the showcase. kgateway#14625 is a
// duplicate of #14624 that a `gh issue create` retry opened; it was closed minutes later.
const EXCLUDE = new Set(['kgateway-dev/kgateway#14625']);

function gh(args) {
  return execFileSync('gh', args, {
    encoding: 'utf8',
    timeout: GH_TIMEOUT_MS,
    maxBuffer: GH_MAX_BUFFER,
  });
}

function ghJSON(args) {
  return JSON.parse(gh(args));
}


// kanywst opens hundreds of self-PRs (agent loops). Search returns at most 1000 results,
// so own repos are excluded in the query (fetchExternal) and the limit only has to cover
// external items.
const LIMIT = '1000';

function fetchExternal(kind /* 'prs' | 'issues' */) {
  // Exclude own repos in the query itself: search caps at 1000 results, and self-PRs
  // alone passed that, so a client-side filter silently dropped the oldest external PRs.
  const args = ['search', kind, '--author=kanywst', '--limit', LIMIT, '--json',
    'repository,title,state,number,url,createdAt,closedAt'];
  if (kind === 'issues') args.push('--include-prs=false');
  // `--` keeps gh from parsing the leading '-' as a flag; every flag must come before it
  args.push('--', ...OWN_OWNERS.map((o) => `-user:${o}`));
  const rows = ghJSON(args);
  // at the cap the oldest items are already gone; fail instead of writing a short list
  if (rows.length >= Number(LIMIT)) {
    throw new Error(`gh search ${kind} hit the ${LIMIT}-result cap; results are truncated`);
  }
  return upstreamRows(rows, { isOwn, exclude: EXCLUDE, domains: DOMAIN_BY_REPO });
}

const profile = JSON.parse(readFileSync(FILE, 'utf8'));

// Sections a guard held back this run (kept from an earlier sync). Every guard below degrades
// to "keep the previous data" instead of aborting, so the other sections and the later
// advisories / dev.to steps still refresh; syncedAt only advances when nothing was held.
const kept = [];
const hold = (name, why) => {
  kept.push(name);
  const msg = `${name}: ${why}; keeping the previous list`;
  console.warn(`! ${msg}`);
  if (process.env.GITHUB_ACTIONS) console.log(`::warning title=sync-profile::${msg}`);
};

// --- selected work: every own repo people actually starred, ranked by stars ---
// Stars are the whole selection rule. No manual list, no `featured` flag: a repo that
// earns its first star joins the showcase on the next sync and one that never does
// stays out, so the section can't quietly drift out of date.
// filled by fetchFlagships so the override audit below can tell "not starred yet" (fine,
// the override is just waiting) from "no such repo" (a rename that silently dropped a
// hand-written tagline)
let allOwnRepoNames = new Set();

function fetchFlagships() {
  // One owner failing (an outage, a permission error, an org rename) must not blank its
  // repos out of the list or abort the whole sync: keep that owner's previous entries.
  const previous = profile.flagships ?? [];
  const all = [];
  const carried = [];
  for (const owner of FLAGSHIP_OWNERS) {
    try {
      const rows = ghJSON([
        'repo', 'list', owner, '--limit', String(FLAGSHIP_LIMIT), '--no-archived', '--source',
        '--visibility', 'public', '--json',
        'name,owner,description,stargazerCount,primaryLanguage,url',
      ]);
      if (rows.length >= FLAGSHIP_LIMIT) {
        throw new Error(`gh repo list ${owner} hit the ${FLAGSHIP_LIMIT} cap`);
      }
      all.push(...rows);
    } catch (err) {
      hold(`${owner} selected work`, err.message);
      carried.push(...previous.filter((f) => f.owner === owner));
    }
  }
  const seen = new Map();
  for (const r of all) {
    const other = seen.get(r.name);
    if (other) console.warn(`! ${other}/${r.name} and ${r.owner.login}/${r.name} share a name; taglines and languages are keyed by name`);
    seen.set(r.name, r.owner.login);
  }
  allOwnRepoNames = new Set([...all.map((r) => r.name), ...carried.map((f) => f.name)]);

  const repos = all
    .filter((r) => r.stargazerCount > 0)
    // stars desc; name asc only to keep ties deterministic across syncs
    .sort((a, b) => b.stargazerCount - a.stargazerCount || a.name.localeCompare(b.name));

  // `gh release view` exits non-zero both for "this repo has no releases" and for a rate
  // limit or a network hiccup, and the two are not reliably distinguishable. The old loop
  // mutated existing entries so a flaky call simply left the version alone; this one builds
  // each entry from scratch, so without a fallback one bad call would write null over a
  // real version. Carrying the last known value forward means a repo that genuinely deletes
  // its releases keeps a stale version until someone notices — the cheaper of the two
  // wrong answers, and the same trade the PR/issue guards below make.
  const knownVersion = new Map(previous.map((f) => [`${f.owner}/${f.name}`, f.version]));

  const built = repos.map((r) => {
    let version = null;
    try {
      const tag = gh([
        'release', 'view', '-R', `${r.owner.login}/${r.name}`, '--json', 'tagName', '-q', '.tagName',
      ]).trim();
      if (tag) version = normalizeVersion(tag);
    } catch {
      version = knownVersion.get(`${r.owner.login}/${r.name}`) ?? null;
    }
    return {
      name: r.name,
      owner: r.owner.login,
      lang: LANG_BY_REPO[r.name] ?? r.primaryLanguage?.name ?? '',
      version,
      stars: r.stargazerCount,
      // no `license`: it was curated per-repo but never rendered anywhere in the UI, and
      // `gh repo list` only exposes a licence key/name, not the SPDX id the old field held.
      // Dropped deliberately rather than carried as a field nothing reads.
      tagline: TAGLINE_BY_REPO[r.name] ?? r.description ?? '',
      url: r.url,
    };
  });
  return [...built, ...carried]
    .sort((a, b) => b.stars - a.stars || a.name.localeCompare(b.name));
}

// Keep the previous list rather than blanking the section if gh returns nothing.
const flagships = fetchFlagships();
if (flagships.length) profile.flagships = flagships;
else hold('selected work', 'no starred repos returned');

// --- org sections (dyokto, 0-draft): every public, non-fork, non-archived repo, most stars first ---
// The 0-draft list used to be hand-written and went stale: two of its three cards pointed at
// repos that had since been archived. Discovering it the way selected work is discovered keeps
// it honest; each org's blurb, url and note in profile.json stay curated.
const ORG_LIMIT = 300;

// Degrades instead of throwing: one org being unavailable must not take the day's PR and
// issue refresh down with it. Returns null on any failure (the cap included — a truncated
// list is exactly what not to write), and the caller keeps the previous list.
function fetchOrgRepos(owner, { exclude, blurbs, langs }) {
  let all;
  try {
    all = ghJSON([
      'repo', 'list', owner, '--limit', String(ORG_LIMIT), '--no-archived', '--source',
      '--visibility', 'public', '--json', 'name,description,primaryLanguage,url,createdAt,stargazerCount',
    ]);
  } catch (err) {
    console.warn(`! ${owner} repo list failed, keeping the previous list: ${err.message}`);
    return null;
  }
  if (all.length >= ORG_LIMIT) {
    console.warn(`! gh repo list ${owner} hit the ${ORG_LIMIT} cap; keeping the previous list`);
    return null;
  }
  // An org whose starred repos also rank in selected work (dyokto) reads the same in both
  // places: the selected-work tagline/language backs its card unless the org table overrides.
  const shared = FLAGSHIP_OWNERS.includes(owner);
  const rows = orgRows(all, {
    exclude,
    blurbs: shared ? { ...TAGLINE_BY_REPO, ...blurbs } : blurbs,
    langs: shared ? { ...LANG_BY_REPO, ...langs } : langs,
  });
  // a discovered list drops a repo silently in two ways; name both so a missing card is traceable
  const skipped = all.filter((r) => !exclude.has(r.name) && !rows.some((x) => x.name === r.name));
  if (skipped.length) {
    console.warn(`! ${skipped.length} ${owner} repo(s) have no description, so no card:`);
    for (const r of skipped) console.warn(`    ${r.name}`);
  }
  return { all, rows };
}

// owner → { all, rows } for every org whose fetch succeeded, and whether its list was written
const orgFetched = new Map();
const orgWritten = new Set();
for (const section of profile.orgs) {
  const owner = section.name;
  const tables = ORGS[owner];
  if (!tables) {
    console.warn(`! profile.json has an org section for ${owner} but taglines.mjs ORGS has no entry; keeping it as is`);
    continue;
  }
  const org = fetchOrgRepos(owner, tables);
  if (!org) {
    hold(`${owner} repos`, 'repo list unavailable');
    continue;
  }
  orgFetched.set(owner, org);
  const prev = section.repos?.length ?? 0;
  // a sharp drop is far likelier a degraded fetch than half the org archived overnight; keep
  // the last good list and say so, the same trade the empty-PR guard makes
  // A real large drop (a batch archived, new exclude entries) would trip this every day, so
  // it says so on the run summary, and FORCE_ORG=1 (workflow_dispatch env or a local run)
  // writes the new list anyway.
  // Same 10-row floor as the PR guard: at a handful of cards, halving is ordinary.
  const shrank = prev >= 10 && org.rows.length < prev / 2 && !process.env.FORCE_ORG;
  if (!org.rows.length || shrank) {
    hold(`${owner} repos`, `fell from ${prev} to ${org.rows.length} (FORCE_ORG=1 to accept)`);
  } else {
    section.repos = org.rows;
    orgWritten.add(owner);
  }
}
for (const owner of Object.keys(ORGS))
  if (!profile.orgs.some((o) => o.name === owner))
    console.warn(`! taglines.mjs ORGS has ${owner} but profile.json has no orgs[] section for it`);

// --- external PRs (all states; UI filters closed) and issues ---
// a failed search (gh error, or the 1000-result cap) is held like any other guard
function tryExternal(kind, name) {
  try {
    return fetchExternal(kind);
  } catch (err) {
    hold(name, err.message);
    return null;
  }
}
const prs = tryExternal('prs', 'upstream PRs');
const issues = tryExternal('issues', 'upstream issues');
// kanywst always has external PRs now; an empty result means gh hiccuped
if (prs && !prs.length) hold('upstream PRs', 'search returned none');
// Same shrink guard as the org and writing lists: a degraded search that returns a
// fraction of the PRs would otherwise be committed, and shrink the chips, cloud and reach
// figure with it. FORCE_PRS=1 accepts a real large drop. It keeps the previous list and
// carries on rather than throwing, so advisories and dev.to (later steps of the same run)
// still refresh. Only from 10 rows up: at small counts halving is ordinary.
const shrank = (now, prev) =>
  prev?.length >= 10 && now.length < prev.length / 2 && !process.env.FORCE_PRS;
function guardList(name, now, prev) {
  if (!shrank(now, prev)) return now;
  hold(name, `shrank ${prev.length}→${now.length} (FORCE_PRS=1 to accept)`);
  return prev;
}
if (prs?.length) profile.contributions = guardList('upstream PRs', prs, profile.contributions);

// --- reach of the merged work: how many upstream repos, and their combined stars ---
// One aggregate on purpose, not a per-PR weight: ranking or sizing PRs by repo stars would
// put a typo fix in a famous repo above a real authz fix in a small one. Best-effort; a
// failure keeps the previous figure.


function fetchMergedReach() {
  const slugs = [
    ...new Set(
      profile.contributions.filter((p) => p.state === 'merged').map((p) => `${p.owner}/${p.repo}`),
    ),
  ].filter((s) => !LISTING.test(s) && !LISTING_REPOS.has(s));
  let stars = 0;
  let resolved = 0;
  const unresolved = [];
  const big = [];
  for (let i = 0; i < slugs.length; i += 50) {
    const chunk = slugs.slice(i, i + 50);
    const query = `{ ${chunk
      .map((s, j) => {
        const [o, n] = s.split('/');
        return `r${j}: repository(owner: ${JSON.stringify(o)}, name: ${JSON.stringify(n)}) { stargazerCount }`;
      })
      .join(' ')} }`;
    // a deleted/renamed repo comes back as null with a partial error; gh still prints the data
    let data;
    try {
      data = JSON.parse(gh(['api', 'graphql', '-f', `query=${query}`])).data;
    } catch (err) {
      const out = err.stdout && JSON.parse(err.stdout);
      if (!out?.data) throw err;
      data = out.data;
    }
    // A repo that comes back null (deleted, private, renamed away) is left out of both
    // numbers and named, so the figure stays consistent ("N projects" counts only what was
    // summed) and keeps moving with the PR list instead of freezing on one dead repo.
    chunk.forEach((slug, j) => {
      const r = data?.[`r${j}`];
      if (!r) return unresolved.push(slug);
      // the listing exclusions are a hand-kept set: a big repo nobody has checked against them
      // (not in REACH_REVIEWED) stays out of the figure and gets named, so a new list or
      // registry can't inflate it
      if (r.stargazerCount >= 20_000 && !REACH_REVIEWED.has(slug)) return big.push(slug);
      resolved++;
      stars += r.stargazerCount;
    });
  }
  const note = (msg) => {
    console.warn(`! ${msg}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::warning title=sync-profile::${msg}`);
  };
  // a few dead repos are left out; more than 10% unresolved is a degraded lookup, not rot,
  // and the figure is dropped rather than published low
  if (unresolved.length > slugs.length * 0.1)
    throw new Error(`${unresolved.length}/${slugs.length} repos unresolved`);
  if (unresolved.length) note(`merged reach: no star count for ${unresolved.join(', ')} (left out)`);
  if (big.length)
    note(`merged reach leaves out unreviewed 20k★+ repos; add code repos to REACH_REVIEWED and lists/registries to LISTING_REPOS: ${big.join(', ')}`);
  if (!resolved) throw new Error('no repo resolved');
  // left in the data for check-attention.mjs, which fails the daily run until it is reviewed
  if (big.length) profile.meta.unreviewedReach = big;
  return { repos: resolved, stars };
}

try {
  profile.meta ??= {};
  delete profile.meta.unreviewedReach;
  profile.meta.mergedReach = fetchMergedReach();
} catch (err) {
  // dropped, not kept: a figure from an older PR list would sit above the fresh one and no
  // longer match it. The line simply doesn't render until the next good sync.
  delete profile.meta.mergedReach;
  const msg = `merged-reach lookup failed, dropping the figure for this sync: ${err.message}`;
  console.warn(`! ${msg}`);
  if (process.env.GITHUB_ACTIONS) console.log(`::warning title=sync-profile::${msg}`);
}
// don't wipe a real issue list if the issues fetch came back empty (gh hiccup)
// An empty answer from a search that succeeded is accepted below 10 rows (all closed out or
// transferred is possible); from 10 up it is far likelier a hiccup and is held.
if (issues && !issues.length && (profile.issues?.length ?? 0) >= 10 && !process.env.FORCE_PRS)
  hold('upstream issues', 'search returned none (FORCE_PRS=1 to accept)');
else if (issues) profile.issues = guardList('upstream issues', issues, profile.issues);
profile.issues ??= [];
profile.meta ??= {};
// syncedAt is the page's "this data is current" claim, so a run whose core lists were held
// back by a guard doesn't advance it; meta.kept names what was held, until a clean run.
if (kept.length) {
  profile.meta.kept = kept;
  console.warn(`! syncedAt left at ${profile.meta.syncedAt}: kept previous ${kept.join(', ')}`);
} else {
  delete profile.meta.kept;
  profile.meta.syncedAt = new Date().toISOString().slice(0, 10);
}

writeFileSync(FILE, JSON.stringify(profile, null, 2) + '\n');
// first-seen dates + star log behind the "new" / "+N ★" marks (src/data/history.json)
// an org repo is new from the day it was created, not the day discovery first saw it
for (const owner of orgWritten) {
  const { all, rows } = orgFetched.get(owner);
  const created = new Map(all.map((r) => [r.url, r.createdAt.slice(0, 10)]));
  seedFirstSeen(Object.fromEntries(rows.map((r) => [r.url, created.get(r.url)])));
}
recordHistory(profile, profile.meta.syncedAt);

// reported from what was written (a held list is the previous one)
const { contributions: pc, issues: pi } = profile;
const by = (arr, s) => arr.filter((c) => c.state === s).length;
console.log(
  `synced ${profile.meta.syncedAt}: ${profile.flagships.length} starred repos ` +
    `(top: ${profile.flagships.map((f) => `${f.name} ★${f.stars}`).slice(0, 3).join(', ')}), ` +
    `PRs ${pc.length} (${by(pc, 'merged')} merged / ${by(pc, 'open')} open / ${by(pc, 'closed')} closed), ` +
    `issues ${pi.length}`,
);
const untagged = [...pc, ...pi].filter((c) => !c.domain);
if (untagged.length) {
  console.log(`! ${untagged.length} untagged, add their repos to DOMAIN_BY_REPO:`);
  for (const c of untagged) console.log(`    ${c.owner}/${c.repo}`);
}

// The overrides are keyed by repo name, so a rename makes one stop matching and the repo
// silently falls back to its GitHub description — a hand-written tagline would disappear
// with nothing to notice it. Only the "no such repo" case is a problem worth printing: an
// override on a repo that simply hasn't earned a star yet is doing exactly what it should,
// and a warning that fires every single run is a warning nobody reads.
const overrides = new Set([...Object.keys(TAGLINE_BY_REPO), ...Object.keys(LANG_BY_REPO)]);
// Checked against the full fetched list (not the filtered cards, so an excluded repo with an
// override isn't a false alarm), and only when that fetch actually succeeded: against a
// degraded result every override would look orphaned.
// only orgs whose list was written: a held (shrunk / empty) list is exactly the degraded result
for (const owner of orgWritten) {
  const { all } = orgFetched.get(owner);
  const names = new Set(all.map((r) => r.name));
  const { blurbs, langs } = ORGS[owner];
  const orphanedOrg = [...Object.keys(blurbs), ...Object.keys(langs)].filter((n) => !names.has(n));
  if (orphanedOrg.length) {
    console.warn(`! ${orphanedOrg.length} ${owner} override(s) in taglines.mjs name a repo that no longer exists:`);
    for (const n of orphanedOrg) console.warn(`    ${n} (renamed or archived — the curated text is dead)`);
  }
}
const orphaned = [...overrides].filter((name) => !allOwnRepoNames.has(name));
if (orphaned.length) {
  console.log(`! ${orphaned.length} override(s) in taglines.mjs name a repo that no longer exists:`);
  for (const name of orphaned) console.log(`    ${name} (renamed or deleted — the tagline is dead)`);
}
