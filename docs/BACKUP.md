# Nowness backups (nowness-pack/1)

Backups are made by hand: settings → your data → **back up**. Each backup is one plain `.zip`, a "pack", saved wherever the person likes. Nothing in a pack needs Nowness to be read.

```
nowness-backup-2026-12-11_to_2026-12-18-k3f9.zip      <from>_to_<to>-<device code>, "-2" for a second one of the same days
  pack.json        what this pack is (below)
  README.txt       the folder rules, in plain words
  cards/<id>.json  one file per card, for EVERY card, every time (fields: DATA.md). A sealed card's file never changes.
  margins.json     { margins: { <card id>: { text, stamp, at, updatedAt } } }: every annotation with its version stamp
  media/<sha256>.<ext>   recordings and photos of the cards created in this pack's days, named by fingerprint
  vibes/<id>.json  vibes made on the phone (nowness-vibe/1)
  readable/*.md    each card as Markdown
```

```jsonc
// pack.json
{
  "format": "nowness-pack/1",
  "madeBy": "nowness 2026.12.17.9",
  "pack": "p_mxs0k3f9",                 // this pack's id
  "device": "k3f9",                     // a random code per browser
  "madeAt": "2026-12-18T07:42:00.000Z",
  "range": { "from": "2026-12-11", "to": "2026-12-18", "fromMs": 1797000000000, "toMs": 1797690000000 },  // the phone's own calendar days; toMs is the first moment after
  "cards":   [{ "id": "…", "createdAt": 1797463322391, "sealed": true, "sha256": "…", "parent": "…" }],
  "deleted": [{ "id": "…", "at": "2026-12-12T…", "device": "k3f9" }],     // cards deleted on purpose: an id, no content
  "media":   [{ "sha256": "…", "card": "…", "id": "…", "kind": "audio", "bytes": 412330, "type": "audio/webm", "file": "media/….webm", "here": true }],
  "files":   { "cards/….json": "sha256…", "margins.json": "sha256…" }     // fingerprint of every file in the zip
}
```

`media` lists every recording and photo of every card; `here` says whether this pack holds the file. So one pack always has all the words, and says exactly which days' sound and pictures live in other packs.

## Reading a folder of packs

1. Read `pack.json` from every pack. The one with the latest `madeAt` lists every card.
2. A sealed card is the same in every pack. A sealed copy replaces an open copy of the same card.
3. For each annotation keep the newest by its stamp. A stamp is one counter per device: a stamp at or above another on every device is newer; equal stamps are the same annotation.
4. If two stamps are each ahead on a different device, both are real: combine the #tags and keep both notes.
5. A `deleted` record removes that card, whichever pack it appears in.
6. Find a recording or photo by fingerprint in any pack, and check it before use.
7. `parent` names the card a card continues. A parent that is not there is simply absent.
8. Never change a pack. Days may overlap between packs.

## Restore in the app

Restore (settings → your data) reads the picked files, checks every fingerprint, shows what it would do, and only then writes. It adds and updates and never deletes; what it replaced is kept for 7 days so it can be undone. "Check a backup" is the same, stopped before writing. Cards deleted on the phone stay deleted unless asked for. Recordings and photos can be limited to a range of days; words always come whole.

## Keeping old backups readable

Any pack Nowness has ever written must restore in every later version.

- The app writes only the newest format (`js/backup/pack.js`) and keeps a reader for every format it has shipped (`js/backup/read.js`). Readers are never removed.
- A reader hands over its own format; steps in `UPGRADES` bring it to the current shape. Restore (`js/backup/restore.js`) only sees that shape.
- New optional fields keep the format number, and fields a version does not know are carried through untouched. The number goes up only when the meaning of an existing field changes.
- A pack with a higher number than the app knows is refused with a message to refresh the app.
- The old "export everything" file (`nowness/1`) counts as the oldest format.
- `tests/packs/` holds one small backup of every format. They are never regenerated; `node --test tests/backup.test.mjs` restores each of them.
