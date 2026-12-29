import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import profile from './data/profile.json';
import logos from './data/logos.json';
import {
  WINDOW_DAYS,
  daysAgo,
  firstSeen,
  isNew,
  movements,
  todayUTC,
  type Movement,
} from './fresh';

const { profile: me, flagships, advisories, orgs, contributions, issues } = profile;

type Article = {
  title: string;
  url: string;
  date: string;
  tags: string[];
  minutes: number | null;
  description: string;
};
// filled by scripts/sync-devto.mjs; absent until the first sync after it shipped, and the
// section simply doesn't render without it
const writing: Article[] = (profile as { writing?: Article[] }).writing ?? [];

type Site = { name: string; url: string; blurb: string; kind: string; mark?: string };
const sites: Site[] = profile.sites;
// grouped in the order the kinds first appear in the file
const siteGroups = [...new Set(sites.map((s) => s.kind))].map((kind) => ({
  kind,
  items: sites.filter((s) => s.kind === kind),
}));

// The sync script already writes them in star order; sorting here too keeps the ranking
// a property of the UI rather than a trust in the file.
const ranked = [...flagships].sort((a, b) => b.stars - a.stars || a.name.localeCompare(b.name));

const PR_STATES = ['merged', 'open', 'closed'] as const;

// The upstream lists run to dozens of rows. Show a slice and let the reader ask for the
// rest, so the sections below stay reachable without a long scroll.
const PREVIEW_ROWS = 4;

// The top 3 by stars get the podium treatment; the rest stay compact rows.
const PODIUM = 3;

// Org sections are discovered most-starred first and run to ~15 repos; two rows of three is the preview.
const ORG_PREVIEW = 6;

// GitHub's own language colors, so the dot reads as the language at a glance. Anything
// unmapped falls back to the muted foreground.
const LANG_COLOR: Record<string, string> = {
  Go: '#00ADD8',
  Rust: '#dea584',
  Python: '#3572A5',
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  Shell: '#89e051',
  Zig: '#ec915c',
  Ruby: '#701516',
  HTML: '#e34c26',
  Astro: '#ff5a03',
  MDX: '#fcb32c',
  List: '#8b8b93',
};

// github.com/<login>.png, not avatars.githubusercontent.com/<login>: the short form is keyed
// on user logins and hands an org (spiffe, kubernetes, …) the default identicon. The .png URL
// costs a 302, which the preconnect in index.html keeps cheap.
const avatar = (login: string) => `https://github.com/${login}.png?size=160`;

// owner/repo → its own logo, kept in public/logos by scripts/sync-logos.mjs. A repo without
// one shows its owner's avatar.
const repoLogo = (url: string) => (logos as Record<string, string>)[new URL(url).pathname.slice(1)];
const ownerOf = (url: string) => new URL(url).pathname.split('/')[1];

