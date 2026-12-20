// Tests for Google Drive sync. Run: node --test tests/
// Pretend phones and a pretend Drive, all in memory. The pretend Drive keeps files by id with their folder path,
// appProperties and Drive's own MD5, as the real one does; people's edits in Drive are made on it directly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sync, freeUp, FORMAT } from '../js/drive/sync.js';
import { SHOWN, HIDDEN } from '../js/drive/drive.js';
import { bump, bodyOf } from '../js/versions.js';
import { printOf, partsOf } from '../js/drive/print.js';

const DAY = 86400e3;
const T0 = new Date(2026, 11, 1, 9, 30).getTime();
const MONTH = '2026-12';
const md5 = async blob => createHash('md5').update(Buffer.from(await blob.arrayBuffer())).digest('hex');

class FakeDrive {
  constructor() { this.files = new Map(); this.n = 0; this.calls = { create: 0, update: 0, rename: 0, read: 0, trash: 0, remove: 0 }; this.oldFolder = null; }
  async shape(f) { return { id: f.id, name: f.name, props: { ...f.props }, type: f.type, size: String(f.blob.size), md5: f.md5, created: f.created }; }
  // Hidden files have the path 'hidden'; as in Drive, a kind kept hidden is listed apart from the same kind in the person's Drive.
  async list() {
    const out = { ...Object.fromEntries([...SHOWN, ...HIDDEN].map(k => [k, []])), old: Object.fromEntries(HIDDEN.map(k => [k, []])) };
    for (const f of this.files.values()) {
      if (f.trashed) continue;
      const k = f.props.nowness, hidden = f.path === 'hidden';
      if (SHOWN.includes(k) && !hidden) out[k].push(await this.shape(f));
      else if (HIDDEN.includes(k)) (hidden ? out : out.old)[k].push(await this.shape(f));
    }
    return out;
  }
  async put(f, body, type) { f.blob = body instanceof Blob ? body : new Blob([body], { type }); f.type = type; f.md5 = await md5(f.blob); }
  async create(path, name, body, type, props) {
    this.calls.create++;
    const id = 'f' + String(++this.n).padStart(4, '0');
    const f = { id, path, name, props: { ...props }, created: new Date(T0 + this.n).toISOString() };
    await this.put(f, body, type);
    this.files.set(id, f);
    return this.shape(f);
  }
  async createHidden(name, body, type, props) { return this.create('hidden', name, body, type, props); }
  async remove(id) { this.calls.remove++; if (this.files.get(id).path !== 'hidden') throw new Error('remove is only for hidden files'); this.files.delete(id); }
  async markOldFolder() { if (this.oldFolder === 'moved') return false; this.oldFolder = 'moved'; return true; }
  async update(id, { name, body, type, props }) {
    this.calls.update++;
    const f = this.files.get(id);
    if (name) f.name = name;
    if (props) Object.assign(f.props, props);
    await this.put(f, body, type);
    return this.shape(f);
  }
  async rename(id, { name, props }) {
    this.calls.rename++;
    const f = this.files.get(id);
    if (name) f.name = name;
    if (props) Object.assign(f.props, props);
    return this.shape(f);
  }
  async read(id) { this.calls.read++; return this.files.get(id).blob; }
  async trash(id) { this.calls.trash++; const f = this.files.get(id); if (f.path === 'hidden') throw new Error('Files within the Application Data folder cannot be trashed.'); f.trashed = true; }
  // for the tests
  live(kind) { return [...this.files.values()].filter(f => !f.trashed && f.props.nowness === kind); }
  of(kind, card) { return this.live(kind).filter(f => f.props.card === card); }
  async text(kind, card) { return (await this.of(kind, card)[0].blob.text()); }
  reset() { for (const k in this.calls) this.calls[k] = 0; }
}

