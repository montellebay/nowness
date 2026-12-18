// Reads backup files of every format Nowness has ever written and hands each over in one shape, the current one:
//
//   { name, id, format, madeAt (ms), madeBy, device, range | null,
//     cards:   [{ id, sealed, content, margin: { text, stamp, at, updatedAt } }],
//     deleted: [{ id, at (ms), device }],
//     media:   Map sha256 -> { type, bytes, get(): Promise<Blob> }   (only what this file really holds)
//     listed:  Map sha256 -> { card, bytes, type }                  (everything it knows of, held or not)
//     vibes:   [json text],
//     problems: [plain sentences] }
//
// A reader is never removed. A new format adds one reader, or one step in UPGRADES; restore only ever sees the shape above.
import { openZip, sha256 } from './zip.js';
import { FORMAT_NUMBER, contentOf, marginOf, safeId, safeType, rangeOf, dayOf } from './format.js';

const text = async blob => new TextDecoder().decode(await blob.arrayBuffer());

// Steps that bring an older pack format up to the next one: UPGRADES[1] would turn format 1 into format 2.
const UPGRADES = {};

export async function readBackup(file, { verify = true, onProgress = () => {} } = {}) {
  const name = file.name || 'backup';
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (head[0] === 0x50 && head[1] === 0x4b) return readPack(file, name, verify, onProgress);
  let json;
  try { json = JSON.parse(await text(file)); } catch { throw new Error(`${name} is not a Nowness backup`); }
  if (json?.format === 'nowness/1') return readExport1(json, name);
  throw new Error(`${name} is not a Nowness backup`);
}

// ---------- nowness-pack/N: the zip ----------
async function readPack(file, name, verify, onProgress) {
  const zip = await openZip(file);
  const raw = await zip.text('pack.json');
  if (!raw) throw new Error(`${name} is a zip, but not a Nowness backup (it has no pack.json)`);
  let man;
  try { man = JSON.parse(raw); } catch { throw new Error(`${name}: its pack.json is damaged`); }
  const n = Number(/^nowness-pack\/(\d+)$/.exec(man.format || '')?.[1]);
  if (!n) throw new Error(`${name} is not a Nowness backup`);
  if (n > FORMAT_NUMBER) throw new Error(`${name} was made by a newer Nowness. Refresh the app first, then restore.`);
  let pack = await READERS[n](zip, man, name, verify, onProgress);
  for (let v = n; v < FORMAT_NUMBER; v++) pack = await UPGRADES[v](pack);
  return pack;
}

const READERS = {
  1: async (zip, man, name, verify, onProgress) => {
    const problems = [], bad = new Set();
    const listed = Object.entries(man.files || {});
    let i = 0;
    for (const [path, want] of listed) {
      if (!zip.has(path)) { bad.add(path); problems.push(`${path} is missing from the zip`); }
      else if (verify) {
        try { if (await sha256(await zip.read(path)) !== want) { bad.add(path); problems.push(`${path} is damaged`); } }
        catch { bad.add(path); problems.push(`${path} could not be read`); }
      }
      onProgress(++i, listed.length);
    }
    let margins = {};
    if (zip.has('margins.json') && !bad.has('margins.json')) {
      try { margins = JSON.parse(await zip.text('margins.json')).margins || {}; } catch { problems.push('margins.json could not be read'); }
    }
    const cards = [];
    for (const line of man.cards || []) {
      const path = `cards/${line.id}.json`;
      if (!safeId(line.id) || bad.has(path) || !zip.has(path)) continue;
      try {
        const content = JSON.parse(await zip.text(path));
        if (content?.id !== line.id || typeof content.createdAt !== 'number') throw 0;
        const m = margins[line.id] || {};
        cards.push({ id: line.id, sealed: !!content.sealedAt, content,
          margin: { text: String(m.text || ''), stamp: cleanStamp(m.stamp), at: Number(m.at) || 0, updatedAt: Number(m.updatedAt) || content.touchedAt || content.createdAt } });
      } catch { problems.push(`${path} could not be read`); }
    }
    const media = new Map(), known = new Map();
    for (const m of man.media || []) {
      if (!/^[0-9a-f]{64}$/.test(m.sha256 || '')) continue;
      known.set(m.sha256, { card: m.card, bytes: m.bytes || 0, type: m.type || '' });
      if (m.here && m.file && zip.has(m.file) && !bad.has(m.file) && !media.has(m.sha256)) {
        media.set(m.sha256, { type: m.type || '', bytes: m.bytes || 0, get: () => zip.read(m.file, safeType(m.type)) });
      }
    }
    const vibes = [];
    for (const path of zip.names) if (/^vibes\/[\w-]+\.json$/.test(path) && !bad.has(path)) vibes.push(await zip.text(path));
    const r = man.range;
    return {
      name, id: /^[\w-]{1,40}$/.test(man.pack || '') ? man.pack : '', format: man.format, madeAt: Date.parse(man.madeAt) || 0, madeBy: String(man.madeBy || ''), device: String(man.device || ''),
      range: r && typeof r.fromMs === 'number' && typeof r.toMs === 'number' ? { from: String(r.from), to: String(r.to), fromMs: r.fromMs, toMs: r.toMs } : null,
      cards,
      deleted: (man.deleted || []).filter(d => safeId(d.id)).map(d => ({ id: d.id, at: Date.parse(d.at) || 0, device: String(d.device || '') })),
      media, listed: known, vibes, problems,
    };
  },
};
const cleanStamp = s => Object.fromEntries(Object.entries(s && typeof s === 'object' ? s : {}).filter(([k, v]) => /^[\w-]{1,20}$/.test(k) && Number.isInteger(v) && v > 0));

// ---------- nowness/1: the old "export everything" file, one JSON with audio and photos inside ----------
async function readExport1(json, name) {
  const problems = [], cards = [], media = new Map(), listed = new Map();
  let first = Infinity, last = -Infinity;
  for (const c of json.cards || []) {
    if (!safeId(c?.id) || typeof c.createdAt !== 'number') { problems.push('a card in this file could not be read'); continue; }
    const hold = async list => {
      const out = [];
      for (const m of list || []) {
        const { data, ...rest } = m;
        if (typeof data === 'string' && data.startsWith('data:')) {
          try {
            const blob = await (await fetch(data)).blob();
            const sha = await sha256(blob);
            rest.sha256 = sha; rest.bytes = blob.size;
            const typed = new Blob([blob], { type: safeType(m.mime) });
            if (!media.has(sha)) media.set(sha, { type: m.mime || '', bytes: blob.size, get: async () => typed });
            listed.set(sha, { card: c.id, bytes: blob.size, type: m.mime || '' });
          } catch { problems.push(`a recording or photo of the card from ${dayOf(c.createdAt)} could not be read`); }
        }
        out.push(rest);
      }
      return out;
    };
    const card = { ...c, recordings: await hold(c.recordings), photos: await hold(c.photos) };
    cards.push({ id: c.id, sealed: !!c.sealedAt, content: contentOf(card), margin: marginOf(card) });
    first = Math.min(first, c.createdAt); last = Math.max(last, c.createdAt);
  }
  return { name, id: '', format: 'nowness/1', madeAt: Date.parse(json.exportedAt) || 0, madeBy: 'nowness (export everything)', device: '',
    range: cards.length ? rangeOf(dayOf(first), dayOf(last)) : null, cards, deleted: [], media, listed, vibes: [], problems };
}
