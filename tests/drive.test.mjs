// Tests for Google Drive sync. Run: node --test tests/
// Two pretend phones and a pretend Drive, all in memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sync, freeUp, FOLDERS } from '../js/drive/sync.js';

const DAY = 86400e3;
const T0 = new Date(2026, 11, 1, 9, 30).getTime();

class FakeDrive {
  constructor() { this.files = new Map(); this.n = 0; this.calls = { create: 0, update: 0, read: 0, trash: 0 }; }
  async list() {
    const out = Object.fromEntries(FOLDERS.map(f => [f, new Map()]));
    for (const f of this.files.values()) if (!f.trashed) out[f.folder].set(f.name, { id: f.id, name: f.name, props: { ...f.props }, type: f.type, size: String(f.blob.size) });
    return out;
  }
  async create(folder, name, body, type, props) {
    this.calls.create++;
    const id = 'f' + ++this.n;
    this.files.set(id, { id, folder, name, blob: body instanceof Blob ? body : new Blob([body], { type }), type, props: { ...props } });
    return { id };
  }
  async update(id, { name, body, type, props }) {
    this.calls.update++;
    Object.assign(this.files.get(id), { name, blob: body instanceof Blob ? body : new Blob([body], { type }), props: { ...props } });
    return { id };
  }
  async read(id) { this.calls.read++; return this.files.get(id).blob; }
  async trash(id) { this.calls.trash++; this.files.get(id).trashed = true; }
  live(folder) { return [...this.files.values()].filter(f => f.folder === folder && !f.trashed); }
  reset() { for (const k in this.calls) this.calls[k] = 0; }
}

class Phone {
  constructor(device) { this.device = device; this.cardMap = new Map(); this.mediaMap = new Map(); this.deletedMap = new Map(); }
  add(id, at, { text = '', margin = '', sealed = true, audio, photo } = {}) {
    const card = { id, kind: 'moment', createdAt: at, updatedAt: at, touchedAt: at, margin, recordings: [], photos: [],
      transcript: { live: [], edited: null, tidy: null }, retranscribe: false, text };
    if (margin) { card.marginStamp = { [this.device]: 1 }; card.marginAt = at; }
    if (sealed) card.sealedAt = at + DAY;
    if (audio) { card.recordings.push({ id: id + 'a', mime: 'audio/webm;codecs=opus', startedAt: at, duration: 1000, marks: [] }); this.mediaMap.set(id + 'a', { blob: new Blob([audio], { type: 'audio/webm' }) }); }
    if (photo) { card.photos.push({ id: id + 'p', mime: 'image/jpeg', takenAt: at, rec: null, t: null }); this.mediaMap.set(id + 'p', { blob: new Blob([photo], { type: 'image/jpeg' }) }); }
    this.cardMap.set(id, card);
    return card;
  }
  note(id, margin, at) { const c = this.cardMap.get(id); c.margin = margin; c.marginStamp = { ...c.marginStamp, [this.device]: (c.marginStamp?.[this.device] || 0) + 1 }; c.marginAt = at; c.updatedAt = at; }
  remove(id, at = T0) { const c = this.cardMap.get(id); for (const m of [...c.recordings, ...c.photos]) this.mediaMap.delete(m.id); this.cardMap.delete(id); this.deletedMap.set(id, { id, at, device: this.device }); }
  // what sync asks of a phone
  async cards() { return [...this.cardMap.values()]; }
  async deleted() { return [...this.deletedMap.values()]; }
  async state() { return { cards: this.cardMap, deleted: this.deletedMap, has: new Set(this.mediaMap.keys()) }; }
  async media(kind, id) { return this.mediaMap.get(id) || null; }
  async remember(kind, id, marks) { Object.assign(this.mediaMap.get(id), marks); }
  async removeAsRecorded(rec) { this.remove(rec.id, rec.at); this.deletedMap.set(rec.id, rec); }
  get store() { return {
    putCard: async c => { this.cardMap.set(c.id, structuredClone(c)); }, deleteCard: async id => { this.cardMap.delete(id); }, hasCard: async id => this.cardMap.has(id),
    putMedia: async (kind, id, blob, sha256) => { this.mediaMap.set(id, { blob, sha256 }); }, deleteMedia: async (kind, id) => { this.mediaMap.delete(id); },
    forget: async id => { this.deletedMap.delete(id); }, unforget: async d => { this.deletedMap.set(d.id, d); },
    bumpMargin: c => { c.marginStamp = { ...c.marginStamp, [this.device]: (c.marginStamp?.[this.device] || 0) + 1 }; },
    saveUndo: async () => { throw new Error('sync must not touch the restore undo'); } }; }
}