class Phone {
  constructor(device) { this.device = device; this.cardMap = new Map(); this.mediaMap = new Map(); this.deletedMap = new Map(); this.clock = T0; }
  add(id, at, { text = '', margin = '', audio, photo, v = true } = {}) {
    const card = { id, kind: 'moment', createdAt: at, updatedAt: at, touchedAt: at, margin, recordings: [], photos: [],
      transcript: { live: [], edited: null, tidy: null }, retranscribe: false, text };
    if (audio) {
      card.recordings.push({ id: id + 'a', seq: 1, mime: 'audio/webm;codecs=opus', startedAt: at, duration: 134000, marks: [], lang: 'en-US' });
      card.transcript.live.push({ rec: id + 'a', t: 0, text: 'words of ' + id, lang: 'en-US', source: 'browser-speech' });
      this.mediaMap.set(id + 'a', { blob: new Blob([audio], { type: 'audio/webm' }) });
    }
    if (photo) { card.photos.push({ id: id + 'p', seq: 2, mime: 'image/jpeg', takenAt: at, width: 4, height: 3 }); this.mediaMap.set(id + 'p', { blob: new Blob([photo], { type: 'image/jpeg' }) }); }
    if (v) bump(card, this.device, at);
    if (v && margin) { card.marginStamp = { [this.device]: 1 }; card.marginAt = at; }
    this.cardMap.set(id, card);
    return card;
  }
  // A change saved on this phone, as the app saves it: a new version of the part that changed (the card itself, its annotation, or both).
  change(id, fn, at = this.clock += 60e3) {
    const c = this.cardMap.get(id), body = bodyOf(c), margin = c.margin;
    fn(c);
    if (c.margin !== margin) { c.marginStamp = { ...c.marginStamp, [this.device]: (c.marginStamp?.[this.device] || 0) + 1 }; c.marginAt = at; }
    if (bodyOf(c) !== body) bump(c, this.device, at);
    c.updatedAt = at;
    return c;
  }
  remove(id, at = T0) { const c = this.cardMap.get(id); for (const m of [...c.recordings, ...c.photos]) this.mediaMap.delete(m.id); this.cardMap.delete(id); this.deletedMap.set(id, { id, at, device: this.device }); }
  // what sync asks of a phone
  async cards() { return [...this.cardMap.values()].map(c => structuredClone(c)); }
  async deleted() { return [...this.deletedMap.values()]; }
  async media(kind, id) { return this.mediaMap.get(id) || null; }
  // each phone makes slightly different preview bytes, as real phones do
  async preview(id) { this.previews = (this.previews || 0) + 1; return this.mediaMap.get(id)?.blob ? `data:image/jpeg;base64,${this.device}${id}` : null; }
  async remember(kind, id, marks) { Object.assign(this.mediaMap.get(id), marks); }
  async removeAsRecorded(rec) { if (this.cardMap.has(rec.id)) this.remove(rec.id, rec.at); this.deletedMap.set(rec.id, rec); }
  get store() { return {
    putCard: async c => { this.cardMap.set(c.id, structuredClone(c)); },
    putMedia: async (kind, id, blob, sha256) => { this.mediaMap.set(id, { blob, sha256 }); },
    deleteMedia: async (kind, id) => { this.mediaMap.delete(id); },
    letGo: async (kind, id, sha256) => { this.mediaMap.set(id, { sha256 }); } }; }
}
const both = async (drive, ...phones) => { for (const p of phones) await sync(drive, p); };

test('cards, recordings and photos reach a second phone, in month folders with readable names', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'first', audio: 'sound one', photo: 'picture one' });
  a.add('c2', T0 + DAY, { text: 'second', margin: '#walk' });
  const up = await sync(drive, a);
  assert.equal(up.up, 2);
  assert.equal(up.mediaUp, 2);
  assert.equal(up.prints, 2);
  const data = drive.of('card', 'c1')[0];
  assert.equal(data.path, 'hidden');   // Drive's hidden app folder
  assert.equal(data.name, 'c1.json');
  assert.equal(JSON.parse(await data.blob.text()).format, FORMAT);
  const print = drive.of('print', 'c1')[0];
  assert.equal(print.path, MONTH);
  assert.equal(print.name, '2026-12-01 0930 first words of c1.md');
  assert.deepEqual(drive.live('media').map(f => [f.path, f.name]).sort(), [[`${MONTH}/media`, '2026-12-01 0930 clip 1.webm'], [`${MONTH}/media`, '2026-12-01 0930 photo 1.jpg']]);

  const down = await sync(drive, b);
  assert.equal(down.down, 2);
  assert.equal(down.mediaDown, 2);
  assert.equal(b.cardMap.get('c1').text, 'first');
  assert.equal(b.cardMap.get('c2').margin, '#walk');
  assert.deepEqual(b.cardMap.get('c1').v, { aaaa: 1 });
  assert.equal(await b.mediaMap.get('c1a').blob.text(), 'sound one');
  assert.equal(await b.mediaMap.get('c1p').blob.text(), 'picture one');
});

