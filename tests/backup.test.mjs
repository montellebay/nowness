// Tests for back up and restore. Run: node --test tests/
// They use a pretend phone held in memory, so no browser is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { buildPack, estimate } from '../js/backup/pack.js';
import { readBackup } from '../js/backup/read.js';
import { fold, plan, apply, undoRestore, coverage } from '../js/backup/restore.js';
import { rangeOf, dayOf, packName, mergeMargin, compareStamps } from '../js/backup/format.js';
import { openZip, ZipWriter } from '../js/backup/zip.js';

const DAY = 86400e3;
const T0 = new Date(2026, 10, 3, 9, 30).getTime();   // 3 Nov 2026, the phone's own time

class Phone {
  constructor(device) { this.device = device; this.cards = new Map(); this.media = new Map(); this.deleted = new Map(); this.undo = null; }
  add(id, at, { text = '', margin = '', sealed = true, audio, photo } = {}) {
    const card = { id, kind: 'moment', createdAt: at, updatedAt: at, touchedAt: at, margin, recordings: [], photos: [],
      transcript: { live: [], edited: null, tidy: null }, retranscribe: false, text };
    if (margin) { card.marginStamp = { [this.device]: 1 }; card.marginAt = at; }
    if (sealed) card.sealedAt = at + DAY;
    if (audio) { card.recordings.push({ id: id + 'a', mime: 'audio/webm;codecs=opus', startedAt: at, duration: 1000, marks: [] }); this.media.set(id + 'a', { blob: new Blob([audio], { type: 'audio/webm' }) });
      card.transcript.live.push({ rec: id + 'a', t: 0, text: 'heard ' + id }); }
    if (photo) { card.photos.push({ id: id + 'p', mime: 'image/jpeg', takenAt: at, rec: null, t: null }); this.media.set(id + 'p', { blob: new Blob([photo], { type: 'image/jpeg' }) }); }
    this.cards.set(id, card);
    return card;
  }
  note(id, margin, at) { const c = this.cards.get(id); c.margin = margin; c.marginStamp = { ...c.marginStamp, [this.device]: (c.marginStamp?.[this.device] || 0) + 1 }; c.marginAt = at; c.updatedAt = at; }
  remove(id, at = T0) { const c = this.cards.get(id); for (const m of [...c.recordings, ...c.photos]) this.media.delete(m.id); this.cards.delete(id); this.deleted.set(id, { id, at, device: this.device }); }
  get src() { return { cards: [...this.cards.values()], deleted: [...this.deleted.values()], vibes: [],
    media: async (kind, id) => this.media.get(id) || null, remember: async (kind, id, marks) => Object.assign(this.media.get(id), marks) }; }
  get state() { return { cards: this.cards, deleted: this.deleted, has: new Set(this.media.keys()) }; }
  get store() { return {
    putCard: async c => { this.cards.set(c.id, structuredClone(c)); }, deleteCard: async id => { this.cards.delete(id); }, hasCard: async id => this.cards.has(id),
    putMedia: async (kind, id, blob, sha256) => { this.media.set(id, { blob, sha256 }); }, deleteMedia: async (kind, id) => { this.media.delete(id); },
    forget: async id => { this.deleted.delete(id); }, unforget: async d => { this.deleted.set(d.id, d); },
    bumpMargin: c => { c.marginStamp = { ...c.marginStamp, [this.device]: (c.marginStamp?.[this.device] || 0) + 1 }; },
    saveUndo: async u => { this.undo = u; } }; }
  async backUp(from, to, now = T0 + 40 * DAY) {
    const range = rangeOf(from, to);
    const { blob, manifest } = await buildPack(this.src, { range, device: this.device, version: 'test', now });
    return Object.assign(blob, { name: packName(range, this.device), manifest });
  }
  async restore(files, opts = {}) {
    const packs = []; for (const f of files) packs.push(await readBackup(f));
    const folded = fold(packs);
    const p = plan(folded, this.state, opts);
    if (!opts.dry) await apply(p, folded, this.store);
    return p;
  }
}
const bytes = async blob => Buffer.from(await blob.arrayBuffer()).toString();
const filled = () => {
  const p = new Phone('aaaa');
  p.add('n1', T0, { text: 'november one', audio: 'AUDIO-N1', photo: 'PHOTO-N1', margin: '#river slow' });
  p.add('n2', T0 + 2 * DAY, { text: 'november two', audio: 'AUDIO-N2' });
  p.add('d1', T0 + 30 * DAY, { text: 'december one', photo: 'PHOTO-D1' });
  p.add('d2', T0 + 39 * DAY, { text: 'still open', sealed: false, audio: 'AUDIO-D2' });
  return p;
};
const NOV = ['2026-11-01', '2026-11-30'], DEC = ['2026-12-01', '2026-12-31'];

