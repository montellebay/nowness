// Tests for omi-lab/protocol.js. Needs ffmpeg on PATH for the audio round trip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  RING, storageProtocol, parseStatus, parseInfo, parseDone, parseReadBegin, encodeRead, parseRecord,
  RecordAssembler, opusPacketSamples48k, frameLooksValid, buildOggOpus, buildWav, oggCrc, groupStretches,
} from '../omi-lab/protocol.js';

const dir = mkdtempSync(join(tmpdir(), 'omilab-'));

// Pull the audio packets out of an Ogg Opus file (skips OpusHead and OpusTags).
function oggPackets(buf) {
  const packets = [];
  let pos = 0, cur = [];
  while (pos < buf.length) {
    assert.equal(buf.toString('latin1', pos, pos + 4), 'OggS');
    const n = buf[pos + 26];
    const lacing = buf.subarray(pos + 27, pos + 27 + n);
    let off = pos + 27 + n;
    for (const l of lacing) {
      cur.push(buf.subarray(off, off + l)); off += l;
      if (l < 255) { packets.push(Buffer.concat(cur)); cur = []; }
    }
    pos = off;
  }
  return packets.slice(2).map((p) => new Uint8Array(p));
}

// Pack frames the way the CV1 firmware does: [ts:4 BE][size][frame]... zero padded to 444 bytes.
function packRecords(frames, ts0) {
  const recs = [];
  let rec = null, off = 0, i = 0;
  const start = () => { rec = new Uint8Array(RING.recordSize); new DataView(rec.buffer).setUint32(0, ts0 + recs.length, false); off = 4; };
  start();
  while (i < frames.length) {
    const f = frames[i];
    if (off + 1 + f.length >= RING.recordSize) { recs.push(rec); start(); continue; }
    rec[off] = f.length; rec.set(f, off + 1); off += f.length + 1; i++;
  }
  recs.push(rec);
  return recs;
}

let frames;
test('ffmpeg makes 20 ms CELT frames like the pendant', () => {
  const src = join(dir, 'src.ogg');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=16000:duration=3',
    '-ac', '1', '-c:a', 'libopus', '-application', 'lowdelay', '-frame_duration', '20', '-b:a', '32k', '-vbr', 'off', src]);
  frames = oggPackets(readFileSync(src));
  assert.ok(frames.length >= 149 && frames.length <= 151, `got ${frames.length}`);
  for (const f of frames) assert.equal(opusPacketSamples48k(f), 960);
  assert.ok(frames.every(frameLooksValid));
});

test('records survive any chunking and give back the same frames', () => {
  const recs = packRecords(frames, 1766275200);
  const stream = Buffer.concat(recs.map((r) => Buffer.from(r)));
  for (const size of [1, 7, 180, 244, 444, 509, 1000]) {
    const asm = new RecordAssembler();
    const out = [];
    for (let p = 0; p < stream.length; p += size) out.push(...asm.append(stream.subarray(p, p + size)));
    assert.equal(asm.pending, 0);
    assert.equal(out.length, recs.length);
    const got = out.map(parseRecord).flatMap((r) => r.frames);
    assert.equal(got.length, frames.length);
    got.forEach((f, i) => assert.deepEqual(f, frames[i]));
  }
  assert.equal(parseRecord(recs[0]).timestamp, 1766275200);
});

test('uptime-flagged timestamps are not treated as clock time', () => {
  const rec = new Uint8Array(RING.recordSize);
  new DataView(rec.buffer).setUint32(0, 0x80000000 | 1234, false);
  const r = parseRecord(rec);
  assert.equal(r.timestamp, 0); assert.equal(r.uptime, true); assert.equal(r.uptimeSeconds, 1234); assert.equal(r.frames.length, 0);
});

test('Ogg Opus file decodes in ffmpeg with the right length', () => {
  const file = join(dir, 'out.ogg');
  writeFileSync(file, buildOggOpus(frames));
  const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString());
  assert.ok(Math.abs(dur - frames.length * 0.02) < 0.05, `duration ${dur}`);
  const err = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  assert.equal(err, '');
});

test('Ogg CRC matches the known value for "OggS" header bytes', () => {
  // Reference: CRC of the ASCII string "123456789" with the Ogg polynomial is 0x89a1897f.
  assert.equal(oggCrc(new TextEncoder().encode('123456789')), 0x89a1897f);
});

test('WAV writer makes a valid file', () => {
  const file = join(dir, 'pcm.wav');
  const pcm = new Uint8Array(16000 * 2);
  writeFileSync(file, buildWav([pcm.subarray(0, 16000), pcm.subarray(16000)], 16000));
  const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString());
  assert.ok(Math.abs(dur - 1) < 0.01, `duration ${dur}`); // 32,000 bytes of 16-bit audio at 16 kHz = 1 s
});

test('status, info, read-begin, done and read command bytes', () => {
  const s = new Uint8Array(16); const sv = new DataView(s.buffer);
  sv.setUint32(0, 1000, true); sv.setUint32(4, 25, true); sv.setUint32(8, 9000, true); sv.setUint32(12, 1, true);
  assert.deepEqual(parseStatus(s), { usedBytes: 1000, unreadPackets: 25, freeBytes: 9000, rtcValid: 1 });

  const i = new Uint8Array(41); const iv = new DataView(i.buffer);
  i[0] = 2; iv.setBigUint64(1, 100n); iv.setBigUint64(9, 350n); iv.setUint32(17, 20000); iv.setBigUint64(21, 3n); iv.setUint16(29, 444); i[31] = 0x0f; iv.setBigUint64(33, 77n);
  assert.deepEqual(parseInfo(i), { readSeq: 100, writeSeq: 350, capacityPackets: 20000, droppedPackets: 3, packetSize: 444, caps: 15, ringId: 77, ringKey: '000000000000004d' });
  assert.equal(parseInfo(i.subarray(0, 31)).ringId, null);

  const b = new Uint8Array(13); const bv = new DataView(b.buffer); b[0] = 5; bv.setBigUint64(1, 100n); bv.setUint32(9, 250);
  assert.deepEqual(parseReadBegin(b), { startSeq: 100, packetCount: 250 });
  const d = new Uint8Array(10); d[0] = 4; d[1] = 0; new DataView(d.buffer).setBigUint64(2, 350n);
  assert.deepEqual(parseDone(d), { status: 0, nextSeq: 350 });

  assert.deepEqual([...encodeRead(258, 1000)], [0x11, 0, 0, 0, 0, 0, 0, 1, 2, 0, 0, 0x03, 0xe8]);
  assert.equal(encodeRead(5, 0).length, 9);
});

test('firmware versions map to the storage protocol like the Omi app', () => {
  assert.equal(storageProtocol('3.0.20'), 'ring');
  assert.equal(storageProtocol('3.1.0'), 'ring');
  assert.equal(storageProtocol('3.0.18'), 'multi-file');
  assert.equal(storageProtocol('2.0.10'), 'legacy');
  assert.equal(storageProtocol('v3.0.20'), null);
  assert.equal(storageProtocol('3.0.26+nw0'), 'ring');
});

test('stretches split on clock gaps only', () => {
  const r = (timestamp) => ({ timestamp, frames: [] });
  const g = groupStretches([r(100), r(101), r(0), r(103), r(200), r(201), r(150)], 30);
  assert.deepEqual(g.map((s) => [s.start, s.end, s.records.length]), [[100, 103, 4], [200, 201, 2], [150, 150, 1]]);
});
