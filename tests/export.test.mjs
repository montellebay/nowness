// Tests for export. Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { buildExport, estimate, zipName, FORMAT } from '../js/export/build.js';

const T0 = new Date(2026, 11, 1, 9, 30).getTime();
const DAY = 86400e3;

// Read every file of a zip made by ZipWriter (local headers, stored or deflated).
async function unzip(blob) {
  const b = Buffer.from(await blob.arrayBuffer()), out = new Map();
  let o = 0;
  while (b.readUInt32LE(o) === 0x04034b50) {
    const method = b.readUInt16LE(o + 8), stored = b.readUInt32LE(o + 18), nl = b.readUInt16LE(o + 26), xl = b.readUInt16LE(o + 28);
    const name = b.subarray(o + 30, o + 30 + nl).toString('utf8'), start = o + 30 + nl + xl;
    const data = b.subarray(start, start + stored);
    out.set(name, method === 8 ? inflateRawSync(data) : data);
    o = start + stored;
  }
  return out;
}

const card = (id, at, extra = {}) => ({ id, kind: 'moment', createdAt: at, updatedAt: at, touchedAt: at, margin: '', text: '', recordings: [], photos: [],
  transcript: { live: [], edited: null, tidy: null }, ...extra });

test('an export holds a readable file per card, its recordings and photos beside it, and every card\'s exact fields', async () => {
  const c1 = card('c1', T0, { text: 'by the lake', margin: '#walk',
    recordings: [{ id: 'r1', seq: 1, mime: 'audio/webm;codecs=opus', duration: 48000 }], photos: [{ id: 'p1', seq: 2, mime: 'image/jpeg' }],
    transcript: { live: [{ rec: 'r1', t: 0, text: 'the light went gold' }], edited: null, tidy: null } });
  const c2 = card('c2', T0 + 40 * DAY, { text: 'next year' });
  const blobs = { r1: new Blob(['sound']), p1: new Blob(['picture']) };
  const r = await buildExport([c2, c1], { media: async (kind, id) => blobs[id] || null, now: T0 + 41 * DAY, locale: 'en-US' });
  assert.equal(r.name, 'nowness-export-2026-12-01_to_2027-01-10.zip');
  assert.deepEqual(r.counts, { cards: 2, recordings: 1, photos: 1, missing: 0 });
  const files = await unzip(r.blob);
  assert.deepEqual([...files.keys()].sort(), [
    '2026-12/2026-12-01 0930 by the lake the light.md', '2026-12/media/2026-12-01 0930 clip 1.webm', '2026-12/media/2026-12-01 0930 photo 1.jpg',
    '2027-01/2027-01-10 0930 next year.md', 'README.txt', 'cards.json']);
  const md = files.get('2026-12/2026-12-01 0930 by the lake the light.md').toString();
  assert.match(md, /\[▶ clip 1 · 48 s\]\(media\/2026-12-01%200930%20clip%201\.webm\)\n\nthe light went gold\n\n!\[photo 1\]\(media\/2026-12-01%200930%20photo%201\.jpg\)/);
  assert.match(md, /annotation: #walk/);
  assert.match(md, /Exported from Nowness on 2027-01-11\./);
  assert.equal(files.get('2026-12/media/2026-12-01 0930 clip 1.webm').toString(), 'sound');
  const json = JSON.parse(files.get('cards.json'));
  assert.equal(json.format, FORMAT);
  assert.deepEqual(json.cards.map(c => c.id), ['c1', 'c2']);
  assert.equal(json.cards[0].updatedAt, undefined);
});

test('recordings can be left out, and files not on the phone are named in the card file', async () => {
  const c1 = card('c1', T0, { recordings: [{ id: 'r1', mime: 'audio/webm', duration: 1000 }], photos: [{ id: 'p1', mime: 'image/jpeg' }, { id: 'p2', mime: 'image/jpeg' }] });
  const r = await buildExport([c1], { media: async (kind, id) => id === 'p1' ? new Blob(['x']) : id === 'r1' ? new Blob(['s']) : null, audio: false, locale: 'en-US' });
  assert.deepEqual(r.counts, { cards: 1, recordings: 0, photos: 1, missing: 1 });
  const files = await unzip(r.blob);
  const md = [...files].find(([k]) => k.endsWith('.md'))[1].toString();
  assert.match(md, /▶ clip 1 · 1 s \(not in this export\)/);
  assert.match(md, /photo 2 \(not on the phone this was exported from\)/);
  assert.ok(![...files.keys()].some(k => k.endsWith('.webm')));
});

test('two cards made in the same minute never share a file name', async () => {
  const a = card('aaaa1111', T0, { text: 'same', photos: [{ id: 'p1', mime: 'image/jpeg' }] });
  const b = card('bbbb2222', T0, { text: 'same', photos: [{ id: 'p2', mime: 'image/jpeg' }] });
  const r = await buildExport([a, b], { media: async () => new Blob(['x']) });
  const names = [...(await unzip(r.blob)).keys()];
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.includes('2026-12/2026-12-01 0930 same 2222.md'));
  assert.ok(names.includes('2026-12/media/2026-12-01 0930 photo 1 2222.jpg'));
});

