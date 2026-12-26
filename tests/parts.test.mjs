// Tests for taking one part off a card (js/parts.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { dropClip, keepWords, noteDropped } from '../js/parts.js';
import { partsOf } from '../js/drive/print.js';

const reads = c => partsOf(c).map(p => p.kind === 'words' ? p.text : p.item.id);
const now = () => ({ id: 'c', createdAt: 5, recordings: [{ id: 'a', seq: 1, startedAt: 10 }, { id: 'b', seq: 3, startedAt: 30 }], photos: [{ id: 'p', seq: 2 }],
  writings: [{ id: 'w', seq: 4, text: 'typed' }],
  transcript: { live: [{ rec: 'a', t: 0, text: 'one' }, { rec: 'b', t: 0, text: 'two' }], edited: [{ rec: 'a', t: 0, text: 'ONE' }, { rec: 'b', t: 0, text: 'two' }] } });

test('words only: the clip goes and its words stay in its place', () => {
  const c = now();
  assert.equal(keepWords(c, 'a', 'ONE'), true);
  assert.deepEqual(reads(c), ['ONE', 'p', 'b', 'two', 'typed']);
  assert.deepEqual(c.transcript.live.map(w => w.rec), ['b']);
  assert.deepEqual(c.writings.at(-1), { id: 'aw', seq: 1, at: 10, text: 'ONE', from: 'voice' });
});

test('words only does nothing to a clip without words', () => {
  const c = now();
  assert.equal(keepWords(c, 'a', '  '), false);
  assert.deepEqual(c, now());
});

test('delete: the clip goes with its words, everything else stays in order', () => {
  const c = now();
  dropClip(c, 'b');
  assert.deepEqual(reads(c), ['a', 'ONE', 'p', 'typed']);
});

test('an older card keeps every photo and word when a clip is taken off', () => {
  const old = { id: 'c', createdAt: 5, recordings: [{ id: 'a' }, { id: 'b' }], photos: [{ id: 'during', rec: 'a', t: 50 }, { id: 'loose' }],
    writings: [{ id: 'w', seq: 1, text: 'typed' }],
    transcript: { live: [{ rec: 'a', t: 0, text: 'one' }, { rec: 'b', t: 0, text: 'two' }, { rec: 'x', t: 0, text: 'lost' }], edited: null } };
  dropClip(old, 'a');
  assert.deepEqual(reads(old), ['loose', 'during', 'b', 'two', 'lost', 'typed']);
  assert.equal(old.writings.some(w => w.text === 'lost'), true);
});

test('the fingerprints of dropped files are listed once', () => {
  const c = now();
  noteDropped(c, 'x'); noteDropped(c, 'x'); noteDropped(c, null);
  assert.deepEqual(c.dropped, ['x']);
});
