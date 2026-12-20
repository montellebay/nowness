// Card versions. Each card carries `v`, one counter per phone: a phone raises its own counter by one each time it saves
// a change to the card (words, photos, recordings, annotation, anything). `changedAt` is when that last happened.
// Comparing two copies of a card gives: same, newer, older, or both (each was changed somewhere the other has not seen).
// Nothing here touches the browser, so the same code runs in tests.
import { stable, compareStamps } from './backup/format.js';

export { compareStamps };

// Fields that say nothing about the card itself: when this phone last wrote it, and the version marks.
const NOT_CONTENT = ['v', 'changedAt', 'updatedAt', 'touchedAt'];
export function bodyOf(card) {
  const c = { ...card };
  for (const k of NOT_CONTENT) delete c[k];
  return stable(c, 0);
}

// A new version, made on `device`.
export function bump(card, device, now = Date.now()) {
  card.v = { ...card.v, [device]: (card.v?.[device] || 0) + 1 };
  card.changedAt = now;
  return card;
}

export const changedAt = c => c.changedAt || c.touchedAt || c.createdAt || 0;

// Two copies changed apart ("both"), or two different copies with the same version (cards from before versions):
// both are kept. The one changed later keeps the card's place; the same time breaks by fingerprint, so every phone picks the same.
// `a` and `b` are { card, sha }. Returns the one that keeps the place.
export function firstOf(a, b) {
  const x = changedAt(a.card), y = changedAt(b.card);
  if (x !== y) return x > y ? a : b;
  return a.sha > b.sha ? a : b;
}

const shortHash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };

// The second card made from a copy that lost its place: its own id, and its own ids for recordings and photos,
// so the two cards never share a file on the phone. The id comes from the copy's fingerprint, so every phone makes the same one.
export function secondCard(card, sha) {
  const tail = '-' + shortHash(sha).slice(0, 6);
  const re = x => x ? x + tail : x;
  const words = list => list ? list.map(w => ({ ...w, rec: re(w.rec) })) : list;
  return { ...card, id: card.id + tail, copyOf: card.id,
    recordings: (card.recordings || []).map(r => ({ ...r, id: re(r.id) })),
    photos: (card.photos || []).map(p => ({ ...p, id: re(p.id), rec: re(p.rec) })),
    transcript: card.transcript ? { ...card.transcript, live: words(card.transcript.live) || [], edited: words(card.transcript.edited) } : card.transcript };
}