// The fixed-size slot at the left of every org and repo entry. The box is drawn by CSS before
// any image arrives, so nothing shifts, and the initial underneath is what is left when an
// image fails. Decorative: the name is always the text beside it.
export function Logo({ src, owner, name }: { src?: string; owner: string; name: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="logo" aria-hidden="true">
      <span className="logo-initial">{name.charAt(0)}</span>
      {!failed && (
        <img
          className={src && !src.endsWith('#light') ? 'logo-own' : undefined}
          src={src ?? avatar(owner)}
          alt=""
          width={32}
          height={32}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

function RepoLogo({ url, name }: { url: string; name: string }) {
  return <Logo src={repoLogo(url)} owner={ownerOf(url)} name={name} />;
}

function LangDot({ lang }: { lang: string }) {
  if (!lang) return null;
  return (
    <span className="lang">
      <i className="lang-dot" style={{ background: LANG_COLOR[lang] ?? 'var(--faint)' }} />
      {lang}
    </span>
  );
}

// "new" is a word, not a dot: a dot alone is colour carrying meaning (WCAG 1.4.1), and the
// word is short enough in a mono face to sit inline with a repo name.
function NewTag({ url, now }: { url: string; now: string }) {
  if (!isNew(url, now)) return null;
  const d = firstSeen(url);
  return (
    <span className="new-tag" title={d ? `first seen ${d} (${daysAgo(d, now)})` : undefined}>
      <i className="new-dot" aria-hidden="true" />
      new
    </span>
  );
}

// Chart-style movement against a week ago. Glyph + number for the eye, a full sentence for
// a screen reader; nothing at all when nothing moved, so the marks stay rare enough to read.
function RankMove({ m }: { m: Movement | undefined }) {
  if (!m) return null;
  if (m.kind === 're')
    return (
      <span className="rank-move re" title="back in the ranking this week">
        re<span className="sr-only"> (re-entered this week)</span>
      </span>
    );
  if (m.kind !== 'move' || m.climbed === 0) return null;
  const up = m.climbed > 0;
  const n = Math.abs(m.climbed);
  return (
    <span
      className={`rank-move ${up ? 'up' : 'down'}`}
      title={`${up ? 'up' : 'down'} ${n} place${n === 1 ? '' : 's'} since last week`}
    >
      <span aria-hidden="true">
        {up ? '▲' : '▼'}
        {n}
      </span>
      <span className="sr-only">
        {' '}
        ({up ? 'up' : 'down'} {n} place{n === 1 ? '' : 's'} this week)
      </span>
    </span>
  );
}

function StarGain({ m }: { m: Movement | undefined }) {
  const gained = m && m.kind !== 'new' ? m.gained : 0;
  if (!gained) return null;
  return (
    <span className="star-gain" title={`+${gained} star${gained === 1 ? '' : 's'} in the last ${WINDOW_DAYS} days`}>
      <span aria-hidden="true">+{gained}</span>
      <span className="sr-only">
        {' '}
        ({gained} new star{gained === 1 ? '' : 's'} this week)
      </span>
    </span>
  );
}

function CrownIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
      <path d="M3 6 7.6 11.4 12 4 16.4 11.4 21 6 19.3 16H4.7Z" />
      <rect x="4.7" y="17.5" width="14.6" height="2.5" rx="1.1" />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56v-2c-3.2.7-3.87-1.36-3.87-1.36-.52-1.32-1.27-1.67-1.27-1.67-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.02 1.75 2.69 1.24 3.34.95.1-.74.4-1.24.72-1.53-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.18-3.1-.12-.29-.51-1.46.11-3.05 0 0 .96-.31 3.15 1.18.91-.25 1.89-.38 2.86-.38.97 0 1.95.13 2.86.38 2.18-1.49 3.14-1.18 3.14-1.18.62 1.59.23 2.76.11 3.05.74.81 1.18 1.84 1.18 3.1 0 4.42-2.69 5.4-5.25 5.68.41.36.78 1.06.78 2.13v3.16c0 .31.21.67.8.55C20.21 21.39 23.5 17.08 23.5 12 23.5 5.65 18.35.5 12 .5z" />
    </svg>
  );
}

function Hero({ compact }: { compact: boolean }) {
  return (
    <header className={`main-content${compact ? ' main-content--top' : ''}`}>
      {/* hero-inner is the View Transition unit: same content/size in both states, so it
          morphs by a pure translate from centered (landing) to top (compact) */}
      <div className="hero-inner">
        <img
          src={avatar(me.name)}
          alt=""
          width={64}
          height={64}
          className="avatar"
        />

        <div className="text-content">
          <h1 className="hero-hi">👋 Hi, I&rsquo;m {me.name}.</h1>
          <p>
            {me.tagline.split(/(Authorization)/).map((part, i) =>
              part === 'Authorization' ? (
                <span className="hl" key={i}>
                  {part}
                </span>
              ) : (
                part
              ),
            )}
          </p>
        </div>

        <div className="social-links">
          <a
            href={me.links.github}
            aria-label="GitHub"
            title="GitHub"
            className="social-link"
            target="_blank"
            rel="noreferrer"
          >
            <GitHubIcon />
          </a>
          <a className="social-link text-link" href={me.links.devto} target="_blank" rel="noreferrer">
            dev.to
          </a>
          {orgs.map((o) => (
            <a key={o.name} className="social-link text-link" href={o.url} target="_blank" rel="noreferrer">
              {o.name}
            </a>
          ))}
        </div>
      </div>
    </header>
  );
}

type Flagship = {
  name: string;
  lang: string;
  version: string | null;
  stars: number;
  tagline: string;
  url: string;
};

// #1 wears the crown, #2/#3 carry their numeral. Rank is the only difference between
// them: same card, progressively smaller.
function PodiumCard({
  repo,
  rank,
  move,
  now,
  style,
}: {
  repo: Flagship;
  rank: number;
  move: Movement | undefined;
  now: string;
  style: CSSProperties;
}) {
  return (
    <li className="reveal" style={style}>
      <a className={`pod pod-${rank}`} href={repo.url} target="_blank" rel="noreferrer">
        {/* An aria-label here would REPLACE the accessible name rather than add to it, so
            the tagline, language and version below were never announced — the top three
            repos read out as less than the plain rows underneath them. The rank and star
            count are carried as visually-hidden text instead, which leaves the rest of the
            card's real content in the accessible name where it belongs. */}
        <span className="sr-only">
          Rank {rank}, {repo.stars} star{repo.stars === 1 ? '' : 's'}.
        </span>
        <span className="pod-rank-col">
          <span className="pod-rank" aria-hidden="true">
            {rank === 1 ? <CrownIcon /> : rank}
          </span>
          <RankMove m={move} />
        </span>
        <RepoLogo url={repo.url} name={repo.name} />
        <span className="pod-body">
          <span className="pod-title">
            <span className="pod-name">{repo.name}</span>
            <NewTag url={repo.url} now={now} />
          </span>
          <span className="pod-desc">{repo.tagline}</span>
          <span className="pod-meta">
            <LangDot lang={repo.lang} />
            {repo.version && <span className="m-ver">{repo.version}</span>}
          </span>
        </span>
        {/* only the glyph and the number are hidden (the sr-only rank line above already
            says the count); the gain stays outside so its sentence is announced */}
        <span className="pod-stars">
          <span className="pod-star-glyph" aria-hidden="true">
            ★
          </span>
          <b aria-hidden="true">{repo.stars}</b>
          <StarGain m={move} />
        </span>
      </a>
    </li>
  );
}

type Contribution = {
  owner: string;
  repo: string;
  number: number;
  state: string;
  domain: string;
  title: string;
  url: string;
  // landed (merged/closed) or, still open, opened — YYYY-MM-DD
  date?: string;
};

// A state marker rather than a filled badge. The old 70px block put the loudest element of
// every row in the column carrying the least information — with the default filter on,
// "MERGED" repeated in teal down the whole list and read as a stripe, not as data. The word
// stays in the DOM (color alone is not an accessible carrier); the dot does the scanning.
function Marker({ kind, label, children }: { kind: string; label: string; children?: ReactNode }) {
  return (
    <span className={`marker marker-${kind}`}>
      <i className="marker-dot" aria-hidden="true" />
      {label}
      {children}
    </span>
  );
}

// null when the vector carries no version prefix (legacy v2 vectors): no label beats a guess
const cvssVersion = (vector: string) => /^CVSS:(\d\.\d)/.exec(vector)?.[1] ?? null;

// filled by sync-profile.mjs; the PR section's one-line reach summary
const reach = (profile.meta as { mergedReach?: { repos: number; stars: number } }).mergedReach;
const compact = (n: number) =>
  new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n).toLowerCase();

// month precision: the day adds nothing a reader scanning 120 rows can use
const month = (date?: string) => date?.slice(0, 7);

function ContribRows({ items, base, now }: { items: Contribution[]; base: number; now: string }) {
  return (
    <ul className="rows rows--2">
      {items.map((c, i) => (
        <li key={c.url} className="reveal" style={{ ['--i']: base + i } as CSSProperties}>
          <a className={`row entry${isNew(c.url, now) ? ' is-new' : ''}`} href={c.url} target="_blank" rel="noreferrer">
            <Logo owner={c.owner} name={c.owner} />
            <span className="row-body">
              <span className="row-name mono" title={`${c.owner}/${c.repo}#${c.number}`}>
                {c.owner}/<b>{c.repo}</b>
                <span className="num">#{c.number}</span>
                <NewTag url={c.url} now={now} />
              </span>
              <span className="row-desc">{c.title}</span>
              <span className="row-meta-inline">
                <Marker kind={c.state} label={c.state} />
                {c.domain && <span className="m-domain">{c.domain}</span>}
                {c.date && (
                  <time className="m-date" dateTime={c.date} title={c.date}>
                    {month(c.date)}
                  </time>
                )}
              </span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

type Advisory = {
  owner: string;
  repo: string;
  ghsa: string;
  cve?: string;
  severity: string;
  title: string;
  domain: string;
  url: string;
  cvss?: { score: number; vector: string };
  published?: string;
};

function AdvisoryRows({ items, base, now }: { items: Advisory[]; base: number; now: string }) {
  return (
    <ul className="rows rows--2">
      {items.map((a, i) => (
        <li key={a.url} className="reveal" style={{ ['--i']: base + i } as CSSProperties}>
          <a className={`row entry${isNew(a.url, now) ? ' is-new' : ''}`} href={a.url} target="_blank" rel="noreferrer">
            <Logo owner={a.owner} name={a.owner} />
            <span className="row-body">
              <span className="row-name mono">
                {a.owner}/<b>{a.repo}</b>
                <NewTag url={a.url} now={now} />
              </span>
              <span className="row-desc">{a.title}</span>
              <span className="row-meta-inline">
                <Marker kind={`sev-${a.severity}`} label={a.severity}>
                  {a.cvss && (
                    <span className="cvss" title={a.cvss.vector}>
                      <span className="sr-only"> CVSS </span>
                      {a.cvss.score.toFixed(1)}
                      {/* GitHub picks the version behind `severity` itself, so the score names
                          its own (v4.0 / v3.1) rather than passing as the same measurement */}
                      {cvssVersion(a.cvss.vector) && (
                        <span className="cvss-v">v{cvssVersion(a.cvss.vector)}</span>
                      )}
                    </span>
                  )}
                </Marker>
                {a.cve ? <span className="cve">{a.cve}</span> : <span className="ghsa">{a.ghsa}</span>}
                <span className="m-domain">{a.domain}</span>
                {a.published && (
                  <time className="m-date" dateTime={a.published} title={`published ${a.published}`}>
                    {month(a.published)}
                  </time>
                )}
              </span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function MoreButton({
  expanded,
  total,
  noun,
  onClick,
  style,
}: {
  expanded: boolean;
  total: number;
  noun: string;
  onClick: () => void;
  style: CSSProperties;
}) {
  return (
    <button className="more reveal" style={style} onClick={onClick} aria-expanded={expanded}>
      <svg
        className={`more-caret${expanded ? ' up' : ''}`}
        viewBox="0 0 24 24"
        width="11"
        height="11"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m5 9 7 7 7-7" />
      </svg>
      {expanded ? 'show less' : `show all ${total} ${noun}`}
    </button>
  );
}

export function ContribCloud({
  items,
  noun,
  style,
  skipTo,
}: {
  items: Contribution[];
  noun: 'pull request' | 'issue';
  style?: CSSProperties;
  skipTo?: string;
}) {
  // total contribution footprint (all states), aggregated by org. intentionally NOT
  // tied to the state filter, so the cloud stays a stable overview while the list below
  // responds to the chips
  const ownerCounts = useMemo(
    () =>
      [
        ...items
          .reduce((m, c) => {
            m.set(c.owner, (m.get(c.owner) ?? 0) + 1);
            return m;
          }, new Map<string, number>())
          .entries(),
      ]
        .map(([owner, count]) => ({ owner, count }))
        .sort((a, b) => b.count - a.count),
    [items],
  );

  if (ownerCounts.length === 0) return null;

  const counts = ownerCounts.map((o) => o.count);
  const min = Math.min(...counts);
  const max = Math.max(...counts);

  // The counts are a long tail — one org at 5, a couple at 4, and ~34 at exactly 1. Mapping
  // them linearly pinned every single-contribution org to the floor and spent the whole size
  // range on the top three. Square-rooting the ratio lifts the tail off the floor so the
  // middle of the distribution is actually legible as a middle.
  const size = (count: number) => {
    if (max === min) return 40;
    const ratio = Math.sqrt((count - min) / (max - min));
    return Math.round(32 + ratio * 34);
  };

  return (
    <div className="cloud reveal" style={style}>
      {/* the cloud is 40-odd org links, so tabbing from the section heading to the list
          underneath meant 40-odd stops through avatars. Visible on focus only. */}
      {skipTo && (
        <a className="skip" href={`#${skipTo}`}>
          skip the {noun} cloud
        </a>
      )}
      {ownerCounts.map(({ owner, count }) => {
        const px = size(count);
        return (
          <a
            key={owner}
            className="cloud-org"
            href={`https://github.com/${owner}`}
            target="_blank"
            rel="noreferrer"
            title={`${owner} — ${count} ${noun}${count > 1 ? 's' : ''}`}
            aria-label={`${owner}, ${count} ${noun}${count > 1 ? 's' : ''}`}
            style={{ width: px }}
          >
            <img
              src={avatar(owner)}
              alt=""
              width={px}
              height={px}
              loading="lazy"
            />
            {/* a badge reading "1" on 34 of 42 avatars is noise: the count is only worth
                printing where it says something the size isn't already saying */}
            {count > 1 && (
              <span className="org-count" aria-hidden="true">
                {count}
              </span>
            )}
          </a>
        );
      })}
    </div>
  );
}

// "3 new" beside a section heading, so an addition that sorts below the preview fold is still
// announced where the reader is already looking.
// On the long lists it doubles as a filter: the lists keep their order (merged first, then
// by date), so this week's open PR can sit behind the preview fold, and one press brings
// exactly those rows up instead of reshuffling the list for everyone.
function NewCount({
  items,
  now,
  pressed,
  onToggle,
}: {
  items: { url: string }[];
  now: string;
  pressed?: boolean;
  onToggle?: () => void;
}) {
  const n = items.filter((x) => isNew(x.url, now)).length;
  if (!n) return null;
  const body = (
    <>
      <i className="new-dot" aria-hidden="true" />
      {n} new
    </>
  );
  const title = `first seen in the last ${WINDOW_DAYS} days`;
  if (!onToggle)
    return (
      <span className="sec-new" title={title}>
        {body}
      </span>
    );
  return (
    <button
      className={`sec-new as-button${pressed ? ' on' : ''}`}
      title={pressed ? 'show every row again' : `${title} — show only these`}
      aria-pressed={pressed}
      onClick={onToggle}
    >
      {body}
    </button>
  );
}

type Org = (typeof orgs)[number];
// one org section's slice of the stagger: `head` is its heading's index, `end` the next free one
type OrgView = { org: Org; expanded: boolean; shown: Org['repos']; hasMore: boolean; head: number; end: number };

// `full` is the static copy scripts/prerender.mjs puts in <noscript>: every row in every
// state, and no filters or expanders, since nothing can press them there.
export function Detail({
  onClose,
  now,
  full = false,
}: {
  onClose: () => void;
  now: string;
  full?: boolean;
}) {
  const moves = useMemo(() => movements(ranked, now), [now]);
  const prCount = (s: string) => contributions.filter((c) => c.state === s).length;
  // closed PRs are rejected/superseded, so hidden by default and toggleable
  const [active, setActive] = useState<Set<string>>(
    () => new Set(full ? PR_STATES : ['merged', 'open']),
  );
  const [advExpanded, setAdvExpanded] = useState(full);
  const [prsExpanded, setPrsExpanded] = useState(full);
  const [issuesExpanded, setIssuesExpanded] = useState(full);
  const toggleState = (s: string) =>
    setActive((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  const [newPrsOnly, setNewPrsOnly] = useState(false);
  const [newIssuesOnly, setNewIssuesOnly] = useState(false);
  const [newAdvOnly, setNewAdvOnly] = useState(false);
  const [orgExpanded, setOrgExpanded] = useState<Set<string>>(
    () => new Set(full ? orgs.map((o) => o.name) : []),
  );
  const toggleOrg = (name: string) =>
    setOrgExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  const [writingExpanded, setWritingExpanded] = useState(full);
  const statePrs = contributions.filter((c) => active.has(c.state));
  const visiblePrs = newPrsOnly ? statePrs.filter((c) => isNew(c.url, now)) : statePrs;
  const visibleIssues = newIssuesOnly ? issues.filter((x) => isNew(x.url, now)) : issues;
  // "new only" is already a short list, so it skips the preview cut
  const shownPrs = prsExpanded || newPrsOnly ? visiblePrs : visiblePrs.slice(0, PREVIEW_ROWS);
  const shownIssues =
    issuesExpanded || newIssuesOnly ? visibleIssues : visibleIssues.slice(0, PREVIEW_ROWS);
  const visibleAdvisories = newAdvOnly ? advisories.filter((a) => isNew(a.url, now)) : advisories;
  const shownAdvisories =
    advExpanded || newAdvOnly ? visibleAdvisories : visibleAdvisories.slice(0, PREVIEW_ROWS);
  const hasAdvMore = !full && !newAdvOnly && advisories.length > PREVIEW_ROWS;
  const hasPrCloud = contributions.length > 0;
  const hasIssueCloud = issues.length > 0;
  const hasPrMore = !full && !newPrsOnly && visiblePrs.length > PREVIEW_ROWS;
  const hasIssueMore = !full && !newIssuesOnly && issues.length > PREVIEW_ROWS;

  // Stagger indices, precomputed in DOM order so every revealed element gets a monotonic
  // --i without mutating a counter mid-render (keeps render pure under Strict/concurrent).
  const at = (n: number): CSSProperties => ({ ['--i']: n } as CSSProperties);
  const cveCount = advisories.filter((a) => 'cve' in a && a.cve).length;
  const workHead = 0;
  const flagshipsStart = workHead + 1;
  const advHead = flagshipsStart + ranked.length;
  const advRowsStart = advHead + 1;
  const advMoreAt = advRowsStart + shownAdvisories.length;
  const prHead = advMoreAt + (hasAdvMore ? 1 : 0);
  const prRowsStart = prHead + 1 + (hasPrCloud ? 1 : 0);
  const prMoreAt = prRowsStart + shownPrs.length;
  const issuesHead = prMoreAt + (hasPrMore ? 1 : 0);
  const issueRowsStart = issuesHead + 1 + (hasIssueCloud ? 1 : 0);
  const issueMoreAt = issueRowsStart + shownIssues.length;
  const hasWriting = writing.length > 0;
  const shownWriting = writingExpanded ? writing : writing.slice(0, PREVIEW_ROWS);
  const hasWritingMore = !full && writing.length > PREVIEW_ROWS;
  const writingHead = issueMoreAt + (hasIssueMore ? 1 : 0);
  const writingRowsStart = writingHead + 1;
  const writingMoreAt = writingRowsStart + shownWriting.length;
  const sitesHead = hasWriting ? writingMoreAt + (hasWritingMore ? 1 : 0) : writingHead;
  // each org section: head, blurb, cards, then the expander when there is more
  const orgStart = sitesHead + 1 + siteGroups.length;
  const orgViews = orgs.reduce<OrgView[]>((views, o) => {
    const expanded = orgExpanded.has(o.name);
    // discovered most-starred first (ties newest first), so the preview is the org's best-known work
    const shown = expanded ? o.repos : o.repos.slice(0, ORG_PREVIEW);
    const hasMore = !full && o.repos.length > ORG_PREVIEW;
    const head = views.at(-1)?.end ?? orgStart;
    const end = head + 2 + shown.length + (hasMore ? 1 : 0);
    return [...views, { org: o, expanded, shown, hasMore, head, end }];
  }, []);
  const footerAt = orgViews.at(-1)?.end ?? orgStart;

  return (
    <div className="detail">
      <section className="sec" id="work" aria-labelledby="work-h">
        <div className="sec-head reveal" style={at(workHead)}>
          <div className="label-row">
            <h2 className="label" id="work-h" tabIndex={-1}>
              selected work
            </h2>
            <NewCount items={ranked} now={now} />
          </div>
          <span className="label-note">every starred repo, most stars first</span>
        </div>
        <ol className="podium">
          {ranked.slice(0, PODIUM).map((f, i) => (
            <PodiumCard
              key={f.url}
              repo={f}
              rank={i + 1}
              move={moves.get(f.name)}
              now={now}
              style={at(flagshipsStart + i)}
            />
          ))}
        </ol>
        <ul className="rows rows--2">
          {ranked.slice(PODIUM).map((f, i) => (
            <li key={f.url} className="reveal" style={at(flagshipsStart + PODIUM + i)}>
              <a
                className={`row entry work${isNew(f.url, now) ? ' is-new' : ''}`}
                href={f.url}
                target="_blank"
                rel="noreferrer"
              >
                <span className="row-rank">
                  <span aria-hidden="true">{String(PODIUM + i + 1).padStart(2, '0')}</span>
                  <RankMove m={moves.get(f.name)} />
                </span>
                <RepoLogo url={f.url} name={f.name} />
                <span className="row-body">
                  <span className="row-head">
                    <span className="row-title">
                      <span className="row-name">{f.name}</span>
                      <NewTag url={f.url} now={now} />
                    </span>
                    <span className="row-meta">
                      <LangDot lang={f.lang} />
                      {f.version && <span className="m-ver">{f.version}</span>}
                      <span className="m-star">
                        ★{f.stars}
                        <StarGain m={moves.get(f.name)} />
                      </span>
                    </span>
                  </span>
                  <span className="row-desc">{f.tagline}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      </section>

      {/* real disclosed findings in named upstream projects, the strongest thing here: a larger
          reading size and a stronger top rule set it apart from the lists below */}
      <section className="sec sec--open sec--feature" id="advisories" aria-labelledby="advisories-h">
        <div className="sec-head reveal" style={at(advHead)}>
          <div className="label-row">
            <h2 className="label" id="advisories-h" tabIndex={-1}>
              upstream · security advisories
            </h2>
            <NewCount
              items={advisories}
              now={now}
              pressed={newAdvOnly}
              onToggle={() => setNewAdvOnly((v) => !v)}
            />
          </div>
          <span className="label-note">
            {advisories.length} disclosed · {cveCount} CVE{cveCount === 1 ? '' : 's'} assigned
          </span>
        </div>
        <AdvisoryRows items={shownAdvisories} base={advRowsStart} now={now} />
        {hasAdvMore && (
          <MoreButton
            expanded={advExpanded}
            total={advisories.length}
            noun="advisories"
            onClick={() => setAdvExpanded((v) => !v)}
            style={at(advMoreAt)}
          />
        )}
      </section>

      <section className="sec" id="pull-requests" aria-labelledby="pull-requests-h">
        <div className="sec-head reveal" style={at(prHead)}>
          <div className="label-row">
            <h2 className="label" id="pull-requests-h" tabIndex={-1}>
              upstream · pull requests
            </h2>
            {/* counted over the state filter, so the number always matches what pressing it shows */}
            <NewCount
              items={statePrs}
              now={now}
              pressed={newPrsOnly}
              onToggle={() => setNewPrsOnly((v) => !v)}
            />
          </div>
          {!full && (
          <div className="filter" role="group" aria-label="filter pull requests by state">
            {PR_STATES.map((s) => (
              <button
                key={s}
                className={`chip chip-${s}${active.has(s) ? ' on' : ''}`}
                onClick={() => toggleState(s)}
                aria-pressed={active.has(s)}
              >
                {s} <span className="chip-n">{prCount(s)}</span>
              </button>
            ))}
          </div>
          )}
        </div>
        {reach && (
          <p
            className="sec-sub reveal"
            style={at(prHead)}
            title="awesome lists and package registries are not counted"
          >
            PRs merged into <b>{reach.repos}</b> upstream projects with{' '}
            <b>{compact(reach.stars)}★</b> between them
            <span className="sr-only"> (awesome lists and package registries not counted)</span>
          </p>
        )}
        {hasPrCloud && (
          <ContribCloud
            items={contributions}
            noun="pull request"
            style={at(prHead + 1)}
            skipTo="pr-list"
          />
        )}
        <div id="pr-list" tabIndex={-1}>
          <ContribRows items={shownPrs} base={prRowsStart} now={now} />
        </div>
        {hasPrMore && (
          <MoreButton
            expanded={prsExpanded}
            total={visiblePrs.length}
            noun="pull requests"
            onClick={() => setPrsExpanded((v) => !v)}
            style={at(prMoreAt)}
          />
        )}
      </section>

      <section className="sec sec--tight" id="issues" aria-labelledby="issues-h">
        <div className="sec-head reveal" style={at(issuesHead)}>
          <div className="label-row">
            <h2 className="label" id="issues-h" tabIndex={-1}>
              upstream · issues filed
            </h2>
            <NewCount
              items={issues}
              now={now}
              pressed={newIssuesOnly}
              onToggle={() => setNewIssuesOnly((v) => !v)}
            />
          </div>
          <span className="label-note">{issues.length} bug reports &amp; proposals in external projects</span>
        </div>
        {hasIssueCloud && (
          <ContribCloud items={issues} noun="issue" style={at(issuesHead + 1)} skipTo="issue-list" />
        )}
        <div id="issue-list" tabIndex={-1}>
          <ContribRows items={shownIssues} base={issueRowsStart} now={now} />
        </div>
        {hasIssueMore && (
          <MoreButton
            expanded={issuesExpanded}
            total={issues.length}
            noun="issues"
            onClick={() => setIssuesExpanded((v) => !v)}
            style={at(issueMoreAt)}
          />
        )}
      </section>

      {hasWriting && (
        <section className="sec" id="writing" aria-labelledby="writing-h">
          <div className="sec-head reveal" style={at(writingHead)}>
            <div className="label-row">
              <h2 className="label" id="writing-h" tabIndex={-1}>
                writing
              </h2>
              <NewCount items={writing} now={now} />
            </div>
            <a className="label-note link" href={me.links.devto} target="_blank" rel="noreferrer">
              {writing.length} articles on dev.to
            </a>
          </div>
          <ul className="rows rows--2">
            {shownWriting.map((w, i) => (
              <li key={w.url} className="reveal" style={at(writingRowsStart + i)}>
                <a
                  className={`row entry article${isNew(w.url, now) ? ' is-new' : ''}`}
                  href={w.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  <span className="row-body">
                    <span className="row-name">
                      {w.title}
                      <NewTag url={w.url} now={now} />
                    </span>
                    <span className="row-meta-inline">
                      <time className="m-date" dateTime={w.date}>
                        {w.date}
                      </time>
                      {w.tags.map((t) => (
                        <span key={t} className="m-domain m-tag">
                          #{t}
                        </span>
                      ))}
                      {w.minutes ? <span className="m-date">{w.minutes} min</span> : null}
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
          {hasWritingMore && (
            <MoreButton
              expanded={writingExpanded}
              total={writing.length}
              noun="articles"
              onClick={() => setWritingExpanded((v) => !v)}
              style={at(writingMoreAt)}
            />
          )}
        </section>
      )}

      <section className="sec sec--open" id="sites" aria-labelledby="sites-h">
        <div className="sec-head reveal" style={at(sitesHead)}>
          <h2 className="label" id="sites-h" tabIndex={-1}>
            sites
          </h2>
          <span className="label-note">{sites.length} published, by kind</span>
        </div>
        {siteGroups.map(({ kind, items }, g) => (
          <div key={kind} className="site-group reveal" style={at(sitesHead + 1 + g)}>
            <h3 className="site-kind" id={`sites-${g}`}>
              {kind}
            </h3>
            <ul className="site-list" aria-labelledby={`sites-${g}`}>
              {items.map((s) => (
                <li key={s.url}>
                  <a className="site" href={s.url} target="_blank" rel="noreferrer">
                    <Logo src={s.mark} owner={new URL(s.url).hostname.split('.')[0]} name={s.name} />
                    <span className="site-body">
                      <span className="site-name">{s.name}</span>
                      <span className="site-desc">{s.blurb}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      {orgViews.map(({ org, expanded, shown, hasMore, head }) => (
        <section
          key={org.name}
          className="sec sec--open"
          id={org.name}
          aria-labelledby={`${org.name}-h`}
        >
          <div className="sec-head reveal" style={at(head)}>
            <div className="label-row">
              <h2 className="label" id={`${org.name}-h`} tabIndex={-1}>
                {org.name}
              </h2>
              <NewCount items={org.repos} now={now} />
            </div>
            <a className="label-note link" href={org.url} target="_blank" rel="noreferrer">
              {org.note}
            </a>
          </div>
          <div className="org-intro reveal" style={at(head + 1)}>
            <a
              className="org-badge"
              href={org.url}
              target="_blank"
              rel="noreferrer"
              tabIndex={-1}
              aria-label={`${org.name} on GitHub`}
            >
              <img src={avatar(org.name)} alt="" width={56} height={56} />
            </a>
            <p className="org-blurb">{org.blurb}</p>
          </div>
          <ul className="org-grid">
            {shown.map((r, i) => (
              <li key={r.url} className="reveal" style={at(head + 2 + i)}>
                <a className="org-card" href={r.url} target="_blank" rel="noreferrer">
                  <span className="org-card-top">
                    <RepoLogo url={r.url} name={r.name} />
                    <span className="org-card-id">
                      <span className="org-card-name">{r.name}</span>
                      <span className="org-card-meta">
                        <LangDot lang={r.lang} />
                        {r.stars > 0 && <span className="m-star org-card-stars">★{r.stars}</span>}
                      </span>
                    </span>
                    <NewTag url={r.url} now={now} />
                  </span>
                  <span className="org-card-desc">{r.blurb}</span>
                </a>
              </li>
            ))}
          </ul>
          {hasMore && (
            <MoreButton
              expanded={expanded}
              total={org.repos.length}
              noun={`${org.name} repos`}
              onClick={() => toggleOrg(org.name)}
              style={at(head + 2 + shown.length)}
            />
          )}
        </section>
      ))}

      <footer className="foot reveal" style={at(footerAt)}>
        <span>
          synced {profile.meta?.syncedAt} · auto-generated from the GitHub
          {hasWriting ? ' & dev.to APIs' : ' API'} ·{' '}
          <a className="foot-link" href="/feed.xml">
            feed
          </a>
          <span className="foot-legend">
            <span className="new-tag">new</span> / <span className="rank-move up">▲</span> /{' '}
            <span className="star-gain">+★</span> = last {WINDOW_DAYS} days
          </span>
        </span>
        <button className="collapse" onClick={onClose}>
          <span className="kbd">esc</span> collapse
        </button>
      </footer>
    </div>
  );
}

// everything "new" on the page, for the one-line teaser on the landing
const allTracked = [
  ...flagships,
  ...advisories,
  ...contributions,
  ...issues,
  ...writing,
  ...orgs.flatMap((o) => o.repos),
];

// Sections a link can open straight to: kanywst.github.io/#advisories skips the landing.
const SECTIONS = ['work', 'advisories', 'pull-requests', 'issues', 'writing', 'sites', ...orgs.map((o) => o.name)];
const hashSection = () => {
  // prerendered in Node (scripts/prerender.mjs), where there is no URL to read
  if (typeof window === 'undefined') return null;
  // no decodeURIComponent: the ids need none, and a malformed escape (#%) would throw on
  // the first render and blank the page
  const h = window.location.hash.slice(1);
  return SECTIONS.includes(h) ? h : null;
};

export default function App() {
  const [open, setOpen] = useState(() => hashSection() !== null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const opened = useRef(false);
  // read once per mount: a badge flipping mid-visit at UTC midnight helps nobody
  const [now] = useState(todayUTC);
  // a starred dyokto repo sits in both selected work and its org section; count it once
  const freshCount = new Set(allTracked.filter((x) => isNew(x.url, now)).map((x) => x.url)).size;

  // Drive the open/close state change through the View Transition API so the hero glides
  // from its centered (landing) position to the top, animated from the real measured
  // positions, no magic offset. Falls back to an instant swap where VT is unsupported
  // (e.g. Firefox) or when the user prefers reduced motion.
  const setOpenAnimated = useCallback((next: boolean | ((v: boolean) => boolean)) => {
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => unknown;
    };
    // optional-chain: matchMedia is absent in some environments (jsdom, old/SSR), so treat as no preference
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
    if (doc.startViewTransition && !reduceMotion) {
      doc.startViewTransition(() => flushSync(() => setOpen(next)));
    } else {
      setOpen(next);
    }
  }, []);

  const toggle = useCallback(() => setOpenAnimated((v) => !v), [setOpenAnimated]);

  // Focus follows the swap. The element that had it (the landing, or the collapse button)
  // unmounts, which used to drop focus to <body> and leave a keyboard user at the top of an
  // unannounced page. Opening lands on the linked section's heading, or the first one;
  // closing returns to the button that opens it again.
  useEffect(() => {
    if (open) {
      const target = hashSection() ?? SECTIONS[0];
      const heading = document.getElementById(`${target}-h`);
      heading?.focus({ preventScroll: true });
      if (hashSection()) document.getElementById(target)?.scrollIntoView?.({ behavior: 'auto' });
    } else if (opened.current) {
      moreRef.current?.focus();
      // collapsing drops a section hash, so a reload lands where the reader now is
      if (hashSection()) history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    opened.current ||= open;
  }, [open]);

  useEffect(() => {
    const onHash = () => {
      // already open: nothing to animate (the browser scrolls to the anchor itself)
      const target = hashSection();
      if (!target) return;
      // already open: the browser scrolls to the anchor, but focus has to follow too
      if (open) document.getElementById(`${target}-h`)?.focus({ preventScroll: true });
      else setOpenAnimated(true);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [open, setOpenAnimated]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // a key something else already handled, or a chord (⌘/Ctrl/Alt + …), isn't ours
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') {
        // collapsed already: nothing to close, and no view transition to run for nothing
        if (open) setOpenAnimated(false);
        return;
      }
      // Space only *opens* (collapsed → detail). Once open the page can be long,
      // so let Space scroll natively and use Esc / the button to collapse.
      // Use e.key (layout/IME aware) and skip while composing.
      if (e.key !== ' ' || open || e.isComposing) return;
      const target = e.target;
      if (
        target instanceof Element &&
        target.closest('a, button, input, textarea, select, [contenteditable]')
      ) {
        return;
      }
      e.preventDefault();
      setOpenAnimated(true);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpenAnimated]);

  return (
    <main className={`container${open ? ' container--open' : ''}`}>
      {open ? (
        <>
          <Hero compact />
          <Detail onClose={() => setOpenAnimated(false)} now={now} />
        </>
      ) : (
        // A click anywhere still opens it, as a mouse convenience. The landing used to be one
        // big role="button" with the three hero links nested inside it — interactive content
        // inside a button, and an aria-label that replaced the hero's own text. The real
        // control is now the "more" button; the wrapper is only a click target.
        <div
          className="landing"
          onClick={(e) => {
            // don't toggle when a nested link (GitHub / dev.to / an org) is clicked
            if ((e.target as HTMLElement).closest('a, button')) return;
            toggle();
          }}
        >
          <Hero compact={false} />
          <div className="hint">
            <button
              ref={moreRef}
              type="button"
              className="hint-more"
              aria-expanded={false}
              aria-keyshortcuts="Space"
              onClick={toggle}
            >
              <span className="kbd" aria-hidden="true">
                space
              </span>
              <span>more</span>
              <span className="sr-only"> — show profile details</span>
            </button>
            {freshCount > 0 && (
              <span className="hint-new">
                <i className="new-dot" aria-hidden="true" />
                {freshCount} new this week
              </span>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