test('the card file reads in the card\'s own order, with working Drive links', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa');
  const c = a.add('c1', T0, { text: 'typed first', audio: 'sound one', photo: 'picture one', margin: '#lake' });
  c.recordings.push({ id: 'c1b', seq: 3, mime: 'audio/webm', startedAt: T0 + 9000, duration: 48000, marks: [] });
  c.transcript.live.push({ rec: 'c1b', t: 0, text: 'and then the swans', source: 'browser-speech' });
  a.mediaMap.set('c1b', { blob: new Blob(['sound two']) });
  await sync(drive, a);
  const md = await drive.text('print', 'c1');
  const link = name => `https://drive.google.com/file/d/${drive.live('media').find(f => f.name.startsWith('2026-12-01 0930 ' + name)).id}/view`;
  const lines = md.split('\n').filter(Boolean);
  assert.match(lines[0], /^# .*2026/);
  assert.deepEqual(lines.slice(1, 8), [
    'typed first',
    `[▶ clip 1 · 2 min 14 s](${link('clip 1')})`,
    'words of c1',
    `[![photo 1](data:image/jpeg;base64,aaaac1p)](${link('photo 1')})`,
    `[photo 1 ↗](${link('photo 1')})`,
    `[▶ clip 2 · 48 s](${link('clip 2')})`,
    'and then the swans',
  ]);
  assert.ok(lines.includes('annotation: #lake'));
  assert.match(lines.at(-1), /Made by Nowness/);
});

test('older cards without seq are printed as the app lays them out', () => {
  const card = { id: 'old', createdAt: T0, text: '', margin: '',
    recordings: [{ id: 'r1', duration: 5000 }], photos: [{ id: 'p0' }, { id: 'p1', rec: 'r1', t: 1500 }],
    transcript: { live: [{ rec: 'r1', t: 0, text: 'one' }, { rec: 'r1', t: 2000, text: 'two' }], edited: null } };
  assert.deepEqual(partsOf(card).map(p => p.kind === 'words' ? p.text : p.kind + ':' + p.item.id), ['photo:p0', 'clip:r1', 'one', 'photo:p1', 'two']);
  const md = printOf(card, () => ({ note: 'kept on the phone only' }), { locale: 'en-US' });
  assert.match(md, /▶ clip 1 · 5 s \(kept on the phone only\)/);
});

test('written sections are printed in their place in the card', () => {
  const card = { id: 'w', createdAt: T0, text: '', margin: '',
    recordings: [{ id: 'r1', seq: 1, duration: 5000 }], photos: [{ id: 'p1', seq: 3 }],
    writings: [{ id: 'w1', seq: 2, text: ' after the clip ' }, { id: 'w2', seq: 4, text: 'at the end' }, { id: 'w3', seq: 5, text: '  ' }],
    transcript: { live: [{ rec: 'r1', t: 0, text: 'spoken' }], edited: null } };
  assert.deepEqual(partsOf(card).map(p => p.kind === 'words' ? p.text : p.kind + ':' + p.item.id), ['clip:r1', 'spoken', 'after the clip', 'photo:p1', 'at the end']);
  // An older card (no seq) that was written in later: the written sections follow the rest.
  const old = { ...card, recordings: [{ id: 'r1', duration: 5000 }], photos: [] };
  assert.deepEqual(partsOf(old).map(p => p.kind === 'words' ? p.text : p.kind + ':' + p.item.id), ['clip:r1', 'spoken', 'after the clip', 'at the end']);
});

