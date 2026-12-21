// Sync rules of MyOmi, against a small stand-in for the pendant's storage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { plan, syncNow, BATCH } from '../myomi/sync.js';
import { encodeAdvanceId, parseInfo } from '../omi-lab/protocol.js';

const record = (seq) => {
  const r = new Uint8Array(444);
  new DataView(r.buffer).setUint32(0, 1766000000 + seq, false);
  r[4] = 3; r.set([0xb8, seq & 255, 1], 5); // one 20 ms Opus frame
  return r;
};
const fakePendant = (o) => ({
  ringKey: 'a'.repeat(16), readSeq: 0, writeSeq: 0, failAt: null, ...o,
  async info() { return { ringKey: this.ringKey, readSeq: this.readSeq, writeSeq: this.writeSeq }; },
  async read(start, n) {
    if (this.failAt !== null && start + n > this.failAt) throw new Error('the pendant disconnected');
    const out = new Uint8Array(n * 444);
    for (let i = 0; i < n; i++) out.set(record(start + i), i * 444);
    return out;
  },
});
const fakeStore = () => ({
  marks: new Map(), recs: new Map(), batches: [],
  async getSynced(k) { return this.marks.get(k) ?? null; },
  async saveBatch(rec, start, data) { this.batches.push([start, data.length / 444]); this.recs.set(rec.id, rec); this.marks.set(rec.ringKey, start + data.length / 444); },
});

test('plan: first sync, later sync, overwritten audio', () => {
  assert.deepEqual(plan({ readSeq: 10, writeSeq: 30 }, null), { from: 10, to: 30, count: 20, lost: 0, saved: 0 });
  assert.deepEqual(plan({ readSeq: 10, writeSeq: 30 }, 25), { from: 25, to: 30, count: 5, lost: 0, saved: 15 });
  assert.deepEqual(plan({ readSeq: 10, writeSeq: 30 }, 30), { from: 30, to: 30, count: 0, lost: 0, saved: 20 });
  assert.deepEqual(plan({ readSeq: 40, writeSeq: 60 }, 30), { from: 40, to: 60, count: 20, lost: 10, saved: 0 });
});

test('a sync copies everything once; the next one takes only what is new', async () => {
  const pendant = fakePendant({ writeSeq: BATCH * 2 + 5 }), store = fakeStore();
  const a = await syncNow({ pendant, store });
  assert.deepEqual(store.batches, [[0, BATCH], [BATCH, BATCH], [BATCH * 2, 5]]);
  assert.equal(a.recording.endSeq, BATCH * 2 + 5);
  assert.equal(a.recording.startTs, 1766000000);
  assert.ok(Math.abs(a.recording.seconds - (BATCH * 2 + 5) * 0.02) < 1e-6);
  assert.equal((await syncNow({ pendant, store })).recording, null);
  pendant.writeSeq += 7;
  const b = await syncNow({ pendant, store });
  assert.equal(b.recording.startSeq, a.recording.endSeq);
  assert.equal(store.recs.size, 2);
});

test('a dropped connection keeps the saved part and resumes right after it', async () => {
  const pendant = fakePendant({ writeSeq: BATCH * 2, failAt: BATCH + 1 }), store = fakeStore();
  await assert.rejects(syncNow({ pendant, store }), /disconnected/);
  assert.equal([...store.recs.values()][0].endSeq, BATCH);
  pendant.failAt = null;
  assert.equal((await syncNow({ pendant, store })).recording.startSeq, BATCH);
});

test('a save that fails its check does not move the mark', async () => {
  const pendant = fakePendant({ writeSeq: 5 }), store = fakeStore();
  store.saveBatch = async () => { throw new Error('did not read back'); };
  await assert.rejects(syncNow({ pendant, store }), /read back/);
  assert.equal(await store.getSynced(pendant.ringKey), null);
});

test('stop keeps whole saved parts; a cleared pendant starts fresh; impossible positions are refused', async () => {
  const pendant = fakePendant({ writeSeq: BATCH * 3 }), store = fakeStore();
  let n = 0;
  const r = await syncNow({ pendant, store, shouldStop: () => n++ === 1 });
  assert.equal(r.stopped, true); assert.equal(r.recording.endSeq, BATCH);
  pendant.writeSeq = 3;
  await assert.rejects(syncNow({ pendant, store }), /less audio/);
  pendant.ringKey = 'b'.repeat(16);
  assert.equal((await syncNow({ pendant, store })).recording.startSeq, 0);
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
  const { readFileSync } = await import('node:fs');
  const inPage = /const VERSION = '([^']+)'/.exec(readFileSync(new URL('../myomi/app.js', import.meta.url), 'utf8'))[1];
  assert.equal(JSON.parse(readFileSync(new URL('../myomi/version.json', import.meta.url), 'utf8')).version, inPage);
  const { peaksOf } = await import('../myomi/transcribe.js');
  assert.deepEqual([...peaksOf(Float32Array.from([0, 0.5, -1, 0.25, 0, 0, 0.1, -0.2]), 4)], [128, 255, 0, 51]);
});
