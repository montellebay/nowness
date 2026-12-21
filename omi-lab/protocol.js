// Pure helpers for the Omi pendant protocol. No Bluetooth, no DOM, so they can be tested in Node.
// Source of truth: BasedHardware/omi app/lib/services/devices/{models.dart,ring_protocol.dart,
// connectors/omi_connection.dart} and omi/firmware/omi/src/lib/core/button.c (read 2026-12-20).

export const UUID = {
  omiService: '19b10000-e8f2-537e-4f6c-d104768a1214',
  audioData: '19b10001-e8f2-537e-4f6c-d104768a1214',
  audioCodec: '19b10002-e8f2-537e-4f6c-d104768a1214',
  buttonService: '23ba7924-0000-1000-7450-346eac492e92',
  buttonTrigger: '23ba7925-0000-1000-7450-346eac492e92',
  storageService: '30295780-4301-eabd-2904-2849adfeae43',
  storageData: '30295781-4301-eabd-2904-2849adfeae43',    // commands in, notifications out
  storageStatus: '30295782-4301-eabd-2904-2849adfeae43',  // 16-byte status read
  speakerService: 'cab1ab95-2ea5-4f4d-bb56-874b72cfc984',
  speakerData: 'cab1ab96-2ea5-4f4d-bb56-874b72cfc984',    // haptic: write 1/2/3
  settingsService: '19b10010-e8f2-537e-4f6c-d104768a1214',
  settingsMute: '19b10015-e8f2-537e-4f6c-d104768a1214',   // read only here
  timeService: '19b10030-e8f2-537e-4f6c-d104768a1214',
  timeWrite: '19b10031-e8f2-537e-4f6c-d104768a1214',      // 4-byte little-endian epoch seconds
  timeRead: '19b10032-e8f2-537e-4f6c-d104768a1214',
  batteryService: 0x180f,
  batteryLevel: 0x2a19,
  infoService: 0x180a,
  modelNumber: 0x2a24,
  firmwareRevision: 0x2a26,
  hardwareRevision: 0x2a27,
  manufacturer: 0x2a29,
};

export const CODECS = {
  0: { name: 'PCM 16 kHz', kind: 'pcm', rate: 16000 },
  1: { name: 'PCM 8 kHz', kind: 'pcm', rate: 8000 },
  10: { name: 'mu-law 16 kHz', kind: 'unsupported', rate: 16000 },
  11: { name: 'mu-law 8 kHz', kind: 'unsupported', rate: 8000 },
  20: { name: 'Opus 16 kHz', kind: 'opus', rate: 16000 },
  21: { name: 'Opus 16 kHz (320-sample frames)', kind: 'opus', rate: 16000 },
};

// Button notification: first byte (firmware button.c).
export const BUTTON = { 1: 'single tap', 2: 'double tap', 3: 'long tap', 4: 'press', 5: 'release' };

// Ring-buffer storage (firmware 3.0.20+).
export const RING = {
  recordSize: 444,
  timestampBytes: 4,
  notifyAck: 0x01, notifyInfo: 0x02, notifyData: 0x03, notifyDone: 0x04, notifyReadBegin: 0x05,
  cmdInfo: 0x10, cmdRead: 0x11, cmdStop: 0x03, cmdClear: 0x13, cmdAdvanceId: 0x15,
  uptimeFlag: 0x80000000,
};

// Which storage protocol a firmware revision speaks (same rule as the Omi app).
export function storageProtocol(version) {
  // A '+build' suffix (e.g. 3.0.26+nw0, a custom build) does not change the protocol: ignore it, as the Omi app does.
  const m = /^([0-9]+)\.([0-9]+)\.([0-9]+)(\+[0-9A-Za-z.-]+)?$/.exec(version || '');
  if (!m) return null;
  const [major, minor, patch] = [+m[1], +m[2], +m[3]];
  if (major > 3 || (major === 3 && (minor > 0 || patch >= 20))) return 'ring';
  if (major === 3 && patch >= 17) return 'multi-file';
  return 'legacy';
}

const u8 = (v) => (v instanceof Uint8Array ? v : new Uint8Array(v.buffer ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : v));
const view = (v) => { const b = u8(v); return new DataView(b.buffer, b.byteOffset, b.byteLength); };
const u64 = (dv, o) => Number(dv.getBigUint64(o, false));

// 16-byte status read, four little-endian u32.
export function parseStatus(value) {
  const b = u8(value);
  if (b.length < 16) return null;
  const dv = view(b);
  return {
    usedBytes: dv.getUint32(0, true),
    unreadPackets: dv.getUint32(4, true),
    freeBytes: dv.getUint32(8, true),
    rtcValid: dv.getUint32(12, true),
  };
}

