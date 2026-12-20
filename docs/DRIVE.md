# Google Drive sync

Settings → **sync** → sign in with Google. Nowness then keeps every card in a **Nowness** folder in the person's own Google Drive, and any phone signed in to the same Google account brings them in. Cards and files go straight from the phone to Google Drive. The Nowness server (`nowness-api.montellebay.com`, code in montellebay/backend `apps/nowness`) never sees them: it only signs the person in with Google, keeps their Google permission encrypted, and hands the phone one-hour passes for Drive, so nobody is asked to connect again every hour.

```
Nowness/
  2026-12/                                   one folder per month (the phone's calendar month the card was made in)
    2026-12-19 2012 walking by the lake.md   the card, to read: words, then each clip with its words, photos where they were added
    media/
      2026-12-19 2012 clip 1.webm            recordings and photos, never changed once written
      2026-12-19 2012 photo 1.jpg
  app data (please leave as is)/
    2026-12/<card id>.json                   the card as the app keeps it (format nowness-card/1): what the app trusts
    deleted/<card id>.json                   a card deleted on purpose, so no phone brings it back
    removed/<sha256>.json                    a recording removed on purpose to free space, so no phone sends it again
```

- Permission is `drive.file`: Nowness sees only the files it made, nothing else in the Drive.
- Every file and folder carries a mark in Drive's `appProperties` (`nowness`: card, print, edited, media, deleted, removed, folder; files also name their `card`). The app finds its files by these marks, never by name or place, so renaming or moving files and folders breaks nothing.
- **The card file (.md)** is a print made by the app, for people and AI tools. Links are full Drive links, so they keep working when the text is pasted elsewhere (recordings open in Drive's player). Each photo in Drive is shown as a small preview (longest side 640 px, JPEG, about 20 to 80 KB) placed inside the file and linked to the full photo, with a plain "photo 1 ↗" link under it that survives a paste into apps that drop pictures. Drive's Markdown view shows no picture from a Drive link, only one inside the file (checked 2026-12-20). Previews are made only when a print is written; the print's `of` mark fingerprints it without previews, so phones never rewrite each other's prints over preview bytes. The app never reads it back. Its MD5 is recorded with it; if Drive's MD5 of the file later differs, someone edited it in Drive: the app renames it "… (edited in Drive)", marks it `edited`, never touches it again, and writes a fresh print beside it. The card in the app then says a copy edited in Drive is kept there. A print moved elsewhere stays where it was put and is kept up to date there. A print renamed in Drive keeps that name (the app renames a print as the card's first words change only while it still has the name the app gave it; `named` in its marks is that name's MD5). A deleted print is written again.
- **The data file (.json)** is the card itself. A data file that no longer reads as a card is renamed "… (not readable)" and never used; a phone that holds the card sends it again.
- **Versions.** A card has two parts with their own versions, so a change to one never clashes with a change to the other. The card itself (words, recordings, photos) carries `v`, one counter per phone, raised by one on every save that changes it, and `changedAt`. Its annotation carries `marginStamp`, the same kind of counter, and `marginAt`. Every data file's fingerprint sits in its `appProperties`, so a sync lists the files (one request per 1,000) and downloads only data files that differ from this phone's copy, then compares versions. For the card itself:
  - one is newer: it replaces the older (on the phone, or in Drive);
  - each was changed apart (or two different copies from before versions): **both are kept**. The copy changed later (by its phone's clock; the same time breaks by fingerprint) keeps the card's place; the other becomes a second card beside it (`copyOf`, its own id made from its fingerprint, so every phone makes the same one), with a quiet line saying so. Words are never merged. Second cards go up before the card that took the place is written over in Drive.
  - the annotation, separately: newer replaces older; two changed apart both stay in the one annotation, the later note first, #tags combined (`mergeMargin` in `js/backup/format.js`), as a new annotation version. Tagging a card on one phone, or from an AI tool, never makes a second card.
  - two data files for one card (two phones wrote at once): both are brought in, the older file stays, the other goes to Drive's trash.
- A sync runs when the app opens, when it comes back to the front, every 3 minutes, and on "sync now". The card on screen is never changed by a sync; it is still sent up when it is simply newer than Drive's copy, and anything else about it waits until it is put away. Nothing syncs while recording.
- A card deleted on one phone is deleted on the others; its files go to Drive's trash (Google keeps them 30 days). A copy edited in Drive is left alone.
- The test version's folders (`cards`, `annotations`, `media`, `readable`, `deleted`, `removed` directly under Nowness) are no longer read or written. Each phone sends its cards again in this layout; the old folders can be deleted by hand.
- Signing in: the phone goes to the server, on to Google, and back with `#signin=ok` (or `cancelled`, `nodrive`, `failed`). The session is a cookie the page cannot read, good for 180 days and renewed on use, which is why the app must be served from `nowness.montellebay.com` (same site as the server). The phone stores no pass and no key: a pass lives in memory only. "sign out" ends this phone's session; "disconnect Nowness from Google on every phone" makes the server forget the permission and cancel it at Google. Files in Drive are never touched by either.
- Code: `js/drive/` (auth.js, drive.js, sync.js, print.js, md5.js, ui.js) and `js/versions.js`. Tests: `node --test tests/*.test.mjs` (a pretend Drive and pretend phones).

## Google Cloud settings this needs (project montellebay, client "Nowness web")

1. APIs & Services → **Google Drive API** enabled.
2. Clients → Nowness web → Authorized redirect URIs: `https://nowness-api.montellebay.com/auth/google/callback`. The earlier `palooza.github.io` origin and redirect entries can be removed.
3. Data Access → scopes `openid`, `.../auth/userinfo.email`, `.../auth/drive.file`.
4. The client's secret goes into the Worker as `GOOGLE_CLIENT_SECRET` (never into this repo).

## Storage (settings → storage)

- Shows what Nowness holds in the Drive (cards, photos, recordings, with sizes) and how full the person's Google storage is. The numbers are refreshed at each sync.
- **Recordings kept in Google Drive:** all, only cards marked "keep the voice", or none. Words and photos always go. The choice applies to recordings made or changed from then on and never removes anything: a recording that is not sent stays on the phone, and its card file says "kept on the phone only". The mark is the tag `#keepvoice` in the card's annotation, so it is visible and travels with the card.
- **Free up space** is the only way to remove recordings, and it is never automatic. It syncs first, counts what would go ("all except marked", "made before a date" or "all"), and only then removes: the files go to Drive's trash (30 days), a record goes in `removed/`, and every phone lets go of those recordings at its next sync. A card this phone does not hold is never touched. The card keeps its words and photos and still lists the recording, shown as not on this phone; its card file says "not kept".
