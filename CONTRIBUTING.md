# Contributing

Issues and pull requests are welcome. For a large change, please open an issue first so we can agree on the approach.

## Setup

The extension is a single file, `sponsorblock.js`, with no build step and no dependencies.

1. Fork and clone the repository.
2. Copy `sponsorblock.js` to the Spicetify `Extensions` folder (inside the folder shown by `spicetify path userdata`).
3. Run `spicetify config extensions sponsorblock.js`, then `spicetify apply`.
4. Run `spicetify enable-devtools` to get the developer console in Spotify.

If you also installed the extension from the Marketplace, remove it there while developing, so that only your copy runs.

## Tests

```
npm test
```

This needs Node.js 20 or later and Chrome. The player and the server are simulated, so nothing is sent to SponsorBlock. If you fix a bug, please add a check to `test/test.html`.

Do not submit fake segments to the public server while testing.

## Guidelines

- Keep it a single file without dependencies.
- Write interface text with `L("English", "Français")`.
- Do not send more data to the server than needed.
- Insert text with `textContent` or `h()`, never `innerHTML`.

## Releases (maintainers)

The Marketplace serves `sponsorblock.js` from the `main` branch, so **merging to `main` ships the change to users**.

1. Update the version in `package.json` and `VERSION` in `sponsorblock.js`.
2. Rename "Unreleased" in `CHANGELOG.md` to the new version and date.
3. Commit, then tag and push: `git tag v1.2.3 && git push origin main v1.2.3`.

The release workflow runs the tests and publishes the GitHub release.

Contributions are licensed under GPL-3.0, like the rest of the project.
