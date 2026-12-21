// Copies what is waiting on the pendant to this device. One sync = one recording: where a thought starts or stops
// is not stored on the pendant yet, and the app does not guess it. Nothing is removed from the pendant here.
import { RING, parseRecord, opusPacketSamples48k } from '../omi-lab/protocol.js';

export const BATCH = 360; // records per saved batch (160 KB)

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

export async function syncNow({ pendant, store, onProgress, shouldStop = () => false, now = Date.now, newId = () => crypto.randomUUID() }) {
  const info = await pendant.info();
  const mark = await store.getSynced(info.ringKey);
  if (mark !== null && mark > info.writeSeq) throw new Error('the pendant holds less audio than was already synced; nothing was changed');
  const p = plan(info, mark);
  if (!p.count) return { recording: null, lost: p.lost, stopped: false };
  const rec = { id: newId(), ringKey: info.ringKey, startSeq: p.from, endSeq: p.from, startTs: 0, endTs: 0, seconds: 0, bytes: 0, syncedAt: now() };
  let saved = null;
  const result = (stopped) => ({ recording: saved, lost: p.lost, stopped });
  for (let at = p.from; at < p.to;) {
    if (shouldStop()) return result(true);
    const n = Math.min(BATCH, p.to - at);
    const data = await pendant.read(at, n, (got) => onProgress?.(at - p.from + got, p.count));
    for (const r of recordsOf(data)) {
      if (r.timestamp) { rec.startTs ||= r.timestamp; rec.endTs = r.timestamp; }
      for (const f of r.frames) rec.seconds += opusPacketSamples48k(f) / 48000;
    }
    at += n;
    rec.endSeq = at; rec.bytes += data.length;
    await store.saveBatch({ ...rec }, at - n, data);
    saved = { ...rec };
  }
  return result(false);
}
