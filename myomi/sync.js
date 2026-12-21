// Copies what is waiting on the pendant to this device and files it into clips. Nothing is removed from the pendant.
//
// A clip is a list of pieces; a piece is a stretch of the synced audio, from one frame up to (not including) another:
//   { ringKey, from: { seq, frame }, to: { seq, frame } }      seq = pendant record number, frame = audio frame in it
//
// Where clips start is never guessed. A new clip starts only at a clip start marker written by the pendant
// (firmware 3.0.26+nw2 and later: power-on, and each stopped -> recording). With such firmware, audio that follows
// straight on from the last sync, with no marker between, belongs to the clip that sync ended with. With older
// firmware there are no markers, so each sync is one clip.
import { RING, parseRecord, opusPacketSamples48k } from '../omi-lab/protocol.js';

export const BATCH = 360; // records per saved batch (160 KB)

// Nowness firmware builds are tagged +nw<N>; clip start markers exist from nw2.
export const marksClips = (firmware) => { const m = /\+nw(\d+)$/.exec(firmware || ''); return !!m && Number(m[1]) >= 2; };

// What is still to copy. `mark` = everything before it is already saved from this same storage (null = never synced).
export function plan(info, mark) {
  const from = mark === null ? info.readSeq : Math.max(info.readSeq, mark);
  return {
    from, to: info.writeSeq, count: Math.max(0, info.writeSeq - from),
    lost: mark === null ? 0 : Math.max(0, info.readSeq - mark),          // freed or overwritten before this device saved it
    saved: mark === null ? 0 : Math.max(0, Math.min(mark, info.writeSeq) - info.readSeq), // still on the pendant, already here
  };
}

export function recordsOf(data) {
  const out = [];
  for (let o = 0; o < data.length; o += RING.recordSize) out.push(parseRecord(data.subarray(o, o + RING.recordSize)));
  return out;
}

// The audio frames of one piece with where each came from, given the parsed records that cover it (`first` = seq of records[0]).
export function pieceEntries(piece, records, first) {
  const out = [];
  const last = piece.to.frame > 0 ? piece.to.seq : piece.to.seq - 1;
  for (let seq = piece.from.seq; seq <= last; seq++) {
    const r = records[seq - first];
    if (!r) throw new Error('part of this recording is missing on this device');
    const end = seq === piece.to.seq ? piece.to.frame : r.frames.length;
    for (let f = seq === piece.from.seq ? piece.from.frame : 0; f < end; f++) out.push({ data: r.frames[f], seq, frame: f, timestamp: r.timestamp });
  }
  return out;
}

export async function syncNow({ pendant, store, firmware = '', onProgress, shouldStop = () => false, now = Date.now, newId = () => crypto.randomUUID() }) {
  const info = await pendant.info();
  const ringKey = info.ringKey;
  const mark = await store.getSynced(ringKey);
  if (mark && mark.upTo > info.writeSeq) throw new Error('the pendant holds less audio than was already synced; nothing was changed');
  const p = plan(info, mark ? mark.upTo : null);
  const saved = new Map(); // clips written in this sync, by id
  const result = (stopped) => ({ recordings: [...saved.values()], lost: p.lost, stopped });
  if (!p.count) return result(false);

  const fresh = (seq, frame) => ({ id: newId(), pieces: [{ ringKey, from: { seq, frame }, to: { seq, frame } }],
    startTs: 0, endTs: 0, seconds: 0, bytes: 0, frames: 0, records: 0, syncedAt: now() });
  // Carry on the clip the last sync ended with, when the pendant marks clip starts and nothing says a new one began.
  let cur = null;
  if (marksClips(firmware) && mark && !mark.fresh && p.from === mark.upTo) {
    const prev = await store.clipEndingAt(ringKey, p.from);
    if (prev) cur = { ...prev, pieces: prev.pieces.map((x) => ({ ...x })), stale: true, edit: null, syncedAt: now() }; // an earlier edit can no longer be undone: that would lose the new audio
  }
  cur ||= fresh(p.from, 0);
  let pendingStart = false; // a marker was the last thing seen: the next audio opens a new clip

  for (let at = p.from; at < p.to;) {
    if (shouldStop()) return result(true);
    const n = Math.min(BATCH, p.to - at);
    const data = await pendant.read(at, n, (got) => onProgress?.(at - p.from + got, p.count));
    const touched = new Map();
    const end = (seq, frame) => { cur.pieces[cur.pieces.length - 1].to = { seq, frame }; if (cur.frames) touched.set(cur.id, cur); };
    recordsOf(data).forEach((r, i) => {
      const seq = at + i;
      let used = false;
      for (let f = 0; f <= r.frames.length; f++) {
        if (r.markers.includes(f)) { end(seq, f); cur = fresh(seq, f); pendingStart = true; }
        if (f === r.frames.length) break;
        pendingStart = false;
        if (r.timestamp) { cur.startTs ||= r.timestamp; cur.endTs = r.timestamp; }
        cur.seconds += opusPacketSamples48k(r.frames[f]) / 48000; cur.bytes += r.frames[f].length; cur.frames++;
        if (!used) { used = true; cur.records++; }
      }
    });
    at += n;
    end(at, 0);
    const recs = [...touched.values()].map((c) => ({ ...c, pieces: c.pieces.map((x) => ({ ...x })) }));
    await store.saveBatch({ ringKey, startSeq: at - n, data, recs, upTo: at, fresh: pendingStart });
    for (const c of recs) saved.set(c.id, c);
  }
  return result(false);
}
