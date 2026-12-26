// Local storage for cards and their raw audio (IndexedDB).
import { bodyOf, bump } from './versions.js';
import { stable, hasContent } from './format.js';
// Nothing here organizes anything: a card is a moment, kept as it was made.

const DB_NAME = 'nowness';
const VERSION = 5;
let dbp;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('cards')) {
        db.createObjectStore('cards', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('vibes')) db.createObjectStore('vibes', { keyPath: 'id' });   // vibes people make themselves
      if (!db.objectStoreNames.contains('deleted')) db.createObjectStore('deleted', { keyPath: 'id' });   // a small record of each deleted card, so another phone cannot bring it back
      // Phones from before 2026.12.20.3 also have 'packs' and 'undo' (manual backups, now gone). Nothing reads them.
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then(r => { out = r; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

// One step across the cards and the records of deleted cards: both change or neither does, wherever the app is stopped.
async function cardsAndDeleted(fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(['cards', 'deleted'], 'readwrite');
    let out;
    fn(t.objectStore('cards'), t.objectStore('deleted'), r => { out = r; });
    t.oncomplete = () => resolve(out);
    t.onerror = t.onabort = () => reject(t.error);
  });
}

const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// A short random code for this device (this browser's storage). Version stamps count saves per device.
const DKEY = 'nowness.device';
let device;
export function deviceId() {
  if (device) return device;
  try { device = localStorage.getItem(DKEY); } catch {}
  if (!device) {
    device = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
    try { localStorage.setItem(DKEY, device); } catch {}
  }
  return device;
}

const quietSince = c => c.touchedAt || c.updatedAt || c.createdAt;

export function newCard() {
  const now = Date.now();
  return {
    id: uid(),
    kind: 'moment',
    createdAt: now,          // when the card was opened (the "now")
    updatedAt: now,
    touchedAt: now,          // when the card's own content last changed (annotation edits don't count)
    margin: '',              // the annotation: tags, focus, processing hints. Text only.
    recordings: [],          // [{id, seq, mime, startedAt, duration, lang}]; raw audio lives in the audio store
    photos: [],              // [{id, seq, mime, takenAt, width, height}]; seq is its place in the card, shared with recordings (older cards: rec/t instead)
    transcript: {
      live: [],              // raw words as heard live: [{rec, t, text, source}]
      edited: null,          // the person's own fixes: same shape as live, or null if untouched
      tidy: null,            // {text, model, at}: optional AI tidy layer, never replaces the others
    },
    text: '',                // typed words above the rest, on older cards; written sections are in `writings`
  };
}

// Save a card. `content` says the card's own content changed (not only its annotation).
// The card itself and its annotation each have their own version (js/versions.js): a save that changes one makes a new
// version of that part on this phone, which is how other phones tell which copy is newer. A save that changes nothing makes none.
export async function saveCard(card, { content = true } = {}) {
  const now = Date.now();
  const before = await getCard(card.id);
  if ((before?.margin || '') !== (card.margin || '')) stampMargin(card, now);
  if (!before || bodyOf(before) !== bodyOf(card)) {
    if (content || !card.touchedAt) card.touchedAt = content ? now : quietSince(card);
    bump(card, deviceId(), now);
  }
  card.updatedAt = now;
  await tx('cards', 'readwrite', s => { s.put(card); });
}
// The annotation's own version: one counter per phone, raised by one on each save that changes it.
function stampMargin(card, now) {
  const d = deviceId();
  card.marginStamp = { ...card.marginStamp, [d]: (card.marginStamp?.[d] || 0) + 1 };
  card.marginAt = now;
}
export const getCard = id => tx('cards', 'readonly', s => req2p(s.get(id)));
// Delete a card with its audio and photos. A card that was stored leaves a small record behind (its id, no content).
export const deleteCard = async id => {
  const card = await getCard(id);
  await cardsAndDeleted((cards, deleted) => {
    cards.delete(id);
    if (card) deleted.put({ id, at: Date.now(), device: deviceId() });
  });
  if (card) await tx('audio', 'readwrite', s => card.recordings.forEach(r => s.delete(r.id)));
  if (card?.photos) await tx('photos', 'readwrite', s => card.photos.forEach(p => s.delete(p.id)));
};
export const allDeleted = () => tx('deleted', 'readonly', s => req2p(s.getAll()));
export const allCards = () => tx('cards', 'readonly', s => req2p(s.getAll()))
  .then(a => a.sort((x, y) => y.createdAt - x.createdAt));

export const putAudio = (id, blob) => tx('audio', 'readwrite', s => { s.put({ id, blob }); });
export const getAudio = id => tx('audio', 'readonly', s => req2p(s.get(id))).then(r => r?.blob);
export const putPhoto = (id, blob) => tx('photos', 'readwrite', s => { s.put({ id, blob }); });
export const getPhoto = id => tx('photos', 'readonly', s => req2p(s.get(id))).then(r => r?.blob);
export const deletePhoto = id => tx('photos', 'readwrite', s => { s.delete(id); });

// Vibes made on this phone (pictures kept as blobs, so they work offline).
export const putVibe = m => tx('vibes', 'readwrite', s => { m.updatedAt = Date.now(); s.put(m); });
export const getVibe = id => tx('vibes', 'readonly', s => req2p(s.get(id)));
export const allVibes = () => tx('vibes', 'readonly', s => req2p(s.getAll())).then(a => a.sort((x, y) => x.createdAt - y.createdAt));
export const deleteVibe = id => tx('vibes', 'readwrite', s => { s.delete(id); });

// ---------- recordings and photos as stored, for sync and export ----------
const mediaStore = kind => kind === 'audio' ? 'audio' : 'photos';
// A recording or photo as stored: { id, blob, sha256, crc }. The fingerprints are worked out once, at the first sync.
export const getMedia = (kind, id) => tx(mediaStore(kind), 'readonly', s => req2p(s.get(id)));
export const putMedia = (kind, id, blob, sha256) => tx(mediaStore(kind), 'readwrite', s => { s.put(sha256 ? { id, blob, sha256 } : { id, blob }); });
export const rememberMedia = async (kind, id, marks) => {
  const rec = await getMedia(kind, id);
  if (rec) await tx(mediaStore(kind), 'readwrite', s => { s.put({ ...rec, ...marks }); });
};
// A recording removed to free space: the file goes, its fingerprint and size stay, so the card still reads the same to sync.
export const letGoMedia = (kind, id, sha256, bytes) => tx(mediaStore(kind), 'readwrite', s => { s.put({ id, sha256, bytes }); });
export const deleteMedia = (kind, id) => tx(mediaStore(kind), 'readwrite', s => { s.delete(id); });
// The size of every recording and photo on the phone, by id.
export async function mediaSizes() {
  const out = new Map();
  for (const store of ['audio', 'photos']) for (const r of await tx(store, 'readonly', s => req2p(s.getAll()))) if (r.blob) out.set(r.id, r.blob.size);
  return out;
}
// What this phone holds, for settings: exact counts and sizes of the stored files (a record without a blob was let go).
export async function phoneSizes() {
  const out = { cards: (await allCards()).length };
  for (const store of ['audio', 'photos']) {
    const blobs = (await tx(store, 'readonly', s => req2p(s.getAll()))).filter(r => r.blob).map(r => r.blob);
    out[store] = { count: blobs.length, bytes: blobs.reduce((n, b) => n + b.size, 0) };
  }
  return out;
}
// Sync writes cards exactly as Drive holds them, version and all.
// `before` is the card as the sync read it (none: it was not here). If it was changed or deleted on this phone since then,
// nothing is written and this resolves false.
export const putCardAsIs = (card, before) => cardsAndDeleted((cards, deleted, done) => {
  done(false);
  deleted.get(card.id).onsuccess = e => {
    if (e.target.result) return;
    cards.get(card.id).onsuccess = e => {
      const now = e.target.result;
      if (before ? !now || stable(now) !== stable(before) : now && hasContent(now)) return;
      cards.put(card);
      done(true);
    };
  };
});

export const blobToDataURL = b => new Promise(res => { const f = new FileReader(); f.onload = () => res(f.result); f.readAsDataURL(b); });

// For Drive sync: a card deleted on another phone goes here too, keeping that phone's record of it.
export async function removeAsRecorded(rec) {
  const card = await getCard(rec.id);
  await cardsAndDeleted((cards, deleted) => { cards.delete(rec.id); deleted.put(rec); });
  if (card) await tx('audio', 'readwrite', s => (card.recordings || []).forEach(r => s.delete(r.id)));
  if (card) await tx('photos', 'readwrite', s => (card.photos || []).forEach(p => s.delete(p.id)));
}
