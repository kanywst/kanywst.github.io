# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`kanywst`'s personal profile page (React + Vite → GitHub Pages at <https://kanywst.github.io/>).
It is **data-driven**: `src/data/profile.json` is the single source of truth, and the whole
page is rendered from it. There is no backend or router.

## Commands

```bash
npm install            # MUST run before trusting a build — see the TypeScript gotcha below
npm run dev            # local dev server
npm run build          # tsc && vite build — the real gate (typecheck + bundle)
npm run preview        # serve the production build (dist/)
npm test               # vitest run — App + profile.json contract
npm run lint           # eslint
node scripts/sync-profile.mjs      # rediscover selected work + refresh PRs/issues from the GitHub API (needs gh)
node scripts/sync-advisories.mjs   # refresh the security-advisories section (published GHSAs → advisories[])
node scripts/sync-sites.mjs        # compare the sites section with the Pages sites actually published
node scripts/sync-logos.mjs        # copy each own repo's logo into public/logos/ (data/logos.json)
node scripts/sync-devto.mjs        # refresh the writing section from the public dev.to API (best-effort, keeps the old list on failure)
npm run e2e                        # Playwright + axe against the production build (run npm run build first)
```

`npm run build` is the CI gate; run `npm test` and `npm run lint` too before calling a change done.

## Architecture (the parts that span files)

- **`src/data/profile.json`** — single source of truth, two kinds of data:
  - *Curated* (hand-authored): each `orgs[]` section's `name` / `url` / `note` / `blurb`, and `profile`. These encode judgment. `orgs[].repos` is *discovered* by `sync-profile.mjs` (every public, non-fork, non-archived repo of that org with a description, most stars first and newest first among ties; cards show ★N when starred; the UI previews 6). There are two org sections, dyokto (authn/authz products) then 0-draft (research). To add an org, add a section to `orgs[]` in profile.json *and* an entry to `ORGS` in `scripts/taglines.mjs` (its `blurbs` / `langs` / `exclude`); the contract test fails if the two disagree. dyokto's starred repos also rank in *selected work*; 0-draft's don't.
  - *Curated*: `sites`, the *sites* section: every published Pages site of kanywst, dyokto and 0-draft that `scripts/sites.mjs` doesn't exclude with a reason (archived repos, dyokto product docs, landing pages), linked by Pages URL, not repo. `kind` is the group it sits under (groups show in the order they first appear); `mark` is a copy of the site's own logo in `public/sites/`, and without one the owner's avatar shows. Add one by hand; `sync-sites.mjs` only reports a site that is in neither place, through `check-attention.mjs`.
  - *Live* (regenerated, do NOT hand-edit): `flagships` (the whole array — see below),
    `contributions` (external PRs, all states merged/open/closed), `issues`, `advisories`,
    `meta.syncedAt` / `advisoriesSyncedAt` / `writingSyncedAt` (moved only by a good sync; `check-attention.mjs` reads them).
