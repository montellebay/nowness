// Everything MyOmi keeps on this device (IndexedDB "myomi", separate from Nowness).
//   recordings  one per sync: { id, ringKey, startSeq, endSeq, startTs, endTs, seconds, bytes, syncedAt,
//               todo (false = do not transcribe by itself), peaks + peaksFor (waveform of the audio up to that endSeq) }
//   batches     raw pendant records, key [ringKey, startSeq]: { ringKey, startSeq, count, recId, data }
//   transcripts { id, recId, model, language, text, chunks, madeAt, took }
//   synced      per pendant storage: { ringKey, upTo } = everything before upTo has been saved here
const NAME = 'myomi';
let opening;
function db() {
  opening ||= new Promise((resolve, reject) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('recordings', { keyPath: 'id' });
      d.createObjectStore('batches', { keyPath: ['ringKey', 'startSeq'] }).createIndex('recId', 'recId');
      d.createObjectStore('transcripts', { keyPath: 'id' }).createIndex('recId', 'recId');
      d.createObjectStore('synced', { keyPath: 'ringKey' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return opening;
}

const ask = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
async function tx(stores, mode, fn) {
  const t = (await db()).transaction(stores, mode, { durability: 'strict' });
  const finished = new Promise((res, rej) => {
    t.oncomplete = () => res();
    t.onabort = () => rej(t.error || new Error('the save was undone'));
  });
  finished.catch(() => {});
  let out;
  try { out = await fn((n) => t.objectStore(n)); } catch (e) { try { t.abort(); } catch {} throw e; }
  await finished;
  return out;
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

export const getSynced = (ringKey) => tx(['synced'], 'readonly', async (s) => (await ask(s('synced').get(ringKey)))?.upTo ?? null);

// Saves a batch, then reads it back in a new transaction. Only if the bytes match do the recording and the
// "synced up to" mark move, together. A stop at any point leaves the mark where it was.
export async function saveBatch(rec, startSeq, data) {
  const count = data.length / 444;
  await tx(['batches'], 'readwrite', (s) => ask(s('batches').put({ ringKey: rec.ringKey, startSeq, count, recId: rec.id, data })));
  await tx(['batches', 'recordings', 'synced'], 'readwrite', async (s) => {
    const back = await ask(s('batches').get([rec.ringKey, startSeq]));
    if (!back || back.recId !== rec.id || !same(back.data, data)) throw new Error('the saved audio did not read back the same');
    await ask(s('recordings').put({ ...(await ask(s('recordings').get(rec.id))), ...rec })); // keeps what was noted on it meanwhile
    await ask(s('synced').put({ ringKey: rec.ringKey, upTo: startSeq + count }));
  });
}

export const listRecordings = () => tx(['recordings', 'transcripts'], 'readonly', async (s) => {
  const [recs, trs] = await Promise.all([ask(s('recordings').getAll()), ask(s('transcripts').getAll())]);
  return recs.sort((a, b) => b.syncedAt - a.syncedAt)
    .map((r) => ({ ...r, transcripts: trs.filter((t) => t.recId === r.id).sort((a, b) => b.madeAt - a.madeAt) }));
});

export const recordingData = (rec) => tx(['batches'], 'readonly', async (s) => {
  const all = (await ask(s('batches').index('recId').getAll(rec.id))).sort((a, b) => a.startSeq - b.startSeq);
  let at = rec.startSeq;
  const parts = [];
  for (const b of all) {
    if (b.startSeq >= rec.endSeq) break; // written, but never confirmed
    if (b.startSeq !== at) throw new Error('part of this recording is missing on this device');
    parts.push(b.data); at += b.count;
  }
  if (at !== rec.endSeq) throw new Error('part of this recording is missing on this device');
  return parts;
});

export const patchRecording = (id, patch) => tx(['recordings'], 'readwrite', async (s) => {
  const rec = await ask(s('recordings').get(id));
  if (!rec) throw new Error('the recording was deleted meanwhile');
  await ask(s('recordings').put({ ...rec, ...patch }));
});

export const deleteRecording = (id) => tx(['recordings', 'batches', 'transcripts'], 'readwrite', async (s) => {
  s('recordings').delete(id);
  for (const n of ['batches', 'transcripts']) for (const k of await ask(s(n).index('recId').getAllKeys(id))) s(n).delete(k);
});

export const saveTranscript = (t) => tx(['recordings', 'transcripts'], 'readwrite', async (s) => {
  if (!(await ask(s('recordings').get(t.recId)))) throw new Error('the recording was deleted meanwhile');
  await ask(s('transcripts').put(t));
});
export const deleteTranscript = (id) => tx(['transcripts'], 'readwrite', (s) => ask(s('transcripts').delete(id)));