export function parseInfo(value) {
  const b = u8(value);
  if (b.length < 31 || b[0] !== RING.notifyInfo) return null;
  const dv = view(b);
  return {
    readSeq: u64(dv, 1),
    writeSeq: u64(dv, 9),
    capacityPackets: dv.getUint32(17, false),
    droppedPackets: u64(dv, 21),
    packetSize: dv.getUint16(29, false),
    caps: b.length >= 32 ? b[31] : 0,
    ringId: b.length >= 41 ? u64(dv, 33) : null,   // rounded (too big for a Number); compare ringKey instead
    ringKey: b.length >= 41 ? dv.getBigUint64(33, false).toString(16).padStart(16, '0') : null,
  };
}

export function parseReadBegin(value) {
  const b = u8(value);
  if (b.length < 13 || b[0] !== RING.notifyReadBegin) return null;
  const dv = view(b);
  return { startSeq: u64(dv, 1), packetCount: dv.getUint32(9, false) };
}

export function parseDone(value) {
  const b = u8(value);
  if (b.length < 10 || b[0] !== RING.notifyDone) return null;
  const dv = view(b);
  return { status: b[1], nextSeq: u64(dv, 2) };
}

export function encodeRead(startSeq, packetCount) {
  const has = packetCount > 0;
  const dv = new DataView(new ArrayBuffer(has ? 13 : 9));
  dv.setUint8(0, RING.cmdRead);
  dv.setBigUint64(1, BigInt(startSeq), false);
  if (has) dv.setUint32(9, packetCount, false);
  return new Uint8Array(dv.buffer);
}

// Free everything before newReadSeq, but only while the pendant still holds the same ring (firmware sd_ring_advance_id).
// It refuses with status 11 if the storage was cleared or repaired since ringKey was read.
export function encodeAdvanceId(ringKey, newReadSeq) {
  const dv = new DataView(new ArrayBuffer(17));
  dv.setUint8(0, RING.cmdAdvanceId);
  dv.setBigUint64(1, BigInt('0x' + ringKey), false);
  dv.setBigUint64(9, BigInt(newReadSeq), false);
  return new Uint8Array(dv.buffer);
}

// Clip start marker, written by the Nowness firmware builds from 3.0.26+nw2 (transport.c clip_marker): an entry laid
// out as an Opus packet no decoder accepts (code 3 with a frame count of 0), then "NW", type 1, version 0.
// It sits right before the first audio frame recorded after power-on or after stopped -> recording.
export const CLIP_MARKER = Uint8Array.of(0x03, 0x00, 0x4e, 0x57, 0x01, 0x00);
export const isClipMarker = (entry) => entry.length === CLIP_MARKER.length && CLIP_MARKER.every((x, i) => entry[i] === x);

// One 444-byte record: 4-byte big-endian timestamp, then [size][frame]... with zero padding.
// `markers` lists, for each clip start marker, the index in `frames` of the audio frame it stands before.
export function parseRecord(record) {
  const b = u8(record);
  const raw = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
  const uptime = (raw & RING.uptimeFlag) !== 0;
  const frames = [], markers = [];
  let off = RING.timestampBytes;
  const end = RING.recordSize;
  while (off < end - 1) {
    const size = b[off];
    if (size === 0) { off += 1; continue; }
    if (off + 1 + size >= end) break; // firmware overflow rule: frame continues in the next record
    const entry = b.slice(off + 1, off + 1 + size);
    if (isClipMarker(entry)) markers.push(frames.length); else frames.push(entry);
    off += size + 1;
  }
  return { timestamp: uptime ? 0 : raw, uptime, uptimeSeconds: uptime ? raw & 0x7fffffff : 0, frames, markers };
}

// Splits a byte stream into fixed 444-byte records. Leftover bytes wait for the next chunk.
export class RecordAssembler {
  constructor() { this.buf = new Uint8Array(0); }
  append(bytes) {
    const b = u8(bytes);
    const next = new Uint8Array(this.buf.length + b.length);
    next.set(this.buf); next.set(b, this.buf.length);
    this.buf = next;
    const out = [];
    let pos = 0;
    while (this.buf.length - pos >= RING.recordSize) { out.push(this.buf.slice(pos, pos + RING.recordSize)); pos += RING.recordSize; }
    this.buf = this.buf.slice(pos);
    return out;
  }
  get pending() { return this.buf.length; }
}

// Duration of one Opus packet in 48 kHz samples, from its TOC byte (RFC 6716 section 3.1).
export function opusPacketSamples48k(packet) {
  const p = u8(packet);
  if (!p.length) return 0;
  const toc = p[0];
  const config = toc >> 3;
  let frame; // samples at 48 kHz
  if (config < 12) frame = [480, 960, 1920, 2880][config & 3];
  else if (config < 16) frame = [480, 960][config & 1];
  else frame = [120, 240, 480, 960][config & 3];
  const code = toc & 3;
  let count = code === 0 ? 1 : code === 3 ? (p.length > 1 ? p[1] & 0x3f : 0) : 2;
  return frame * count;
}