- **`flagships`** — the *selected work* section, and it is **discovered, not hand-picked**:
  `sync-profile.mjs` takes every public, non-fork, non-archived repo owned by `kanywst` or the
  `dyokto` org with **at least one star** and ranks them by star count. So the section maintains itself — a repo that earns
  its first star joins on the next sync, and there is no `featured` flag or manual order to
  keep in step. If one owner's repo list fails, that owner's previous entries are kept rather
  than dropped. Taglines and languages are keyed by bare repo name, so the sync warns when two
  owners have a repo with the same name. To change *how a discovered repo reads* (not whether it appears), edit
  `scripts/taglines.mjs`: `TAGLINE_BY_REPO` overrides the GitHub description, `LANG_BY_REPO`
  the language for repos GitHub can't classify. Both fall back to live metadata, so an
  unlisted repo still renders. The UI podiums the top 3 (crown on #1) and lists the rest.
- **`advisories`** — the *upstream — security advisories* section, **discovered** by `scripts/sync-advisories.mjs`. Do NOT hand-edit the array. The script scans every upstream repo the site knows (PRs, issues, `DOMAIN_BY_REPO`, existing rows) and shows each published advisory that credits kanywst; CVE and severity come from the API. `ADVISORY_SOURCES` only holds overrides: `title` to shorten the API summary, `cve` to pin a downstream-assigned CVE the upstream GHSA doesn't carry (kuma's finding is CVE-2026-18677 via Kong Mesh but the kumahq GHSA shows cve=null), or an advisory with no credit. **Never add an unpublished report here: this repo is public.** A repo known only from a private report goes in `ADVISORY_WATCH` (env var locally, the Actions secret in CI), whose names are never logged. Rows sort CVE-first, then by severity.
- **Logos**: every org and repo entry has the same 32px slot (`Logo` in `App.tsx`). Upstream rows use the org's GitHub avatar. Own repos use `src/data/logos.json`, written by `scripts/sync-logos.mjs`, which finds a file named mark/logo/icon/favicon in the repo and copies it to `public/logos/` (do NOT hand-edit either). When it picks the wrong file, or a logo is drawn in dark ink, declare it in `scripts/logos.mjs`. Fallback order: repo logo, owner avatar, initial.
- **`src/data/history.json`** — the ledger behind the *this week* marks (`NEW` tag, `▲/▼` rank movement, `+N` stars). `firstSeen` (url → first sync date, append-only) and `stars` (repo → change-only `[date, count]` log, pruned to 30 days + one baseline). Written by `scripts/history.mjs` `recordHistory()`, which both sync scripts call; do NOT hand-edit. If it is ever lost, `node scripts/backfill-history.mjs` rebuilds it from the git history of `profile.json` (needs a full clone). The UI (`src/fresh.ts`) judges "new" / "a week ago" against the *viewer's* clock with one `WINDOW_DAYS = 7`, so marks fade even if the cron stalls. Up = teal, down = muted, star gain = amber; never red/green (the up/down colour convention flips between Japan and the West), and every glyph has `.sr-only` text.
- **`meta.mergedReach`** — `{ repos, stars }`: how many upstream projects have a merged kanywst PR and their combined stars, shown as one line in the PR section. Awesome lists and package registries (`LISTING` / `LISTING_REPOS` in `scripts/domains.mjs`; the sync names any 20k★+ merged repo not yet in `REACH_REVIEWED` there, so a new list or registry gets classified) are left out so a listing PR can't dwarf code. Deliberately an aggregate, never a per-PR weight. Dropped (the line hides) on a sync where the lookup fails, so it never disagrees with the PR list below it.
- **`writing`** — dev.to articles, written by `scripts/sync-devto.mjs` (also in the daily workflow). Do NOT hand-edit. The section only renders once the array exists. Each article's first-seen date is its publish date.
- **`public/timeline/index.html`** — the eight-year GitHub timeline at `/timeline/`, a generated single file (React app, data and logos inlined; no network requests). Do NOT hand-edit; replace the whole file. Private repos appear only as unnamed counts and dates, so never drop in a build that names them.
- **Build extras** — `scripts/site-plugin.mjs` (vite plugin) emits `feed.xml` (Atom, from `history.json`), `sitemap.xml`, `robots.txt`, JSON-LD, and hashes the `og.png` URL. `scripts/prerender.mjs` renders the landing into `#root` and every row of the detail into a `<noscript>` (`npm run build` runs both). Pure sync transforms live in `scripts/sync-lib.mjs` and are unit-tested in `src/sync.test.ts`.
- **`src/App.tsx`** — renders everything from that JSON. A minimal hero is the landing; pressing **Space** (collapsed only) reveals the detail; **Esc** / the footer button collapse. Detail sections: *selected work* (star-ranked podium + rows) → *upstream pull requests* (an org-avatar "contribution cloud" sized by PR count, plus a merged/open/closed filter with closed hidden by default) → *issues filed* → *writing* → *sites* (grouped by kind) → one section per org, *dyokto* then *0-draft* (avatar + language-dotted cards; `#dyokto` / `#0-draft` deep-link to them). The advisory, PR, issue and writing lists render a `PREVIEW_ROWS` slice in two columns from 1000px up (row-major, so DOM order is reading order) with a *show all* expander, because they run to dozens of rows and would otherwise bury everything below them. The cloud and lists are **derived** from `contributions`/`issues`, so new data needs no UI work.
- **`scripts/sync-profile.mjs`** — refreshes the live half via `gh` and writes `profile.json`.
  `domain` tags come from the `DOMAIN_BY_REPO` table at the top of the script (keyed by
  `owner/repo`), so re-syncs never lose tags. Aborts rather than write stale metadata if the
  PR fetch is empty.