test('a pack is a plain zip that lists and fingerprints everything', async () => {
  const a = filled();
  const file = await a.backUp(...NOV);
  assert.equal(file.name, 'nowness-backup-2026-11-01_to_2026-11-30-aaaa.zip');
  const zip = await openZip(file);
  const man = JSON.parse(await zip.text('pack.json'));
  assert.equal(man.format, 'nowness-pack/1');
  assert.equal(man.cards.length, 4, 'every card is in every pack');
  assert.deepEqual(man.media.filter(m => m.here).map(m => m.card).sort(), ['n1', 'n1', 'n2'], 'only the range has its recordings and photos');
  assert.ok(man.media.some(m => m.card === 'd1' && !m.here), 'files outside the range are listed as not here');
  for (const name of zip.names) if (name !== 'pack.json') assert.ok(man.files[name], name + ' has a fingerprint');
  assert.ok(zip.names.some(n => n.startsWith('readable/2026-11-03 0930 november one')));
  assert.match(await zip.text('README.txt'), /Never change a pack/);
  const card = JSON.parse(await zip.text('cards/n1.json'));
  assert.equal(card.margin, undefined, 'the annotation is not in the card file');
  assert.equal(JSON.parse(await zip.text('margins.json')).margins.n1.text, '#river slow');
});

test('a sealed card has the same fingerprint in every pack', async () => {
  const a = filled();
  const one = (await a.backUp(...NOV)).manifest, two = (await a.backUp(...DEC)).manifest;
  a.note('n1', '#river slow, again', T0 + 41 * DAY);
  const three = (await a.backUp(...DEC, T0 + 42 * DAY)).manifest;
  const sha = (m, id) => m.cards.find(c => c.id === id).sha256;
  assert.equal(sha(one, 'n1'), sha(two, 'n1'));
  assert.equal(sha(one, 'n1'), sha(three, 'n1'), 'editing the annotation does not change the card file');
  assert.equal(sha(one, 'd1'), sha(two, 'd1'), 'in the range or out of it');
});

test('round trip into an empty phone', async () => {
  const a = filled();
  const b = new Phone('bbbb');
  const p = await b.restore([await a.backUp(...NOV), await a.backUp(...DEC)]);
  assert.equal(p.counts.fresh, 4);
  assert.equal(p.counts.lacking, 0);
  assert.deepEqual([...b.cards.keys()].sort(), ['d1', 'd2', 'n1', 'n2']);
  for (const [id, card] of a.cards) {
    const { updatedAt, ...mine } = b.cards.get(id), { updatedAt: _, ...theirs } = card;
    const strip = c => ({ ...c, recordings: c.recordings.map(({ sha256, file, bytes, ...r }) => r), photos: c.photos.map(({ sha256, file, bytes, ...r }) => r) });
    assert.deepEqual(strip(mine), strip(theirs));
  }
  assert.equal(await bytes(b.media.get('n1a').blob), 'AUDIO-N1');
  assert.equal(await bytes(b.media.get('d1p').blob), 'PHOTO-D1');
  assert.equal(b.media.get('n1p').blob.type, 'image/jpeg');
  // Restoring the same files again finds nothing to do.
  const again = await b.restore([await a.backUp(...NOV), await a.backUp(...DEC)]);
  assert.ok(again.nothing);
  assert.equal(again.counts.same, 4);
  // And a pack made on the restored phone names the files the same way.
  const back = (await b.backUp(...NOV)).manifest, orig = (await a.backUp(...NOV)).manifest;
  assert.deepEqual(back.cards.map(c => c.sha256).sort(), orig.cards.map(c => c.sha256).sort());
});