test('a second sync with nothing new sends and fetches nothing', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'first', audio: 'sound', margin: 'note' });
  a.add('c0', T0, { text: 'with a photo', photo: 'pic' });
  await both(drive, a, b);
  drive.reset();
  const again = [await sync(drive, a), await sync(drive, b)];
  assert.deepEqual(drive.calls, { create: 0, update: 0, rename: 0, read: 0, trash: 0, remove: 0 });
  for (const n of again) assert.equal(n.up + n.down + n.mediaUp + n.mediaDown + n.prints, 0);
  assert.equal(a.previews, 1); assert.equal(b.previews, undefined);   // a preview is made only when a card file is written
  assert.match(await drive.text('print', 'c0'), /\[!\[photo 1\]\(data:image\/jpeg;base64,aaaac0p\)\]\(https:/);
  assert.deepEqual(again[0].drive, { photos: 1, photoBytes: 3, recordings: 1, recordingBytes: 5, cards: 2 });
});

test('a change on one phone reaches the other, and only that card is fetched', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'begin' });
  a.add('c2', T0, { text: 'other' });
  await both(drive, a, b);
  b.change('c1', c => { c.text = 'begin and more'; c.margin = '#idea'; });
  const nb = await sync(drive, b);
  assert.equal(nb.up, 1);
  drive.reset();
  const na = await sync(drive, a);
  assert.equal(na.down, 1);
  assert.equal(drive.calls.read, 1);
  assert.equal(a.cardMap.get('c1').text, 'begin and more');
  assert.equal(a.cardMap.get('c1').margin, '#idea');
  assert.deepEqual(a.cardMap.get('c1').v, { aaaa: 1, bbbb: 1 });
  assert.deepEqual(a.cardMap.get('c1').marginStamp, { bbbb: 1 });
  assert.match(await drive.text('print', 'c1'), /begin and more/);
  assert.equal(drive.of('print', 'c1').length, 1);
  // and back again
  a.change('c1', c => { c.text += ', and back'; });
  await both(drive, a, b);
  assert.equal(b.cardMap.get('c1').text, 'begin and more, and back');
});

test('a card changed on two phones while apart: both versions are kept, the later one in its place, on every phone', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'start', audio: 'voice' });
  await both(drive, a, b);
  a.change('c1', c => { c.text = 'start, from a'; }, T0 + 1000);
  b.change('c1', c => { c.text = 'start, from b'; c.margin = '#from-b'; }, T0 + 2000);   // later
  await both(drive, a, b, a);
  for (const p of [a, b]) {
    const ids = [...p.cardMap.keys()].sort();
    assert.equal(ids.length, 2);
    const main = p.cardMap.get('c1'), second = p.cardMap.get(ids[1]);
    assert.equal(main.margin, '#from-b');
    assert.equal(main.text, 'start, from b');
    assert.equal(second.copyOf, 'c1');
    assert.equal(second.text, 'start, from a');
    assert.equal(second.margin, '');
    assert.equal(await p.mediaMap.get(second.recordings[0].id).blob.text(), 'voice');
  }
  assert.deepEqual([...a.cardMap.keys()].sort(), [...b.cardMap.keys()].sort());
  assert.equal(drive.live('card').length, 2);
  assert.equal(drive.live('media').length, 1);   // the second card shares the recording file
  assert.match(await drive.text('print', [...a.cardMap.keys()].sort()[1]), /Changed on another phone at the same time/);
  drive.reset();
  await both(drive, a, b);
  assert.deepEqual(drive.calls, { create: 0, update: 0, rename: 0, read: 0, trash: 0, remove: 0 });
});

