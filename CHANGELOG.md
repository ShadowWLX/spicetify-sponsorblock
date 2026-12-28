# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [1.0.2] - 2026-12-28

### Changed

- Submitting segments is paused. Podcasts with dynamic ads give each listener a different audio file, so the submitted times could be wrong for everyone else. Skipping and voting still work.

## [1.0.1] - 2026-12-26

### Changed

- The segment list shows times in whole seconds, so each segment fits on one line.
- Real Spotify screenshots in the README and the Marketplace card.

## [1.0.0] - 2026-12-26

First release.

### Added

- Automatic skipping of SponsorBlock segments in Spotify podcasts, with four modes per category: off, show only, ask, auto skip.
- Coloured segments on the progress bar.
- Undo and voting after a skip.
- Segment submission, category votes and local hiding.
- Confirmation before skipping when the episode length does not match the submitted one.
- English and French interface.