test('the size shown before exporting', () => {
  const c = card('c1', T0, { recordings: [{ id: 'r1' }], photos: [{ id: 'p1' }] });
  const sizes = new Map([['r1', 1000], ['p1', 500]]);
  assert.equal(estimate([c], sizes).files, 2);
  assert.equal(estimate([c], sizes, { audio: false }).files, 1);
  assert.equal(zipName('2026-12-01', '2026-12-01'), 'nowness-export-2026-12-01.zip');
});

test('a video sits among the photos: its own name and number, a play link with its length, no picture', async () => {
  const c1 = card('c1', T0, { photos: [
    { id: 'p1', seq: 1, mime: 'image/jpeg' }, { id: 'v1', seq: 2, mime: 'video/quicktime', duration: 12400 }, { id: 'p2', seq: 3, mime: 'image/jpeg' }] });
  const r = await buildExport([c1], { media: async (kind, id) => new Blob([id]), locale: 'en-US' });
  const files = await unzip(r.blob);
  assert.deepEqual([...files.keys()].filter(k => k.includes('/media/')).sort(), [
    '2026-12/media/2026-12-01 0930 photo 1.jpg', '2026-12/media/2026-12-01 0930 photo 2.jpg', '2026-12/media/2026-12-01 0930 video 1.mov']);
  const md = [...files].find(([k]) => k.endsWith('.md'))[1].toString();
  assert.match(md, /!\[photo 1\]\([^)]*photo%201\.jpg\)\n\n\[▶ video 1 · 12 s\]\(media\/2026-12-01%200930%20video%201\.mov\)\n\n!\[photo 2\]/);
});

test('a title heads the card file and names it; a card without one is as before', async () => {
  const { printName, printOf } = await import('../js/drive/print.js');
  const { hasContent, cleanTitle } = await import('../js/format.js');
  const { bodyOf } = await import('../js/versions.js');
  const plain = card('c1', T0, { text: 'walked down to the lake before breakfast' }), titled = { ...plain, title: 'the lake: a longer title, kept whole 桂花' };
  assert.equal(printName(plain), '2026-12-01 0930 walked down to the lake');
  assert.equal(printName(titled), '2026-12-01 0930 the lake a longer title, kept whole 桂花');
  const top = c => printOf(c, () => null, { locale: 'en-US' }).split('\n').slice(0, 5).map(s => s.replace(/\u202f/g, ' '));
  assert.deepEqual(top(plain).slice(0, 3), ['# Tuesday, December 1, 2026 · 9:30 AM', '', 'walked down to the lake before breakfast']);
  assert.deepEqual(top(titled), ['# the lake: a longer title, kept whole 桂花', '', 'Tuesday, December 1, 2026 · 9:30 AM', '', 'walked down to the lake before breakfast']);
  assert.notEqual(bodyOf(plain), bodyOf(titled));   // a new title is a change other phones must get
  assert.equal(hasContent(card('c2', T0, { title: 'only a title' })), true);
  assert.equal(cleanTitle('  two\n lines '), 'two lines');
});