- **`scripts/check-attention.mjs`** — last job of the daily sync. Fails the run, after the deploy, when something needs a person: a repo with no domain tag, an unknown severity, an unreviewed 20k★+ repo, a failed merged-reach lookup, a Pages site neither listed nor excluded, a listed site that is gone, or GitHub lists, advisories, writing or the sites check not synced for more than 3 days.
- **GitHub Actions** (two workflows, intentionally separate):
  - `deploy.yml` — build + deploy Pages on every push to `main`.
  - `sync-profile.yml` — daily cron: run the sync script, and *only if profile.json changed*
    commit it and **build + deploy in the same job**. It self-deploys because a push made
    with `GITHUB_TOKEN` does NOT trigger `deploy.yml` (GitHub's loop-prevention).

The matching driver skill is `/sync-profile-site` (refresh data + verify build, stops before
commit/PR).

## Gotchas (learned the hard way)

- **TypeScript version skew breaks CI silently.** `package.json` pins `typescript: ^6.0.3`.
  TS 6 turns deprecated `tsconfig` options into *hard errors*. A stale local `node_modules`
  (e.g. TS 5.9) will pass `npm run build` while CI fails. **Run `npm install` so local TS
  matches CI before claiming a build is green.** The configs are already modernized
  (`moduleResolution: "bundler"`, `src/vite-env.d.ts` for `*.css` side-effect imports) — keep
  them that way.
- **`gh search` limit in `sync-profile.mjs` must stay high (1000).** kanywst opens hundreds of
  self-PRs (agent loops); a low limit returns only the most-recent and silently hides older
  *external* contributions.
- **Aesthetic is deliberate: minimal, monospace (Geist Mono), dark, teal accent `#5eead4`.**
  Extend this skin; do not introduce a new design language or restyle on your own initiative.
  "make it nicer" means refine the existing look, not replace it.
- **Geist Mono is self-hosted on purpose — do not "simplify" it back to Google Fonts.** The
  Google Fonts build is a different, stripped font: 52 glyphs, *zero* OpenType features and
  *zero* box-drawing glyphs, against 1159 glyphs and `ss01`–`ss11` in the official build (both
  verified with fontTools). On that build `font-feature-settings` is silently a no-op. The
  vendored `public/fonts/GeistMono-Variable.woff2` is the official variable file: 71 KB covers
  weights 100–900, loads same-origin with no third-party handshake, and is SIL OFL 1.1 (licence
  alongside it). The stylistic sets are deliberately left *off* — switching them on would change
  every `a` and `l` on the page, which is a look change, not a fix.
- **The colour tokens are contrast-tuned; check before darkening any of them.** `--fg` is
  `#ededed`, not `#ffffff`, because pure white on `#0e0e0e` is 19.3:1 / APCA Lc −107.6 — past
  the Lc −90 dark ceiling, where white haloes into the background. Every text tier clears WCAG
  AA against `--bg`; `--faint` (3.82:1) is reserved for *non-text* marks only — dots and rules,
  never a value someone is meant to read. The three `--line*` alphas are tiered by job (row
  rule / card border / structural rule), not interchangeable.
- **`letter-spacing` in `em` computes once and inherits as an absolute px length.** Any rule
  that steps `font-size` must re-declare `letter-spacing: var(--track)` or it silently inherits
  the 14px-computed value and ends up under-tracked.