test('one pack lost: all the words come back, and restore names the missing days', async () => {
  const a = filled();
  const b = new Phone('bbbb');
  const p = await b.restore([await a.backUp(...DEC)]);
  assert.equal(p.counts.fresh, 4);
  assert.equal(b.cards.get('n1').text, 'november one');
  assert.equal(p.counts.lacking, 3);
  assert.deepEqual(p.lackingDays, ['2026-11-03', '2026-11-05']);
  assert.ok(!b.media.has('n1a'));
  // Adding the missing pack later fills in the sound, and changes nothing else.
  const later = await b.restore([await a.backUp(...NOV)]);
  assert.equal(later.counts.media, 3);
  assert.equal(later.writes.length, 0);
  assert.equal(await bytes(b.media.get('n2a').blob), 'AUDIO-N2');
});

test('restoring only a range of days brings all words but only those days\' recordings and photos', async () => {
  const a = filled();
  const b = new Phone('bbbb');
  const p = await b.restore([await a.backUp('2026-11-01', '2026-12-31')], { range: rangeOf(...DEC) });
  assert.equal(p.counts.fresh, 4);
  assert.equal(p.counts.media, 2);
  assert.equal(p.counts.elsewhere, 3);
  assert.ok(b.media.has('d1p') && !b.media.has('n1a'));
});

test('overlapping ranges are harmless', async () => {
  const a = filled();
  const b = new Phone('bbbb');
  const files = [await a.backUp('2026-11-01', '2026-12-10'), await a.backUp('2026-11-04', '2026-12-31'), await a.backUp(...NOV)];
  const packs = []; for (const f of files) packs.push(await readBackup(f));
  assert.deepEqual(coverage(packs), [{ from: '2026-11-01', to: '2026-12-31' }]);
  const p = await b.restore(files);
  assert.equal(p.counts.fresh, 4);
  assert.equal(p.counts.media, 5);
});

test('an old pack over newer cards: the phone\'s newer copies are kept', async () => {
  const a = filled();
  const old = await a.backUp(...DEC);
  const c = a.cards.get('d2'); c.text = 'still open, and longer now'; c.touchedAt += 3600e3;
  a.note('n1', '#river slow #dusk', T0 + 41 * DAY);
  const before = structuredClone([...a.cards.values()]);
  const p = await a.restore([old]);
  assert.equal(p.counts.kept, 1);
  assert.equal(p.writes.length, 0);
  assert.deepEqual([...a.cards.values()], before);
});

test('an open card that seals between two backups: the sealed copy wins, in any order', async () => {
  const a = filled();
  const open = await a.backUp(...DEC);
  const c = a.cards.get('d2'); c.text = 'sealed at last'; c.touchedAt += 3600e3; c.sealedAt = c.touchedAt + DAY;
  const sealed = await a.backUp(...DEC, T0 + 45 * DAY);
  for (const files of [[open, sealed], [sealed, open]]) {
    const b = new Phone('bbbb');
    await b.restore(files);
    assert.equal(b.cards.get('d2').text, 'sealed at last');
    assert.ok(b.cards.get('d2').sealedAt);
  }
  // A phone holding the open copy takes the sealed one.
  const b = new Phone('bbbb');
  await b.restore([open]);
  const p = await b.restore([sealed]);
  assert.equal(p.counts.updated, 1);
  assert.equal(b.cards.get('d2').text, 'sealed at last');
});

test('an annotation edited after its card was backed up rides along in the next pack', async () => {
  const a = filled();
  const b = new Phone('bbbb');
  await b.restore([await a.backUp(...NOV), await a.backUp(...DEC)]);
  a.note('n1', '#river slow #dusk', T0 + 41 * DAY);
  const p = await b.restore([await a.backUp(...DEC, T0 + 42 * DAY)]);
  assert.equal(p.counts.taken, 1);
  assert.equal(b.cards.get('n1').margin, '#river slow #dusk');
  assert.deepEqual(b.cards.get('n1').marginStamp, { aaaa: 2 });
});

