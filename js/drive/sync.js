// Sync with the person's own Google Drive: a "Nowness" folder of plain files that they own.
//
//   Nowness/2026-12/<day> <time> <first words>.md        the card, to read (a print made by the app; never read back)
//   Nowness/2026-12/media/<day> <time> clip 1.webm        recordings and photos, never changed once written
//   hidden app folder: <id>.json        the card as the app keeps it: what the app trusts
//   hidden app folder: deleted <id>.json   a card deleted on purpose: no content, so it is not brought back
//   hidden app folder: removed <sha>.json  a recording removed on purpose to free space
//
// The hidden app folder is Drive's appDataFolder: only Nowness sees it, so the person's Drive, its activity and its
// suggestions show only the cards to read, the photos and the recordings. Files there cannot be trashed, only deleted.
// Data files kept in the person's Drive by earlier versions (Nowness/app data (please leave as is)/…) are read like
// hidden ones, moved to the hidden folder, and then put in Drive's trash; the emptied folder is renamed "old app data (moved, safe to delete)".
//
// The card on screen is left alone until it is put away: its card file (.md) is written at the first sync after that,
// so a card being written does not rewrite a file in the person's Drive again and again.
//
// Versions (js/versions.js): the card itself and its annotation each carry their own version, one counter per phone.
//   The card itself: a newer copy replaces an older one. Two copies changed apart are both kept: the one changed later keeps
//   the card's place, the other becomes a second card beside it. Words are never merged.
//   The annotation: newer replaces older. Two changed apart stay in the one annotation, one after the other, tags combined
//   (mergeMargin in js/format.js). So tagging a card somewhere never makes a second card.
//
// Each sync lists the Nowness files (one request per 1,000), downloads only data files whose fingerprint differs from this
// phone's copy, and uploads only cards whose copy in Drive differs. Each file's fingerprint sits in its appProperties.
//
// The card file (.md) is a print. If someone edits it in Drive (Drive's own fingerprint no longer matches the one the app
// recorded), the app renames it "… (edited in Drive)", never touches it again, and writes a fresh print.
//
// Nothing here touches the browser or the network directly, so the same code runs in tests.
import { stable, safeId, extOf, marginOf, mergeMargin, picKind } from '../format.js';
import { sha256, fingerprint } from '../zip.js';
import { compareStamps, firstOf, secondCard, changedAt, bodyOf } from '../versions.js';
import { monthOf, printName, printOf, mediaName } from './print.js';
import { md5 } from './md5.js';

export const FORMAT = 'nowness-card/1';
const enc = new TextEncoder();
const shaOf = text => sha256(enc.encode(text).buffer);
const hasContent = c => !!(c.text?.trim() || c.recordings?.length || c.photos?.length || c.margin?.trim() || c.writings?.some(w => w.text?.trim()));
const group = (files, key) => { const m = new Map(); for (const f of files) { const k = key(f); if (!k) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(f); } return m; };
const MD = 'text/markdown';

// The data file of a card: the card with the fingerprint and size of each recording and photo, without what only this phone needs.
async function describe(card, phone) {
  const media = [];
  const one = async (kind, m) => {
    const held = await phone.media(kind, m.id);
    if (held?.blob && !held.sha256) {
      const r = await fingerprint(held.blob);
      held.sha256 = r.sha256; held.crc = r.crc;
      await phone.remember?.(kind, m.id, r);
    }
    const sha = held?.sha256 || m.sha256 || null;
    const { file, ...out } = m;   // `file` belonged to the test version's layout
    if (!sha) return out;
    out.sha256 = sha;
    const bytes = held?.blob?.size ?? m.bytes;
    if (bytes != null) out.bytes = bytes;
    media.push({ kind, id: m.id, sha, mime: m.mime || held?.blob?.type || '', blob: held?.blob || null });
    return out;
  };
  const { updatedAt, ...data } = card;
  data.recordings = [];
  for (const r of card.recordings || []) data.recordings.push(await one('audio', r));
  data.photos = [];
  for (const p of card.photos || []) data.photos.push(await one('photo', p));
  const text = stable({ format: FORMAT, ...data });
  return { card, text, sha: await shaOf(text), body: bodyOf(data), media };
}
// A data file read back: the card, or null if it does not read as one.
function cardFrom(text, id) {
  let x;
  try { x = JSON.parse(text); } catch { return null; }
  if (!x || x.format !== FORMAT || x.id !== id || typeof x.createdAt !== 'number') return null;
  const { format, ...card } = x;
  card.recordings ||= []; card.photos ||= [];
  card.transcript ||= { live: [], edited: null, tidy: null };
  card.updatedAt = changedAt(card);
  return card;
}

