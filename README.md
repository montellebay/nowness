# Nowness

A calm, audio-first place to think out loud on your phone. The app opens on a card that has already begun, in front of a painted place (Mt Shasta, unless you pick another). Tap "talk" and speak; tap the square to end the clip. Your raw voice is kept unless you remove it, the words appear as you speak, and afterwards you can play it back, tap any phrase to hear it, and fix the words in place.

Live at https://nowness.montellebay.com. To put it on a phone, or send it to someone: https://nowness.montellebay.com/get/.

It is a static web app with no build step. Cards live on the phone in IndexedDB. Sign in with Google and they are also kept in your own Google Drive and shared between your phones; without that, the phone holds the only copy. A small server (montellebay/backend, `apps/nowness`) handles the Google sign-in, shared vibes and bug reports; your cards never pass through it.

## What it does now

- **One card, always in view.** Blank, the card is just the vibe's picture and its prompt, with one bar at the foot: photo · talk · write. While you talk, the middle of the bar says "listening" beside a small light that moves with your voice (it only shows the state; it is not a button), and a square ends the clip. No timer runs while you talk; a clip's length shows on its player. Each clip, photo and piece of writing joins the bottom of the same card. "save" puts the card away and returns to the cover, where every new card starts. The app always opens on the cover. Empty cards are never kept.
- **Three tabs**: earlier (past cards) · now (the card you are making) · settings.
- **Live words** via the phone's own speech service (Web Speech API). Best effort: if the phone can't do it, the recording still happens and a slow wave shows that it is recording. On iPhone they need iOS 27.3.1 or later, because of an Apple bug in earlier versions. Your raw audio is kept too, until you choose "words only" for a clip.
- **Come back to a card.** A card opened from earlier is for reading: its words, photos and players, with the editing controls put away. "continue editing" at the foot brings them all back, and "save" returns to reading. Any card can be added to or changed at any time; cards never lock.
- **Photos and videos like a blog post.** "photo" opens a camera inside the app; "library" there picks photos and videos already on the phone (videos up to 60 s and 100 MB). Mid-talk, a photo ends the clip first and the photo lands below it; talking starts again only when you tap "talk". They can be shared out to other apps too.
- **Share into Nowness** (Android, once it is on the home screen): photos, videos, audio and text shared from another app become a new card.
- **Read the words in a photo** (optional): with your Claude API key in settings → advanced, "read the words" on a card or a photo asks Claude to write out the text it sees (中文 and English). Without a key it is not shown. Only on request; the words are kept beside the photo as their own layer.
- **Speaking languages**: pick the languages you speak in settings → transcription; with two or more, a "speaking in" row above the talk button chooses which one the live words listen for (for example English and 中文), even mid-talk. The app itself stays in English.
- **On the card**: each clip has its own player; tap a phrase to hear it from there. While editing, touch a clip, a photo or something written: it is framed, and the bar at the foot turns into what can be done with it, until "done" or a touch outside. A clip has edit (its words), words only (its audio goes, its words stay) and delete; a photo has view and delete; writing has edit and delete. Removing asks once. "add here…" at the end of the card marks where the next clip, photo or writing lands. "···" at the top holds what concerns the whole card: annotation, sharing its photos, deleting it. (On a card from earlier, editing and deleting come after "continue editing".)
- **Titles**: while editing, "title…" at the top takes a title of one line; it is optional. On a card the vibe's line is small, beside the date, so the large line is only ever your title; on the blank cover the vibe's line stays large. Earlier leads with the title, or with the card's first line when it has none, and what follows sits under it. The title is searched too, and it heads and names the card's file in Drive and exports.
- **Bold and bullets** in written words, shown as you type. Start a line with "- " for a bullet. A bold and a bullet button show above the bar only while you write. On a computer: ⌘B for bold, ⌘⇧8 for bullets, Tab and ⇧Tab to move a bullet in and out, ⌘Z to undo (Ctrl instead of ⌘ on Windows). Pasting keeps bold, bullets and links and drops other looks; ⌘⇧V pastes plain. Spoken words stay plain. The editor is ProseMirror (`js/writer.js`, copied into `js/vendor/`); what is kept is Markdown (`js/rich.js`).
- **Text size**: settings → text, five sizes for the words on every card, kept on each phone by itself.
- **Annotation**: a hidden-by-default note on each card for `#tags`, a focus, or notes from you or an AI agent (stored as `margin`).
- **Earlier**: every card, newest first. Two icons open search (by word, day or `#tag`; spoken, typed and photo words all count) and quick filters. "delete" (two taps) removes a card.
- **Shortcuts**: install it to the home screen. On Android, long-press the icon for "Think out loud". On iPhone, make a Shortcut that opens `…/#listen`.
- **Sync**: settings → data → sign in with Google. Cards are kept in the person's own Google Drive and shared between their phones; settings also choose which audio goes there and can free up space: [docs/DRIVE.md](docs/DRIVE.md).
- **Export**: settings → export. One zip of the chosen days' cards to use elsewhere (readable Markdown per card with its photos and recordings, plus `cards.json`); never read back. Code: `js/export/`. Card fields: [docs/DATA.md](docs/DATA.md).
- **Bug reports**: settings → advanced can keep a log of what the microphone and live words did (never the words themselves) and send it with a note.

