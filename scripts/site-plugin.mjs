// Build-time extras derived from the same data the page renders, so none of them can drift:
//
//   index.html   JSON-LD (ProfilePage + Person) for search engines, and a content hash on the
//                og.png URLs — X / Slack / Discord cache a preview by URL, so a fixed
//                /og.png kept showing last month's counts long after make-og.mjs redrew it.
//   feed.xml     Atom feed of what was added, straight from history.json's first-seen dates:
//                upstream PRs, issues, advisories, newly starred repos and org (dyokto, 0-draft) repos.
//                Entry ids are the item URLs, so a reader never re-notifies an old entry.
//   sitemap.xml  + robots.txt pointing at it.
//
// Wired in vite.config.ts; only active for `vite build`.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOOTSTRAP_DATE } from './history.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://kanywst.github.io/';
const FEED_ENTRIES = 50;

const readJSON = (p) => JSON.parse(readFileSync(resolve(root, p), 'utf8'));

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

// the cron runs at 06:00 UTC, so that is when a "first seen" date actually happened
const stamp = (date) => `${date}T06:00:00Z`;

export function feedEntries(profile, history) {
  const inOrg = new Set((profile.orgs ?? []).flatMap((o) => o.repos.map((r) => r.url)));
  const kinds = [
    ...profile.contributions.map((c) => ({
      url: c.url,
      title: `PR ${c.owner}/${c.repo}#${c.number} (${c.state}): ${c.title}`,
      category: 'pull request',
      summary: c.domain,
    })),
    ...profile.issues.map((c) => ({
      url: c.url,
      title: `Issue ${c.owner}/${c.repo}#${c.number}: ${c.title}`,
      category: 'issue',
      summary: c.domain,
    })),
    ...profile.advisories.map((a) => ({
      url: a.url,
      title: `Advisory ${a.owner}/${a.repo} ${a.cve ?? a.ghsa} (${a.severity}): ${a.title}`,
      category: 'security advisory',
      summary: a.domain,
    })),
    // a starred org repo is also an org card; it is announced once, as the card, whose date
    // (its creation) is the right one — the flagship entry would repeat the same id
    ...profile.flagships.filter((f) => !inOrg.has(f.url)).map((f) => ({
      url: f.url,
      // firstSeen is when it joined the list, which is not provably its first star
      title: `Added to selected work: ${f.name}`,
      category: 'repository',
      summary: f.tagline,
    })),
    ...(profile.writing ?? []).map((w) => ({
      url: w.url,
      title: `Article: ${w.title}`,
      category: 'article',
      summary: w.description,
    })),
    ...(profile.orgs ?? []).flatMap((o) =>
      o.repos.map((r) => ({
        url: r.url,
        title: `${o.name}: ${r.name}`,
        category: o.name,
        summary: r.blurb,
      })),
    ),
  ];
  return kinds
    .map((k) => ({ ...k, date: history.firstSeen[k.url] }))
    .filter((k) => k.date && k.date !== BOOTSTRAP_DATE)
    .sort((a, b) => b.date.localeCompare(a.date) || a.url.localeCompare(b.url))
    .slice(0, FEED_ENTRIES);
}

export function atomFeed(profile, history) {
  const entries = feedEntries(profile, history);
  const updated = stamp(entries[0]?.date ?? profile.meta.syncedAt);
  const body = entries
    .map(
      (e) => `  <entry>
    <id>${esc(e.url)}</id>
    <title>${esc(e.title)}</title>
    <link href="${esc(e.url)}"/>
    <updated>${stamp(e.date)}</updated>
    <category term="${esc(e.category)}"/>${e.summary ? `\n    <summary>${esc(e.summary)}</summary>` : ''}
  </entry>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${SITE}</id>
  <title>${esc(profile.profile.name)} — what's new</title>
  <subtitle>${esc(profile.profile.tagline)}</subtitle>
  <link href="${SITE}"/>
  <link rel="self" href="${SITE}feed.xml"/>
  <author><name>${esc(profile.profile.name)}</name><uri>${esc(profile.profile.links.github)}</uri></author>
  <updated>${updated}</updated>
${body}
</feed>
`;
}

export function jsonLd(profile) {
  const p = profile.profile;
  // no dateModified: Google wants it to mean a human edit, and the daily cron would make it
  // claim one every day
  return {
    '@context': 'https://schema.org',
    '@type': 'ProfilePage',
    url: SITE,
    mainEntity: {
      '@type': 'Person',
      name: p.name,
      alternateName: p.alias,
      url: SITE,
      image: `https://github.com/${p.name}.png?size=460`,
      description: p.tagline,
      knowsAbout: p.domains,
      sameAs: [p.links.github, p.links.devto],
    },
  };
}

export default function sitePlugin() {
  let ssr = false;
  return {
    name: 'kanywst-site',
    apply: 'build',
    configResolved(config) {
      // the prerender pass (vite build --ssr) has no page and must not emit the feed again
      ssr = !!config.build.ssr;
    },
    transformIndexHtml(html) {
      const profile = readJSON('src/data/profile.json');
      const og = createHash('sha256')
        .update(readFileSync(resolve(root, 'public/og.png')))
        .digest('hex')
        .slice(0, 10);
      // `<` escaped so a tagline can never close the script element
      const ld = JSON.stringify(jsonLd(profile)).replace(/</g, '\\u003c');
      return html
        .replaceAll(`${SITE}og.png"`, `${SITE}og.png?v=${og}"`)
        .replace('</head>', `    <script type="application/ld+json">${ld}</script>\n  </head>`);
    },
    generateBundle() {
      if (ssr) return;
      const profile = readJSON('src/data/profile.json');
      const history = readJSON('src/data/history.json');
      this.emitFile({ type: 'asset', fileName: 'feed.xml', source: atomFeed(profile, history) });
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${SITE}</loc><lastmod>${profile.meta.syncedAt}</lastmod></url>
</urlset>
`,
      });
      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: `User-agent: *\nAllow: /\n\nSitemap: ${SITE}sitemap.xml\n`,
      });
    },
  };
}
