// Hand-kept exceptions for scripts/sync-logos.mjs, which otherwise finds each own repo's logo
// by file name (see pickLogo in sync-lib.mjs). A repo that is in neither place still renders:
// the page falls back to the owner's avatar, then to an initial.
//
// owner/repo → a path inside that repo, or a path starting with "/" for a file kept in this
// repo's public/ folder.
//
// Logos sit on a dark ground. End the path with "#light" for one drawn in dark ink, which would
// disappear there. The same suffix works on a `mark` in profile.json `sites`.
export const LOGO_BY_REPO = {
  // its assets/mascot.png at 96px: the original is 250 KB
  'kanywst/a2acode': '/sites/a2acode.png',
  // its assets/mark.svg is dark blue line art; this is the icon version, on its own blue
  'kanywst/hammurabi': '/sites/hammurabi.svg',
  // its favicon.png is 280 KB and the next match by name belongs to one of its guides
  '0-draft/aws-notes': 'assets/apple-touch-icon.png',
  // its src/assets/mark.svg is a wordmark, unreadable at this size
  '0-draft/ai-timeline': 'public/favicon.svg',
  '0-draft/ransomware-via-vpn': 'public/favicon.svg#light',
  // the site only carries its icon inline, so there is no file to fetch
  '0-draft/identity-deep-dive': '/sites/identity-deep-dive.svg',
};
