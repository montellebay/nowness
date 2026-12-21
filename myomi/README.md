# MyOmi

A personal app for one Omi pendant, not a shared product. Separate from Nowness (own page, own IndexedDB `myomi`). Chrome on Android or Mac:
https://nowness.montellebay.com/myomi/

- **Audio** (home): the list, and a pendant line with **Sync**: connect, set the clock, copy what is waiting, disconnect.
  With firmware 3.0.26+nw2 or later, clips start at the start markers the pendant writes (power-on, and each stopped ->
  recording), and audio that follows on without a marker joins the clip the last sync ended with. With older firmware each
  sync is one clip. The app never guesses where a clip starts. Each part is saved, read back and compared before it counts
  as synced. Syncing removes nothing from the pendant.
- **One clip** (`#rec/<id>`): waveform (tap or drag to move), play, the words, transcribe again with another language or
  model, save audio, delete.
- **Transcription**: Whisper base or small on the device, language always given (no auto detect). New recordings are transcribed
  by themselves, one at a time, in the default language; stopping or removing the words turns that off for the recording.
- **Settings**: defaults, the pendant (switch recording, "Remove synced audio" = ADVANCE_ID 0x15 only up to what this device
  saved, "Delete everything" = CLEAR 0x13; both confirmed), this device's storage, version and refresh.
- **Version**: `VERSION` in `app.js` must equal `version.json` (a test checks it); bump both on every change.

It never subscribes to live audio: the pendant stores nothing while an app does.
`protocol.js`, `whisper.js` and `whisper-worker.js` are shared from `../omi-lab/`. Tests: `node --test tests/myomi.test.mjs`.

Known limits: page open and screen on; Nowness's service worker deletes other caches when Nowness updates, so the
Whisper model downloads again after a Nowness update.

Storage: `batches` hold the audio exactly as it came off the pendant and are never rewritten; a clip is a list of pieces that
point into them (see `sync.js`, `store.js`). Deleting a clip frees a batch only when no other clip reads it.
