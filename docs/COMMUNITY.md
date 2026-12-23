# Vibes people make, and how they are shared

## Making one (on the phone)
vibes → **make your own**. The editor is the cover itself, a little smaller, with a dashed outline around every part that can change. Three screens can be changed: **opening** (the blank card), **in a card**, and **talking**. Touch a part and a small sheet opens for it:

- **title** and **prompt**: the words (one line, or changing through the day: night, dawn, morning, afternoon, evening, late night), the lettering they share (a title font, a 中文 font, size, italic), and the colour of words, with "light words on the cover" for dark pictures.
- **buttons**: each one's word (empty means the usual word), the main button's colours, the light and its glow.
- **your words** (in a card): whether they use the title lettering too.
- **picture**: on the opening screen, the cover picture; in a card, the quieter picture behind the words: the cover softened (default), or a picture of its own. "take the colours from the cover" suggests a set.
- **name and share**: name, a line about it, and who made it (only used if shared); keep, save as a file, share.

**undo** steps back one change at a time. **see it full** shows it at full size without outlines. **wear it** keeps it and puts it on. Going back keeps what was changed; a new vibe that was never touched leaves nothing behind.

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
    "buttons": { "listening": "…", "resting": "…", "talk": "…", "photo": "…", "write": "…", "settle": "…", "letGo": "…", "settled": "…", "earlier": "…" }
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
