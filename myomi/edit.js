// Split, remove a part, combine. Pure rules, no storage and no page: they only choose which stretches of the synced
// audio a clip points at (pieces, see sync.js). The audio itself is never decoded, changed or copied.
//
// `entries` is a clip's audio frame by frame, in order: { data, seq, frame, timestamp, piece } (store.clipEntries).
// Words move with the audio by one fixed rule: a phrase belongs where it begins.
import { opusPacketSamples48k } from '../omi-lab/protocol.js';

// Oldest first. Clips cut from the same second are told apart by their place on the pendant.
const startOf = (r) => (r.startTs ? r.startTs * 1000 : r.syncedAt);
export const byTime = (a, b) => startOf(a) - startOf(b) || a.pieces[0].from.seq - b.pieces[0].from.seq || a.pieces[0].from.frame - b.pieces[0].from.frame;

const secondsOf = (e) => opusPacketSamples48k(e.data) / 48000;

// The first frame that starts at or after `seconds` (cuts land between frames, 20 ms apart).
export function frameAt(entries, seconds) {
  let t = 0;
  for (let i = 0; i < entries.length; i++) { if (t >= seconds - 1e-6) return i; t += secondsOf(entries[i]); }
  return entries.length;
}
export const lengthOf = (entries) => entries.reduce((a, e) => a + secondsOf(e), 0);

// A clip made of the kept entries. `ranges` = [[from, to), ...] in frame numbers, in order; `pieces` = the clip's own.
export function clipFrom(entries, pieces, ranges) {
  const out = { pieces: [], startTs: 0, endTs: 0, seconds: 0, bytes: 0, frames: 0, records: 0 };
  let lastRecord = null;
  for (const [from, to] of ranges) {
    for (let i = from; i < to; i++) {
      const e = entries[i], p = pieces[e.piece];
      if (i === from || entries[i - 1].piece !== e.piece) { // a new stretch begins; keep the piece's own edge where it is whole
        const whole = i === 0 || entries[i - 1].piece !== e.piece;
        out.pieces.push({ ringKey: p.ringKey, from: whole ? { ...p.from } : { seq: e.seq, frame: e.frame }, to: null });
      }
      if (i === to - 1 || entries[i + 1].piece !== e.piece) {
        const whole = i === entries.length - 1 || entries[i + 1].piece !== e.piece;
        out.pieces.at(-1).to = whole ? { ...p.to } : { seq: e.seq, frame: e.frame + 1 };
      }
      if (e.timestamp) { out.startTs ||= e.timestamp; out.endTs = e.timestamp; }
      out.seconds += secondsOf(e); out.bytes += e.data.length; out.frames++;
      const record = `${p.ringKey}/${e.seq}`;
      if (record !== lastRecord) { out.records++; lastRecord = record; }
    }
  }
  return out;
}

const timed = (t) => t.chunks?.length > 0 && t.chunks.every((c) => Number.isFinite(c.timestamp?.[0]));
const wordsOf = (t, chunks, frames) => ({ model: t.model, language: t.language, madeAt: t.madeAt, took: t.took, frames, chunks, text: chunks.map((c) => c.text).join('').trim() });

// Words for the stretch [from, to) seconds, with times counted from its start. Null when the words carry no times.
export function wordsBetween(t, from, to, frames) {
  if (!timed(t)) return null;
  return wordsOf(t, t.chunks.filter((c) => c.timestamp[0] >= from && c.timestamp[0] < to).map((c) => ({
    text: c.text, timestamp: [c.timestamp[0] - from, Number.isFinite(c.timestamp[1]) ? Math.min(c.timestamp[1], to) - from : null],
  })), frames);
}
// Words after cutting [from, to) seconds out: phrases that begin inside go, later ones move up.
export function wordsWithout(t, from, to, frames) {
  if (!timed(t)) return null;
  const move = (x) => (x < from ? x : x < to ? from : x - (to - from));
  return wordsOf(t, t.chunks.filter((c) => c.timestamp[0] < from || c.timestamp[0] >= to).map((c) => ({
    text: c.text, timestamp: [move(c.timestamp[0]), Number.isFinite(c.timestamp[1]) ? move(c.timestamp[1]) : null],
  })), frames);
}

export function split(entries, rec, seconds) {
  const at = frameAt(entries, seconds);
  if (at <= 0 || at >= entries.length) throw new Error('move to a spot inside the audio first');
  const cut = lengthOf(entries.slice(0, at));
  return [[0, at, 0, cut], [at, entries.length, cut, Infinity]].map(([a, b, from, to]) => {
    const clip = clipFrom(entries, rec.pieces, [[a, b]]);
    return { clip, transcripts: rec.transcripts.map((t) => wordsBetween(t, from, to, clip.frames)).filter(Boolean) };
  });
}

export function remove(entries, rec, fromSeconds, toSeconds) {
  const a = frameAt(entries, fromSeconds), b = frameAt(entries, toSeconds);
  if (b <= a) throw new Error('select a part first');
  if (a === 0 && b === entries.length) throw new Error('that is the whole clip; use Delete audio instead');
  const from = lengthOf(entries.slice(0, a)), to = lengthOf(entries.slice(0, b));
  const clip = clipFrom(entries, rec.pieces, [[0, a], [b, entries.length]].filter(([x, y]) => y > x));
  return { clip, transcripts: rec.transcripts.map((t) => wordsWithout(t, from, to, clip.frames)).filter(Boolean) };
}

// Parts are joined in the order given. Words are joined only when every part's newest words come from the same model
// and language; otherwise the new clip has none and is transcribed afresh.
export function combine(parts) {
  const clip = { pieces: [], startTs: 0, endTs: 0, seconds: 0, bytes: 0, frames: 0, records: 0 };
  const newest = parts.map((p) => p.rec.transcripts[0]);
  const same = newest.every((t) => t && timed(t) && t.model === newest[0].model && t.language === newest[0].language);
  const chunks = [];
  parts.forEach(({ entries, rec }, i) => {
    const c = clipFrom(entries, rec.pieces, [[0, entries.length]]);
    if (same) newest[i].chunks.forEach((x, j) => chunks.push({
      text: i && !j ? `\n\n${x.text.trimStart()}` : x.text,
      timestamp: x.timestamp.map((v) => (Number.isFinite(v) ? v + clip.seconds : null)),
    }));
    clip.pieces.push(...c.pieces);
    clip.startTs ||= c.startTs; clip.endTs = c.endTs || clip.endTs;
    for (const k of ['seconds', 'bytes', 'frames', 'records']) clip[k] += c[k];
  });
  const t = newest[0];
  return { clip, transcripts: same ? [wordsOf({ ...t, took: newest.reduce((a, x) => a + x.took, 0) }, chunks, clip.frames)] : [] };
}
