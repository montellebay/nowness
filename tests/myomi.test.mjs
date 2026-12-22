// Sync and clip rules of MyOmi, against a small stand-in for the pendant's storage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { plan, syncNow, BATCH, marksClips, pieceEntries, recordsOf } from '../myomi/sync.js';
import { CLIP_MARKER, encodeAdvanceId, parseInfo, parseRecord } from '../omi-lab/protocol.js';

// A record from a list of entries: a number n = one 20 ms audio frame tagged n, 'M' = a clip start marker.
const record = (seq, entries = [seq & 255]) => {
  const r = new Uint8Array(444);
  new DataView(r.buffer).setUint32(0, 1766000000 + seq, false);
  let o = 4;
  for (const e of entries) {
    const bytes = e === 'M' ? CLIP_MARKER : Uint8Array.of(0xb8, e, 1);
    r[o] = bytes.length; r.set(bytes, o + 1); o += 1 + bytes.length;
  }
  return r;
};
const fakePendant = (o) => ({
  ringKey: 'a'.repeat(16), readSeq: 0, writeSeq: 0, failAt: null, shape: {}, ...o,
  async info() { return { ringKey: this.ringKey, readSeq: this.readSeq, writeSeq: this.writeSeq }; },
  async read(start, n) {
    if (this.failAt !== null && start + n > this.failAt) throw new Error('the pendant disconnected');
    const out = new Uint8Array(n * 444);
    for (let i = 0; i < n; i++) out.set(record(start + i, this.shape[start + i]), i * 444);
    return out;
  },
});
const fakeStore = () => ({
  marks: new Map(), recs: new Map(), batches: [],
  async getSynced(k) { return this.marks.get(k) ?? null; },
  async clipEndingAt(k, seq) { return [...this.recs.values()].find((r) => { const l = r.pieces.at(-1); return l.ringKey === k && l.to.seq === seq && l.to.frame === 0; }) ?? null; },
  async saveBatch({ ringKey, startSeq, data, recs, upTo, fresh }) {
    this.batches.push([startSeq, data.length / 444]);
    for (const r of recs) this.recs.set(r.id, r);
    this.marks.set(ringKey, { ringKey, upTo, fresh });
  },
});
let ids = 0;
const run = (pendant, store, more = {}) => syncNow({ pendant, store, newId: () => `c${++ids}`, ...more });
const tags = (pendant, rec) => rec.pieces.flatMap((p) => {
  const [from, to] = [p.from.seq, p.to.frame > 0 ? p.to.seq + 1 : p.to.seq];
  const recs = []; for (let s = from; s < to; s++) recs.push(parseRecord(record(s, pendant.shape[s])));
  return pieceEntries(p, recs, from).map((e) => e.data[1]);
});

test('plan: first sync, later sync, overwritten audio', () => {
  assert.deepEqual(plan({ readSeq: 10, writeSeq: 30 }, null), { from: 10, to: 30, count: 20, lost: 0, saved: 0 });
  assert.deepEqual(plan({ readSeq: 10, writeSeq: 30 }, 25), { from: 25, to: 30, count: 5, lost: 0, saved: 15 });
  assert.deepEqual(plan({ readSeq: 10, writeSeq: 30 }, 30), { from: 30, to: 30, count: 0, lost: 0, saved: 20 });
  assert.deepEqual(plan({ readSeq: 40, writeSeq: 60 }, 30), { from: 40, to: 60, count: 20, lost: 10, saved: 0 });
});

test('which firmware marks clip starts', () => {
  assert.deepEqual(['3.0.26', '3.0.26+nw1', '3.0.26+nw2', '3.0.27+nw10', ''].map(marksClips), [false, false, true, true, false]);
});

