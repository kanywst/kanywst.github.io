// Which published GitHub Pages sites the *sites* section leaves out, and why. Everything else
// must be listed in profile.json `sites`: scripts/sync-sites.mjs compares the two every day and
// check-attention.mjs fails the run on a site that is in neither place.

export const SITE_OWNERS = ['kanywst', 'dyokto', '0-draft'];

// Rules, checked in order. `when` gets { slug, owner, archived }.
export const SITE_RULES = [
  { when: (s) => s.archived, reason: 'archived: retired work or a redirect to the site that replaced it' },
  {
    when: (s) => s.owner === 'dyokto',
    reason: 'product docs: the product already has a card in the dyokto section',
  },
];

export const SITE_EXCLUDE = {
  'kanywst/kanywst.github.io': 'this page',
  'kanywst/a2acode': 'product docs: a quickstart for a repo that is already in selected work',
  '0-draft/0-draft.github.io': 'the org landing page, a list of the same repos as the 0-draft section',
};