test('words changed on one phone and the annotation on another: one card with both changes, no second card', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'start', margin: '#walk' });
  await both(drive, a, b);
  a.change('c1', c => { c.text = 'start, fixed on a'; });
  b.change('c1', c => { c.margin = '#walk #lake'; });
  await both(drive, a, b, a);
  for (const p of [a, b]) {
    assert.deepEqual([...p.cardMap.keys()], ['c1']);
    assert.equal(p.cardMap.get('c1').text, 'start, fixed on a');
    assert.equal(p.cardMap.get('c1').margin, '#walk #lake');
  }
  assert.equal(drive.live('card').length, 1);
  drive.reset();
  await both(drive, a, b);
  assert.deepEqual(drive.calls, { create: 0, update: 0, rename: 0, read: 0, trash: 0, remove: 0 });
});

test('annotations changed on two phones while apart: both notes stay in the one annotation, tags combined', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'start' });
  await both(drive, a, b);
  a.change('c1', c => { c.margin = 'from a #one'; }, T0 + 1000);
  b.change('c1', c => { c.margin = 'from b #two'; }, T0 + 2000);
  await both(drive, a, b, a);
  for (const p of [a, b]) {
    assert.deepEqual([...p.cardMap.keys()], ['c1']);
    assert.equal(p.cardMap.get('c1').margin, 'from b #two\n\nfrom a #one');
  }
  assert.deepEqual(a.cardMap.get('c1').marginStamp, b.cardMap.get('c1').marginStamp);
  drive.reset();
  await both(drive, a, b);
  assert.deepEqual(drive.calls, { create: 0, update: 0, rename: 0, read: 0, trash: 0, remove: 0 });
});

test('the same, when the phone that changed it later syncs first', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'start' });
  await both(drive, a, b);
  a.change('c1', c => { c.text = 'a, later'; }, T0 + 5000);
  b.change('c1', c => { c.text = 'b, earlier'; }, T0 + 1000);
  await both(drive, a, b, a);
  for (const p of [a, b]) {
    assert.equal(p.cardMap.get('c1').text, 'a, later');
    assert.equal([...p.cardMap.values()].find(c => c.copyOf === 'c1').text, 'b, earlier');
  }
  assert.equal(drive.live('card').length, 2);
});

test('cards from before versions that differ on two phones are both kept', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'version a', v: false });
  b.add('c1', T0, { text: 'version b', v: false });
  await both(drive, a, b, a);
  for (const p of [a, b]) assert.deepEqual([...p.cardMap.values()].map(c => c.text).sort(), ['version a', 'version b']);
  assert.deepEqual([...a.cardMap.keys()].sort(), [...b.cardMap.keys()].sort());
});

test('the card on screen is not changed by a sync, but is sent up when it is simply newer', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'from a' });
  await both(drive, a, b);
  a.change('c1', c => { c.text = 'a again'; });
  await sync(drive, a);
  b.change('c1', c => { c.text = 'typing on b'; });
  const n = await sync(drive, b, { skip: id => id === 'c1' });
  assert.equal(b.cardMap.get('c1').text, 'typing on b');
  assert.equal(n.up + n.both, 0);
  assert.equal(JSON.parse(await drive.text('card', 'c1')).text, 'a again');
  // simply newer: sent
  await both(drive, b);
  const c = new Phone('cccc');
  await sync(drive, c);
  c.change('c1', x => { x.text = 'c on top'; });
  assert.equal((await sync(drive, c, { skip: id => id === 'c1' })).up, 1);
});

test('a deleted card leaves every phone, and its files go to Drive\'s trash', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'keep' });
  a.add('c2', T0, { text: 'let go', audio: 'gone sound', margin: 'x' });
  await both(drive, a, b);
  a.remove('c2', T0 + DAY);
  const n = await sync(drive, a);
  assert.equal(n.removed, 3);   // data file, card file, recording
  assert.equal(drive.live('deleted').length, 1);
  assert.equal(drive.live('deleted')[0].path, 'hidden');
  assert.equal(drive.live('card').length, 1);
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
  assert.equal(drive.live('card').length, 1);
});