test('without markers: each sync is one clip, and only new audio is taken', async () => {
  const pendant = fakePendant({ writeSeq: BATCH * 2 + 5 }), store = fakeStore();
  const a = await run(pendant, store);
  assert.deepEqual(store.batches, [[0, BATCH], [BATCH, BATCH], [BATCH * 2, 5]]);
  assert.equal(a.recordings.length, 1);
  assert.deepEqual(a.recordings[0].pieces, [{ ringKey: pendant.ringKey, from: { seq: 0, frame: 0 }, to: { seq: BATCH * 2 + 5, frame: 0 } }]);
  assert.equal(a.recordings[0].startTs, 1766000000);
  assert.equal(a.recordings[0].frames, BATCH * 2 + 5);
  assert.ok(Math.abs(a.recordings[0].seconds - (BATCH * 2 + 5) * 0.02) < 1e-6);
  assert.deepEqual((await run(pendant, store)).recordings, []);
  pendant.writeSeq += 7;
  const b = await run(pendant, store);
  assert.equal(b.recordings[0].pieces[0].from.seq, BATCH * 2 + 5);
  assert.equal(store.recs.size, 2);
});

test('markers start clips exactly at their frame, also mid-record and across saved batches', async () => {
  const shape = { 0: ['M', 1, 2], 1: [3, 'M', 4, 5], 2: [6], [BATCH]: [7, 'M', 8], [BATCH + 1]: [9] };
  const pendant = fakePendant({ writeSeq: BATCH + 2, shape }), store = fakeStore();
  const r = await run(pendant, store, { firmware: '3.0.26+nw2' });
  const clips = [...store.recs.values()];
  assert.equal(clips.length, 3);
  assert.deepEqual(tags(pendant, clips[0]), [1, 2, 3]);
  assert.deepEqual(tags(pendant, clips[1]).slice(0, 3), [4, 5, 6]);
  assert.equal(tags(pendant, clips[1]).at(-1), 7);
  assert.equal(clips[1].frames, 3 + (BATCH - 3) + 1);
  assert.deepEqual(tags(pendant, clips[2]), [8, 9]);
  assert.equal(r.recordings.length, 3);
});

test('audio that follows on without a marker joins the clip of the last sync; a marker at the very end is remembered', async () => {
  const shape = { 0: ['M', 1], 1: [2], 2: [3], 3: [4, 'M'], 4: [5] };
  const pendant = fakePendant({ writeSeq: 2, shape }), store = fakeStore();
  const fw = { firmware: '3.0.26+nw2' };
  const [first] = (await run(pendant, store, fw)).recordings;
  pendant.writeSeq = 3;
  const [joined] = (await run(pendant, store, fw)).recordings;
  assert.equal(joined.id, first.id); assert.equal(joined.stale, true);
  assert.deepEqual(tags(pendant, joined), [1, 2, 3]);
  pendant.writeSeq = 4;                     // ends with a marker and nothing after it
  await run(pendant, store, fw);
  assert.deepEqual(tags(pendant, store.recs.get(first.id)), [1, 2, 3, 4]);
  assert.equal(store.marks.get(pendant.ringKey).fresh, true);
  pendant.writeSeq = 5;
  const [next] = (await run(pendant, store, fw)).recordings;
  assert.notEqual(next.id, first.id);
  assert.deepEqual(tags(pendant, next), [5]);
  // The same follow-on audio on firmware without markers is its own clip.
  const old = fakePendant({ writeSeq: 2 }), store2 = fakeStore();
  await run(old, store2); old.writeSeq = 3; await run(old, store2);
  assert.equal(store2.recs.size, 2);
});

test('a dropped connection keeps the saved part and resumes right after it', async () => {
  const pendant = fakePendant({ writeSeq: BATCH * 2, failAt: BATCH + 1 }), store = fakeStore();
  await assert.rejects(run(pendant, store), /disconnected/);
  assert.equal([...store.recs.values()][0].pieces[0].to.seq, BATCH);
  pendant.failAt = null;
  assert.equal((await run(pendant, store)).recordings[0].pieces[0].from.seq, BATCH);
});

