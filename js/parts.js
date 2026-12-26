// Taking one part off a card: a clip, a clip's audio only, a photo, or a written section.
// Nothing here touches the browser, so the same code runs in tests.
import { sequenced } from './format.js';

const phrasesOf = c => c.transcript?.edited || c.transcript?.live || [];

// A card from before every part carried its place (`seq`) is given places in the order it reads: photos taken while not
// talking, then each clip followed by the photos taken during it, then the written sections. Words whose recording is not in
// the card become a written section, so numbering a card never hides anything.
export function number(card) {
  if (sequenced(card)) return;
  let n = 0;
  const place = x => { x.seq = ++n; };
  const recs = card.recordings, during = r => card.photos.filter(p => p.rec === r.id).sort((a, b) => (a.t || 0) - (b.t || 0));
  const writings = [...(card.writings || [])].sort((a, b) => a.seq - b.seq);
  card.photos.filter(p => !recs.some(r => r.id === p.rec)).forEach(place);
  for (const r of recs) { place(r); during(r).forEach(place); }
  const lost = phrasesOf(card).filter(w => !recs.some(r => r.id === w.rec));
  if (lost.length) {
    writings.unshift({ id: `${card.id}w`, at: card.createdAt, text: lost.map(w => w.text).join(' ') });
    for (const k of ['live', 'edited']) if (card.transcript[k]) card.transcript[k] = card.transcript[k].filter(w => recs.some(r => r.id === w.rec));   // said once
  }
  writings.forEach(place);
  if (writings.length) card.writings = writings;
}

// The clip and its words go.
export function dropClip(card, id) {
  number(card);
  card.recordings = card.recordings.filter(r => r.id !== id);
  for (const k of ['live', 'edited']) if (card.transcript[k]) card.transcript[k] = card.transcript[k].filter(w => w.rec !== id);
}

// The clip's audio goes; its words stay in its place, as a written section. `text`: the words as the card shows them.
export function keepWords(card, id, text) {
  number(card);
  const r = card.recordings.find(x => x.id === id);
  if (!r || !text.trim()) return false;
  dropClip(card, id);
  (card.writings ||= []).push({ id: `${id}w`, seq: r.seq, at: r.startedAt || r.sharedAt || card.createdAt, text: text.trim(), from: 'voice' });
  return true;
}

export function dropPhoto(card, id) { card.photos = card.photos.filter(p => p.id !== id); }
export function dropWriting(card, id) { card.writings = (card.writings || []).filter(w => w.id !== id); }

// Remember the fingerprint of a file taken off the card, so sync can take it out of Drive (js/drive/sync.js, dropFiles).
export function noteDropped(card, sha) {
  if (sha) card.dropped = [...new Set([...(card.dropped || []), sha])];
}
