// What a backup pack is, in one place: names, the shapes inside it, and the rules for comparing copies.
// Nothing here touches the phone's database, so the same code runs in tests.

export const FORMAT = 'nowness-pack/1';      // the format this app writes
export const FORMAT_NUMBER = 1;
export const BIG = 400e6;                     // above this, share sheets start to fail

const pad = n => String(n).padStart(2, '0');
// Days are the phone's own calendar days.
export const dayOf = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const dayStart = day => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
export const dayEnd = day => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d + 1).getTime(); };   // the first moment of the next day
export const rangeOf = (from, to) => ({ from, to, fromMs: dayStart(from), toMs: dayEnd(to) });
export const inRange = (ms, r) => !r || (ms >= r.fromMs && ms < r.toMs);

export const packName = (range, device, n = 1) => `nowness-backup-${range.from}_to_${range.to}-${device}${n > 1 ? '-' + n : ''}.zip`;

const EXT = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/aac': 'aac',
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic' };
export const extOf = mime => EXT[String(mime || '').split(';')[0].trim().toLowerCase()] || 'bin';
export const mediaPath = (sha, mime) => `media/${sha}.${extOf(mime)}`;
export const safeType = mime => /^(audio|image)\/[\w.+-]+(;\s*[\w.+-]+=[\w.+", -]+)*$/.test(mime || '') ? mime : '';
export const safeId = id => typeof id === 'string' && /^[\w-]{1,80}$/.test(id);

// JSON with its keys in order, so the same card always gives the same file and the same fingerprint.
export function stable(v, indent = 1) {
  const sort = x => Array.isArray(x) ? x.map(sort)
    : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map(k => [k, sort(x[k])])) : x;
  return JSON.stringify(sort(v), null, indent);
}

// ---------- a card, split into the part that seals and the part that does not ----------
const MARGIN_KEYS = ['margin', 'marginStamp', 'marginAt', 'updatedAt'];
// The card's own content: everything but its annotation. Once sealed this never changes.
export function contentOf(card) {
  const c = { ...card };
  for (const k of MARGIN_KEYS) delete c[k];
  return c;
}
export const marginOf = card => ({ text: card.margin || '', stamp: card.marginStamp || {}, at: card.marginAt || 0, updatedAt: card.updatedAt || card.createdAt || 0 });
export function joinCard(content, m) {
  const card = { ...content, margin: m?.text || '', updatedAt: m?.updatedAt || content.touchedAt || content.createdAt };
  if (m?.stamp && Object.keys(m.stamp).length) card.marginStamp = { ...m.stamp };
  if (m?.at) card.marginAt = m.at;
  return card;
}
// What makes two copies of a card "the same moment": its words and which recordings and photos it holds.
export const signature = c => stable({
  text: c.text || '', transcript: c.transcript || null,
  recordings: (c.recordings || []).map(r => [r.id, r.duration || 0]),
  photos: (c.photos || []).map(p => [p.id, p.seen?.text || '']),
}, 0);
export const quiet = c => c.touchedAt || c.updatedAt || c.createdAt || 0;

// ---------- annotation versions ----------
// A stamp is one counter per device. Comparing two gives: same, newer, older, or both (each is ahead somewhere).
export function compareStamps(a = {}, b = {}) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  let ahead = false, behind = false;
  for (const k of keys) { const x = a[k] || 0, y = b[k] || 0; if (x > y) ahead = true; if (x < y) behind = true; }
  return ahead && behind ? 'both' : ahead ? 'newer' : behind ? 'older' : 'same';
}
export const maxStamp = (a = {}, b = {}) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(k => [k, Math.max(a[k] || 0, b[k] || 0)]));
const TAG = /#[\p{L}\p{N}_-]+/gu;
export const tagsOf = s => [...new Set(String(s || '').match(TAG) || [])];
const noteOf = s => String(s || '').replace(TAG, ' ').replace(/\s+/g, ' ').trim();

