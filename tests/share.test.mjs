// Tests for how one share from another app is split into a card's parts. Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { shareParts, isClip, clipParts } from '../js/media.js';

const file = (name, type) => new File([new Uint8Array([1, 2, 3])], name, { type });

test('an Omi audio share is one clip, nothing else', () => {
  const wav = file('recording.wav', 'audio/wav');
  const p = shareParts({ at: 5, files: [wav], title: '', text: '', url: '' });
  assert.deepEqual([p.at, p.pictures, p.audio, p.textFiles, p.words], [5, [], [wav], [], []]);
});

test('an Omi transcript file is one text file; its subject (title) is not added', () => {
  const txt = file('2026-12-20 1432 Walk by the lake.txt', 'text/plain');
  const p = shareParts({ at: 1, files: [txt], title: 'Walk by the lake', text: '', url: '' });
  assert.deepEqual([p.audio, p.textFiles, p.words], [[], [txt], []]);
});

test('a .txt file without a type counts as text; other files are pictures', () => {
  const t = file('notes.txt', ''), jpg = file('a.jpg', 'image/jpeg'), mov = file('b.mov', 'video/quicktime');
  const p = shareParts({ files: [jpg, t, mov] });
  assert.deepEqual([p.pictures, p.textFiles], [[jpg, mov], [t]]);
});

test('shared text, then the link only when the text does not hold it, title only when nothing else came', () => {
  assert.deepEqual(shareParts({ text: ' hello ', url: 'https://h.omi.me/x', title: 'T' }).words, ['hello', 'https://h.omi.me/x']);
  assert.deepEqual(shareParts({ text: 'see https://h.omi.me/x', url: 'https://h.omi.me/x' }).words, ['see https://h.omi.me/x']);
  assert.deepEqual(shareParts({ title: 'Only a title' }).words, ['Only a title']);
  assert.deepEqual(shareParts({ title: 'T', files: [file('a.wav', 'audio/wav')] }).words, []);
});

test('an inbox entry from the older version (a bare file) still works', () => {
  const jpg = file('a.jpg', 'image/jpeg');
  assert.deepEqual(shareParts(jpg).pictures, [jpg]);
});

test('a MyOmi clip brings its time and words; an ordinary share is never taken for one', () => {
  const ogg = file('myomi-2026-12-21-15-30.ogg', 'audio/ogg');
  const share = { at: 9, files: [ogg], title: '', text: '', url: '', clip: { id: 'c1', startedAt: 5000, phrases: [{ t: 0, text: '你好', lang: 'zh-TW' }, { t: 1200, text: 'okay', lang: 'zh-TW' }] } };
  assert.equal(isClip(share), true);
  assert.equal(isClip({ at: 1, files: [ogg] }), false); assert.equal(isClip(ogg), false); assert.equal(isClip({ ...share, files: [] }), false);
  const { recording, phrases } = clipParts(share, { rec: 'r', seq: 1, duration: 2000 });
  assert.deepEqual([recording.id, recording.startedAt, recording.sharedAt, recording.duration, recording.lang], ['r', 5000, 9, 2000, 'zh-TW']);
  assert.deepEqual(phrases[1], { rec: 'r', t: 1200, text: 'okay', lang: 'zh-TW', source: 'whisper' });
  assert.equal(clipParts({ ...share, clip: { id: 'c', startedAt: null, phrases: [] } }, { rec: 'r', seq: 1, duration: 1 }).recording.lang, null);
});
