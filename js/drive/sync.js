// Sync with the person's own Google Drive: a "Nowness" folder of plain files that they own.
//
//   Nowness/cards/<id>.json         a card's own content (the part that seals); fields as in docs/DATA.md
//   Nowness/annotations/<id>.json   its annotation, with the version stamp that orders edits made on different phones
//   Nowness/media/<sha256>.<ext>    recordings and photos, named by fingerprint, never changed once written
//   Nowness/readable/<day> <time> <first words>.md   each card as Markdown, for people and AI tools
//   Nowness/deleted/<id>.json       a card deleted on purpose: no content, so it is not brought back
//
// Every file carries its fingerprint in Drive's appProperties, so a sync compares fingerprints instead of downloading.
// A sync first brings in what other phones wrote (with the same rules restore uses), then sends up what this phone has.
// Nothing here touches the browser or the network directly, so the same code runs in tests.
import { contentOf, marginOf, stable, readable, readableName, mediaPath, safeId } from '../backup/format.js';
import { sha256, fingerprint } from '../backup/zip.js';
import { fold, plan, apply } from '../backup/restore.js';

export const FOLDERS = ['cards', 'annotations', 'media', 'readable', 'deleted'];
const hasContent = c => !!(c.text?.trim() || c.recordings?.length || c.photos?.length || c.margin?.trim());
const enc = new TextEncoder();
const shaOf = text => sha256(enc.encode(text).buffer);

// A card as it goes to Drive: its content with the fingerprint and file name of each recording and photo.
async function describe(card, phone) {
  const where = new Map(), media = [];
  const one = async (kind, m) => {
    const held = await phone.media(kind, m.id);
    if (held?.blob && !held.sha256) {
      const r = await fingerprint(held.blob);
      held.sha256 = r.sha256; held.crc = r.crc;
      await phone.remember?.(kind, m.id, r);
    }
    const sha = held?.sha256 || m.sha256 || null;
    const out = { ...m };
    if (!sha) return out;
    const file = mediaPath(sha, m.mime);
    out.sha256 = sha; out.file = file;
    const bytes = held?.blob?.size ?? m.bytes;
    if (bytes != null) out.bytes = bytes;
    where.set(m.id, { file, here: true });
    media.push({ kind, id: m.id, sha, name: file.slice(6), type: m.mime || held?.blob?.type || '', blob: held?.blob || null });
    return out;
  };
  const content = contentOf(card);
  content.recordings = [];
  for (const r of card.recordings || []) content.recordings.push(await one('audio', r));
  content.photos = [];
  for (const p of card.photos || []) content.photos.push(await one('photo', p));
  const text = stable(content), note = stable(marginOf(card));
  return { card, text, sha: await shaOf(text), note, noteSha: await shaOf(note), where, media };
}

