# SponsorBlock for Spicetify

[![CI](https://github.com/ShadowWLX/spicetify-sponsorblock/actions/workflows/ci.yml/badge.svg)](https://github.com/ShadowWLX/spicetify-sponsorblock/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/ShadowWLX/spicetify-sponsorblock)](https://github.com/ShadowWLX/spicetify-sponsorblock/releases/latest)
[![License](https://img.shields.io/github/license/ShadowWLX/spicetify-sponsorblock)](LICENSE)

Automatically skips sponsors and other unwanted segments in Spotify **podcasts**, using the crowdsourced [SponsorBlock](https://sponsor.ajay.app) database.

> [!WARNING]
> **Known issue: submitting segments is paused since version 1.0.2.** If you still have an older version, please do not submit.
>
> Some podcasts insert ads into the audio file when it is delivered, so each listener can get a different file with different timings. This extension does not detect those episodes yet. A segment submitted on one of them can be wrong for everyone else, and a skip can land in the wrong place.
>
> New features are on hold while I look for a fix. Until then, you can set the categories to "Ask" to avoid wrong skips. Thanks to the Spot-SponsorBlock developer for reporting it. If you know how the desktop client picks the audio file of an episode, [please open an issue](https://github.com/ShadowWLX/spicetify-sponsorblock/issues/new/choose).

![A skipped segment in Spotify, with undo and vote buttons](assets/skip.png)

## Features

- Skips sponsors, self-promotion and interaction reminders by default. Intros, outros, previews, hooks and filler can be turned on.
- Four modes per category: off, show only, ask, auto skip.
- Coloured segments on the progress bar.
- Undo, upvote or downvote right after a skip.
- Submit your own segments (paused for now).
- Follows the playback speed.
- English and French interface.

Episodes only have segments if someone submitted them. SponsorBlock does not remove Spotify's own audio ads.

## Install

**Marketplace:** search for "SponsorBlock" in the Extensions tab.

**Manually:** download `sponsorblock.js` from the [latest release](https://github.com/ShadowWLX/spicetify-sponsorblock/releases/latest), copy it to the Spicetify `Extensions` folder (inside the folder shown by `spicetify path userdata`), then run:

```
spicetify config extensions sponsorblock.js
spicetify apply
```

## Usage

Open the panel with the shield button in the player, a right click on the progress bar, or the profile menu.

![The shield button in the player bar](assets/button.png)

<img src="assets/panel.png" alt="The SponsorBlock panel: segments of the episode, settings and categories" width="480">

**Submitting is paused for now, see the known issue at the top.** Normally, to submit a segment, play an episode, click **Mark segment START here**, go to the end of the segment, click **Set END here**, adjust the times and submit. Submissions are public, so please read the [guidelines](https://wiki.sponsor.ajay.app/w/Spot_SponsorBlock:Guidelines) first.

If the episode length differs from the one the segment was submitted for (usually because of dynamically inserted ads), the extension asks before skipping, because the timings may be off.

## Troubleshooting

- **Nothing is skipped.** Open the panel while the episode plays. If it lists no segment, nobody has submitted one yet. If it does, check that the category is set to "Auto skip".
- **It asks instead of skipping.** The category is set to "Ask", or the episode length does not match (see above).
- **A segment is wrong.** Downvote it: it will no longer be skipped for you, and your vote helps everyone.
- **The shield button is missing.** Run `spicetify apply` again, which is needed after most Spotify updates.

Still stuck? [Open an issue](https://github.com/ShadowWLX/spicetify-sponsorblock/issues/new/choose) or ask in the [r/spicetify thread](https://www.reddit.com/r/spicetify/s/njrSQadtMR).

## Privacy

- To look up segments, only the first 5 characters of the episode ID's SHA-256 hash are sent.
- Votes and submissions send a random ID generated on your device. Submissions also send the episode ID. Keep your private ID secret.

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) to get started, and [CHANGELOG.md](CHANGELOG.md) for what changed.

## Credits and license

GPL-3.0. Adapted from [Spot-SponsorBlock](https://github.com/Spot-SponsorBlock/Spot-SponsorBlock-Extension), [EeveeSpotify Reincarnated](https://github.com/SideloadLabs/EeveeSpotifyReincarnated) and [vitrine](https://github.com/My-Name-Is-Jeff/vitrine). Segment data comes from the [SponsorBlock](https://sponsor.ajay.app) community.

This is an unofficial project, not affiliated with SponsorBlock, Spicetify or Spotify.