// One sync, both ways.
//   drive: { list(), create(path, name, body, type, props), createHidden(name, body, type, props), update(id, { name, body, type, props }),
//            rename(id, { name, props }), read(id), trash(id), remove(id), markOldFolder() }  (js/drive/drive.js)
//   phone: { device (this phone's short code), cards(), deleted(), preview(photoId) (a small picture as a data: URL, or null), media(kind, id), remember(kind, id, marks), removeAsRecorded(record),
//            store: { putCard(card) (as is, no new version), putMedia(kind, id, blob, sha256), deleteMedia(kind, id),
//                     letGo(kind, id, sha256) (drop the file, keep its fingerprint) } }
//   skip(id): true for a card that must not be changed now (the one on screen). Its data is still sent up when it is simply
//             newer than the copy in Drive; anything else about it, its card file included, waits until it is put away.
//   keepAudio(card): false for a card whose recordings stay on the phone. Photos and words always go.
// Resolves with what it did: counts, `drive` (how much of Nowness is in Drive), and `edited` (ids of cards that have a copy edited in Drive).
export async function sync(drive, phone, { skip = () => false, keepAudio = () => true, onProgress = () => {}, locale } = {}) {
  const n = { moved: 0, down: 0, mediaDown: 0, up: 0, mediaUp: 0, gone: 0, removed: 0, freed: 0, both: 0, prints: 0, editedNow: 0 };
  onProgress('looking in your Drive');
  const remote = await drive.list();
  const old = remote.old || { card: [], deleted: [], removed: [] };
  for (const f of [...old.card, ...old.deleted, ...old.removed]) f.old = true;
  // Hidden files first, so a card's first file is its hidden one when it has one.
  const dataOf = group([...remote.card, ...old.card], f => safeId(f.props.card) && f.props.card);
  const printsOf = group(remote.print, f => f.props.card);
  const mediaBySha = new Map();
  for (const f of remote.media) if (f.props.sha && !mediaBySha.has(f.props.sha)) mediaBySha.set(f.props.sha, f);
  const removed = new Set([...remote.removed, ...old.removed].map(f => f.props.sha).filter(Boolean));

  // ---------- 1. cards deleted on other phones ----------
  const deletedHere = new Map((await phone.deleted()).map(d => [d.id, d]));
  for (const f of [...remote.deleted, ...old.deleted]) {
    const id = f.props.card;
    if (!safeId(id) || deletedHere.has(id) || skip(id)) continue;
    const rec = { id, at: Number(f.props.at) || Date.now(), device: String(f.props.device || '') };
    await phone.removeAsRecorded(rec);
    deletedHere.set(id, rec);
    n.gone++;
  }

  // ---------- 2. this phone's cards; recordings removed on purpose (from any phone) are let go here too ----------
  const mine = new Map();
  for (const c of await phone.cards()) if (hasContent(c) && !deletedHere.has(c.id)) mine.set(c.id, await describe(c, phone));
  for (const d of mine.values()) for (const m of d.media) {
    if (m.kind !== 'audio' || !m.blob || !removed.has(m.sha)) continue;
    await phone.store.letGo('audio', m.id, m.sha);   // the file goes; its fingerprint stays, so the card still knows what it was
    m.blob = null;
    n.freed++;
  }

  // Take a copy from Drive as this phone's card, with its recordings and photos.
  const take = async (card, before) => {
    await phone.store.putCard(card);
    if (before) {
      const keep = new Set([...card.recordings, ...card.photos].map(m => m.id));
      for (const [kind, list] of [['audio', before.recordings || []], ['photo', before.photos || []]]) for (const m of list) if (!keep.has(m.id)) await phone.store.deleteMedia(kind, m.id);
    }
    for (const [kind, list] of [['audio', card.recordings], ['photo', card.photos]]) for (const m of list) {
      if (!m.sha256 || removed.has(m.sha256) || (await phone.media(kind, m.id))?.blob) continue;
      const f = mediaBySha.get(m.sha256);
      if (!f) continue;
      const blob = await drive.read(f.id);
      await phone.store.putMedia(kind, m.id, m.mime && blob.type !== m.mime ? new Blob([blob], { type: m.mime }) : blob, m.sha256);
      n.mediaDown++;
    }
    const d = await describe(card, phone);
    mine.set(card.id, d);
    return d;
  };
  // Keep a copy that lost its place as a second card. Its recordings and photos come from this phone if it has them, else from Drive.
  const keepSecond = async (d, fromPhone) => {
    const second = secondCard(d.card, d.body);
    if (mine.has(second.id) || deletedHere.has(second.id)) return;
    for (const [kind, a, b] of [['audio', d.card.recordings, second.recordings], ['photo', d.card.photos, second.photos]]) {
      for (let i = 0; i < a.length; i++) {
        const held = await phone.media(kind, a[i].id);
        if (held?.blob && (fromPhone || (held.sha256 && held.sha256 === a[i].sha256))) await phone.store.putMedia(kind, b[i].id, held.blob, held.sha256);
      }
    }
    await take(second);
    n.both++;
  };

  // ---------- 3. bring in what other phones changed ----------
  const waiting = new Set();
  let keptOld = false;   // cards on screen that Drive's copy would change: nothing is decided about them now
  let i = 0;
  for (const [id, files] of dataOf) {
    if (deletedHere.has(id)) continue;
    for (const f of files) {
      const here = mine.get(id);
      if (here && here.sha === f.props.sha) continue;
      if (skip(id) && !here) { waiting.add(id); continue; }
      onProgress(`bringing in cards… ${++i}`);
      const card = cardFrom(await (await drive.read(f.id)).text(), id);
      if (!card) {
        // A data file that no longer reads as a card: set aside, never used. A phone that holds the card sends it again.
        await drive.rename(f.id, { name: `${f.name} (not readable)`, props: { nowness: 'unreadable' } });
        f.gone = true;
        if (f.old) keptOld = true;   // it stays in the old folder, so that folder is not called safe to delete
        continue;
      }
      if (!here) { await take(card); n.down++; continue; }
      const there = await describe(card, phone);
      // The card itself. The same version with different content (cards from before versions) counts as changed apart.
      let order = compareStamps(here.card.v || {}, card.v || {});
      if (order === 'same' && here.body !== there.body) order = 'both';
      // Its annotation, by its own version.
      const m = mergeMargin(marginOf(here.card), marginOf(card));
      const noteStays = m.how === 'keep' || (m.how === 'same' && compareStamps(here.card.marginStamp || {}, m.stamp) === 'same');
      if ((order === 'newer' || order === 'same') && noteStays) continue;   // nothing to bring in; sent up below if Drive's copy is behind
      if (skip(id)) { waiting.add(id); continue; }
      let base = here.card;
      if (order === 'older') base = card;
      else if (order === 'both') {
        // Changed apart: both are kept, each second card with the annotation its copy had.
        if (firstOf(here, there) === there) { await keepSecond(here, true); base = card; }
        else await keepSecond(there, false);
      }
      const next = { ...base, margin: m.text };
      const stamp = { ...m.stamp };
      // Two annotations brought together are a new version of the annotation, made on this phone.
      if (m.how === 'merged' || m.how === 'both') stamp[phone.device] = (stamp[phone.device] || 0) + 1;
      if (Object.keys(stamp).length) next.marginStamp = stamp; else delete next.marginStamp;
      if (m.at) next.marginAt = m.at; else delete next.marginAt;
      await take(next, here.card);
      n.down++;
    }
    // Two hidden data files for one card (two phones wrote it at once): both were brought in above; the older stays, the rest
    // are deleted. Old files from the person's Drive are left to the move below, once the card is in the hidden folder.
    if (!waiting.has(id)) for (const f of files.filter(f => !f.old && !f.gone).slice(1)) { await drive.remove(f.id); f.gone = true; }
  }

  // ---------- 4. send up what this phone has ----------
  const where = (d, keep) => {
    const out = new Map();
    for (const m of d.media) {
      const f = mediaBySha.get(m.sha);
      out.set(m.id, f ? { id: f.id } : { note: removed.has(m.sha) ? 'not kept' : m.kind === 'audio' && !keep ? 'kept on the phone only' : 'not in your Drive yet' });
    }
    return out;
  };
  // Second cards go first, so a copy that lost its place is in Drive before the copy that took it is written over it.
  i = 0;
  for (const d of [...mine.values()].sort((a, b) => (b.card.copyOf ? 1 : 0) - (a.card.copyOf ? 1 : 0))) {
    const id = d.card.id, main = (dataOf.get(id) || []).find(f => !f.gone && !f.old);
    if (waiting.has(id) || (main && main.props.sha === d.sha)) continue;
    onProgress(`sending up… ${++i}`);
    const month = monthOf(d.card.createdAt), keep = keepAudio(d.card);
    const counts = { audio: 0, photo: 0, video: 0 };
    for (const m of d.media) {
      const label = m.kind === 'audio' ? 'audio' : picKind(m);
      counts[label]++;
      if (mediaBySha.has(m.sha) || !m.blob || removed.has(m.sha) || (m.kind === 'audio' && !keep)) continue;
      const f = await drive.create(`${month}/media`, mediaName(d.card, label, counts[label], extOf(m.mime)), m.blob, m.mime || 'application/octet-stream',
        { nowness: 'media', sha: m.sha, card: id, kind: m.kind });
      mediaBySha.set(m.sha, f);
      remote.media.push(f);
      n.mediaUp++;
    }
    const props = { nowness: 'card', card: id, sha: d.sha };
    if (main) Object.assign(main, await drive.update(main.id, { body: d.text, type: 'application/json', props }));
    else dataOf.set(id, [await drive.createHidden(`${id}.json`, d.text, 'application/json', props), ...(dataOf.get(id) || [])]);
    n.up++;
  }

  // ---------- 4b. data files still in the person's Drive from before: into the trash once the hidden folder has the card ----------
  for (const [id, files] of dataOf) {
    if (waiting.has(id) || deletedHere.has(id)) continue;   // a deleted card's files go in 6
    const main = files.find(f => !f.gone && !f.old), here = mine.get(id);
    if (!main || !here || main.props.sha !== here.sha) continue;
    for (const f of files) if (f.old && !f.gone) { await drive.trash(f.id); f.gone = true; n.moved++; }
  }
  for (const [kind, key, name] of [['deleted', 'card', 'deleted'], ['removed', 'sha', 'removed']]) {
    const have = new Set(remote[kind].map(f => f.props[key]));
    for (const f of old[kind]) {
      if (!have.has(f.props[key])) {
        remote[kind].push(await drive.createHidden(`${name} ${f.props[key]}.json`, await (await drive.read(f.id)).text(), 'application/json', { ...f.props }));
        have.add(f.props[key]);
      }
      await drive.trash(f.id); f.gone = true; n.moved++;
    }
  }
  // ---------- 5. the card files people read ----------
  // Written for every card whose copy here is the one in Drive. A print someone edited in Drive is set aside and a fresh one made.
  const taken = new Set(remote.print.map(f => f.name.replace(/\.md$/, '')));
  for (const d of mine.values()) {
    const id = d.card.id, main = (dataOf.get(id) || []).find(f => !f.gone && !f.old);
    if (!main || main.props.sha !== d.sha || skip(id)) continue;
    const prints = printsOf.get(id) || [];
    let ours = null;
    for (const p of prints) {
      const edited = p.props.md5 && p.md5 !== p.props.md5;
      if (edited) {
        await drive.rename(p.id, { name: p.name.replace(/\.md$/, '') + ' (edited in Drive).md', props: { nowness: 'edited', card: id } });
        remote.edited.push({ ...p, props: { nowness: 'edited', card: id } });
        n.editedNow++;
      } else if (!ours) ours = p;
      else await drive.trash(p.id);   // a second untouched print (two phones wrote at once)
    }
    // `of` is the fingerprint of what the print says, previews left out. Previews are only made when the print is written,
    // so two phones whose previews differ by a few bytes never rewrite each other's print.
    const links = where(d, keepAudio(d.card));
    const of = md5(printOf(d.card, (kind, item) => links.get(item.id), { locale }));
    // The app names the file after the card's first words, and renames it as they change, but only while the file still
    // has the name the app gave it (`named` is that name's MD5). A file someone renamed in Drive keeps their name.
    const theirs = ours && ours.props.named !== md5(ours.name);
    if (ours && !theirs) taken.delete(ours.name.replace(/\.md$/, ''));
    const name = theirs ? ours.name : printName(d.card, taken) + '.md';
    if (ours && ours.props.of === of && ours.name === name) continue;
    // Each photo that is in Drive is shown as a small preview placed inside the file, linked to the photo itself.
    // (Drive's Markdown view shows no picture from a Drive link; checked 2026-12-20.) A photo this phone cannot make a preview of is a plain link.
    for (const p of d.card.photos || []) {
      if (picKind(p) === 'video') continue;   // a video is a plain link
      const at = links.get(p.id);
      if (at?.id) at.preview = await phone.preview?.(p.id) || null;
    }
    const md = printOf(d.card, (kind, item) => links.get(item.id), { locale }), sum = md5(md);
    // The MD5 of what is written goes with it in the same request, so a later edit in Drive shows as a difference.
    const props = { nowness: 'print', card: id, md5: sum, of, ...(theirs ? {} : { named: md5(name) }) };
    const f = ours ? await drive.update(ours.id, { name, body: md, type: MD, props }) : await drive.create(monthOf(d.card.createdAt), name, md, MD, props);
    // Drive's own fingerprint should be the same. If it ever is not, Drive's is recorded, so the print is not taken for an edit.
    if (f.md5 && f.md5 !== sum) await drive.rename(f.id, { props: { md5: f.md5 } });
    n.prints++;
  }

  // ---------- 6. cards deleted on this phone: a record goes up; the card file, photos and recordings go to Drive's trash, its data file is deleted ----------
  const used = new Set([...mine.values()].flatMap(d => d.media.map(m => m.sha)));
  const deletedThere = new Set(remote.deleted.map(f => f.props.card));
  for (const d of deletedHere.values()) {
    if (deletedThere.has(d.id)) {
      // Deleted before (here or on another phone), so its files went then; a data file left in the person's Drive from before moves to the trash.
      for (const f of dataOf.get(d.id) || []) if (f.old && !f.gone) { await drive.trash(f.id); f.gone = true; n.moved++; }
      continue;
    }
    await drive.createHidden(`deleted ${d.id}.json`, stable({ id: d.id, at: d.at, device: d.device || '' }), 'application/json',
      { nowness: 'deleted', card: d.id, at: String(d.at), device: d.device || '' });
    for (const f of dataOf.get(d.id) || []) if (!f.gone) { await (f.old ? drive.trash(f.id) : drive.remove(f.id)); f.gone = true; n.removed++; }
    for (const f of printsOf.get(d.id) || []) if (!f.gone) { await drive.trash(f.id); f.gone = true; n.removed++; }
    for (const f of remote.media) if (!f.gone && f.props.card === d.id && !used.has(f.props.sha)) { await drive.trash(f.id); f.gone = true; n.removed++; }
  }

  // Every old data file has moved: the folder they were in is renamed, so the person knows it can go.
  const hadOld = old.card.length + old.deleted.length + old.removed.length > 0;
  if (hadOld && !keptOld && [...old.card, ...old.deleted, ...old.removed].every(f => f.gone) && await drive.markOldFolder()) n.moved++;

  n.drive = tally(remote.media.filter(f => !f.gone), mine.size);
  n.edited = [...new Set(remote.edited.map(f => f.props.card).filter(id => mine.has(id)))];
  return n;
}

