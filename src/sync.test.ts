import { describe, expect, it } from 'vitest';
// @ts-expect-error — plain .mjs sync helpers, no type declarations
import { advisoryFromApi, attention, creditedTo, mergeAdvisories, normalizeVersion, pagesUrl, pickLogo, repoSlugs, siteDrift, orgRows, upstreamRows, writingRows } from '../scripts/sync-lib.mjs';

describe('normalizeVersion', () => {
  it.each([
    ['v0.12.0', 'v0.12.0'],
    ['omega-0.0.2', 'v0.0.2'],
    ['1.2.3-rc.1', 'v1.2.3-rc.1'],
    ['nightly', 'nightly'],
  ])('%s → %s', (tag, out) => expect(normalizeVersion(tag)).toBe(out));
});

const gh = (o: string, n: number, state: string, createdAt: string, closedAt?: string | null) => ({
  repository: { nameWithOwner: o },
  number: n,
  state,
  title: `t${n}`,
  url: `https://github.com/${o}/pull/${n}`,
  createdAt,
  closedAt,
});
const opts = {
  isOwn: (s: string) => s.startsWith('kanywst/'),
  exclude: new Set(['x/y#9']),
  domains: { 'a/b': 'Authz' },
};

describe('upstreamRows', () => {
  const rows = upstreamRows(
    [
      gh('kanywst/self', 1, 'MERGED', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'),
      gh('x/y', 9, 'OPEN', '2026-01-01T00:00:00Z'),
      gh('a/b', 2, 'OPEN', '2026-03-01T00:00:00Z', '0001-01-01T00:00:00Z'),
      gh('a/b', 3, 'MERGED', '2026-01-01T00:00:00Z', '2026-05-01T00:00:00Z'),
      gh('c/d', 4, 'MERGED', '2026-04-01T00:00:00Z', '2026-04-02T00:00:00Z'),
      gh('c/d', 5, 'CLOSED', '2026-06-01T00:00:00Z', null),
      { repository: null, number: 6 },
    ],
    opts,
  );

  it('drops own repos, excluded items and malformed rows', () => {
    expect(rows.map((r: { number: number }) => r.number)).toEqual([3, 4, 2, 5]);
  });

  it('dates a row by when it landed, falling back to createdAt for open or missing closedAt', () => {
    expect(rows.map((r: { date: string }) => r.date)).toEqual([
      '2026-05-01',
      '2026-04-02',
      '2026-03-01',
      '2026-06-01',
    ]);
  });

  it('tags domains and lowercases state', () => {
    expect(rows[0]).toMatchObject({ owner: 'a', repo: 'b', domain: 'Authz', state: 'merged' });
    expect(rows[1].domain).toBe('');
    expect(rows[0]).not.toHaveProperty('_date');
  });
});

describe('orgRows', () => {
  it('sorts by stars, newest first among ties', () => {
    const out = orgRows(
      [
        { name: 'new0', description: 'd', createdAt: '2026-03-01', url: 'a', stargazerCount: 0 },
        { name: 'old5', description: 'd', createdAt: '2025-01-01', url: 'b', stargazerCount: 5 },
        { name: 'mid0', description: 'd', createdAt: '2026-02-01', url: 'c' },
        { name: 'old9', description: 'd', createdAt: '2024-01-01', url: 'e', stargazerCount: 9 },
      ],
      { exclude: new Set(), blurbs: {}, langs: {} },
    );
    expect(out.map((r: { name: string; stars: number }) => [r.name, r.stars])).toEqual([
      ['old9', 9],
      ['old5', 5],
      ['new0', 0],
      ['mid0', 0],
    ]);
  });

  it('sorts newest first and drops excluded or undescribed repos, honouring overrides', () => {
    const out = orgRows(
      [
        { name: 'old', description: 'o', createdAt: '2026-01-01', url: 'u1', primaryLanguage: { name: 'Go' } },
        { name: 'new', description: 'n', createdAt: '2026-02-01', url: 'u2', primaryLanguage: null },
        { name: '.github', description: 'x', createdAt: '2026-03-01', url: 'u3' },
        { name: 'bare', description: '', createdAt: '2026-04-01', url: 'u4' },
        { name: 'curated', description: '', createdAt: '2025-01-01', url: 'u5' },
      ],
      { exclude: new Set(['.github']), blurbs: { curated: 'by hand' }, langs: { new: 'MDX' } },
    );
    expect(out).toEqual([
      { name: 'new', lang: 'MDX', stars: 0, blurb: 'n', url: 'u2' },
      { name: 'old', lang: 'Go', stars: 0, blurb: 'o', url: 'u1' },
      { name: 'curated', lang: '', stars: 0, blurb: 'by hand', url: 'u5' },
    ]);
  });
});

describe('writingRows', () => {
  it('keeps title/url/date/tags/minutes, newest first, and drops malformed articles', () => {
    const out = writingRows([
      { title: 'a', url: 'u1', published_at: '2026-10-01T00:00:00Z', tag_list: ['x', 'y', 'z', 'w'], reading_time_minutes: 4, public_reactions_count: 3 },
      { title: 'b', url: 'u2', published_at: '2026-11-01T00:00:00Z', tag_list: null },
      { title: 'no date', url: 'u3' },
    ]);
    expect(out).toEqual([
      { title: 'b', url: 'u2', date: '2026-11-01', tags: [], minutes: null, description: '' },
      { title: 'a', url: 'u1', date: '2026-10-01', tags: ['x', 'y', 'z'], minutes: 4, description: '' },
    ]);
  });
});

describe('advisoryFromApi', () => {
  const base = {
    state: 'published',
    ghsa_id: 'GHSA-1',
    html_url: 'https://github.com/new/name/security/advisories/GHSA-1',
    severity: 'High',
    summary: 's',
    published_at: '2026-06-30T14:16:34Z',
    cve_id: 'CVE-1',
    cvss_severities: {
      cvss_v3: { score: 7.5, vector_string: 'CVSS:3.1/AV:N' },
      cvss_v4: { score: null, vector_string: null },
    },
  };
  const src = { repo: 'old/name', ghsa: 'GHSA-1' };

  it('skips anything not published', () => {
    expect(advisoryFromApi({ ...base, state: 'draft' }, src, {})).toBeNull();
  });

  it('follows a rename through html_url and keeps the domain of either slug', () => {
    const a = advisoryFromApi(base, src, { 'old/name': 'PKI' });
    expect(a).toMatchObject({ owner: 'new', repo: 'name', domain: 'PKI', severity: 'high', published: '2026-06-30' });
  });

  it('prefers a v4 score and falls back to v3', () => {
    expect(advisoryFromApi(base, src, {}).cvss).toEqual({ score: 7.5, vector: 'CVSS:3.1/AV:N' });
    const v4 = { ...base, cvss_severities: { ...base.cvss_severities, cvss_v4: { score: 8.1, vector_string: 'CVSS:4.0/x' } } };
    expect(advisoryFromApi(v4, src, {}).cvss.score).toBe(8.1);
  });

  it('never invents a severity, and drops the score next to a hand-pinned CVE', () => {
    expect(advisoryFromApi({ ...base, severity: 'weird' }, src, {}).severity).toBe('unknown');
    const pinned = advisoryFromApi({ ...base, cve_id: null }, { ...src, cve: 'CVE-DOWN' }, {});
    expect(pinned.cve).toBe('CVE-DOWN');
    expect(pinned).not.toHaveProperty('cvss');
  });
});

describe('advisory discovery', () => {
  it('counts only an accepted credit for that login', () => {
    const credit = (login: string, state?: string) => ({ credits_detailed: [{ user: { login }, state }] });
    expect(creditedTo(credit('kanywst', 'accepted'), 'kanywst')).toBe(true);
    expect(creditedTo(credit('kanywst', 'pending'), 'kanywst')).toBe(false);
    expect(creditedTo(credit('other', 'accepted'), 'kanywst')).toBe(false);
    expect(creditedTo({}, 'kanywst')).toBe(false);
    expect(creditedTo({ credits_detailed: [{ user: null }] }, 'kanywst')).toBe(false);
  });

  it('reads repos from slugs and links, whatever separates them, once each', () => {
    for (const text of [
      'a/b c/d.e', 'a/b,c/d.e', 'a/b;c/d.e', 'a/b|c/d.e', 'a/b\nc/d.e\na/b', '["a/b","c/d.e"]',
      'https://github.com/a/b/security/advisories/GHSA-1 github.com/c/d.e', 'http://github.com/a/b?tab=x https://github.com/c/d.e.git',
    ])
      expect(repoSlugs(text), text).toEqual(['a/b', 'c/d.e']);
    expect(repoSlugs(undefined)).toEqual([]);
  });
});

describe('mergeAdvisories', () => {
  const api = (id: string, repo: string, over = {}) => ({
    state: 'published', ghsa_id: id, severity: 'low', summary: id, published_at: '2026-01-02T00:00:00Z', cve_id: null,
    html_url: `https://github.com/${repo}/security/advisories/${id}`,
    credits_detailed: [{ user: { login: 'kanywst' }, state: 'accepted' }], ...over,
  });
  const merge = (over = {}) =>
    mergeAdvisories({ scans: [], sources: [], previous: [], login: 'kanywst', domains: {}, ...over });
  const ids = (rows: { ghsa: string }[]) => rows.map((r) => r.ghsa);

  it('shows a credited advisory nobody listed, and ignores one credited to someone else', () => {
    const found = [api('G1', 'a/b'), api('G2', 'a/b', { credits_detailed: [] })];
    expect(ids(merge({ scans: [{ repo: 'a/b', found }] }))).toEqual(['G1']);
  });

  it('applies a listed override, wherever the advisory was found', () => {
    const sources = [{ repo: 'wrong/name', ghsa: 'G1', title: 'short', cve: 'CVE-1' }];
    const scans = [{ repo: 'wrong/name', found: [] }, { repo: 'a/b', found: [api('G1', 'a/b', { credits_detailed: [] })] }];
    expect(merge({ scans, sources })).toMatchObject([{ owner: 'a', repo: 'b', title: 'short', cve: 'CVE-1' }]);
  });

  it('keeps the rows of a repo whose scan failed, and drops one that answered without it', () => {
    const previous = [{ owner: 'a', repo: 'b', ghsa: 'G1', severity: 'low' }, { owner: 'c', repo: 'd', ghsa: 'G2', severity: 'low' }];
    expect(ids(merge({ previous, scans: [{ repo: 'a/b', found: null }, { repo: 'c/d', found: [] }] }))).toEqual(['G1']);
  });

  it('gives a renamed repo one tagged row, in whatever order the two names answer', () => {
    const scans = ['old/x', 'new/x'].map((repo) => ({ repo, found: [api('G1', 'new/x')] }));
    for (const s of [scans, [...scans].reverse()])
      expect(merge({ scans: s, domains: { 'old/x': 'PKI' } })).toMatchObject([{ owner: 'new', domain: 'PKI' }]);
  });

  it('sorts by CVE, severity, source order, then id', () => {
    const found = [api('G9', 'a/b'), api('G1', 'a/b'), api('G5', 'a/b'), api('G2', 'a/b', { severity: 'high' }), api('G3', 'a/b', { cve_id: 'CVE-1' })];
    expect(ids(merge({ scans: [{ repo: 'a/b', found }], sources: [{ repo: 'a/b', ghsa: 'G5' }] }))).toEqual(['G3', 'G2', 'G5', 'G1', 'G9']);
  });
});

describe('attention', () => {
  const row = { owner: 'o', repo: 'r', domain: 'PKI' };
  const day = '2026-12-25';
  const meta = { syncedAt: day, advisoriesSyncedAt: day, writingSyncedAt: day, sitesCheckedAt: day, mergedReach: { repos: 1, stars: 1 } };
  const clean = { contributions: [row], issues: [], advisories: [{ ...row, severity: 'low' }], meta };

  it('is quiet on clean data, up to three days old', () => {
    expect(attention(clean, '2026-12-28')).toEqual([]);
  });

  it('names each untagged repo once, and an unknown severity', () => {
    const bad = { ...clean, contributions: [{ ...row, domain: '' }, { ...row, domain: '' }], advisories: [{ ...row, ghsa: 'G1', severity: 'unknown' }] };
    const out = attention(bad, day);
    expect(out).toHaveLength(2);
    expect(out[0]).toContain('o/r has no domain tag');
    expect(out[1]).toContain('G1');
  });

  it.each(['syncedAt', 'advisoriesSyncedAt', 'writingSyncedAt', 'sitesCheckedAt'])('flags %s when old or missing', (key) => {
    expect(attention({ ...clean, meta: { ...meta, [key]: '2026-12-21' } }, day)).toHaveLength(1);
    expect(attention({ ...clean, meta: { ...meta, [key]: undefined } }, day)).toHaveLength(1);
  });

  it('reports an empty profile instead of throwing', () => {
    expect(attention({}, day)).toHaveLength(5);
  });

  it('flags a Pages site nobody decided on and a listed one that is gone', () => {
    const items = attention({ ...clean, meta: { ...meta, unlistedSites: ['me/b'], goneSites: ['https://me.github.io/old/'] } }, day);
    expect(items).toHaveLength(2);
    expect(items.join()).toMatch(/me\/b.*me\.github\.io\/old/);
  });

  it('flags a hidden reach figure and an unreviewed big repo', () => {
    expect(attention({ ...clean, meta: { ...meta, mergedReach: undefined, unreviewedReach: ['x/y'] } }, day)).toHaveLength(2);
  });
});

describe('pickLogo', () => {
  const blob = (path: string, size = 500) => ({ type: 'blob', path, size, sha: path });
  const pick = (paths: ReturnType<typeof blob>[], declared?: string) => pickLogo(paths, declared)?.path;

  it('prefers the dark mark, then the shallowest file', () => {
    expect(pick([blob('public/favicon.svg'), blob('a/b/mark-light.png'), blob('a/b/mark-dark.png')])).toBe('a/b/mark-dark.png');
    expect(pick([blob('guides/x/favicon.svg'), blob('public/favicon.svg')])).toBe('public/favicon.svg');
  });

  it("skips oversized files, other projects' logos and names that only contain the word", () => {
    expect(pick([blob('logo.png', 500_000), blob('src/logos/logo.svg'), blob('docs/logo-flow.svg')])).toBeUndefined();
  });

  it('takes a declared path over the search, and nothing when that path is gone', () => {
    expect(pick([blob('logo.svg'), blob('art/face.png')], 'art/face.png')).toBe('art/face.png');
    expect(pick([blob('logo.svg')], 'art/face.png')).toBeUndefined();
  });
});

describe('siteDrift', () => {
  const rules = [{ when: (s: { archived: boolean }) => s.archived, reason: 'archived' }];
  const exclude = { 'me/me.github.io': 'this page' };
  const page = (slug: string, archived = false) => ({ slug, archived });

  it('builds the served address for project and owner sites', () => {
    expect(pagesUrl('me/a.sh')).toBe('https://me.github.io/a.sh/');
    expect(pagesUrl('me/me.github.io')).toBe('https://me.github.io/');
  });

  it('names sites that are neither listed nor excluded, and listed ones that went away', () => {
    const sites = ['a', 'old', 'deleted'].map((n) => ({ url: `https://me.github.io/${n}/` }));
    const pages = [page('me/a'), page('me/b'), page('me/old', true), page('me/me.github.io')];
    expect(siteDrift(pages, sites, { rules, exclude })).toEqual({
      unlisted: ['me/b'],
      gone: ['https://me.github.io/old/', 'https://me.github.io/deleted/'],
    });
  });
});
