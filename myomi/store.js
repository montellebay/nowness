// Everything MyOmi keeps on this device (IndexedDB "myomi", separate from Nowness).
//   batches     the audio exactly as it came off the pendant, never rewritten. Key [ringKey, startSeq]:
//               { ringKey, startSeq, count, data }
//   recordings  clips: { id, pieces, startTs, endTs, seconds, bytes, frames, records, syncedAt,
//               stale (audio was added after its words were made), todo (false = do not transcribe by itself),
//               peaks + peaksFor (waveform of its first `peaksFor` frames) }. pieces: see sync.js.
//   transcripts { id, recId, model, language, text, chunks, madeAt, took }
//   synced      per pendant storage: { ringKey, upTo, fresh } = everything before upTo has been saved here;
//               fresh = a clip start marker was the last thing before upTo
import { pieceFrames, recordsOf } from './sync.js';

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
// Recordings saved by the first version held one whole stretch of records.
const shaped = (rec) => (rec.pieces ? rec : { ...rec, frames: -1, records: rec.endSeq - rec.startSeq,
  pieces: [{ ringKey: rec.ringKey, from: { seq: rec.startSeq, frame: 0 }, to: { seq: rec.endSeq, frame: 0 } }] });
// Records [from, to) that a piece reads.
const span = (piece) => [piece.from.seq, piece.to.frame > 0 ? piece.to.seq + 1 : piece.to.seq];
const MAX_BATCH = 4096; // no saved batch holds more records than this

export const getSynced = (ringKey) => tx(['synced'], 'readonly', async (s) => (await ask(s('synced').get(ringKey))) ?? null);

export const clipEndingAt = (ringKey, seq) => tx(['recordings'], 'readonly', async (s) =>
  (await ask(s('recordings').getAll())).map(shaped).find((r) => {
    const last = r.pieces[r.pieces.length - 1];
    return last.ringKey === ringKey && last.to.seq === seq && last.to.frame === 0;
  }) ?? null);

// Saves a batch, then reads it back in a new transaction. Only if the bytes match do the clips and the
// "synced up to" mark move, together. A stop at any point leaves the mark where it was.
export async function saveBatch({ ringKey, startSeq, data, recs, upTo, fresh }) {
  const count = data.length / 444;
  await tx(['batches'], 'readwrite', (s) => ask(s('batches').put({ ringKey, startSeq, count, data })));
  await tx(['batches', 'recordings', 'synced'], 'readwrite', async (s) => {
    const back = await ask(s('batches').get([ringKey, startSeq]));
    if (!back || !same(back.data, data)) throw new Error('the saved audio did not read back the same');
    for (const rec of recs) await ask(s('recordings').put({ ...(await ask(s('recordings').get(rec.id))), ...rec })); // keeps what was noted on it meanwhile
    await ask(s('synced').put({ ringKey, upTo, fresh: !!fresh }));
  });
}

export const listRecordings = () => tx(['recordings', 'transcripts'], 'readonly', async (s) => {
  const [recs, trs] = await Promise.all([ask(s('recordings').getAll()), ask(s('transcripts').getAll())]);
  return recs.map((r) => ({ ...shaped(r), transcripts: trs.filter((t) => t.recId === r.id).sort((a, b) => b.madeAt - a.madeAt) }));
});

async function batchesFor(s, piece) {
  const [from, to] = span(piece);
  const all = await ask(s('batches').getAll(IDBKeyRange.bound([piece.ringKey, Math.max(0, from - MAX_BATCH)], [piece.ringKey, to], false, true)));
  return all.filter((b) => b.startSeq + b.count > from);
}

// The audio frames of a clip, in order.
export const recordingFrames = (rec) => tx(['batches'], 'readonly', async (s) => {
  const out = [];
  for (const piece of rec.pieces) {
    const [from, to] = span(piece);
    const records = [];
    let at = from;
    for (const b of await batchesFor(s, piece)) {
      if (b.startSeq > at) break;
      const all = recordsOf(b.data);
      for (let seq = Math.max(at, b.startSeq); seq < Math.min(to, b.startSeq + b.count); seq++) records.push(all[seq - b.startSeq]);
      at = Math.min(to, b.startSeq + b.count);
    }
    if (at !== to) throw new Error('part of this recording is missing on this device');
    out.push(...pieceFrames(piece, records, from));
  }
  return out;
});

export const patchRecording = (id, patch) => tx(['recordings'], 'readwrite', async (s) => {
  const rec = await ask(s('recordings').get(id));
  if (!rec) throw new Error('the recording was deleted meanwhile');
  await ask(s('recordings').put({ ...rec, ...patch }));
});

// Deletes a clip, its words, and every saved batch that no other clip still reads.
export const deleteRecording = (id) => tx(['recordings', 'batches', 'transcripts'], 'readwrite', async (s) => {
  const all = (await ask(s('recordings').getAll())).map(shaped);
  const gone = all.find((r) => r.id === id);
  if (!gone) return;
  const kept = all.filter((r) => r.id !== id).flatMap((r) => r.pieces);
  for (const piece of gone.pieces) {
    for (const b of await batchesFor(s, piece)) {
      const used = kept.some((k) => { const [from, to] = span(k); return k.ringKey === b.ringKey && from < b.startSeq + b.count && to > b.startSeq; });
      if (!used) s('batches').delete([b.ringKey, b.startSeq]);
    }
  }
  s('recordings').delete(id);
  for (const k of await ask(s('transcripts').index('recId').getAllKeys(id))) s('transcripts').delete(k);
});

export const saveTranscript = (t) => tx(['recordings', 'transcripts'], 'readwrite', async (s) => {
  const rec = await ask(s('recordings').get(t.recId));
  if (!rec) throw new Error('the recording was deleted meanwhile');
  await ask(s('transcripts').put(t));
  if (rec.stale && shaped(rec).frames === t.frames) await ask(s('recordings').put({ ...rec, stale: false }));
});
export const deleteTranscript = (id) => tx(['transcripts'], 'readwrite', (s) => ask(s('transcripts').delete(id)));
