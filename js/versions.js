// Card versions. A card has two parts, each with its own version, so a change to one never clashes with a change to the other:
//   the card itself (words, recordings, photos): `v`, one counter per phone, raised by one on each save that changes it;
//                                                `changedAt` is when that last happened.
//   its annotation: `marginStamp`, the same kind of counter, raised on each save that changes the annotation.
// Comparing two copies of a part gives: same, newer, older, or both (each was changed somewhere the other has not seen).
// Nothing here touches the browser, so the same code runs in tests.
import { stable, compareStamps } from './backup/format.js';

export { compareStamps };

// The card itself as text: everything but its annotation, the version marks, and when this phone last wrote it.
const NOT_CONTENT = ['v', 'changedAt', 'updatedAt', 'touchedAt', 'margin', 'marginStamp', 'marginAt'];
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

// Two copies of the card itself changed apart ("both"), or two different copies with the same version (cards from before
// versions): both are kept. The one changed later keeps the card's place; the same time breaks by the content itself,
// so every phone picks the same. `a` and `b` are { card, body } (body = bodyOf the copy). Returns the one that keeps the place.
export function firstOf(a, b) {
  const x = changedAt(a.card), y = changedAt(b.card);
  if (x !== y) return x > y ? a : b;
  return a.body > b.body ? a : b;
}

const shortHash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };

// The second card made from a copy that lost its place: its own id, and its own ids for recordings and photos,
// so the two cards never share a file on the phone. The id comes from the copy's own content, so every phone makes the same one.
export function secondCard(card, body) {
  const tail = '-' + shortHash(body).slice(0, 6);
  const re = x => x ? x + tail : x;
  const words = list => list ? list.map(w => ({ ...w, rec: re(w.rec) })) : list;
  return { ...card, id: card.id + tail, copyOf: card.id,
    recordings: (card.recordings || []).map(r => ({ ...r, id: re(r.id) })),
    photos: (card.photos || []).map(p => ({ ...p, id: re(p.id), rec: re(p.rec) })),
    transcript: card.transcript ? { ...card.transcript, live: words(card.transcript.live) || [], edited: words(card.transcript.edited) } : card.transcript };
}