test('the same annotation edited on two devices', async () => {
  assert.equal(compareStamps({ a: 2 }, { a: 2 }), 'same');
  assert.equal(compareStamps({ a: 3 }, { a: 2 }), 'newer');
  assert.equal(compareStamps({ a: 2 }, { a: 2, b: 1 }), 'older');
  assert.equal(compareStamps({ a: 3 }, { a: 2, b: 1 }), 'both');
  const a = filled();
  const b = new Phone('bbbb');
  const base = [await a.backUp(...NOV), await a.backUp(...DEC)];
  await b.restore(base);
  // Only tags differ: combined without asking.
  a.note('n1', '#river slow #dusk', T0 + 41 * DAY);
  b.note('n1', '#river slow #walk', T0 + 42 * DAY);
  let p = await b.restore([await a.backUp(...DEC, T0 + 43 * DAY)]);
  assert.equal(p.counts.merged, 1);
  assert.equal(b.cards.get('n1').margin, '#river slow #walk #dusk');
  assert.deepEqual(b.cards.get('n1').marginStamp, { aaaa: 2, bbbb: 2 });
  // The notes differ: both are kept, the later one first, and the card is listed to look at.
  a.note('n2', 'ask Mei about this', T0 + 41 * DAY);
  b.note('n2', 'for the garden piece #garden', T0 + 42 * DAY);
  p = await b.restore([await a.backUp(...DEC, T0 + 44 * DAY)]);
  assert.equal(p.counts.both, 1);
  assert.deepEqual(p.review, ['n2']);
  assert.equal(b.cards.get('n2').margin, 'for the garden piece #garden\n\nask Mei about this');
  // The merged copy is newer than both, so going back to the first phone it is simply taken.
  const q = await a.restore([await b.backUp(...DEC, T0 + 45 * DAY)]);
  assert.equal(q.counts.taken, 2);
  assert.equal(q.counts.both + q.counts.merged, 0);
  assert.equal(a.cards.get('n2').margin, b.cards.get('n2').margin);
});

test('deleted cards stay gone, unless asked for; nothing on the phone is ever deleted', async () => {
  const a = filled();
  const file = await a.backUp('2026-11-01', '2026-12-31');
  a.remove('n2');
  let p = await a.restore([file]);
  assert.equal(p.counts.gone, 1);
  assert.ok(!a.cards.has('n2'));
  p = await a.restore([file], { bringBack: true });
  assert.equal(a.cards.get('n2').text, 'november two');
  assert.ok(a.media.has('n2a') && !a.deleted.has('n2'));
  // A pack that says a card was deleted elsewhere does not delete it here.
  const b = new Phone('bbbb');
  await b.restore([file]);
  a.remove('d1');
  await b.restore([await a.backUp(...DEC, T0 + 50 * DAY)]);
  assert.ok(b.cards.has('d1'));
});

test('undo puts the phone back as it was', async () => {
  const a = filled();
  const b = new Phone('bbbb');
  b.add('own', T0 + 5 * DAY, { text: 'made here', audio: 'OWN' });
  await b.restore([await a.backUp(...NOV)]);
  b.note('n1', '#mine', T0 + 41 * DAY);
  a.note('n1', '#river slow #theirs and a note', T0 + 42 * DAY);
  const before = structuredClone([...b.cards.values()]), had = [...b.media.keys()];
  await b.restore([await a.backUp(...DEC, T0 + 43 * DAY)]);
  assert.ok(b.media.has('d1p'));
  await undoRestore(b.undo, b.store);
  assert.deepEqual([...b.cards.values()], before);
  assert.deepEqual([...b.media.keys()], had);
});