test('cards, recordings and photos reach a second phone', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'first', audio: 'sound one', photo: 'picture one' });
  a.add('c2', T0 + DAY, { text: 'second', margin: '#walk' });
  const up = await sync(drive, a);
  assert.equal(up.up, 2);
  assert.equal(up.mediaUp, 2);
  assert.equal(drive.live('cards').length, 2);
  assert.equal(drive.live('annotations').length, 1);
  assert.equal(drive.live('media').length, 2);
  assert.equal(drive.live('readable').length, 2);
  assert.match(await drive.live('readable').find(f => f.props.card === 'c1').blob.text(), /first/);

  const down = await sync(drive, b);
  assert.equal(down.down, 2);
  assert.equal(down.mediaDown, 2);
  assert.equal(b.cardMap.get('c1').text, 'first');
  assert.equal(b.cardMap.get('c2').margin, '#walk');
  assert.equal(await b.mediaMap.get('c1a').blob.text(), 'sound one');
  assert.equal(await b.mediaMap.get('c1p').blob.text(), 'picture one');
});

test('a second sync with nothing new sends and fetches nothing', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'first', audio: 'sound', margin: 'note' });
  await sync(drive, a); await sync(drive, b);
  drive.reset();
  const again = [await sync(drive, a), await sync(drive, b)];
  assert.deepEqual(drive.calls, { create: 0, update: 0, read: 0, trash: 0 });
  for (const n of again) assert.equal(n.up + n.down + n.mediaUp + n.mediaDown, 0);
  assert.deepEqual(again[0].drive, { photos: 0, photoBytes: 0, recordings: 1, recordingBytes: 5, cards: 1 });
});

test('an annotation edited on one phone reaches the other', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'first', margin: 'old' });
  await sync(drive, a); await sync(drive, b);
  b.note('c1', 'new #idea', T0 + 2 * DAY);
  await sync(drive, b);
  await sync(drive, a);
  assert.equal(a.cardMap.get('c1').margin, 'new #idea');
  assert.equal(a.cardMap.get('c1').text, 'first');
});

test('annotations changed on both phones keep both notes', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'first' });
  await sync(drive, a); await sync(drive, b);
  a.note('c1', 'from a', T0 + DAY); b.note('c1', 'from b', T0 + 2 * DAY);
  await sync(drive, a); await sync(drive, b); await sync(drive, a);
  for (const p of [a, b]) { assert.match(p.cardMap.get('c1').margin, /from a/); assert.match(p.cardMap.get('c1').margin, /from b/); }
});

test('an open card goes on growing on another phone and the later one wins', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  const c = a.add('c1', T0, { text: 'begin', sealed: false });
  await sync(drive, a); await sync(drive, b);
  c.text = 'begin and more'; c.touchedAt = c.updatedAt = T0 + 3600e3;
  await sync(drive, a); await sync(drive, b);
  assert.equal(b.cardMap.get('c1').text, 'begin and more');
});

test('the card on screen is left alone', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'from a', sealed: false });
  b.add('c1', T0, { text: 'typing on b', sealed: false }).touchedAt = T0 - 1;
  await sync(drive, a);
  await sync(drive, b, { skip: id => id === 'c1' });
  assert.equal(b.cardMap.get('c1').text, 'typing on b');
});