function tally(media, cards) {
  const t = { photos: 0, photoBytes: 0, recordings: 0, recordingBytes: 0, cards };
  for (const f of media) {
    const audio = f.props?.kind === 'audio';
    t[audio ? 'recordings' : 'photos']++;
    t[audio ? 'recordingBytes' : 'photoBytes'] += Number(f.size) || 0;
  }
  return t;
}

// Free up space: remove recordings from Drive, and (at each phone's next sync) from every phone. Words and photos stay.
//   pick(cardId): true for a card whose recordings should go. A recording whose card this phone does not hold is left alone.
//   go: false only counts ({ count, bytes }); true does it. Files go to Drive's trash; a small record in removed/ tells every phone.
export async function freeUp(drive, { pick, go = false, onProgress = () => {} }) {
  const remote = await drive.list();
  const out = { count: 0, bytes: 0 };
  const have = new Set([...remote.removed, ...(remote.old?.removed || [])].map(f => f.props.sha));
  const files = remote.media.filter(f => f.props.kind === 'audio' && f.props.card && pick(f.props.card));
  for (const f of files) {
    out.count++; out.bytes += Number(f.size) || 0;
    if (!go) continue;
    onProgress(`removing recordings… ${out.count} of ${files.length}`);
    const sha = f.props.sha;
    if (!have.has(sha)) {
      await drive.createHidden(`removed ${sha}.json`, stable({ sha256: sha, card: f.props.card, at: Date.now() }), 'application/json', { nowness: 'removed', sha, card: f.props.card });
      have.add(sha);
    }
    await drive.trash(f.id);
  }
  return out;
}