test('the same card sealed differently in two places: both are kept', async () => {
  const a = filled();
  const b = new Phone('bbbb');
  await b.restore([await a.backUp(...DEC)]);
  const mine = a.cards.get('d2'); mine.text = 'went on here'; mine.touchedAt += 1000; mine.sealedAt = mine.touchedAt + DAY;
  const theirs = b.cards.get('d2'); theirs.text = 'went on there'; theirs.touchedAt += 2000; theirs.sealedAt = theirs.touchedAt + DAY;
  const file = await a.backUp(...DEC, T0 + 46 * DAY);
  const p = await b.restore([file]);
  assert.equal(p.counts.split, 1);
  assert.equal(b.cards.size, 5);
  const twin = [...b.cards.values()].find(c => c.forkOf === 'd2');
  assert.equal(twin.text, 'went on here');
  assert.match(twin.margin, /#from-backup/);
  assert.notEqual(twin.recordings[0].id, 'd2a');
  assert.equal(twin.transcript.live[0].rec, twin.recordings[0].id);
  assert.equal(await bytes(b.media.get(twin.recordings[0].id).blob), 'AUDIO-D2');
  assert.equal(b.cards.get('d2').text, 'went on there');
  assert.equal((await b.restore([file])).counts.split, 0, 'restoring again does not make a third');
});

test('a damaged pack is caught, and a cut-short one is refused', async () => {
  const a = filled();
  const file = await a.backUp(...NOV);
  const raw = new Uint8Array(await file.arrayBuffer());
  const at = Buffer.from(raw).indexOf('AUDIO-N1');
  raw[at] ^= 1;
  const pack = await readBackup(Object.assign(new Blob([raw]), { name: 'hurt.zip' }));
  assert.equal(pack.problems.length, 1);
  assert.match(pack.problems[0], /media\/.* is damaged/);
  const b = new Phone('bbbb');
  const folded = fold([pack]);
  const p = plan(folded, b.state);
  assert.equal(p.counts.fresh, 4);
  assert.equal(p.counts.media, 2, 'the damaged recording is not restored');
  await assert.rejects(readBackup(Object.assign(file.slice(0, file.size - 200), { name: 'short.zip' })), /not a whole zip/);
  await assert.rejects(readBackup(Object.assign(new Blob(['hello']), { name: 'x.txt' })), /not a Nowness backup/);
});

test('a pack from a newer Nowness is refused, not guessed at', async () => {
  const zip = new ZipWriter();
  await zip.add('pack.json', JSON.stringify({ format: 'nowness-pack/2', cards: [] }));
  await assert.rejects(readBackup(Object.assign(zip.finish(), { name: 'future.zip' })), /newer Nowness/);
});

test('fields this version does not know are carried through untouched', async () => {
  const a = filled();
  a.cards.get('n1').parent = 'n0';
  a.cards.get('n1').somethingNew = { later: true };
  const b = new Phone('bbbb');
  await b.restore([await a.backUp(...NOV)]);
  assert.equal(b.cards.get('n1').parent, 'n0');
  assert.deepEqual(b.cards.get('n1').somethingNew, { later: true });
});

test('the size shown before backing up', async () => {
  const a = filled();
  const sizes = new Map([...a.media].map(([id, m]) => [id, m.blob.size]));
  const e = estimate([...a.cards.values()], sizes, rangeOf(...NOV));
  assert.equal(e.cards, 2); assert.equal(e.files, 3); assert.equal(e.all, 4);
  assert.ok(e.bytes > 24);
});

test('mergeMargin without stamps (cards from before stamps)', () => {
  assert.equal(mergeMargin({ text: '' }, { text: '#a' }).how, 'take');
  assert.equal(mergeMargin({ text: '#a' }, { text: '' }).how, 'keep');
  assert.equal(mergeMargin({ text: '#a' }, { text: '#a ' }).how, 'same');
  assert.equal(mergeMargin({ text: 'one' }, { text: 'two' }).how, 'both');
});

// ---------- every format ever written stays restorable ----------
// One small backup of each format lives in tests/packs/. They are never regenerated: a new format adds a file.
const sample = async name => Object.assign(new Blob([await readFile(new URL('./packs/' + name, import.meta.url))]), { name });

test('sample: nowness-pack/1', async () => {
  const b = new Phone('bbbb');
  const p = await b.restore([await sample('pack-1.zip')]);
  assert.equal(p.counts.fresh, 4);
  assert.equal(p.counts.media, 3);
  assert.equal(b.cards.get('n1').margin, '#river slow');
  assert.equal(await bytes(b.media.get('n1a').blob), 'AUDIO-N1');
});

test('sample: nowness/1, the old "export everything" file', async () => {
  const b = new Phone('bbbb');
  const p = await b.restore([await sample('export-1.json')]);
  assert.equal(p.counts.fresh, 2);
  assert.equal(p.counts.media, 2);
  assert.equal(b.cards.get('x1').margin, '#old');
  assert.equal(await bytes(b.media.get('x1a').blob), 'OLD-AUDIO');
  assert.equal(b.media.get('x1p').blob.type, 'image/jpeg');
  assert.ok((await b.restore([await sample('export-1.json')])).nothing);
});

// Used once to make the sample of the current format: node tests/backup.test.mjs --make-sample
if (process.argv.includes('--make-sample')) {
  const file = await filled().backUp(...NOV);
  await writeFile(new URL('./packs/pack-1.zip', import.meta.url), Buffer.from(await file.arrayBuffer()));
}