// One sync, both ways.
//   drive: { list(), create(folder, name, body, type, props), update(id, { name, body, type, props }), read(id), trash(id) }
//          list() gives { <folder>: Map name -> { id, name, props, type } } for every folder in FOLDERS
//   phone: { cards(), deleted(), state(), media(kind, id), remember(kind, id, marks), store (as restore's apply uses), removeAsRecorded(record) }
//   skip(id): true for a card that must not be changed now (the one on screen)
export async function sync(drive, phone, { skip = () => false, onProgress = () => {} } = {}) {
  const n = { down: 0, mediaDown: 0, up: 0, mediaUp: 0, gone: 0, removed: 0 };
  onProgress('looking in your Drive');
  let remote = await drive.list();

  // ---------- 1. bring in what other phones wrote ----------
  const deletedHere = new Map((await phone.deleted()).map(d => [d.id, d]));
  for (const [name, f] of remote.deleted) {
    const id = name.replace(/\.json$/, '');
    if (!safeId(id) || deletedHere.has(id) || skip(id)) continue;
    const rec = { id, at: Number(f.props?.at) || Date.now(), device: String(f.props?.device || '') };
    await phone.removeAsRecorded(rec);
    deletedHere.set(id, rec);
    n.gone++;
  }
  const mine = new Map();
  for (const c of (await phone.cards()).filter(hasContent)) mine.set(c.id, await describe(c, phone));
  const incoming = [];
  for (const [name, f] of remote.cards) {
    const id = name.replace(/\.json$/, '');
    if (!safeId(id) || deletedHere.has(id) || skip(id)) continue;
    const here = mine.get(id), note = remote.annotations.get(name);
    if (here && here.sha === f.props?.sha && (!note || here.noteSha === note.props?.sha)) continue;
    onProgress(`bringing in cards… ${incoming.length + 1}`);
    try {
      const content = JSON.parse(await (await drive.read(f.id)).text());
      if (content?.id !== id || typeof content.createdAt !== 'number') continue;
      let m = {};
      if (note) { try { m = JSON.parse(await (await drive.read(note.id)).text()); } catch {} }
      incoming.push({ id, sealed: !!content.sealedAt, content,
        margin: { text: String(m.text || ''), stamp: m.stamp && typeof m.stamp === 'object' ? m.stamp : {}, at: Number(m.at) || 0, updatedAt: Number(m.updatedAt) || content.touchedAt || content.createdAt } });
    } catch { /* a file someone changed by hand: left as it is */ }
  }
  if (incoming.length) {
    const media = new Map();
    for (const [name, f] of remote.media) {
      const sha = name.split('.')[0];
      if (/^[0-9a-f]{64}$/.test(sha)) media.set(sha, { type: f.type || '', bytes: Number(f.size) || 0, get: () => drive.read(f.id) });
    }
    const folded = fold([{ name: 'Google Drive', id: '', madeAt: Date.now(), cards: incoming, deleted: [], media, listed: media, vibes: [], problems: [] }]);
    const p = plan(folded, await phone.state(), {});
    if (!p.nothing) {
      onProgress('bringing in cards…');
      await apply(p, folded, { ...phone.store, saveUndo: async () => {} });
      n.down = p.writes.length; n.mediaDown = p.counts.media;
      const now = (await phone.state()).cards;
      for (const w of p.writes) {
        const c = now.get(w.card.id) || w.card;
        if (hasContent(c)) mine.set(c.id, await describe(c, phone));
      }
    }
  }

  // ---------- 2. send up what this phone has ----------
  const send = async (folder, name, body, type, props, had) => {
    if (had) {
      if (had.props?.sha === props.sha && had.name === name) return false;
      await drive.update(had.id, { name, body, type, props });
    } else await drive.create(folder, name, body, type, props);
    return true;
  };
  const readables = new Map([...remote.readable.values()].filter(f => f.props?.card).map(f => [f.props.card, f]));
  const bare = k => k.replace(/\.md$/, '');
  const taken = new Set([...remote.readable.keys()].map(bare));
  let i = 0;
  for (const d of mine.values()) {
    onProgress(`sending up… ${++i} of ${mine.size}`);
    const id = d.card.id, name = `${id}.json`;
    for (const m of d.media) {
      if (!m.blob || remote.media.has(m.name)) continue;
      await drive.create('media', m.name, m.blob, m.type || 'application/octet-stream', { sha: m.sha, card: id, kind: m.kind });
      remote.media.set(m.name, { name: m.name, props: { sha: m.sha, card: id } });
      n.mediaUp++;
    }
    if (await send('cards', name, d.text, 'application/json', { sha: d.sha }, remote.cards.get(name))) n.up++;
    if (d.card.margin || remote.annotations.has(name)) await send('annotations', name, d.note, 'application/json', { sha: d.noteSha }, remote.annotations.get(name));
    const had = readables.get(id);
    if (had) taken.delete(bare(had.name));
    const md = readable(d.card, d.where), mdName = readableName(d.card, taken).slice('readable/'.length);
    await send('readable', mdName, md, 'text/markdown', { sha: await shaOf(md), card: id }, had);
  }

  // ---------- 3. cards deleted on this phone: a record goes up, and their files go to Drive's trash ----------
  const used = new Set([...mine.values()].flatMap(d => d.media.map(m => m.sha)));
  for (const d of deletedHere.values()) {
    const name = `${d.id}.json`;
    if (remote.deleted.has(name)) continue;
    await drive.create('deleted', name, stable({ id: d.id, at: d.at, device: d.device || '' }), 'application/json', { at: String(d.at), device: d.device || '' });
    for (const f of [remote.cards.get(name), remote.annotations.get(name), readables.get(d.id)]) if (f) { await drive.trash(f.id); n.removed++; }
    for (const f of remote.media.values()) if (f.id && f.props?.card === d.id && !used.has(f.props.sha)) { await drive.trash(f.id); n.removed++; }
  }
  return n;
}