test('a card file edited in Drive is kept as "edited in Drive", never touched again, and a fresh one is written', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'the lake' });
  await both(drive, a, b);
  const f = drive.of('print', 'c1')[0];
  await drive.put(f, (await f.blob.text()) + '\nmy own line, added in Drive\n', 'text/markdown');
  const n = await sync(drive, b);
  assert.equal(n.editedNow, 1);
  assert.deepEqual(n.edited, ['c1']);
  const kept = drive.of('edited', 'c1');
  assert.equal(kept.length, 1);
  assert.equal(kept[0].name, '2026-12-01 0930 the lake (edited in Drive).md');
  assert.match(await kept[0].blob.text(), /my own line/);
  assert.equal(drive.of('print', 'c1').length, 1);
  assert.doesNotMatch(await drive.text('print', 'c1'), /my own line/);
  // a later change to the card writes the print, and leaves the edited copy as it is
  const before = kept[0].md5;
  a.change('c1', c => { c.text = 'the lake at dusk'; });
  await both(drive, a, b);
  assert.equal(drive.of('edited', 'c1')[0].md5, before);
  assert.match(await drive.text('print', 'c1'), /the lake at dusk/);
  assert.equal(drive.of('print', 'c1')[0].name, '2026-12-01 0930 the lake at dusk.md');   // still the app's name, so it follows the words
  assert.equal((await sync(drive, a)).editedNow, 0);
  assert.deepEqual((await sync(drive, a)).edited, ['c1']);
});

test('a card file moved or renamed in Drive stays where it was put and is still kept up to date', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa');
  a.add('c1', T0, { text: 'the lake' });
  await sync(drive, a);
  const f = drive.of('print', 'c1')[0];
  f.path = 'somewhere else'; f.name = 'my name for it.md';
  drive.reset();
  await sync(drive, a);
  assert.deepEqual(drive.calls, { create: 0, update: 0, rename: 0, read: 0, trash: 0, remove: 0 });   // a move or rename alone changes nothing
  a.change('c1', c => { c.text = 'the lake at dusk'; });
  await sync(drive, a);
  assert.equal(drive.of('print', 'c1').length, 1);
  assert.equal(drive.of('print', 'c1')[0].path, 'somewhere else');
  assert.equal(drive.of('print', 'c1')[0].name, 'my name for it.md');
  assert.match(await drive.text('print', 'c1'), /dusk/);
});

test('a card file, recording or data file deleted in Drive is written again by a phone that holds it', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa');
  a.add('c1', T0, { text: 'kept', audio: 'voice' });
  await sync(drive, a);
  for (const kind of ['print', 'media', 'card']) drive.of(kind, 'c1')[0].trashed = true;
  const n = await sync(drive, a);
  assert.equal(n.up, 1); assert.equal(n.mediaUp, 1); assert.equal(n.prints, 1);
  for (const kind of ['print', 'media', 'card']) assert.equal(drive.of(kind, 'c1').length, 1);
});

test('a data file that no longer reads as a card is set aside, and the phone that holds the card sends it again', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'fine' });
  a.add('c2', T0, { text: 'will break' });
  await sync(drive, a);
  const f = drive.of('card', 'c2')[0];
  await drive.put(f, 'not json', 'application/json'); f.props.sha = 'x';
  await sync(drive, b);
  assert.ok(b.cardMap.has('c1'));
  assert.ok(!b.cardMap.has('c2'));
  assert.equal(drive.files.get(f.id).props.nowness, 'unreadable');
  assert.match(drive.files.get(f.id).name, /\(not readable\)$/);
  await both(drive, a, b);
  assert.equal(b.cardMap.get('c2').text, 'will break');
});

test('two data files for one card (two phones wrote at once): both are brought in and the older file stays', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'one' });
  await sync(drive, a);
  const first = drive.of('card', 'c1')[0];
  const copy = JSON.parse(await first.blob.text());
  copy.text = 'one, newer'; copy.v = { aaaa: 2 }; copy.changedAt = T0 + 1;
  const text = JSON.stringify(copy);
  await drive.createHidden('c1.json', text, 'application/json', { nowness: 'card', card: 'c1', sha: 'other' });
  await sync(drive, b);
  assert.equal(b.cardMap.get('c1').text, 'one, newer');
  assert.deepEqual(drive.of('card', 'c1').map(f => f.id), [first.id]);
  await sync(drive, b);
  assert.equal(JSON.parse(await drive.text('card', 'c1')).text, 'one, newer');
});

