// Tests for reading a video's own creation time. Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { videoMade } from '../js/media.js';

const box = (type, body) => { const b = Buffer.alloc(8 + body.length); b.writeUInt32BE(b.length); b.write(type, 4, 'latin1'); body.copy(b, 8); return b; };
const SECS_1904 = 2082844800;
const mvhd0 = secs => { const b = Buffer.alloc(100); b.writeUInt8(0, 0); b.writeUInt32BE(secs, 4); return box('mvhd', b); };
const mvhd1 = secs => { const b = Buffer.alloc(112); b.writeUInt8(1, 0); b.writeBigUInt64BE(BigInt(secs), 4); return box('mvhd', b); };
const when = Date.UTC(2026, 11, 20, 17, 30, 5);

test('creation time from the header, wherever the movie box is', async () => {
  const s = when / 1000 + SECS_1904;
  // moov after a large media box (as an iPhone writes it), version 0 header
  const a = new Blob([box('ftyp', Buffer.from('qt  ')), box('mdat', Buffer.alloc(5000)), box('moov', mvhd0(s))]);
  assert.equal(await videoMade(a), when);
  // moov first, version 1 header, after another child box
  const b = new Blob([box('ftyp', Buffer.from('isom')), box('moov', Buffer.concat([box('udta', Buffer.alloc(20)), mvhd1(s)])), box('mdat', Buffer.alloc(10))]);
  assert.equal(await videoMade(b), when);
});

test('no time when the header has none, or the file is not a movie', async () => {
  assert.equal(await videoMade(new Blob([box('ftyp', Buffer.from('isom')), box('moov', mvhd0(0))])), null);
  assert.equal(await videoMade(new Blob([Buffer.from('not a movie at all')])), null);
});
