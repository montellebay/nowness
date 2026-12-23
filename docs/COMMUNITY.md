# Vibes people make, and how they are shared

## Making one (on the phone)
vibes → **make your own**. The editor is the cover itself, a little smaller, with a dashed outline around every part that can change. Three screens can be changed: **opening** (the blank card), **in a card**, and **talking**. Touch a part and a small sheet opens for it:

- **title** and **prompt**: the words (one line, or changing through the day: night, dawn, morning, afternoon, evening, late night), the lettering they share (a title font, a 中文 font, size, italic), and the colour of words, with "light words on the cover" for dark pictures.
- **buttons**: each one's word (empty means the usual word), the main button's colours, the light and its glow.
- **your words** (in a card): whether they use the title lettering too.
- **picture**: on the opening screen, the cover picture; in a card, the quieter picture behind the words: the cover softened (default), or a picture of its own. "take the colours from the cover" suggests a set. Either can be your own photo or, under "or one of ours", the painting of a built-in vibe: one tap puts it on with colours that suit it.
- **name and share**: name, a line about it, and who made it (only used if shared); keep, save as a file, share with everyone.

**undo** steps back one change at a time. **see it full** shows it at full size without outlines. **wear it** keeps it and puts it on. Going back keeps what was changed; a new vibe that was never touched leaves nothing behind.

Pictures go through **crop and soften**: drag to move, pinch to zoom, then light, colour, warmth, fade (toward paper, mist or dusk) and soften. The original (resized to 2400 px) is kept so the crop can be changed later; the finished 768×1376 pictures are what the app shows.

The vibes list holds your own and the built-in ones together. Your own have a pencil that opens the editor. **edit list** gives every vibe a grip to drag it into any order, and your own also a bin to delete it. The order is kept on this phone; until you arrange it, and for new ones, your own come first. Deleting, there or in the editor under "name and share", asks once more; for a shared vibe a ticked box, "also from the community", decides whether the public one goes too. Left unticked, the phone still keeps the key, so it can be deleted later from the community page, opened from the app.

Everything is stored on the phone in IndexedDB (store `vibes`), so it works offline.

## The vibe file (`nowness-vibe/1`)
"save as a file" makes one JSON file, and "share with everyone" sends the same thing to the server:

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

## Sharing with everyone
There is no review. A shared vibe is public at once, and its maker can delete it. The server side is in montellebay/backend (`apps/nowness/src/vibes.ts`); the app side is `js/share.js`.

1. **name and share → share with everyone** shows what will be public and asks for an optional contact email, which only the keeper (Hoshun) sees. **share** sends the vibe. No sign-in.
2. It is then under vibes → **find more** in every app, and on the [community page](https://nowness.montellebay.com/community/) (`community/`), which shows the pictures large. "get it in Nowness" there opens the app at `#vibe-<id>`: find more, with that vibe at the top and its **add** button. No link can open a home-screen app on iPhone, so there the page gives the steps instead. **download the file** saves the same file as "save as a file", for "bring one in from a file"; the keeper's count includes these downloads. People without the app get a link to `get/`.
3. Changes to the vibe stay on the phone until its maker taps **share this version**, which replaces the public one.
4. **delete from community** is on the same share sheet, and on the community page when it is opened in the same browser or app. The vibe itself stays on the phone. People who already added it keep their copy.

What the phone keeps: a random key per shared vibe, in localStorage (`nowness.shares`). The key is the only thing that can change or delete the shared vibe, so clearing the app's storage, or losing the phone, loses that. Then the maker writes to hello@montellebay.com and the keeper takes it down.

The keeper gets an email for every new or changed vibe, with a link to it on the community page. Opened in a browser signed in to Nowness with the keeper's Google account, the page also shows **take down** and how many people added each vibe. A vibe that was taken down cannot be shared again with the same key.

The count: each person counts once per vibe, by their account when signed in, otherwise by a random number the app makes for this alone (`nowness.vibeCounter`). Looking at a vibe on the page does not count; adding it does. Someone who adds a vibe signed out and again signed in counts twice.

Vibes are never preloaded: the list is fetched only when someone taps "find more" or opens the page, and a vibe is downloaded only when they tap "add".