test('a deleted card leaves both phones, and its files go to Drive\'s trash', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'keep' });
  a.add('c2', T0, { text: 'let go', audio: 'gone sound', margin: 'x' });
  await sync(drive, a); await sync(drive, b);
  a.remove('c2', T0 + DAY);
  const n = await sync(drive, a);
  assert.equal(n.removed, 4);   // card, annotation, readable copy, recording
  assert.equal(drive.live('deleted').length, 1);
  assert.equal(drive.live('cards').length, 1);
  assert.equal(drive.live('media').length, 0);
  const m = await sync(drive, b);
  assert.equal(m.gone, 1);
  assert.ok(!b.cardMap.has('c2'));
  assert.ok(!b.mediaMap.has('c2a'));
  assert.ok(b.cardMap.has('c1'));
  // and an old copy on a third phone does not bring it back
  const c = new Phone('cccc');
  c.add('c2', T0, { text: 'let go', audio: 'gone sound', margin: 'x' });
  await sync(drive, c);
  assert.ok(!c.cardMap.has('c2'));
  assert.equal(drive.live('cards').length, 1);
});

test('a file changed by hand in Drive is skipped, not fatal', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'fine' });
  a.add('c2', T0, { text: 'will break' });
  await sync(drive, a);
  const f = drive.live('cards').find(x => x.name === 'c2.json');
  f.blob = new Blob(['not json']); f.props.sha = 'x';
  await sync(drive, b);
  assert.ok(b.cardMap.has('c1'));
  assert.ok(!b.cardMap.has('c2'));
});

test('recordings of cards not marked stay on the phone; marking one later sends it', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'plain', audio: 'voice one', photo: 'pic' });
  a.add('c2', T0, { text: 'marked', audio: 'voice two', margin: '#keepvoice' });
  const keepAudio = c => /#keepvoice/.test(c.margin || '');
  const n = await sync(drive, a, { keepAudio });
  assert.equal(n.mediaUp, 2);   // the photo, and the marked card's recording
  assert.deepEqual(n.drive, { photos: 1, photoBytes: 3, recordings: 1, recordingBytes: 9, cards: 2 });
  assert.match(await drive.live('readable').find(f => f.props.card === 'c1').blob.text(), /kept on the phone only/);
  assert.ok(a.mediaMap.has('c1a'));   // nothing leaves the phone
  await sync(drive, b);
  assert.equal(b.cardMap.get('c1').text, 'plain');
  assert.ok(!b.mediaMap.has('c1a'));
  assert.ok(b.mediaMap.has('c2a'));
  a.note('c1', '#keepvoice', T0 + DAY);
  assert.equal((await sync(drive, a, { keepAudio })).mediaUp, 1);
  await sync(drive, b);
  assert.equal(await b.mediaMap.get('c1a').blob.text(), 'voice one');
  assert.doesNotMatch(await drive.live('readable').find(f => f.props.card === 'c1').blob.text(), /phone only/);
});

test('free up space: counted first, then recordings leave Drive and every phone, and are not sent again', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'old', audio: 'old voice', photo: 'pic' });
  a.add('c2', T0 + DAY, { text: 'dear', audio: 'dear voice' });
  await sync(drive, a); await sync(drive, b);
  const pick = id => id === 'c1';
  assert.deepEqual(await freeUp(drive, { pick }), { count: 1, bytes: 9 });
  assert.equal(drive.live('media').length, 3);   // counting changed nothing
  assert.deepEqual(await freeUp(drive, { pick, go: true }), { count: 1, bytes: 9 });
  assert.equal(drive.live('media').length, 2);
  assert.equal(drive.live('removed').length, 1);
  const na = await sync(drive, a), nb = await sync(drive, b);
  assert.equal(na.freed, 1); assert.equal(nb.freed, 1);
  for (const p of [a, b]) {
    assert.ok(!p.mediaMap.has('c1a'));
    assert.ok(p.mediaMap.has('c1p')); assert.ok(p.mediaMap.has('c2a'));
    assert.equal(p.cardMap.get('c1').text, 'old');
    assert.equal(p.cardMap.get('c1').recordings.length, 1);   // the card still knows it had a recording
  }
  assert.match(await drive.live('readable').find(f => f.props.card === 'c1').blob.text(), /not kept/);
  // a third phone that still holds the recording lets go of it instead of sending it back
  const c = new Phone('cccc');
  c.add('c1', T0, { text: 'old', audio: 'old voice', photo: 'pic' });
  const nc = await sync(drive, c);
  assert.equal(nc.freed, 1); assert.equal(nc.mediaUp, 0);
  assert.equal(drive.live('media').length, 2);
  assert.deepEqual(nc.drive, { photos: 1, photoBytes: 3, recordings: 1, recordingBytes: 10, cards: 2 });
});
