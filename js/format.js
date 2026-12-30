// Small shared pieces: days, file types, ids, stable JSON, and the rules for annotation versions.
// Nothing here touches the phone's database, so the same code runs in tests.

const pad = n => String(n).padStart(2, '0');
// Days are the phone's own calendar days.
export const dayOf = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const EXT = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/aac': 'aac',
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/3gpp': '3gp' };
// A video sits in a card's `photos` list; its mime type tells it apart.
export const isVideoMime = mime => /^video\//i.test(String(mime || ''));
// What a picture item is called in file names and card files: 'photo' or 'video'.
export const picKind = m => isVideoMime(m?.mime) ? 'video' : 'photo';
export const extOf = mime => EXT[String(mime || '').split(';')[0].trim().toLowerCase()] || 'bin';
// Is anything in this card? A card with nothing in it is not kept, synced or exported.
export const hasContent = c => !!(c.title || c.text?.trim() || c.recordings?.length || c.photos?.length || c.margin?.trim() || c.writings?.some(w => w.text?.trim()));
// Does the card read in the order things were added (`seq`)? Cards from before 2026.12.19.2 do not carry it, and are laid out by time.
export const sequenced = c => [...(c.recordings || []), ...(c.photos || [])].every(x => x.seq != null);
// A card's title as kept: one line, without spaces at its ends.
export const cleanTitle = s => String(s || '').replace(/\s+/g, ' ').trim();
export const safeId = id => typeof id === 'string' && /^[\w-]{1,80}$/.test(id);

// JSON with its keys in order, so the same card always gives the same file and the same fingerprint.
export function stable(v, indent = 1) {
  const sort = x => Array.isArray(x) ? x.map(sort)
    : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map(k => [k, sort(x[k])])) : x;
  return JSON.stringify(sort(v), null, indent);
}

// A card's annotation, as the version rules see it.
export const marginOf = card => ({ text: card.margin || '', stamp: card.marginStamp || {}, at: card.marginAt || 0 });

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