// A frame the CV1 writer could have stored: CELT, 20 ms, mono, one frame (ring_protocol.dart LegacyRingFrames).
export function frameLooksValid(frame) {
  const f = u8(frame);
  if (f.length < 2 || f.length > 160) return false;
  const config = f[0] >> 3;
  return config >= 16 && (config & 3) === 3 && (f[0] & 7) === 0;
}

// ---- Ogg Opus file writer, so recordings play in the browser without decoding here ----

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? ((r << 1) ^ 0x04c11db7) >>> 0 : (r << 1) >>> 0;
    t[i] = r >>> 0;
  }
  return t;
})();

export function oggCrc(bytes) {
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0;
  return crc >>> 0;
}

function oggPage(packets, { granule, serial, seq, bos = false, eos = false }) {
  const lacing = [];
  for (const p of packets) {
    let n = p.length;
    while (n >= 255) { lacing.push(255); n -= 255; }
    lacing.push(n);
  }
  const bodyLen = packets.reduce((a, p) => a + p.length, 0);
  const page = new Uint8Array(27 + lacing.length + bodyLen);
  const dv = new DataView(page.buffer);
  page.set([0x4f, 0x67, 0x67, 0x53], 0); // "OggS"
  page[4] = 0;
  page[5] = (bos ? 2 : 0) | (eos ? 4 : 0);
  dv.setBigUint64(6, BigInt(granule), true);
  dv.setUint32(14, serial, true);
  dv.setUint32(18, seq, true);
  dv.setUint32(22, 0, true);
  page[26] = lacing.length;
  page.set(lacing, 27);
  let off = 27 + lacing.length;
  for (const p of packets) { page.set(p, off); off += p.length; }
  dv.setUint32(22, oggCrc(page), true);
  return page;
}

// packets: array of Opus packets (Uint8Array), mono. Returns a Blob-ready Uint8Array.
export function buildOggOpus(packets, { inputRate = 16000, serial = 0x4f4d4931 } = {}) {
  const head = new Uint8Array(19);
  const hv = new DataView(head.buffer);
  head.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64]); // "OpusHead"
  head[8] = 1; head[9] = 1; // version, channels
  hv.setUint16(10, 0, true); // pre-skip
  hv.setUint32(12, inputRate, true);
  hv.setInt16(16, 0, true); // gain
  head[18] = 0; // mapping family
  const vendor = new TextEncoder().encode('omi-lab');
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  const tv = new DataView(tags.buffer);
  tags.set([0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73]); // "OpusTags"
  tv.setUint32(8, vendor.length, true);
  tags.set(vendor, 12);
  tv.setUint32(12 + vendor.length, 0, true);

  const pages = [oggPage([head], { granule: 0, serial, seq: 0, bos: true }), oggPage([tags], { granule: 0, serial, seq: 1 })];
  let seq = 2, granule = 0;
  const per = 50;
  for (let i = 0; i < packets.length; i += per) {
    const group = packets.slice(i, i + per).map(u8);
    for (const p of group) granule += opusPacketSamples48k(p);
    pages.push(oggPage(group, { granule, serial, seq: seq++, eos: i + per >= packets.length }));
  }
  if (!packets.length) pages.push(oggPage([], { granule: 0, serial, seq: seq++, eos: true }));
  const total = pages.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of pages) { out.set(p, off); off += p.length; }
  return out;
}

// pcm: Int16 little-endian bytes, mono.
export function buildWav(pcmChunks, rate) {
  const len = pcmChunks.reduce((a, c) => a + c.length, 0);
  const out = new Uint8Array(44 + len);
  const dv = new DataView(out.buffer);
  const s = (o, t) => [...t].forEach((c, i) => (out[o + i] = c.charCodeAt(0)));
  s(0, 'RIFF'); dv.setUint32(4, 36 + len, true); s(8, 'WAVE'); s(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  s(36, 'data'); dv.setUint32(40, len, true);
  let off = 44;
  for (const c of pcmChunks) { out.set(u8(c), off); off += c.length; }
  return out;
}

// Groups ring records into stretches: a new stretch starts when the clock jumps by more than gapSeconds
// (or goes backwards). Records without a usable time stay with the stretch before them.
export function groupStretches(records, gapSeconds) {
  const out = [];
  let cur = null, lastTs = 0;
  for (const r of records) {
    const ts = r.timestamp;
    const jump = ts && lastTs && (ts - lastTs > gapSeconds || ts < lastTs);
    if (!cur || jump) { cur = { start: ts || 0, end: ts || 0, records: [] }; out.push(cur); }
    cur.records.push(r);
    if (ts) { if (!cur.start) cur.start = ts; cur.end = ts; lastTs = ts; }
  }
  return out;
}
