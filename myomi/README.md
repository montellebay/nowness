# MyOmi

A personal app for one Omi pendant, not a shared product. Separate from Nowness (own page, own IndexedDB `myomi`). Chrome on Android or Mac:
https://nowness.montellebay.com/myomi/

- **Icon** (`icons/`): `pendant-maskable-512.png` is a full square that Android cuts to its own shape; keep the art within the middle 80%
  circle. The other two have their own rounded corners. A new picture gets new file names, so phones notice it.
- **Audio** (home): the list by day (days fold, remembered), each clip with a ⋯ for title, Send to Nowness and delete, and a pendant line with **Sync**: connect, set the clock, copy what is waiting, disconnect.
  With firmware 3.0.26+nw2 or later, clips start at the start markers the pendant writes (power-on, and each stopped ->
  recording), and audio that follows on without a marker joins the clip the last sync ended with. With older firmware each
  sync is one clip. The app never guesses where a clip starts. Each part is saved, read back and compared before it counts
  as synced. Syncing removes nothing from the pendant.
- **One clip** (`#rec/<id>`): waveform (tap or drag to move), play, the words, transcribe again with another language or
  model, save audio, delete.
- **Editing** (`edit.js`): split at the playing position, drag to remove a part, and combine clips chosen with Select on the
  list (always oldest first). Cuts land between 20 ms frames. Only the clip's pieces change, never the audio. Words follow fixed
  rules: a phrase belongs to the clip it begins in, and goes only when all its audio is removed (one cut in the middle keeps all
  its words). Words join only when they come from
  the same model and language; otherwise the new clip is transcribed again. Undo works through several edits, until a clip the
  edit made is deleted or a sync adds audio to it. Edits and Sync share a lock.
- **Long silences** (`silence.js`, `speech-worker.js`): a small speech detector (Silero VAD) runs on the device. 5 s or more without
  speech, noise included, is tinted on the waveform; one tap removes them all but 1 s beside speech, with undo. Nothing is removed
  by itself. Whisper makes words up in long silences, so it only gets the stretches between them, one at a time.
- **Transcription**: Whisper base or small on the device, language always given (no auto detect). New recordings are transcribed
  by themselves, one at a time, in the default language; stopping or removing the words turns that off for the recording.
- **Your Mac** (`mac.js`, `mac/server.py`): Whisper large-v3 (faster-whisper) on the owner's Mac, reached over Tailscale. Used only
  when picked: as a clip's model, or for several clips from Select. Setup and rules: `mac/README.md`.
- **Chinese script** (`script.js`): Chinese words are shown and copied in Traditional characters by default (opencc-js 1.4.2,
  `vendor/`, `cn` -> `tw`: characters only, vocabulary untouched). The saved words stay as Whisper wrote them.
- **Send to Nowness** (`nowness.js`): puts the clip, its recorded time and (if wanted) its newest words, as shown, into Nowness's
  own inbox on this device, then opens Nowness, which makes the card. The clip stays here and says "Waiting for Nowness to open"
  until Nowness has kept the card, then "Card made in Nowness".
- **Settings**: defaults, the pendant (switch recording, "Remove synced audio" = ADVANCE_ID 0x15 only up to what this device
  saved, "Delete everything" = CLEAR 0x13; both confirmed), this device's storage, version and refresh.
- **Version**: `VERSION` in `app.js` must equal `version.json` (a test checks it); bump both on every change.

It never subscribes to live audio: the pendant stores nothing while an app does.
`protocol.js`, `whisper.js` and `whisper-worker.js` are shared from `../omi-lab/`. Tests: `node --test tests/myomi.test.mjs`.

Known limits: page open and screen on; Nowness's service worker deletes other caches when Nowness updates, so the
Whisper model downloads again after a Nowness update.

Storage: `batches` hold the audio exactly as it came off the pendant and are never rewritten; a clip is a list of pieces that
point into them (see `sync.js`, `store.js`). `edits` keep
the clips an edit replaced, for undo. Deleting a clip frees a batch only when no other clip or undo needs it.
