# Nowness data format (v1)

Everything lives on the phone in IndexedDB (`nowness` database), and in the person's Google Drive once they sign in ([DRIVE.md](DRIVE.md)): there each card is one data file, in Drive's hidden app folder, with the fields below (format `nowness-card/1`, without `updatedAt`), each recording and photo carrying `sha256` and `bytes`. An export (settings → export) holds the same fields for every exported card in `cards.json` (format `nowness-export/1`).

```jsonc
{
  "cards": [{
    "id": "mxqr93x3brql14",
    "kind": "moment",
    "createdAt": 1797463322391,      // when the card opened (epoch ms)
    "updatedAt": 1797463328964,
    "touchedAt": 1797463328964,       // when the card's own content last changed (annotation edits don't count)
    "settledAt": 1797463400000,       // when the person tapped "save" (puts the card away; it can be opened and added to any time)
    "v": { "k3f9": 3, "x2ab": 1 },     // the version of the card itself (everything but the annotation): one counter per phone, raised by one on each save that changes it
    "changedAt": 1797463400000,       // when the last such save happened
    "copyOf": "mxqr93x3brql14",       // only on a second card kept because two phones changed the same card apart
    "sealedAt": 1797549728964,        // older cards only: sealing is gone, and the app ignores it
    "title": "the lake, early",        // the card's title, one line, at most 120 characters; absent when it has none (from 2026-12-30)
    "text": "",                        // typed words from versions before 2026.12.20.5 (shown above the rest of the card)
    "writings": [{                     // written sections (from 2026.12.20.5): each tap of "write" adds one at the end of the card
      "id": "mxw4ccuqjcus58",
      "seq": 4,                        // its place in the card, shared with recordings and photos
      "at": 1797787639826,             // when it was added
      "text": "a note after the second clip",
      "format": "md",                  // `text` is Markdown (below); absent on plain text, which is shown exactly as it is
      "from": "shared"                 // only on a section that came in a share from another app (from 2026.12.20.27),
                                       // or "voice": the words of a clip whose audio was removed ("words only"); its `at` is when the clip was recorded
    }],
    "dropped": ["9f2c…"],              // only once a clip, a clip's audio or a photo was taken off the card: the sha256 of each file, so sync can move it to Drive's trash
    "parent": "mxo2aa71k0p3d1",        // older cards only: the card this one continued ("new from here", now gone)
    "margin": "#river slowness",       // shown in the app as "annotation": free text for #tags, focus and hints, written by the person or by an AI agent; editable at any time
    "marginStamp": { "k3f9": 2 },      // version of the annotation: one counter per device, raised by one on each save that changes it
    "marginAt": 1797463390000,         // when the annotation last changed
    "retranscribe": false,             // older cards only: the app no longer writes or reads it
    "recordings": [{
      "id": "mxqr96vinho2yn",
      "mime": "audio/webm;codecs=opus", // iPhone gives audio/mp4
      "seq": 1,                         // its place in the card, shared with photos (cards from 2026.12.19.2 on)
      "startedAt": 1797463323680,       // epoch ms when this recording began
      "duration": 2526,                 // ms of audio, pauses excluded
      "marks": [1695],                  // older cards only: ms offsets where the person tapped "mark" (now gone); shown as dots on the player
      "lang": "en-US",                  // live-words language when the recording started (null for a shared clip)
      "from": "shared",                 // only on a clip that came in a share from another app (from 2026.12.20.27);
      "sharedAt": 1797787639826,        //   such a clip has startedAt null (when it was recorded is not known; a clip from MyOmi has it),
      "name": "recording.wav"           //   the time it was shared, and the file name it came with
    }],
    "photos": [{
      "id": "mxqr97ab12cd34",
      "mime": "image/jpeg",
      "takenAt": 1797463325000,         // epoch ms
      "seq": 2,                         // its place in the card, shared with recordings (cards from 2026.12.19.2 on)
      "rec": "mxqr96vinho2yn",          // older cards only: recording it was taken during, or null
      "t": 1200,                        // ms into that recording, or null
      "width": 1920, "height": 1440,
      "duration": 12400,                // videos only: length in ms
      "seen": { "text": "…", "model": "claude-opus-5-5", "at": 1797463500000 } // words read from the photo on request; absent until asked
    }],
    "transcript": {
      "live":   [{ "rec": "mxqr96vinho2yn", "t": 0, "text": "so I was thinking about", "lang": "en-US", "source": "browser-speech" }],
      "edited": null,                   // same shape as live once the person fixes words
      "tidy":   null                    // reserved for an optional cleaned-up layer (not used now)
    }
  }]
}
```