## Run locally

```sh
npx http-server -c-1 .
```

Open `http://localhost:8080`. The microphone needs HTTPS or localhost.

## Tests

```sh
node --test tests/*.test.mjs                 # needs Node 22 and ffmpeg
python3 -m unittest discover myomi/mac       # MyOmi's transcriber; needs numpy
node tools/check.mjs                         # the browser check; needs Playwright and openssl
```

GitHub runs all three on every pull request and on `main` (`.github/workflows/tests.yml`). The first two cover sync, export, sharing in, vibes, live words, the Omi lab and MyOmi. The browser check opens the app in Chrome at phone size, talks, writes, saves, finds the card in earlier, checks that the app opens in the vibe worn last without another one showing first, then opens and plays it with no network. It says nothing about iPhone, a real voice, Google sign-in or how things look: try those on a phone.

## Publish and versions

After a merge to `main`, GitHub runs the tests; when they pass, it numbers the app and publishes it to GitHub Pages (`.github/workflows/tests.yml`). The version is the day of the merge, then `.2`, `.3` … for later merges that day (`scripts/stamp-version.sh`). The numbers exist only in the published copy: in this repository, and on any copy that is not the live app, the version reads "preview".

Each pull request also gets a preview: its own copy of the app on Cloudflare Pages (project `nowness-preview`), with the link in a comment on the pull request. It starts with no cards and keeps its own; Google sign-in, sync, shared vibes and bug reports do not work there, because the server accepts only the live address.

The foot of settings shows the version with a **refresh** link. Refresh clears the cached files and reloads. The app also checks `version.json` when it opens or comes back to the front; the settings tab and the version line brighten when a newer one is out.

## Not yet

- Recording with the screen locked (needs a native wrapper).
- The ink-scroll view of earlier moments.
- Transcribing a card's audio again with a better model.

## Also in this repo

- `myomi/`: MyOmi, Hoshun's own app for an Omi pendant, which can send clips to Nowness: [myomi/README.md](myomi/README.md).
- `omi-lab/`: a test page for the pendant: [omi-lab/README.md](omi-lab/README.md).
- `mictest.html`: a microphone test page, linked from settings → advanced.

## Vibes (templates in the code)

The art style is separate from the app. `js/templates.js` holds each template: colours, wording and, for the painted ones, its paintings in `art/`. Mt Shasta is the default (`DEFAULT_VIBE`); its colours are also the launch colours in `manifest.webmanifest` and `index.html`. The app starts on the background of the vibe worn last (kept in localStorage as `nowness.look`), and shows words and buttons only once the vibe is on. Sky is the only one drawn by code; it follows the light of the hour. Each painted template has two pictures: `<id>-cover.jpg`, the full painting shown while the card is blank, and `<id>-card.jpg`, a quieter painting of the same place behind the words; `<id>-thumb.jpg` is the picker tile. Swans, Shasta and forest have a wide twin of both (`<id>-cover-wide.jpg`, `<id>-card-wide.jpg`, 2880 x 1620) for windows at least 600 wide and 500 high, so an ordinary phone never loads them. The other three stretch their phone pictures there. A picture someone chose for their own vibe has no wide twin: in a wide window it stands in the middle, over a soft copy of itself. In the app they are called vibes; the picker is in settings → vibe. Button words are the same in every built-in vibe (`PLAIN`); only the title, the prompt on a blank card, the colours and the light (`sun`, `glow`) change. To add one, add the three images and an entry to `TEMPLATES`.

People can also make their own vibe on the phone (settings → vibe → change the vibe → make your own: their own pictures, colours, lettering and every word). They change it on the cover itself: `js/cover.js` shows the app's real screen with an outline around each part that can change, and `js/maker.js` holds the small sheet for the part that was touched. They can keep it offline, save it as a file, and share it. Shared vibes are public at once, under find more and on the community page (`community/`): see [docs/COMMUNITY.md](docs/COMMUNITY.md).
