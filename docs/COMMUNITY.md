# Vibes people make, and how they are shared

## Making one (on the phone)
vibes → **make your own**. Everything is grouped by where it shows up:

- **its name**: name, a line about it, and who made it (only used if shared).
- **opening · the blank card**: the cover picture, the title, and the words under the light. Title and prompt can be one line, or change through the day (night, dawn, morning, afternoon, evening, late night).
- **inside a card**: the quieter picture behind the words: the cover softened (default), or a picture of its own.
- **light and colour**: the light, words, main button and its words, sky and ground (used when there is no picture), the glow, and "light words on the cover" for dark pictures. "take the colours from the cover" suggests a set.
- **lettering**: a title font, a 中文 font, size, italic, and whether your card words use it too.
- **button words**: every button and status word, grouped by the moment it appears. Empty means the usual word.

Pictures go through **crop and soften**: drag to move, pinch to zoom, then light, colour, warmth, fade (toward paper, mist or dusk) and soften. The original (resized to 2400 px) is kept so the crop can be changed later; the finished 768×1376 pictures are what the app shows.

Everything is stored on the phone in IndexedDB (store `vibes`), so it works offline.

## The vibe file (`nowness-vibe/1`)
"save as a file" and "share with everyone" both make one JSON file:

```jsonc
{
  "format": "nowness-vibe/1", "id": "my-…", "name": "Morning tea", "blurb": "…", "by": "…", "made": "2026-12-17T…",
  "colors": { "top": "#…", "bottom": "#…", "sun": "#…", "glow": ".65", "ink": "#…", "accent": "#…", "accentInk": "#…" },
  "lightCover": false,
  "font": { "title": "fraunces", "cjk": "wenkai", "italic": true, "size": 1, "words": false },
  "words": {
    "title": "one line" /* or */ { "night": "…", "dawn": "…", "morning": "…", "afternoon": "…", "evening": "…", "late": "…" },
    "call": "…",
    "buttons": { "listening": "…", "resting": "…", "rest": "…", "keepGoing": "…", "photo": "…", "write": "…", "settle": "…", "letGo": "…", "settled": "…", "earlier": "…" }
  },
  "images": { "cover": "data:image/jpeg;base64,…", "card": "data:image/jpeg;base64,…", "thumb": "data:image/jpeg;base64,…" }
}
```

Only finished pictures, colours, lettering and words go in. Nothing from anyone's cards. When the app reads a file (from "bring one in" or the community list) it checks every part: pictures must be JPEG, PNG or WebP data, colours must be `#rrggbb`, fonts must be from the app's list, words are plain text with length limits.

## Sharing and approval (no server)
1. Someone taps **share with everyone**. The phone's share sheet sends the file (mail, message, AirDrop…). Without a share sheet the file downloads.
2. The keeper (Hoshun) looks at it, then adds it:
   `node scripts/add-community-vibe.mjs path/to/vibe.nowness-vibe.json`
   This checks the file again, writes `community/vibes/<id>.json` and a thumbnail, and adds a line to `community/index.json`.
3. Open a pull request. **Merging it is the approval**: GitHub Pages publishes it and everyone sees it under vibes → **find more**. Not merging (or closing) declines it.
4. To take a vibe down later, remove its line from `community/index.json` (people who already added it keep their copy).

Vibes are never preloaded: the list is fetched only when someone taps "find more", and a vibe is downloaded only when they tap "add".

## Later, if Nowness goes public
A small inbox (for example a Cloudflare Worker with storage) could take submissions straight from the app and give the keeper a review page with approve and decline. The app side stays the same: it would post the same file, and "find more" would read the same kind of list.
