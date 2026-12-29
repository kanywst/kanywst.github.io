# kanywst.github.io

The source of kanywst's profile page, <https://kanywst.github.io/>. It lists selected work, security advisories, upstream pull requests, issues, writing and the dyokto and 0-draft projects.

The page is rendered from `src/data/profile.json`, which a daily workflow refreshes from the GitHub and dev.to APIs. Most of that file is overwritten by the sync scripts in `scripts/`; [CLAUDE.md](CLAUDE.md) says which parts are written by hand.

## Develop

```bash
npm install
npm run dev      # start dev server
npm run build    # production build
```

## License

[MIT](LICENSE)
