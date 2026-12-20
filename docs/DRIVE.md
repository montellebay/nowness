# Google Drive sync (test version)

Settings → **Google Drive** → connect. Nowness then keeps every card in a **Nowness** folder in the person's own Google Drive, and any phone signed in to the same Google account brings them in. There is no Nowness server in between: the phone talks to Google directly, so Nowness itself keeps none of the data.

```
Nowness/
  cards/<id>.json          a card's own content (fields: DATA.md), with the fingerprint of each recording and photo
  annotations/<id>.json    its annotation and version stamp
  media/<sha256>.<ext>     recordings and photos, named by fingerprint, never changed once written
  readable/<day> <time> <first words>.md   each card as Markdown, for people and AI tools
  deleted/<id>.json        cards deleted on purpose, so no phone brings them back
```

- Permission is `drive.file`: Nowness sees only the files it made, nothing else in the Drive.
- A sync runs when the app opens, when it comes back to the front, every 3 minutes, and on "sync now". It brings cards in first, using the same rules as restore (`js/backup/restore.js`), then sends up what changed. Fingerprints in each file's appProperties mean unchanged files are never sent or fetched again.
- The card on screen is never changed by a sync, and nothing syncs while recording.
- A card deleted on one phone is deleted on the others; its files go to Drive's trash (Google keeps them 30 days).
- Test-version limit: Google's permission lasts an hour, after which settings shows "connect again" (one tap, usually no questions). Keeping it going needs a small server step and comes later.
- Code: `js/drive/` (auth.js, drive.js, sync.js, ui.js). Tests: `node --test tests/*.test.mjs` (a pretend Drive and two pretend phones).

## Google Cloud settings this needs (project montellebay, client "Nowness web")

1. APIs & Services → enable **Google Drive API**.
2. Clients → Nowness web → Authorized JavaScript origins: `https://palooza.github.io`; Authorized redirect URIs: `https://palooza.github.io/nowness/` (and later the same for `https://nowness.montellebay.com`).
3. Data Access → add the scope `https://www.googleapis.com/auth/drive.file`.
