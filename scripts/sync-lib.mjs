// Pure transforms behind the sync scripts, split out so they can be unit-tested
// (src/sync.test.ts) without shelling out to gh. The scripts keep the I/O and the guards
// around it; everything here takes API-shaped data and returns profile.json-shaped rows.

// Normalize a release tag for display: "omega-0.0.2" → "v0.0.2", "v0.12.0" → "v0.12.0".
export function normalizeVersion(tag) {
  const m = tag.match(/v?\d+\.\d+\.\d+[\w.-]*/);
  if (!m) return tag;
  return m[0].startsWith('v') ? m[0] : `v${m[0]}`;
}

/**
 * gh search rows → upstream PR/issue rows: external repos only, minus `exclude`, domain
 * tagged, merged first, then open, then closed, each by the date the row shows.
 */
export function upstreamRows(rows, { isOwn, exclude, domains }) {
  return rows
    // guard against unexpected shapes, then keep external repos only
    .filter((x) => x?.repository?.nameWithOwner && !isOwn(x.repository.nameWithOwner))
    .filter((x) => !exclude.has(`${x.repository.nameWithOwner}#${x.number}`))
    .map((x) => {
      const [owner, repo] = x.repository.nameWithOwner.split('/');
      return {
        owner,
        repo,
        number: x.number,
        state: x.state.toLowerCase(),
        domain: domains[x.repository.nameWithOwner] ?? '',
        title: x.title,
        url: x.url,
        // when it landed (merged / closed) or, still open, when it was opened. gh reports an
        // open item's closedAt as the zero time, not null
        date: (x.state.toLowerCase() === 'open' || !x.closedAt || x.closedAt.startsWith('0001')
          ? x.createdAt
          : x.closedAt
        ).slice(0, 10),
        _date: x.createdAt,
      };
    })
    // resolved/landed first (merged|closed-issue), then most recent
    .sort((a, b) => {
      const rank = (s) => (s === 'merged' ? 0 : s === 'open' ? 1 : 2);
      // by the date the row shows (landed, or opened if still open), so the month column
      // reads in order; createdAt only breaks ties
      return (
        rank(a.state) - rank(b.state) ||
        b.date.localeCompare(a.date) ||
        b._date.localeCompare(a._date)
      );
    })
    .map(({ _date, ...rest }) => rest);
}

/** gh repo list rows → org section cards: most stars first (ties newest first), excluded and blurb-less repos dropped. */
export function orgRows(all, { exclude, blurbs, langs }) {
  return all
    .filter((r) => !exclude.has(r.name))
    // a repo with no description has nothing to put on a card yet
    .filter((r) => blurbs[r.name] ?? r.description)
    .sort(
      (a, b) =>
        (b.stargazerCount ?? 0) - (a.stargazerCount ?? 0) ||
        b.createdAt.localeCompare(a.createdAt) ||
        a.name.localeCompare(b.name),
    )
    .map((r) => ({
      name: r.name,
      lang: langs[r.name] ?? r.primaryLanguage?.name ?? '',
      stars: r.stargazerCount ?? 0,
      blurb: blurbs[r.name] ?? r.description,
      url: r.url,
    }));
}

/** dev.to API articles → writing rows, newest first. Reactions are left out on purpose. */
export function writingRows(articles) {
  return articles
    .filter((a) => a?.url && a?.title && a?.published_at)
    .map((a) => ({
      title: a.title,
      url: a.url,
      date: a.published_at.slice(0, 10),
      tags: Array.isArray(a.tag_list) ? a.tag_list.slice(0, 3) : [],
      minutes: a.reading_time_minutes ?? null,
      description: a.description ?? '',
    }))
    .sort((a, b) => b.date.localeCompare(a.date) || a.url.localeCompare(b.url));
}

export const KNOWN_SEVERITY = new Set(['critical', 'high', 'medium', 'low']);