test('a save that fails its check does not move the mark', async () => {
  const pendant = fakePendant({ writeSeq: 5 }), store = fakeStore();
  store.saveBatch = async () => { throw new Error('did not read back'); };
  await assert.rejects(run(pendant, store), /read back/);
  assert.equal(await store.getSynced(pendant.ringKey), null);
});

test('stop keeps whole saved parts; a cleared pendant starts fresh; impossible positions are refused', async () => {
  const pendant = fakePendant({ writeSeq: BATCH * 3 }), store = fakeStore();
  let n = 0;
  const r = await run(pendant, store, { shouldStop: () => n++ === 1 });
  assert.equal(r.stopped, true); assert.equal(r.recordings[0].pieces[0].to.seq, BATCH);
  pendant.writeSeq = 3;
  await assert.rejects(run(pendant, store), /less audio/);
  pendant.ringKey = 'b'.repeat(16);
  assert.equal((await run(pendant, store)).recordings[0].pieces[0].from.seq, 0);
});

test('the marker is not audio: it never reaches the frames', () => {
  const r = parseRecord(record(0, [1, 'M', 2, 'M']));
  assert.deepEqual(r.frames.map((f) => f[1]), [1, 2]);
  assert.deepEqual(r.markers, [1, 2]);
  assert.equal(recordsOf(record(0))[0].markers.length, 0);
});

test('the storage name survives the round trip exactly (64 bits)', () => {
  const v = new Uint8Array(41); v[0] = 2;
  const id = [0xfe, 0xdc, 0xba, 0x98, 0x76, 0x54, 0x32, 0x11]; v.set(id, 33);
  const key = parseInfo(v).ringKey;
  assert.equal(key, 'fedcba9876543211');
  const cmd = encodeAdvanceId(key, 258);
  assert.equal(cmd.length, 17); assert.equal(cmd[0], 0x15);
  assert.deepEqual([...cmd.slice(1, 9)], id); assert.deepEqual([...cmd.slice(9)], [0, 0, 0, 0, 0, 0, 1, 2]);
});

test('the version in the page matches version.json; the waveform takes the loudest sample of each stretch', async () => {
  const inPage = /const VERSION = '([^']+)'/.exec(readFileSync(new URL('../myomi/app.js', import.meta.url), 'utf8'))[1];
  assert.equal(JSON.parse(readFileSync(new URL('../myomi/version.json', import.meta.url), 'utf8')).version, inPage);
  const { peaksOf } = await import('../myomi/transcribe.js');
  assert.deepEqual([...peaksOf(Float32Array.from([0, 0.5, -1, 0.25, 0, 0, 0.1, -0.2]), 4)], [128, 255, 0, 51]);
});

// ---------- editing ----------
const { split, remove, combine, frameAt } = await import('../myomi/edit.js');
const K = 'a'.repeat(16);
// Ten frames (0.2 s) over three records: 0-3, 4-6, 7-9.
const shape10 = { 0: [0, 1, 2, 3], 1: [4, 5, 6], 2: [7, 8, 9] };
const entriesOf = (rec, shape) => rec.pieces.flatMap((p, piece) => {
  const from = p.from.seq, to = p.to.frame > 0 ? p.to.seq + 1 : p.to.seq, recs = [];
  for (let s = from; s < to; s++) recs.push(parseRecord(record(s, shape[s])));
  return pieceEntries(p, recs, from).map((e) => ({ ...e, piece }));
});
const words = (...c) => ({ model: 'm', language: 'english', madeAt: 1, took: 1, text: c.map((x) => x[0]).join('').trim(), chunks: c.map(([text, a, b]) => ({ text, timestamp: [a, b] })) });
const whole = (o = {}) => ({ pieces: [{ ringKey: K, from: { seq: 0, frame: 0 }, to: { seq: 3, frame: 0 } }], transcripts: [words([' one', 0, 0.06], [' two', 0.06, 0.12], [' three', 0.12, null])], ...o });
const hears = (clip, shape = shape10) => entriesOf(clip, shape).map((e) => e.data[1]);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('split: exact to the frame, keeps outer edges, a phrase goes where it begins', () => {
  const rec = whole(), entries = entriesOf(rec, shape10);
  assert.equal(frameAt(entries, 0.1), 5);
  assert.equal(frameAt(entries, 0.101), 6);
  const [a, b] = split(entries, rec, 0.1);
  assert.deepEqual(hears(a.clip), [0, 1, 2, 3, 4]); assert.deepEqual(hears(b.clip), [5, 6, 7, 8, 9]);
  assert.deepEqual(b.clip.pieces[0].to, { seq: 3, frame: 0 });      // so the next sync can still carry it on
  assert.equal(a.transcripts[0].text, 'one two'); assert.equal(b.transcripts[0].text, 'three');
  near(a.transcripts[0].chunks[1].timestamp[1], 0.1); near(b.transcripts[0].chunks[0].timestamp[0], 0.02);
  assert.equal(a.clip.frames + b.clip.frames, 10); near(a.clip.seconds, 0.1);
  assert.throws(() => split(entries, rec, 0), /inside/); assert.throws(() => split(entries, rec, 0.2), /inside/);
});

