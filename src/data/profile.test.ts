import { describe, expect, it } from 'vitest';
import profile from './profile.json';
import logos from './logos.json';
// @ts-expect-error — plain .mjs sync helper, no type declarations
import { ORGS } from '../../scripts/taglines.mjs';

const publicFiles = Object.keys(import.meta.glob('../../public/{sites,logos}/*'));

// Guards the contract that scripts/sync-profile.mjs writes and App.tsx renders from.
// If the sync output drifts (renamed field, bad PR state), these fail loudly.

describe('profile.json contract', () => {
  it('carries the curated profile block', () => {
    expect(profile.profile.name).toBeTruthy();
    expect(profile.profile.links.github).toMatch(/^https?:\/\//);
    expect(profile.profile.links.devto).toMatch(/^https?:\/\//);
  });

  it('has flagships with the fields App renders', () => {
    expect(Array.isArray(profile.flagships)).toBe(true);
    expect(profile.flagships.length).toBeGreaterThan(0);
    for (const f of profile.flagships) {
      expect(f.name).toBeTruthy();
      expect(f.url).toMatch(/^https?:\/\//);
      expect(typeof f.stars).toBe('number');
      // GitHub can't classify every repo, so lang is allowed to be empty (the UI omits it)
      expect(typeof f.lang).toBe('string');
    }
  });

  it('only carries starred repos, in descending star order', () => {
    // the selection rule itself: sync-profile.mjs discovers by stars, nothing is hand-picked
    for (const f of profile.flagships) expect(f.stars).toBeGreaterThan(0);
    const stars = profile.flagships.map((f) => f.stars);
    expect(stars).toEqual([...stars].sort((a, b) => b - a));
  });

  it('only ever uses known PR states in contributions', () => {
    const states = new Set(['merged', 'open', 'closed']);
    expect(Array.isArray(profile.contributions)).toBe(true);
    for (const c of profile.contributions) {
      expect(states.has(c.state)).toBe(true);
      expect(c.owner).toBeTruthy();
      expect(c.repo).toBeTruthy();
      expect(typeof c.number).toBe('number');
      expect(c.url).toMatch(/^https?:\/\//);
    }
  });

  it('has well-formed issues', () => {
    expect(Array.isArray(profile.issues)).toBe(true);
    for (const issue of profile.issues) {
      expect(issue.owner).toBeTruthy();
      expect(issue.repo).toBeTruthy();
      expect(issue.url).toMatch(/^https?:\/\//);
    }
  });

  it('dates upstream rows and scores advisories in the shapes the UI reads', () => {
    const ymd = /^\d{4}-\d{2}-\d{2}$/;
    for (const c of [...profile.contributions, ...profile.issues]) expect(c.date, c.url).toMatch(ymd);
    for (const a of profile.advisories as { cvss?: { score: number; vector: string }; published?: string }[]) {
      if (a.published) expect(a.published).toMatch(ymd);
      if (a.cvss) {
        expect(a.cvss.score).toBeGreaterThanOrEqual(0);
        expect(a.cvss.score).toBeLessThanOrEqual(10);
        expect(a.cvss.vector).toMatch(/^CVSS:[34]\.\d\//);
      }
    }
  });

  it('has one curated section per org in taglines.mjs, each with discovered repos', () => {
    expect(profile.orgs.map((o) => o.name).sort()).toEqual(Object.keys(ORGS).sort());
    for (const org of profile.orgs) {
      expect(org.url, org.name).toBe(`https://github.com/${org.name}`);
      expect(org.blurb, org.name).toBeTruthy();
      expect(org.note, org.name).toBeTruthy();
      expect(org.repos.length, org.name).toBeGreaterThan(0);
      // most stars first; the sync breaks ties newest first
      const stars = org.repos.map((r) => r.stars);
      expect(stars, org.name).toEqual([...stars].sort((a, b) => b - a));
      for (const r of org.repos) {
        expect(r.blurb, r.name).toBeTruthy();
        expect(r.url.startsWith(`${org.url}/`), r.url).toBe(true);
        expect(ORGS[org.name].exclude.has(r.name), r.name).toBe(false);
      }
    }
  });

  it('indexes the published sites by their live Pages address', () => {
    expect(profile.sites.length).toBeGreaterThan(0);
    for (const s of profile.sites as { name: string; url: string; blurb: string; kind: string; mark?: string }[]) {
      expect(s.name).toBeTruthy();
      expect(s.blurb, s.name).toBeTruthy();
      expect(s.kind, s.name).toBeTruthy();
      // no mark is allowed: the owner's avatar stands in
      if (s.mark) expect(publicFiles, s.name).toContain(`../../public${s.mark.split('#')[0]}`);
      expect(s.url, s.name).toMatch(/^https:\/\/(kanywst|0-draft|dyokto)\.github\.io\/[\w.-]+\/$/);
    }
    expect(new Set(profile.sites.map((s) => s.url)).size).toBe(profile.sites.length);
  });

  it('points every repo logo at a file in public/', () => {
    expect(Object.keys(logos).length).toBeGreaterThan(0);
    for (const [slug, path] of Object.entries(logos))
      expect(publicFiles, slug).toContain(`../../public${path.split('#')[0]}`);
  });

  it('summarises merged reach as counts, if present', () => {
    const r = (profile.meta as { mergedReach?: { repos: number; stars: number } }).mergedReach;
    if (!r) return;
    expect(Number.isInteger(r.repos) && r.repos > 0).toBe(true);
    expect(Number.isInteger(r.stars) && r.stars >= 0).toBe(true);
  });

  it('records when the live half was last synced', () => {
    expect(profile.meta.syncedAt).toBeTruthy();
  });
});
