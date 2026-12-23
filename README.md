# Nowness

A calm, audio-first place to think out loud on your phone. The app opens on a card that has already begun, under the sky colour of the hour. Tap "talk" and speak; tap the square to end the clip. Your raw voice is always kept, the words appear as you speak, and afterwards you can play it back, tap any phrase to hear it, and fix the words in place.

It is a static web app (no build step, no server). Data stays on the phone in IndexedDB; you back it up yourself, as plain zip files you save wherever you like.

## What it does now

- **One card, always in view.** Blank, the card is just the vibe's picture and its prompt, with one bar at the foot: photo · talk · write. While you talk, the middle of the bar says "listening" beside a small light that moves with your voice (it only shows the state; it is not a button), and a square ends the clip. No timer runs while you talk; a clip's length shows on its player. Each clip joins the bottom of the same card, so what you already said stays on screen. "save" puts the card away and returns to the cover, where every new card starts. The app always opens on the cover; a card left open in the last half hour is one touch away there. A card left untouched for 24 hours seals by itself: from then on only its annotation can change. Empty cards are never kept.
- **Live words** via the phone's own speech service (Web Speech API). Best effort: if the phone can't do it, the recording still happens. Your raw audio is always kept.
- **Continue from a card.** A sealed card has "new from here": a new card that points back to it and holds only what is new. While you build it, the earlier cards in the chain sit above it, dimmed, to scroll back through.
- **Photos like a blog post.** "photo" opens a camera inside the app. Mid-talk, a photo ends the clip first and the photo lands below it; talking starts again only when you tap "talk".
- **Read the words in a photo** (optional): with your Claude API key in settings → advanced, "read the words" on a card or a photo asks Claude to write out the text it sees (中文 and English). Without a key it is not shown. Only on request; the words are kept beside the photo as their own layer.
- **Speaking languages**: pick the languages you speak in settings; a "speaking in" row above the talk button chooses which one the live words listen for (for example English and 中文), even mid-talk. The app itself stays in English.
- **On the card**: tap a phrase to hear it from there, "edit" to type or correct the words, annotation, "delete".
- **Afterglow**: a hidden-by-default note on each card for `#tags`, a focus, or notes from you or an AI agent (stored as `margin`).
- **Earlier**: every moment, newest first; search by word, day or `#tag` (spoken, typed and photo words all count), with quick filters; tap one to open it and keep going while it is still open (a small glowing dot marks open cards); "delete" (two taps) removes one.
- **Shortcuts**: install it to the home screen. On Android, long-press the icon for "Think out loud". On iPhone, make a Shortcut that opens `…/#listen`.
- **Sync**: cards are kept in the person's own Google Drive and shared between their phones: [docs/DRIVE.md](docs/DRIVE.md).
- **Export**: settings → export. One zip of the chosen days' cards to use elsewhere (readable Markdown per card with its photos and recordings, plus `cards.json`); never read back. Code: `js/export/`. Card fields: [docs/DATA.md](docs/DATA.md).
- **Tests** for sync and export: `node --test tests/*.test.mjs`.

## Run locally

```sh
npx http-server -c-1 .
```

Open `http://localhost:8080`. The microphone needs HTTPS or localhost.

## Publish and versions

GitHub Pages serves the `main` branch as is. The version is the release date: run `scripts/bump-version.sh` before each push (it writes `js/version.js`, `version.json` and the service-worker cache name; a second release the same day becomes `2026.12.16.2`).

The now screen shows the version with a **refresh** link. Refresh clears the cached files and reloads. The app also checks `version.json` when it opens or comes back to the front; the version line brightens when a newer one is out.

## Not yet

- Camera and photo cards, Omi and other sources, the ink-scroll view of earlier moments.
- Recording with the screen locked (needs a native wrapper).

## Templates

The art style is separate from the app. `js/templates.js` holds each template: colours, wording and, for the painted ones, its paintings in `art/`. Sky is the default and is drawn by code. Each painted template has two pictures: `<id>-cover.jpg`, the full painting shown while the card is blank, and `<id>-card.jpg`, a quieter painting of the same place behind the words; `<id>-thumb.jpg` is the picker tile. In the app they are called vibes; the picker is the middle link at the foot of the screen. Button words are the same in every built-in vibe (`PLAIN`); only the title, the prompt on a blank card, the colours and the light (`sun`, `glow`) change. To add one, add the three images and an entry to `TEMPLATES`.

People can also make their own vibe on the phone (vibes → make your own: their own pictures, colours, lettering and every word). They change it on the cover itself: `js/cover.js` shows the app's real screen with an outline around each part that can change, and `js/maker.js` holds the small sheet for the part that was touched. They can keep it offline, save it as a file, and share it. Shared vibes are public at once, under find more and on the community page (`community/`): see [docs/COMMUNITY.md](docs/COMMUNITY.md).
