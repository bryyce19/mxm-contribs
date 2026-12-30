# Musixmatch Contributor Viewer

A Tampermonkey userscript that enhances the Musixmatch experience by displaying detailed contributor information on lyrics pages. Built for Musixmatch curators and specialists.

## Features

- **Contributor Information Display**: View detailed contributor information directly in the studio
- **Overwrite Protection**: Automatic detection and warnings (including `No / Notify`) powered directly by the shared Google Sheet with last-known-good caching and stale indicators
- **Theme Support**: Dark and light mode with persistent preferences
- **Contributor Filtering**: Filter contributors by role and status
- **Quick Access Links**: Direct links to contributor profiles and Slack
- **Language Support**: Full support for Musixmatch languages, including regional variants like Brazilian Portuguese
- **Performance Optimized**: Lazy loading and data caching for smooth operation

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) for your browser
2. Visit [bryyce19.github.io/mxm-contribs](https://bryyce19.github.io/mxm-contribs)
3. Click "Install Script"

## Documentation

- [User Guide](https://bryyce19.github.io/mxm-contribs/guide)
- [Known Bugs](https://bryyce19.github.io/mxm-contribs/bugs)
- [Changelog](https://bryyce19.github.io/mxm-contribs/changelog)

## Support

- Report bugs: [GitHub Issues](https://github.com/bryyce19/mxm-contribs/issues)
- Request features: [Feature Request Form](https://forms.gle/QQGULBDcCeSv9yuG6)
- Change permissions: [Permission Change Form](https://forms.gle/Ce4NLUxQb9oXs1RL7)

## Regression Tests

Run the Playwright integration smoke suite (`tests/sheet-migration.smoke.mjs`) against synthetic shared-sheet HTML and track history responses (no real contact data):

```bash
node tests/sheet-migration.smoke.mjs
```

It resolves `playwright-core` from Node module resolution first, then `PLAYWRIGHT_CORE_PATH`, or `/private/tmp/mxm-viewer-concept/node_modules/playwright-core/index.mjs`. Optional env vars: `MXM_CHROME_CHANNEL` (default `chrome`), `MXM_USERSCRIPT_PATH` (default `./Musixmatch-Contributor-Viewer.user.js`), and `MXM_SCREENSHOT_DIR` (unset by default so no PNGs are written).

## License

Users are not authorized to modify and redistribute this project in any way unless given prior permission. Feel free to reach out with requests.

## Contact

- GitHub: [bryyce19](https://github.com/bryyce19)
- Slack: [bryce](https://lyricscurators.slack.com/team/U07AV1BPT5J)

---
*This script is not endorsed by or affiliated with Musixmatch in any way.*