test('recordings of cards not marked stay on the phone; marking one later sends it', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'plain', audio: 'voice one', photo: 'pic' });
  a.add('c2', T0, { text: 'marked', audio: 'voice two', margin: '#keepvoice' });
  const keepAudio = c => /#keepvoice/.test(c.margin || '');
  const n = await sync(drive, a, { keepAudio });
  assert.equal(n.mediaUp, 2);   // the photo, and the marked card's recording
  assert.deepEqual(n.drive, { photos: 1, photoBytes: 3, recordings: 1, recordingBytes: 9, cards: 2 });
  assert.match(await drive.text('print', 'c1'), /kept on the phone only/);
  assert.ok(a.mediaMap.has('c1a'));   // nothing leaves the phone
  await sync(drive, b);
  assert.equal(b.cardMap.get('c1').text, 'plain');
  assert.ok(!b.mediaMap.has('c1a'));
  assert.ok(b.mediaMap.has('c2a'));
  a.change('c1', c => { c.margin = '#keepvoice'; });
  assert.equal((await sync(drive, a, { keepAudio })).mediaUp, 1);
  await sync(drive, b);
  assert.equal(await b.mediaMap.get('c1a').blob.text(), 'voice one');
  assert.doesNotMatch(await drive.text('print', 'c1'), /phone only/);
});

test('free up space: counted first, then recordings leave Drive and every phone, and are not sent again', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'old', audio: 'old voice', photo: 'pic' });
  a.add('c2', T0 + DAY, { text: 'dear', audio: 'dear voice' });
  await both(drive, a, b);
  const pick = id => id === 'c1';
  assert.deepEqual(await freeUp(drive, { pick }), { count: 1, bytes: 9 });
  assert.equal(drive.live('media').length, 3);   // counting changed nothing
  assert.deepEqual(await freeUp(drive, { pick, go: true }), { count: 1, bytes: 9 });
  assert.equal(drive.live('media').length, 2);
  assert.equal(drive.live('removed').length, 1);
  assert.equal(drive.live('removed')[0].path, 'hidden');
  const na = await sync(drive, a), nb = await sync(drive, b);
  assert.equal(na.freed, 1); assert.equal(nb.freed, 1);
  for (const p of [a, b]) {
    assert.ok(!p.mediaMap.get('c1a')?.blob);
    assert.ok(p.mediaMap.has('c1p')); assert.ok(p.mediaMap.has('c2a'));
    assert.equal(p.cardMap.get('c1').text, 'old');
    assert.equal(p.cardMap.get('c1').recordings.length, 1);   // the card still knows it had a recording
  }
  // the card file says so once the card is next written
  a.change('c1', c => { c.margin = 'tidied'; });
  await sync(drive, a);
  assert.match(await drive.text('print', 'c1'), /clip 1 · 2 min 14 s \(not kept\)/);
  // a third phone that still holds the recording lets go of it instead of sending it back
  const c = new Phone('cccc');
  c.add('c1', T0, { text: 'old', audio: 'old voice', photo: 'pic' });
  const nc = await sync(drive, c);
  assert.equal(nc.freed, 1); assert.equal(nc.mediaUp, 0);
  assert.equal(drive.live('media').length, 2);
});