// Bring an incoming annotation together with the one already held.
// Returns { how, text, stamp, at }: how is 'same' | 'keep' | 'take' | 'merged' (tags combined) | 'both' (two notes kept, one after the other).
export function mergeMargin(mine, theirs) {
  const a = { text: '', stamp: {}, at: 0, ...mine }, b = { text: '', stamp: {}, at: 0, ...theirs };
  const stamp = maxStamp(a.stamp, b.stamp), at = Math.max(a.at || 0, b.at || 0);
  if (a.text.trim() === b.text.trim()) return { how: 'same', text: a.text, stamp, at: a.at || b.at };
  let order = compareStamps(a.stamp, b.stamp);
  if (order === 'same') order = !a.text.trim() ? 'older' : !b.text.trim() ? 'newer' : 'both';   // no stamps to go by (cards from before stamps)
  if (order === 'newer') return { how: 'keep', ...a };
  if (order === 'older') return { how: 'take', ...b };
  const [first, second] = (b.at || 0) > (a.at || 0) ? [b, a] : [a, b];
  const extra = tagsOf(second.text).filter(t => !tagsOf(first.text).includes(t));
  if (noteOf(a.text) === noteOf(b.text)) return { how: 'merged', text: [first.text.trim(), ...extra].join(' '), stamp, at };
  return { how: 'both', text: [first.text.trim(), [noteOf(second.text), ...extra].filter(Boolean).join(' ')].join('\n\n'), stamp, at };
}

// ---------- the readable copy ----------
const wordsOf = c => {
  const lines = (c.transcript?.edited || c.transcript?.live || []).map(w => w.text).filter(Boolean);
  return [c.text, lines.join(' ')].filter(s => s && s.trim()).join('\n\n');
};
export function readableName(card, taken) {
  const d = new Date(card.createdAt);
  const first = (wordsOf(card) || card.margin || '').replace(/[\\/:*?"<>|#\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 5).join(' ').slice(0, 40).trim();
  let name = `${dayOf(card.createdAt)} ${pad(d.getHours())}${pad(d.getMinutes())}${first ? ' ' + first : ''}`;
  if (taken.has(name)) name += ' ' + card.id.slice(-4);
  taken.add(name);
  return `readable/${name}.md`;
}
export function readable(card, media) {
  const d = new Date(card.createdAt);
  const out = [`# ${d.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' })}`, ''];
  const words = wordsOf(card);
  if (words) out.push(words, '');
  for (const p of card.photos || []) {
    const m = media.get(p.id);
    out.push(m?.here ? `![photo](../${m.file})` : `(photo, in the backup that covers ${dayOf(card.createdAt)})`);
    if (p.seen?.text) out.push('', '> ' + p.seen.text.replace(/\n/g, '\n> '));
    out.push('');
  }
  for (const r of card.recordings || []) {
    const m = media.get(r.id);
    const secs = Math.round((r.duration || 0) / 1000);
    out.push(m?.here ? `[recording, ${secs}s](../${m.file})` : m?.note ? `(recording, ${secs}s, ${m.note})` : `(recording, in the backup that covers ${dayOf(card.createdAt)})`, '');
  }
  if (card.parent) out.splice(2, 0, `(continues card ${card.parent})`, '');
  if (card.margin) out.push('---', '', 'annotation: ' + card.margin, '');
  out.push(`<!-- card ${card.id}${card.sealedAt ? ', sealed' : ', still open when backed up'} -->`, '');
  return out.join('\n');
}

export const README = `Nowness backup pack (${FORMAT})

This zip is one backup of the Nowness app. Everything in it is a plain file.

  pack.json      what this pack is: when it was made, the days it covers, every card, every recording and photo
  cards/         one file per card, for EVERY card, every time. A sealed card's file never changes.
  margins.json   the annotation of every card, each with its version stamp
  media/         the recordings and photos of the cards created in this pack's days, named by fingerprint (sha256)
  vibes/         vibes made on the phone
  readable/      each card as Markdown, for notes apps and people

Many packs can sit in one folder. Rules for reading a folder of packs:

1. Read pack.json from every pack. The one with the latest "madeAt" lists every card.
2. A sealed card is the same in every pack; use any copy. A sealed copy replaces an open copy of the same card.
3. For each card's annotation (margins.json) keep the newest by its stamp. A stamp is one counter per device.
   One stamp at or above the other on every device is simply newer. Equal stamps are the same annotation.
4. If two stamps are each ahead on a different device, both are real: combine the #tags and keep both notes.
5. A record in "deleted" removes that card and its annotation, whichever pack they appear in.
6. Find a recording or photo by its fingerprint in any pack ("here": true in pack.json says which pack holds it),
   and check the fingerprint before using it.
7. "parent" on a card names the card it continues, if any. A parent that is not in the folder is simply absent.
8. Never change a pack. Days may overlap between packs: the same file in two packs is the same file.

"files" in pack.json lists the sha256 of every file in this zip, to check that the pack is whole.
Nowness itself restores packs under settings, backup files, restore.
`;
