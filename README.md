# Nowness

A calm, audio-first place to think out loud on your phone. The app opens on a card that has already begun, under the sky colour of the hour. Tap the sun and talk; tap it again to rest. Your raw voice is always kept, the words appear as you speak, and afterwards you can play it back, tap any phrase to hear it, and fix the words in place.

It is a static web app (no build step, no server). Data stays on the phone in IndexedDB until you export it.

## What it does now

- **Tap to start, no rush.** Tap the sun to begin, tap again (or "rest") to pause, "done" to keep it. "mark" drops a dot on the recording at a moment worth returning to.
- **Live words** via the phone's own speech service (Web Speech API). Best effort: if the phone can't do it, the recording still happens.
- **Photos while talking**: "photo" opens a camera inside the app, so the recording keeps going; the photo sits at that moment in the words. You can also start a card with a photo and then talk about it, or add photos afterwards.
- **Languages**: pick the languages you speak in settings; a chip on the opening screen switches the live words (for example English and 中文), even mid-talk. Each phrase remembers its language.
- **Afterwards**: player, transcript where tapping a phrase jumps the audio there, "fix words" to edit inline, "keep talking" to add more to the same card, a margin note, and "listen again later" to queue it for a better transcription.
- **Let it settle**: a card stays open (talking again adds to it) until you settle it; then a fresh one begins. Empty cards are never kept.
- **Earlier**: every moment, newest first; "let go" (two taps) removes one.
- **Shortcuts**: install it to the home screen. On Android, long-press the icon for "Think out loud". On iPhone, make a Shortcut that opens `…/#listen` and put it on the Lock Screen or Action button.
- **Export**: settings → export everything (JSON with audio inlined). Format: [docs/DATA.md](docs/DATA.md).

## Run locally

```sh
npx http-server -c-1 .
```

Open `http://localhost:8080`. The microphone needs HTTPS or localhost.

## Publish and versions

GitHub Pages serves the `main` branch as is. The version is the release date: run `scripts/bump-version.sh` before each push (it writes `js/version.js`, `version.json` and the service-worker cache name; a second release the same day becomes `2026.12.16.2`).

The now screen shows the version with a **refresh** link. Refresh clears the app's cached files and reloads, then says whether you got a newer version. The app also checks `version.json` when it opens or comes back to the front and says when a newer one is ready.

## Not yet

- A "better ear" transcription pass for cards marked "listen again later" (cloud service or a model on your desktop).
- Camera and photo cards, Omi and other sources, the ink-scroll view of earlier moments.
- Recording with the screen locked (needs a native wrapper).