test('data files kept in the person\'s Drive by the earlier version move to the hidden folder; the old ones go to the trash', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'kept before', photo: 'pic' });
  a.add('c2', T0 + 1, { text: 'deleted before' });
  await sync(drive, a);
  // Make Drive look as the earlier version left it: data files in Nowness/app data/…, nothing hidden.
  for (const f of drive.files.values()) if (f.path === 'hidden') f.path = f.props.nowness === 'card' ? `data/${MONTH}` : `data/${f.props.nowness}`;
  a.remove('c2', T0 + 5);
  await sync(drive, a);
  // c2 deleted on a: its old data file goes to the trash, a hidden record goes up.
  assert.deepEqual(drive.live('deleted').map(f => f.path), ['hidden']);
  assert.deepEqual(drive.live('card').map(f => [f.props.card, f.path]), [['c1', 'hidden']]);
  const trashed = [...drive.files.values()].filter(f => f.trashed && f.path.startsWith('data/'));
  assert.equal(trashed.length, 2);
  assert.equal(drive.oldFolder, 'moved');
  // A second phone sees only the hidden files and gets everything.
  await sync(drive, b);
  assert.equal(b.cardMap.get('c1').text, 'kept before');
  assert.ok(b.mediaMap.get('c1p')?.blob);
  assert.ok(!b.cardMap.has('c2'));
  drive.reset();
  await both(drive, a, b);
  assert.deepEqual(drive.calls, { create: 0, update: 0, rename: 0, read: 0, trash: 0, remove: 0 });
});

test('an old data file another phone wrote is brought in before it moves', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  a.add('c1', T0, { text: 'first words' });
  await both(drive, a, b);
  // b, still on the earlier version, changed the card and wrote its data file in the person's Drive.
  b.change('c1', c => { c.text = 'changed on b'; });
  for (const f of drive.files.values()) if (f.path === 'hidden') drive.files.delete(f.id);
  const copy = { format: FORMAT, ...b.cardMap.get('c1') }; delete copy.updatedAt;
  await drive.create(`data/${MONTH}`, 'c1.json', JSON.stringify(copy), 'application/json', { nowness: 'card', card: 'c1', sha: 'b' });
  await sync(drive, a);
  assert.equal(a.cardMap.get('c1').text, 'changed on b');
  assert.deepEqual(drive.live('card').map(f => f.path), ['hidden']);
  assert.match(await drive.text('print', 'c1'), /changed on b/);
});

test('an old data file of the card on screen waits until it is put away', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa'), b = new Phone('bbbb');
  b.add('c1', T0, { text: 'from b' });
  await sync(drive, b);
  for (const f of drive.files.values()) if (f.path === 'hidden') f.path = `data/${MONTH}`;
  await sync(drive, a, { skip: id => id === 'c1' });
  assert.ok(!a.cardMap.has('c1'));
  assert.deepEqual(drive.live('card').map(f => f.path), [`data/${MONTH}`]);
  assert.equal(drive.oldFolder, null);
  await sync(drive, a);
  assert.equal(a.cardMap.get('c1').text, 'from b');
  assert.deepEqual(drive.live('card').map(f => f.path), ['hidden']);
  assert.equal(drive.oldFolder, 'moved');
});

test('the card on screen: its data goes to the hidden folder, but its card file waits until it is put away', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa');
  a.add('c1', T0, { text: 'being written' });
  await sync(drive, a, { skip: id => id === 'c1' });
  assert.equal(drive.of('card', 'c1').length, 1);
  assert.equal(drive.of('print', 'c1').length, 0);
  a.change('c1', c => { c.text = 'being written, more'; });
  drive.reset();
  await sync(drive, a, { skip: id => id === 'c1' });
  assert.deepEqual(drive.calls, { create: 0, update: 1, rename: 0, read: 1, trash: 0, remove: 0 });   // Drive's copy read to compare, then only the hidden data file written
  await sync(drive, a);   // put away
  assert.match(await drive.text('print', 'c1'), /being written, more/);
});

test('a deleted card: its hidden data file is deleted (it cannot be trashed), its card file and photos go to the trash', async () => {
  const drive = new FakeDrive(), a = new Phone('aaaa');
  a.add('c1', T0, { text: 'bye', photo: 'pic' });
  await sync(drive, a);
  const data = drive.of('card', 'c1')[0].id, print = drive.of('print', 'c1')[0].id;
  a.remove('c1', T0 + 5);
  drive.reset();
  await sync(drive, a);
  assert.ok(!drive.files.has(data));
  assert.ok(drive.files.get(print).trashed);
  assert.equal(drive.calls.remove, 1);
  assert.equal(drive.live('media').length, 0);
});
