// Writes a backup pack. The app only ever writes the newest format.
import { ZipWriter, fingerprint } from './zip.js';
import { FORMAT, README, inRange, contentOf, marginOf, mediaPath, stable, readable, readableName } from './format.js';

// What a range would hold, without building anything: for the size shown before backing up.
// `sizes` maps a recording or photo id to its size in bytes.
export function estimate(cards, sizes, range) {
  let bytes = 0, inside = 0, files = 0;
  for (const c of cards) {
    bytes += 1200 + 2 * JSON.stringify(c).length;   // its card file, readable copy and manifest lines, roughly
    if (!inRange(c.createdAt, range)) continue;
    inside++;
    for (const m of [...(c.recordings || []), ...(c.photos || [])]) if (sizes.has(m.id)) { bytes += sizes.get(m.id); files++; }
  }
  return { bytes, cards: inside, files, all: cards.length };
}

// Build one pack.
//   src.cards, src.deleted, src.vibes ([{ id, json }]): what the phone holds
//   src.media(kind, id): { blob, sha256, crc } or null; kind is 'audio' or 'photo'
//   src.remember(kind, id, { sha256, crc }): keep a fingerprint so it is worked out only once
export async function buildPack(src, { range, device, version, now = Date.now(), onProgress = () => {} }) {
  const zip = new ZipWriter(new Date(now));
  const files = {}, media = [], cardList = [], margins = {}, taken = new Set();
  const add = async (name, data, opts) => { const r = await zip.add(name, data, opts); files[name] = r.sha256; return r; };
  await add('README.txt', README);

  const cards = [...src.cards].sort((a, b) => a.createdAt - b.createdAt);
  let done = 0;
  for (const card of cards) {
    const inside = inRange(card.createdAt, range);
    const where = new Map();
    const content = contentOf(card);
    const describe = async (kind, m) => {
      const held = await src.media(kind, m.id);
      let sha = held?.sha256 || m.sha256 || null, here = false, bytes = held?.blob?.size ?? m.bytes ?? null;
      if (held?.blob && (inside || !sha)) {
        // Fingerprints are worked out once and kept; cards outside the range only need one if none is known yet.
        if (!held.sha256 || (inside && held.crc == null)) {
          const r = await fingerprint(held.blob);
          held.sha256 = r.sha256; held.crc = r.crc;
          await src.remember?.(kind, m.id, { sha256: r.sha256, crc: r.crc });
        }
        sha = held.sha256;
        if (inside) {
          const path = mediaPath(sha, m.mime);
          if (!zip.has(path)) await add(path, held.blob, { compress: false, known: held });
          here = true;
        }
      }
      const file = sha ? mediaPath(sha, m.mime) : null;
      if (sha) media.push({ sha256: sha, card: card.id, id: m.id, kind, bytes, type: m.mime || '', file, here });
      where.set(m.id, { file, here });
      const out = { ...m };
      if (sha) { out.sha256 = sha; out.file = file; if (bytes != null) out.bytes = bytes; }
      return out;
    };
    content.recordings = [];
    for (const r of card.recordings || []) content.recordings.push(await describe('audio', r));
    content.photos = [];
    for (const p of card.photos || []) content.photos.push(await describe('photo', p));

    const r = await add(`cards/${card.id}.json`, stable(content));
    const line = { id: card.id, createdAt: card.createdAt, sealed: !!card.sealedAt, sha256: r.sha256 };
    if (card.parent) line.parent = card.parent;
    cardList.push(line);
    margins[card.id] = marginOf(card);
    await add(readableName(card, taken), readable(card, where));
    onProgress(++done, cards.length);
  }
  await add('margins.json', stable({ format: FORMAT, margins }));
  for (const v of src.vibes || []) await add(`vibes/${v.id}.json`, v.json);

  const manifest = {
    format: FORMAT,
    madeBy: `nowness ${version}`,
    pack: 'p_' + now.toString(36) + device,
    device,
    madeAt: new Date(now).toISOString(),
    range,
    cards: cardList,
    deleted: (src.deleted || []).map(d => ({ id: d.id, at: new Date(d.at).toISOString(), device: d.device || '' })),
    media,
    files,
  };
  await zip.add('pack.json', JSON.stringify(manifest, null, 1));
  return { blob: zip.finish(), manifest };
}
