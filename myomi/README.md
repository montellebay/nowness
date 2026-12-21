# MyOmi

A personal app for one Omi pendant, not a shared product. Separate from Nowness (own page, own IndexedDB `myomi`). Chrome on Android or Mac:
https://nowness.montellebay.com/myomi/

- **Pendant**: connects over Web Bluetooth, sets the pendant's clock, shows and switches recording / stopped (green / purple).
- **Sync now** copies what is waiting in pendant storage. One sync makes one recording; the app does not guess where a
  thought starts. Each part is saved, read back and compared before it counts as synced. Syncing removes nothing from the pendant.
- **Removing audio from the pendant** is always a separate, confirmed step: "Remove synced audio" (ADVANCE_ID 0x15, only up to
  what this device saved, refused by the pendant if its storage changed) or "Delete everything" (CLEAR 0x13).
- **Transcription**: Whisper base or small on the device, with the language always given (no auto detect). Every transcript is kept
  with its model and language until removed.

It never subscribes to live audio: the pendant stores nothing while an app does.
`protocol.js`, `whisper.js` and `whisper-worker.js` are shared from `../omi-lab/`. Tests: `node --test tests/myomi.test.mjs`.

Known limits: page open and screen on; Nowness's service worker deletes other caches when Nowness updates, so the
Whisper model downloads again after a Nowness update.