test('remove: middle, start and end; a phrase goes only when all of it goes, later ones move up', () => {
  const rec = whole(), entries = entriesOf(rec, shape10);
  const mid = remove(entries, rec, [[0.04, 0.1]]);
  assert.deepEqual(hears(mid.clip), [0, 1, 5, 6, 7, 8, 9]); assert.equal(mid.clip.pieces.length, 2);
  assert.equal(mid.transcripts[0].text, 'one two three'); near(mid.transcripts[0].chunks[1].timestamp[0], 0.04); near(mid.transcripts[0].chunks[2].timestamp[0], 0.06);
  assert.equal(remove(entries, rec, [[0.04, 0.12]]).transcripts[0].text, 'one three'); // all of "two"
  assert.equal(remove(entries, rec, [[0.11, 0.13]]).transcripts[0].text, 'one two three'); // the cut ends just after "three" begins
  assert.equal(remove(entries, rec, [[0.1, 9]]).transcripts[0].text, 'one two');        // "three" lasts to the end
  assert.deepEqual(hears(remove(entries, rec, [[0, 0.04]]).clip), [2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(hears(remove(entries, rec, [[0.16, 9]]).clip), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.throws(() => remove(entries, rec, [[0, 9]]), /whole clip/); assert.throws(() => remove(entries, rec, [[0.05, 0.05]]), /select/);
  // Editing an edited clip still lands exactly.
  const again = { ...mid.clip, transcripts: [] };
  assert.deepEqual(hears(remove(entriesOf(again, shape10), again, [[0.02, 0.06]]).clip), [0, 6, 7, 8, 9]);
});

test('combine: a split put back together hears the same; words join only from one model and language', () => {
  const rec = whole(), entries = entriesOf(rec, shape10);
  const parts = split(entries, rec, 0.1).map(({ clip, transcripts }) => ({ rec: { ...clip, transcripts }, entries: entriesOf(clip, shape10) }));
  const back = combine(parts);
  assert.deepEqual(hears(back.clip), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(back.transcripts[0].text, 'one two\n\nthree'); near(back.transcripts[0].chunks[2].timestamp[0], 0.12);
  parts[1].rec.transcripts[0].language = 'chinese';
  assert.deepEqual(combine(parts).transcripts, []);
});

test('words without times are not divided by guesswork', () => {
  const rec = whole({ transcripts: [{ ...words(), text: 'no times' }] });
  assert.deepEqual(split(entriesOf(rec, shape10), rec, 0.1).map((x) => x.transcripts), [[], []]);
});

test('undo: an edit stays usable through later edits, and goes once any clip it made is deleted', async () => {
  const { usableEdits } = await import('../myomi/store.js');
  const rec = (id, edit) => ({ id, edit });
  const edits = [
    { id: 'e1', made: ['a', 'b'], was: [{ rec: rec('orig') }] },          // split
    { id: 'e2', made: ['a2'], was: [{ rec: rec('a', 'e1') }] },           // then the first half trimmed
  ];
  const ids = (recs) => [...usableEdits(recs, edits).keys()];
  assert.deepEqual(ids([rec('a2', 'e2'), rec('b', 'e1')]), ['e1', 'e2']);
  assert.deepEqual(ids([rec('a2', 'e2')]), ['e2']);                       // b deleted
  assert.deepEqual(ids([rec('b', 'e1')]), []);                            // a2 deleted
  assert.deepEqual(ids([rec('a2', null), rec('b', 'e1')]), []);           // a sync added audio to a2
});

test('Traditional Chinese: characters by context, vocabulary and saved words untouched, only for Chinese', async () => {
  const { loadTraditional, shownText } = await import('../myomi/script.js');
  const t = { id: '1', language: 'chinese', text: '这个软件后面有头发，里面干净。皇后 hello 這個' };
  assert.equal(shownText(t, true), t.text); // before the dictionary is there
  await loadTraditional();
  assert.equal(shownText(t, true), '這個軟件後面有頭髮，裡面乾淨。皇后 hello 這個');
  assert.equal(shownText(t, false), t.text);
  assert.equal(shownText({ ...t, id: '2', language: 'english' }, true), t.text);
  t.text = '头发'; assert.equal(shownText(t, true), '頭髮');
});

test('words for Nowness: one phrase each with its time, or all at once when they carry no times', async () => {
  const { phrasesOf } = await import('../myomi/nowness.js');
  const t = { language: 'chinese', text: 'a b', chunks: [{ text: ' a', timestamp: [0, 1] }, { text: '\n\nb', timestamp: [1.25, null] }, { text: ' ', timestamp: [2, 3] }] };
  assert.deepEqual(phrasesOf(t, (x) => x.toUpperCase(), true), [{ t: 0, text: 'A', lang: 'zh-TW' }, { t: 1250, text: 'B', lang: 'zh-TW' }]);
  assert.deepEqual(phrasesOf({ language: 'english', text: 'hi', chunks: [] }, (x) => x, true), [{ t: 0, text: 'hi', lang: 'en-US' }]);
});

test('remove: several parts at once, words after each move up', () => {
  const rec = whole(), entries = entriesOf(rec, shape10);
  const out = remove(entries, rec, [[0.02, 0.04], [0.08, 0.14]]);
  assert.deepEqual(hears(out.clip), [0, 2, 3, 7, 8, 9]);
  assert.equal(out.transcripts[0].text, 'one two three'); near(out.transcripts[0].chunks[1].timestamp[0], 0.04); near(out.transcripts[0].chunks[2].timestamp[0], 0.06);
});

test('long silences: 5 s or more without speech, 1 s kept beside speech, noise score alone does not count', async () => {
  const { longSilences, between, WINDOW } = await import('../myomi/silence.js');
  const talk = (total, ...speech) => Array.from({ length: Math.ceil(total / WINDOW) }, (_, i) => (speech.some(([a, b]) => i * WINDOW >= a && i * WINDOW < b) ? 0.9 : 0.29));
  const close = (got, want) => { assert.equal(got.length, want.length); got.flat().forEach((x, i) => assert.ok(Math.abs(x - want.flat()[i]) < 0.04, `${got} vs ${want}`)); };
  close(longSilences(talk(30, [0, 8], [18, 30]), 30), [[9, 17]]);
  close(longSilences(talk(30, [0, 8], [12.9, 30]), 30), []);          // 4.9 s: not long
  close(longSilences(talk(30, [6, 10], [12, 20]), 30), [[0, 5], [21, 30]]); // start and end
  close(longSilences(talk(30), 30), [[0, 30]]);
  assert.deepEqual(between([[9, 17]], 30), [[0, 9], [17, 30]]);
  assert.deepEqual(between([[0, 30]], 30), []);
  assert.deepEqual(between([], 30), [[0, 30]]);
});
