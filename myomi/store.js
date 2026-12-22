// Everything MyOmi keeps on this device (IndexedDB "myomi", separate from Nowness).
//   batches     the audio exactly as it came off the pendant, never rewritten. Key [ringKey, startSeq]:
//               { ringKey, startSeq, count, data }
//   recordings  clips: { id, pieces, startTs, endTs, seconds, bytes, frames, records, syncedAt,
//               title (optional, typed by hand), stale (audio was added after its words were made), todo (false = do not transcribe by itself),
//               sent (handed to Nowness: { id, frames }; see nowness.js), edit (id of the edit that made it, if any),
//               peaks + peaksFor (waveform of its first `peaksFor` frames), silences + silencesFor (the same, see silence.js) }. pieces: see sync.js.
//   transcripts { id, recId, model, language, text, chunks, madeAt, took }
//   edits       for undo: { id, kind, made: [clip ids], was: [{ rec, transcripts }] }
//   synced      per pendant storage: { ringKey, upTo, fresh } = everything before upTo has been saved here;
//               fresh = a clip start marker was the last thing before upTo
import { pieceEntries, recordsOf } from './sync.js';

const NAME = 'myomi';
let opening;
function db() {
  opening ||= new Promise((resolve, reject) => {
    const r = indexedDB.open(NAME, 2);
    r.onupgradeneeded = (e) => {
      const d = r.result;
      if (e.oldVersion < 2) d.createObjectStore('edits', { keyPath: 'id' });
      if (e.oldVersion >= 1) return;
      d.createObjectStore('recordings', { keyPath: 'id' });
      d.createObjectStore('batches', { keyPath: ['ringKey', 'startSeq'] }).createIndex('recId', 'recId');
      d.createObjectStore('transcripts', { keyPath: 'id' }).createIndex('recId', 'recId');
      d.createObjectStore('synced', { keyPath: 'ringKey' });
    };
    r.onblocked = () => reject(new Error('MyOmi is open in another window. Close that one, then open this again'));
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); resolve(r.result); }; // lets a newer version in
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

// `undo` = the kind of edit that can be undone from this clip, if any.
export const listRecordings = () => tx(['recordings', 'transcripts', 'edits'], 'readonly', async (s) => {
  const [recs, trs, edits] = await Promise.all(['recordings', 'transcripts', 'edits'].map((n) => ask(s(n).getAll())));
  const undo = new Map(edits.filter((e) => undoable(e, recs)).map((e) => [e.id, e.kind]));
  return recs.map((r) => ({ ...shaped(r), undo: undo.get(r.edit) ?? null, transcripts: trs.filter((t) => t.recId === r.id).sort((a, b) => b.madeAt - a.madeAt) }));
});

async function batchesFor(s, piece) {
  const [from, to] = span(piece);
  const all = await ask(s('batches').getAll(IDBKeyRange.bound([piece.ringKey, Math.max(0, from - MAX_BATCH)], [piece.ringKey, to], false, true)));
  return all.filter((b) => b.startSeq + b.count > from);
}

// The audio of a clip frame by frame, in order: { data, seq, frame, timestamp, piece }.
export const clipEntries = (rec) => tx(['batches'], 'readonly', async (s) => {
  const out = [];
  for (const [n, piece] of rec.pieces.entries()) {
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
    for (const e of pieceEntries(piece, records, from)) out.push({ ...e, piece: n });
  }
  return out;
});

export const patchRecording = (id, patch) => tx(['recordings'], 'readwrite', async (s) => {
  const rec = await ask(s('recordings').get(id));
  if (!rec) throw new Error('the recording was deleted meanwhile');
  await ask(s('recordings').put({ ...rec, ...patch }));
});

async function dropClip(s, id) {
  s('recordings').delete(id);
  for (const k of await ask(s('transcripts').index('recId').getAllKeys(id))) s('transcripts').delete(k);
}

// Which edits can still be undone: every clip one made must exist, either now or after undoing another edit that can be.
export function usableEdits(recs, edits) {
  const usable = new Map(edits.map((e) => [e.id, e]));
  for (let before = -1; before !== usable.size;) {
    before = usable.size;
    const at = new Map(); // clip id -> the edit it came from
    const add = (r) => at.set(r.id, r.edit);
    recs.forEach(add);
    const seen = new Set(), next = recs.map((r) => r.edit);
    while (next.length) {
      const e = usable.get(next.pop());
      if (!e || seen.has(e.id)) continue;
      seen.add(e.id);
      for (const w of e.was) { add(w.rec); next.push(w.rec.edit); }
    }
    for (const [id, e] of usable) if (!seen.has(id) || !e.made.every((m) => at.get(m) === id)) usable.delete(id);
  }
  return usable;
}

// Deletes a clip and its words, the edits that can no longer be undone without it, and every saved batch that neither
// a clip nor an undo still needs.
export const deleteRecording = (id) => tx(['recordings', 'batches', 'transcripts', 'edits'], 'readwrite', async (s) => {
  const all = (await ask(s('recordings').getAll())).map(shaped);
  const gone = all.find((r) => r.id === id);
  if (!gone) return;
  const kept = all.filter((r) => r.id !== id);
  const edits = await ask(s('edits').getAll());
  const usable = usableEdits(kept, edits);
  const piecesOf = (list) => list.flatMap((e) => e.was.flatMap((w) => shaped(w.rec).pieces));
  const dropped = edits.filter((e) => !usable.has(e.id));
  const needed = [...kept.flatMap((r) => r.pieces), ...piecesOf([...usable.values()])];
  for (const piece of [...gone.pieces, ...piecesOf(dropped)]) {
    for (const b of await batchesFor(s, piece)) {
      const used = needed.some((k) => { const [from, to] = span(k); return k.ringKey === b.ringKey && from < b.startSeq + b.count && to > b.startSeq; });
      if (!used) s('batches').delete([b.ringKey, b.startSeq]);
    }
  }
  for (const e of dropped) s('edits').delete(e.id);
  await dropClip(s, id);
});

// Puts new clips in place of old ones, all or nothing, and keeps the old ones (with their words) for undo.
// olds: the clips as the page knows them; news: [{ clip, transcripts }]. Returns the new ids.
export const replaceClips = (kind, olds, news) => tx(['recordings', 'transcripts', 'edits'], 'readwrite', async (s) => {
  const was = [];
  for (const o of olds) {
    const rec = await ask(s('recordings').get(o.id));
    if (!rec || JSON.stringify(shaped(rec).pieces) !== JSON.stringify(o.pieces)) throw new Error('the audio changed meanwhile; open it again');
    was.push({ rec, transcripts: await ask(s('transcripts').index('recId').getAll(o.id)) });
  }
  const title = was.find((w) => w.rec.title)?.rec.title; // both halves of a split keep it; a combined clip takes the first
  const made = news.map(() => crypto.randomUUID()), edit = crypto.randomUUID();
  await ask(s('edits').put({ id: edit, kind, made, was }));
  for (const o of olds) await dropClip(s, o.id);
  const syncedAt = Math.max(...was.map((w) => w.rec.syncedAt));
  const todo = was.every((w) => w.rec.todo === false) ? false : undefined;
  for (const [i, { clip, transcripts }] of news.entries()) {
    const stale = transcripts.length > 0 && was.some((w) => w.rec.stale);
    await ask(s('recordings').put({ ...clip, id: made[i], syncedAt, title, stale, todo, edit }));
    for (const t of transcripts) await ask(s('transcripts').put({ ...t, id: crypto.randomUUID(), recId: made[i] }));
  }
  return made;
});

// Undoes the edit that made this clip. Only while every clip the edit made is still as the edit left it.
const undoable = (e, recs) => !!e && e.made.every((id) => recs.some((r) => r.id === id && r.edit === e.id));
export const undoEdit = (id) => tx(['recordings', 'transcripts', 'edits'], 'readwrite', async (s) => {
  const recs = await ask(s('recordings').getAll());
  const editId = recs.find((r) => r.id === id)?.edit;
  const edit = editId && await ask(s('edits').get(editId));
  if (!undoable(edit, recs)) throw new Error('this edit can no longer be undone');
  for (const m of edit.made) await dropClip(s, m);
  for (const w of edit.was) {
    await ask(s('recordings').put(w.rec));
    for (const t of w.transcripts) await ask(s('transcripts').put(t));
  }
  s('edits').delete(edit.id);
  return edit.was.map((w) => w.rec.id);
});

export const saveTranscript = (t) => tx(['recordings', 'transcripts'], 'readwrite', async (s) => {
  const rec = await ask(s('recordings').get(t.recId));
  if (!rec) throw new Error('the recording was deleted meanwhile');
  await ask(s('transcripts').put(t));
  if (rec.stale && shaped(rec).frames === t.frames) await ask(s('recordings').put({ ...rec, stale: false }));
});
export const deleteTranscript = (id) => tx(['transcripts'], 'readwrite', (s) => ask(s('transcripts').delete(id)));
