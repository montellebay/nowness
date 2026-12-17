// Local storage for cards and their raw audio (IndexedDB).
// Nothing here organizes anything: a card is a moment, kept as it was made.

const DB_NAME = 'nowness';
const VERSION = 3;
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

const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function newCard() {
  const now = Date.now();
  return {
    id: uid(),
    kind: 'moment',
    createdAt: now,          // when the card was opened (the "now")
    updatedAt: now,
    margin: '',              // the side note: tags, focus, processing hints. Text only.
    recordings: [],          // [{id, mime, startedAt, duration, marks:[ms], lang}]; raw audio lives in the audio store
    photos: [],              // [{id, mime, takenAt, rec, t, width, height}]; rec/t place it in a recording, if taken while talking
    transcript: {
      live: [],              // raw words as heard live: [{rec, t, text, source}]
      edited: null,          // the person's own fixes: same shape as live, or null if untouched
      tidy: null,            // {text, model, at}: optional AI tidy layer, never replaces the others
    },
    retranscribe: false,     // marked to retranscribe later with a better model
    text: '',                // typed main content, if any
  };
}

export const saveCard = card => tx('cards', 'readwrite', s => { card.updatedAt = Date.now(); s.put(card); });
export const getCard = id => tx('cards', 'readonly', s => req2p(s.get(id)));
export const deleteCard = async id => {
  const card = await getCard(id);
  await tx('cards', 'readwrite', s => s.delete(id));
  if (card) await tx('audio', 'readwrite', s => card.recordings.forEach(r => s.delete(r.id)));
  if (card?.photos) await tx('photos', 'readwrite', s => card.photos.forEach(p => s.delete(p.id)));
};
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

// Export everything as one JSON file, audio inlined as data URLs, so other apps and agents can read it.
export async function exportAll() {
  const cards = await allCards();
  const out = { format: 'nowness/1', exportedAt: new Date().toISOString(), cards: [] };
  for (const c of cards) {
    const recs = [];
    for (const r of c.recordings) {
      const blob = await getAudio(r.id);
      recs.push({ ...r, data: blob ? await blobToDataURL(blob) : null });
    }
    const photos = [];
    for (const p of c.photos || []) {
      const blob = await getPhoto(p.id);
      photos.push({ ...p, data: blob ? await blobToDataURL(blob) : null });
    }
    out.cards.push({ ...c, recordings: recs, photos });
  }
  return new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' });
}

export const blobToDataURL = b => new Promise(res => { const f = new FileReader(); f.onload = () => res(f.result); f.readAsDataURL(b); });
