// A small zip writer and reader, with no library.
// Writer: text is compressed with the browser's CompressionStream, audio and photos are stored as they are,
// and the zip is one Blob made of pieces, so a large pack never sits in memory at once.
// Reader: reads only the end of the file to find what is inside, then each file on request.

const enc = new TextEncoder();
const dec = new TextDecoder();

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export async function sha256(data) {
  const buf = data instanceof Blob ? await data.arrayBuffer() : data;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return [...h].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Both fingerprints of a Blob in one read: sha256 names the file, crc is what the zip itself needs.
export async function fingerprint(blob) {
  const b = new Uint8Array(await blob.arrayBuffer());
  return { sha256: await sha256(b.buffer), crc: crc32(b) };
}

const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
const canDeflate = typeof CompressionStream === 'function';

function dosTime(d) {
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}

const LIMIT = 0xffffffff;

export class ZipWriter {
  constructor(when = new Date()) { this.parts = []; this.entries = []; this.offset = 0; this.when = dosTime(when); this.names = new Set(); }
  has(name) { return this.names.has(name); }

  // Add a file. `data` is a string, bytes or a Blob. Returns its sha256 and size.
  // `known` may carry { sha256, crc } worked out earlier for a Blob, so it is not read again.
  async add(name, data, { compress = typeof data === 'string', known } = {}) {
    if (this.names.has(name)) throw new Error('twice in one pack: ' + name);
    let raw = null, blob = null, size, crc, sha;
    if (data instanceof Blob) {
      blob = data; size = blob.size;
      if (known?.sha256 && known.crc != null) { sha = known.sha256; crc = known.crc; }
      else { const b = new Uint8Array(await blob.arrayBuffer()); crc = crc32(b); sha = await sha256(b.buffer); }
    } else {
      raw = typeof data === 'string' ? enc.encode(data) : data; size = raw.length;
      crc = crc32(raw); sha = await sha256(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    }
    let method = 0, body = blob || raw;
    if (compress && raw && canDeflate && size > 64) {
      const packed = await through(raw, new CompressionStream('deflate-raw'));
      if (packed.length < size) { method = 8; body = packed; }
    }
    const stored = body instanceof Blob ? body.size : body.length;
    const nameBytes = enc.encode(name);
    if (size >= LIMIT || this.offset + stored >= LIMIT) throw new Error('this backup is too large for one file; choose a shorter range');
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, method, true);
    h.setUint16(10, this.when.time, true); h.setUint16(12, this.when.date, true);
    h.setUint32(14, crc, true); h.setUint32(18, stored, true); h.setUint32(22, size, true); h.setUint16(26, nameBytes.length, true);
    this.parts.push(h.buffer, nameBytes, body);
    this.entries.push({ nameBytes, method, crc, stored, size, offset: this.offset });
    this.offset += 30 + nameBytes.length + stored;
    this.names.add(name);
    return { sha256: sha, crc, bytes: size };
  }

  finish(type = 'application/zip') {
    const start = this.offset;
    let len = 0;
    for (const e of this.entries) {
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, e.method, true);
      c.setUint16(12, this.when.time, true); c.setUint16(14, this.when.date, true);
      c.setUint32(16, e.crc, true); c.setUint32(20, e.stored, true); c.setUint32(24, e.size, true); c.setUint16(28, e.nameBytes.length, true);
      c.setUint32(42, e.offset, true);
      this.parts.push(c.buffer, e.nameBytes);
      len += 46 + e.nameBytes.length;
    }
    if (this.entries.length >= 0xffff) throw new Error('too many files for one backup; choose a shorter range');
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, this.entries.length, true); end.setUint16(10, this.entries.length, true);
    end.setUint32(12, len, true); end.setUint32(16, start, true);
    this.parts.push(end.buffer);
    return new Blob(this.parts, { type });
  }
}

// Open a zip held in a Blob (a picked file). Throws a plain message if it is not a whole zip.
export async function openZip(blob) {
  const broken = () => new Error('this file is not a whole zip (it may have been cut short while copying)');
  const tailLen = Math.min(blob.size, 22 + 0xffff);
  const tail = new Uint8Array(await blob.slice(blob.size - tailLen).arrayBuffer());
  let at = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 5 && tail[i + 3] === 6) { at = i; break; }
  if (at < 0) throw broken();
  const end = new DataView(tail.buffer, at, 22);
  const count = end.getUint16(10, true), size = end.getUint32(12, true), start = end.getUint32(16, true);
  if (start + size > blob.size) throw broken();
  const cd = new DataView(await blob.slice(start, start + size).arrayBuffer());
  const files = new Map();
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== 0x02014b50) throw broken();
    const method = cd.getUint16(p + 10, true), crc = cd.getUint32(p + 16, true), stored = cd.getUint32(p + 20, true), full = cd.getUint32(p + 24, true);
    const n = cd.getUint16(p + 28, true), x = cd.getUint16(p + 30, true), c = cd.getUint16(p + 32, true), offset = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, p + 46, n));
    files.set(name, { name, method, crc, stored, size: full, offset });
    p += 46 + n + x + c;
  }
  // The bytes of one file, as a Blob (stored files are a slice of the pack: nothing is copied).
  async function read(name, type = '') {
    const f = files.get(name);
    if (!f) return null;
    const h = new DataView(await blob.slice(f.offset, f.offset + 30).arrayBuffer());
    if (h.byteLength < 30 || h.getUint32(0, true) !== 0x04034b50) throw broken();
    const from = f.offset + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    if (from + f.stored > blob.size) throw broken();
    const body = blob.slice(from, from + f.stored, type);
    if (f.method === 0) return body;
    if (f.method !== 8) throw new Error('a file in this zip is packed in a way Nowness cannot read: ' + name);
    return new Blob([await new Response(body.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()], { type });
  }
  const text = async name => { const b = await read(name); return b ? dec.decode(await b.arrayBuffer()) : null; };
  return { files, names: [...files.keys()], has: n => files.has(n), read, text };
}