/** One GitHub security-advisory API response → an advisories[] row, or null if unpublished. */
export function advisoryFromApi(data, { repo, ghsa, title, cve }, domains) {
  if (data.state !== 'published') return null;
  // Derive owner/repo from the live html_url (GitHub keeps it current across renames),
  // falling back to the static source slug, so a renamed repo doesn't show a stale slug.
  const url = data.html_url ?? `https://github.com/${repo}/security/advisories/${ghsa}`;
  const m = url.match(/github\.com\/([^/]+)\/([^/]+)\/security\/advisories\//);
  const slug = m ? `${m[1]}/${m[2]}` : repo;
  const [owner, name] = slug.split('/');
  const cveId = data.cve_id ?? cve; // GitHub-assigned, else a pinned downstream CVE
  // Don't fabricate a severity if the API omits/renames the field; flag it ('unknown',
  // sorted last, warned below) rather than silently claiming a specific level. Severity is
  // always the upstream maintainers' rating of the bug, also for a hand-pinned downstream CVE:
  // it rates the finding, not the id. The numeric score is the one dropped there (below).
  const sev = (data.severity ?? '').toLowerCase();
  const v4 = data.cvss_severities?.cvss_v4;
  const v3 = data.cvss_severities?.cvss_v3 ?? data.cvss;
  const scored = v4?.score ? v4 : v3?.score ? v3 : null;
  const cvss = scored ? { score: scored.score, vector: scored.vector_string } : null;
  return {
    owner,
    repo: name,
    ghsa: data.ghsa_id,
    ...(cveId ? { cve: cveId } : {}),
    severity: KNOWN_SEVERITY.has(sev) ? sev : 'unknown',
    // the upstream GHSA's own score, omitted rather than guessed when it has none — and
    // omitted for a CVE pinned by hand in ADVISORY_SOURCES, where the upstream score would sit
    // next to an id someone else assigned and read as that CVE's score
    ...(cvss && !(cve && !data.cve_id) ? { cvss } : {}),
    ...(data.published_at ? { published: data.published_at.slice(0, 10) } : {}),
    title: title ?? data.summary,
    domain: domains[slug] ?? domains[repo] ?? '',
    url,
  };
}

/** Whether a repository advisory credits `login` (a pending or declined credit doesn't count). */
export function creditedTo(data, login) {
  return (data.credits_detailed ?? []).some(
    (c) => c?.user?.login === login && (c.state ?? 'accepted') === 'accepted',
  );
}

/** Every `owner/repo` or github.com link in a list, whatever separates them, as unique slugs. */
export function repoSlugs(text) {
  const re = /(?:(?:https?:\/\/)?(?:www\.)?github\.com[/:])?([\w-]+)\/([\w.-]+)(?:\/[^\s,;|"']*)?/g;
  return [...new Set([...(text ?? '').matchAll(re)].map((m) => `${m[1]}/${m[2].replace(/\.git$/, '')}`))];
}

const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 };

/**
 * One scan of the repos → advisories[] rows. `scans` is [{ repo, found }], `found` being that
 * repo's published advisories, or null when the request failed: a failed repo keeps the rows it
 * had. An advisory counts when `sources` lists it or it credits `login`.
 */
export function mergeAdvisories({ scans, sources, previous, login, domains }) {
  const source = new Map(sources.map((s, i) => [s.ghsa, { ...s, order: i }]));
  const rows = new Map();
  const failed = new Set(scans.filter((s) => !s.found).map((s) => s.repo));
  for (const a of previous) if (failed.has(`${a.owner}/${a.repo}`)) rows.set(a.ghsa, a);
  const fresh = new Map();
  for (const { repo, found } of scans) {
    for (const data of found ?? []) {
      const src = source.get(data.ghsa_id);
      if (!src && !creditedTo(data, login)) continue;
      const row = advisoryFromApi(data, { ...src, repo, ghsa: data.ghsa_id }, domains);
      // a renamed repo is scanned under both names; whichever name carries the tag wins
      if (row && !fresh.get(row.ghsa)?.domain) fresh.set(row.ghsa, row);
    }
  }
  for (const [ghsa, row] of fresh) rows.set(ghsa, row);
  const order = (a) => source.get(a.ghsa)?.order ?? Infinity;
  // CVE-bearing first (the headline), then severity, then the order of the source list; the id
  // breaks what is left, so parallel requests can't reshuffle rows from one sync to the next
  return [...rows.values()].sort(
    (a, b) =>
      (a.cve ? 0 : 1) - (b.cve ? 0 : 1) ||
      (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9) ||
      (order(a) === order(b) ? a.ghsa.localeCompare(b.ghsa) : order(a) - order(b)),
  );
}

// Best file name first. The -dark variants are drawn for a dark page, which this one is.
const LOGO_NAMES = ['mark-dark', 'logo-dark', 'mark', 'logo', 'icon', 'favicon'];
const LOGO_MAX_BYTES = 100_000;

/**
 * The blob in a git tree that is the repo's own logo, or undefined. `declared` is an exact path
 * that wins over the name search. Folders called logos/ hold other projects' logos.
 */
export function pickLogo(tree, declared) {
  const blobs = tree.filter((t) => t.type === 'blob' && t.size <= LOGO_MAX_BYTES && /\.(svg|png|webp)$/i.test(t.path));
  if (declared) return blobs.find((t) => t.path === declared);
  const rank = (path) => LOGO_NAMES.indexOf(path.split('/').at(-1).replace(/\.\w+$/, '').toLowerCase());
  return blobs
    .filter((t) => rank(t.path) >= 0 && !/(^|\/)(logos|node_modules|vendor|testdata|fixtures|template)\//i.test(t.path))
    .sort(
      (a, b) =>
        rank(a.path) - rank(b.path) ||
        a.path.split('/').length - b.path.split('/').length ||
        a.path.localeCompare(b.path),
    )[0];
}

/** `owner/repo` → where its GitHub Pages site is served. */
export function pagesUrl(slug) {
  const [owner, repo] = slug.split('/');
  const host = `${owner}.github.io`;
  return repo.toLowerCase() === host.toLowerCase() ? `https://${host}/` : `https://${host}/${repo}/`;
}

/**
 * Published Pages sites ({ slug, archived }) against the listed ones. `unlisted` are the slugs
 * neither listed nor excluded; `gone` are listed urls whose site is unpublished or whose repo is
 * excluded (archived, say).
 */
export function siteDrift(pages, sites, { rules, exclude }) {
  const listed = new Set(sites.map((s) => s.url));
  const wanted = pages.filter(
    ({ slug, archived }) =>
      !Object.hasOwn(exclude, slug) && !rules.some((r) => r.when({ slug, archived, owner: slug.split('/')[0] })),
  );
  const urls = new Set(wanted.map((p) => pagesUrl(p.slug)));
  return {
    unlisted: wanted.filter((p) => !listed.has(pagesUrl(p.slug))).map((p) => p.slug).sort(),
    gone: sites.map((s) => s.url).filter((u) => !urls.has(u)),
  };
}

const STALE_DAYS = 3;

/** What a sync left for a person to fix, one line each. Empty means nothing to do. */
export function attention(profile, today) {
  const out = [];
  const { contributions = [], issues = [], advisories = [], meta = {} } = profile;
  const untagged = [...contributions, ...issues, ...advisories].filter((x) => !x.domain);
  for (const slug of new Set(untagged.map((x) => `${x.owner}/${x.repo}`)))
    out.push(`${slug} has no domain tag: add it to DOMAIN_BY_REPO in scripts/domains.mjs`);
  for (const a of advisories.filter((x) => x.severity === 'unknown'))
    out.push(`${a.owner}/${a.repo} ${a.ghsa} has a severity the sync does not know`);
  // One held run is a hiccup; several in a row means that part of the page is going stale.
  const parts = { 'GitHub lists': meta.syncedAt, advisories: meta.advisoriesSyncedAt, writing: meta.writingSyncedAt, 'sites check': meta.sitesCheckedAt };
  for (const [name, date] of Object.entries(parts)) {
    const age = (Date.parse(today) - Date.parse(date)) / 86_400_000;
    if (!(age <= STALE_DAYS)) out.push(`${name} last synced ${date ?? 'never'}: every run since kept the old data, see its log`);
  }
  if (!meta.mergedReach) out.push('the merged-reach lookup failed, so its line is hidden');
  for (const slug of meta.unreviewedReach ?? [])
    out.push(`${slug} has 20k+ stars and is not reviewed: add it to REACH_REVIEWED or LISTING_REPOS in scripts/domains.mjs`);
  for (const slug of meta.unlistedSites ?? [])
    out.push(`${slug} publishes a Pages site: list it in profile.json sites or exclude it in scripts/sites.mjs`);
  for (const url of meta.goneSites ?? [])
    out.push(`${url} is listed in profile.json sites but is unpublished, archived or excluded`);
  return out;
}