**Versions.** Any card can be changed at any time, on any phone. The card itself and its annotation are versioned separately: a save that changes the card itself raises this phone's counter in `v`, and a save that changes the annotation raises it in `marginStamp` (see [DRIVE.md](DRIVE.md) for how phones compare them). `v` exists from 2026.12.19.7; older cards carried `sealedAt` (sealing, now gone). A deleted card leaves a small record (`{ id, at, device }`, no content) in the `deleted` store, so a later restore cannot bring it back by accident.

**Formatted writing.** A written section with `format: "md"` holds a small part of Markdown in `text`, and nothing beyond it is read: one line per paragraph, `- ` for a bullet with two spaces before it per level, `**bold**`, and `[words](address)` with an http, https or mailto address. A `\` before `\ * [ ] -` means that sign itself. A plain section gets the format when it is next changed, with such signs escaped, so its words stay the same. In card files (Drive and exports) a blank line is put between paragraphs. Rules and tests: `js/rich.js`, `tests/rich.test.mjs`.

Layers never replace each other: `live` is what the recognizer heard, `edited` is the person's own fixes, `tidy` is reserved for a cleaned copy later. `t` is the approximate ms offset into the recording where the phrase began (used to jump the audio to that phrase).

**Photos and videos.** `photos` holds pictures and short videos, told apart by `mime` (`image/…` or `video/…`). From 2026.12.20.9 every new photo (camera, library or shared in) is redrawn at most 2048 px on its longest side as JPEG (quality 0.85), which also drops what the file carried inside, such as location. A video is kept exactly as picked, only if it is at most 60 s and 100 MB and the phone can play it; otherwise it is left out and the app says which one and why. In Drive and exports a video is named "video N" and linked with its length; only photos get "read the words".

**Taking a part off a card** (`js/parts.js`). "delete" on a clip removes its recording and its words (from `live` and `edited`); on a photo or a written section, that entry. "words only" on a clip removes the recording and puts the words, as shown then, in a written section with the clip's `seq`, so they stay in place; the per-phrase times are gone with the audio. A card without `seq` on every part is numbered first, in the order it reads (photos taken during a clip then follow that clip's words).

**Order of a card.** From version 2026.12.19.2 every recording and photo gets `seq` (and from 2026.12.20.5 every written section), a number counting up as things are added, and the card reads in that order: each recording followed by its own words, photos where they were taken. Taking a photo while talking ends the recording first, so nothing is ever placed inside a recording by timing. Cards made earlier have no `seq` and keep their old layout (photos taken while talking placed by `rec`/`t`, other photos above the words); written sections added to them later follow the rest.

**Shared in from another app** (Android, once Nowness is on the home screen). Each share becomes one new card; nothing in two different shares is ever paired. Photos and videos go in as with "from library" (sorted by when they were taken); then each audio file as one clip, kept exactly as it came (Omi's "Share Audio" sends a WAV or MP3), in the order shared, refused only if this phone's player cannot read its length; then each plain-text file as one written section, its words exactly as in the file (Omi's transcript export is a `.txt` file); then the shared text, then the shared link if the text does not already hold it. The shared title is used only when nothing else came with the share (apps send it as the subject of a file or link). The rules are in `js/media.js` (`shareParts`).

**Clips from MyOmi** (`myomi/`, same site) come through the same inbox but bring their recorded time and words: `startedAt` is set, and the words go into `transcript.live` with `source: "whisper"`. The inbox entry carries the new card's id and is removed only once that card is kept (`clipParts`).
