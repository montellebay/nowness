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
// A sync can be stopped anywhere (the app closed, the network gone). Nothing remembers how far it came: the next one compares
// again and does what is left. So each step is ordered to leave the rest of its work visible.
//
// Nothing here touches the browser or the network directly, so the same code runs in tests.
import { stable, safeId, extOf, marginOf, mergeMargin, picKind, hasContent } from '../format.js';
import { sha256, fingerprint } from '../zip.js';
import { compareStamps, firstOf, secondCard, changedAt, bodyOf } from '../versions.js';
import { monthOf, printName, printOf, mediaName } from './print.js';
import { md5 } from './md5.js';

export const FORMAT = 'nowness-card/1';
const enc = new TextEncoder();
const shaOf = text => sha256(enc.encode(text).buffer);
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
    const bytes = held?.blob?.size ?? held?.bytes ?? m.bytes;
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
//            rename(id, { name, props }), read(id), trash(id), remove(id) }  (js/drive/drive.js)
//   phone: { device (this phone's short code), cards(), deleted(), preview(photoId) (a small picture as a data: URL, or null), media(kind, id), remember(kind, id, marks), removeAsRecorded(record),
//            store: { putCard(card, before) (as is, no new version; false, and nothing written, if the card is no longer as `before`), putMedia(kind, id, blob, sha256), deleteMedia(kind, id),
//                     letGo(kind, id, sha256) (drop the file, keep its fingerprint) } }
//   skip(id): true for a card that must not be changed now (the one on screen). Its data is still sent up when it is simply
//             newer than the copy in Drive; anything else about it, its card file included, waits until it is put away.
//   keepAudio(card): false for a card whose recordings stay on the phone. Photos and words always go.
// Resolves with what it did: counts, `drive` (how much of Nowness is in Drive), and `edited` (ids of cards that have a copy edited in Drive).
export async function sync(drive, phone, { skip = () => false, keepAudio = () => true, onProgress = () => {}, locale } = {}) {
  onProgress('looking in your Drive');
  const s = await look(drive, phone, { skip, keepAudio, onProgress, locale });
  await takeDeletes(s);
  await readPhone(s);
  await bringIn(s);
  await sendUp(s);
  await writePrints(s);
  await dropFiles(s);
  await sendDeletes(s);
  await fetchMissing(s);
  s.n.drive = tally(s.remote.media.filter(f => !f.gone), s.mine.size);
  s.n.edited = [...new Set(s.remote.edited.map(f => f.props.card).filter(id => s.mine.has(id)))];
  return s.n;
}

// What every step of one sync works on, `s`: the drive, phone and options given to sync, and
//   n: the counts of what was done             remote: every Nowness file in Drive, by kind (a file dealt with gets `gone`)
//   dataOf, printsOf: card id -> its files     mediaBySha: fingerprint -> the recording or photo in Drive
//   removed: fingerprints removed on purpose   deletedHere: card id -> the record of its delete
//   mine: card id -> this phone's card (see describe)
//   waiting: cards on screen that Drive's copy would change: nothing is decided about them now
async function look(drive, phone, options) {
  const remote = await drive.list();
  const mediaBySha = new Map();
  for (const f of remote.media) if (f.props.sha && !mediaBySha.has(f.props.sha)) mediaBySha.set(f.props.sha, f);
  return {
    drive, phone, ...options, remote, mediaBySha,
    n: { down: 0, mediaDown: 0, up: 0, mediaUp: 0, gone: 0, removed: 0, freed: 0, both: 0, prints: 0, editedNow: 0 },
    dataOf: group(remote.card, f => safeId(f.props.card) && f.props.card),
    printsOf: group(remote.print, f => f.props.card),
    removed: new Set(remote.removed.map(f => f.props.sha).filter(Boolean)),
    deletedHere: new Map((await phone.deleted()).map(d => [d.id, d])),
    mine: new Map(), waiting: new Set(),
  };
}
// The data file in Drive that holds a card now, if any.
const dataFile = (s, id) => (s.dataOf.get(id) || []).find(f => !f.gone);

// ---------- 1. cards deleted on other phones ----------
async function takeDeletes({ phone, remote, deletedHere, skip, n }) {
  for (const f of remote.deleted) {
    const id = f.props.card;
    if (!safeId(id) || deletedHere.has(id) || skip(id)) continue;
    const rec = { id, at: Number(f.props.at) || Date.now(), device: String(f.props.device || '') };
    await phone.removeAsRecorded(rec);
    deletedHere.set(id, rec);
    n.gone++;
  }
}

// ---------- 2. this phone's cards; recordings removed on purpose (from any phone) are let go here too ----------
async function readPhone({ phone, mine, deletedHere, removed, n }) {
  for (const c of await phone.cards()) if (hasContent(c) && !deletedHere.has(c.id)) mine.set(c.id, await describe(c, phone));
  for (const d of mine.values()) for (const m of d.media) {
    if (m.kind !== 'audio' || !m.blob || !removed.has(m.sha)) continue;
    await phone.store.letGo('audio', m.id, m.sha, m.blob.size);   // the file goes; its fingerprint and size stay, so the card still knows what it was
    m.blob = null;
    n.freed++;
  }
}

// ---------- 3. bring in what other phones changed ----------
async function bringIn(s) {
  const progress = { i: 0 };
  for (const [id, files] of s.dataOf) {
    if (s.deletedHere.has(id)) continue;
    for (const f of files) await bringInFile(s, id, f, progress);
    // Two hidden data files for one card (two phones wrote it at once): both were brought in above; the older stays, the rest
    // are deleted.
    if (!s.waiting.has(id)) for (const f of files.filter(f => !f.gone).slice(1)) { await s.drive.remove(f.id); f.gone = true; }
  }
}
async function bringInFile(s, id, f, progress) {
  const { drive, phone, mine, waiting, skip, n } = s;
  if (waiting.has(id)) return;
  let here = mine.get(id);
  if (here && here.sha === f.props.sha) return;
  if (skip(id) && !here) { waiting.add(id); return; }
  s.onProgress(`bringing in cards… ${++progress.i}`);
  const card = cardFrom(await (await drive.read(f.id)).text(), id);
  if (!card) {
    // A data file that no longer reads as a card: set aside, never used. A phone that holds the card sends it again.
    await drive.rename(f.id, { name: `${f.name} (not readable)`, props: { nowness: 'unreadable' } });
    f.gone = true;
    return;
  }
  if (!here) { if (await take(s, card)) n.down++; else waiting.add(id); return; }
  if (await sizesFrom(card, phone)) {
    here = await describe(here.card, phone);
    mine.set(id, here);
    if (here.sha === f.props.sha) return;
  }
  const there = await describe(card, phone);
  // The card itself. The same version with different content (cards from before versions) counts as changed apart.
  let order = compareStamps(here.card.v || {}, card.v || {});
  if (order === 'same' && here.body !== there.body) order = 'both';
  // Its annotation, by its own version.
  const m = mergeMargin(marginOf(here.card), marginOf(card));
  const noteStays = m.how === 'keep' || (m.how === 'same' && compareStamps(here.card.marginStamp || {}, m.stamp) === 'same');
  if ((order === 'newer' || order === 'same') && noteStays) return;   // nothing to bring in; sent up below if Drive's copy is behind
  if (skip(id)) { waiting.add(id); return; }
  let base = here.card;
  if (order === 'older') base = card;
  else if (order === 'both') {
    // Changed apart: both are kept, each second card with the annotation its copy had.
    if (firstOf(here, there) === there) { await keepSecond(s, here, true); base = card; }
    else await keepSecond(s, there, false);
  }
  if (await take(s, withMargin(base, m, phone.device), here.card)) n.down++; else waiting.add(id);
}
// Until 2026-12-26 a phone that let go of a recording forgot its size, so its card no longer read the same as Drive's copy and was
// taken for a changed one. The size is put back from that copy, for the very same file only. True if any was.
async function sizesFrom(card, phone) {
  let any = false;
  for (const r of card.recordings) {
    const held = await phone.media('audio', r.id);
    if (!held || held.blob || held.bytes != null || r.bytes == null || held.sha256 !== r.sha256) continue;
    await phone.remember('audio', r.id, { bytes: r.bytes });
    any = true;
  }
  return any;
}
// A card with the annotation that mergeMargin settled on.
function withMargin(card, m, device) {
  const next = { ...card, margin: m.text };
  const stamp = { ...m.stamp };
  // Two annotations brought together are a new version of the annotation, made on this phone.
  if (m.how === 'merged' || m.how === 'both') stamp[device] = (stamp[device] || 0) + 1;
  if (Object.keys(stamp).length) next.marginStamp = stamp; else delete next.marginStamp;
  if (m.at) next.marginAt = m.at; else delete next.marginAt;
  return next;
}
// Take a copy from Drive as this phone's card, with its recordings and photos. `before`: the card it replaces, if any.
// False, with nothing changed, if the card was changed or deleted on this phone while the sync ran: the next sync decides.
async function take(s, card, before) {
  const { phone, mine } = s;
  if (!await phone.store.putCard(card, before)) return false;
  if (before) {
    const keep = new Set([...card.recordings, ...card.photos].map(m => m.id));
    for (const [kind, list] of [['audio', before.recordings || []], ['photo', before.photos || []]]) for (const m of list) if (!keep.has(m.id)) await phone.store.deleteMedia(kind, m.id);
  }
  await fetchMedia(s, card);
  mine.set(card.id, await describe(card, phone));
  return true;
}
// The recordings and photos of a card that are in Drive and not on this phone.
async function fetchMedia({ drive, phone, mediaBySha, removed, n }, card) {
  for (const [kind, list] of [['audio', card.recordings], ['photo', card.photos]]) for (const m of list) {
    if (!m.sha256 || removed.has(m.sha256) || (await phone.media(kind, m.id))?.blob) continue;
    const f = mediaBySha.get(m.sha256);
    if (!f) continue;
    const blob = await drive.read(f.id);
    await phone.store.putMedia(kind, m.id, m.mime && blob.type !== m.mime ? new Blob([blob], { type: m.mime }) : blob, m.sha256);
    n.mediaDown++;
  }
}
// Keep a copy that lost its place as a second card. Its recordings and photos come from this phone if it has them, else from Drive.
async function keepSecond(s, d, fromPhone) {
  const { phone, mine, deletedHere, n } = s;
  const second = secondCard(d.card, d.body);
  if (mine.has(second.id) || deletedHere.has(second.id)) return;
  for (const [kind, a, b] of [['audio', d.card.recordings, second.recordings], ['photo', d.card.photos, second.photos]]) {
    for (let i = 0; i < a.length; i++) {
      const held = await phone.media(kind, a[i].id);
      if (held?.blob && (fromPhone || (held.sha256 && held.sha256 === a[i].sha256))) await phone.store.putMedia(kind, b[i].id, held.blob, held.sha256);
    }
  }
  if (await take(s, second)) n.both++;
}

// ---------- 4. send up what this phone has ----------
async function sendUp(s) {
  const { drive, dataOf, mine, waiting, n } = s;
  let i = 0;
  // Second cards go first, so a copy that lost its place is in Drive before the copy that took it is written over it.
  for (const d of [...mine.values()].sort((a, b) => (b.card.copyOf ? 1 : 0) - (a.card.copyOf ? 1 : 0))) {
    const id = d.card.id, main = dataFile(s, id);
    if (waiting.has(id) || (main && main.props.sha === d.sha)) continue;
    s.onProgress(`sending up… ${++i}`);
    await sendMedia(s, d);
    const props = { nowness: 'card', card: id, sha: d.sha };
    if (main) Object.assign(main, await drive.update(main.id, { body: d.text, type: 'application/json', props }));
    else dataOf.set(id, [await drive.createHidden(`${id}.json`, d.text, 'application/json', props)]);
    n.up++;
  }
}
// The recordings and photos of a card that are not in Drive yet.
async function sendMedia({ drive, remote, mediaBySha, removed, keepAudio, n }, d) {
  const month = monthOf(d.card.createdAt), keep = keepAudio(d.card);
  const counts = { audio: 0, photo: 0, video: 0 };
  for (const m of d.media) {
    const label = m.kind === 'audio' ? 'audio' : picKind(m);
    counts[label]++;
    if (mediaBySha.has(m.sha) || !m.blob || removed.has(m.sha) || (m.kind === 'audio' && !keep)) continue;
    const f = await drive.create(`${month}/media`, mediaName(d.card, label, counts[label], extOf(m.mime)), m.blob, m.mime || 'application/octet-stream',
      { nowness: 'media', sha: m.sha, card: d.card.id, kind: m.kind });
    mediaBySha.set(m.sha, f);
    remote.media.push(f);
    n.mediaUp++;
  }
}

// ---------- 5. the card files people read ----------
// Written for every card whose copy here is the one in Drive. A print someone edited in Drive is set aside and a fresh one made.
async function writePrints(s) {
  const taken = new Set(s.remote.print.map(f => f.name.replace(/\.md$/, '')));   // names in use
  for (const d of s.mine.values()) {
    const id = d.card.id, main = dataFile(s, id);
    if (!main || main.props.sha !== d.sha || s.skip(id)) continue;
    await writePrint(s, d, await ownPrint(s, id), taken);
  }
}
// The print of a card that the app may write over, or null. Prints edited in Drive are set aside.
async function ownPrint({ drive, remote, printsOf, n }, id) {
  let ours = null;
  for (const p of printsOf.get(id) || []) {
    const edited = p.props.md5 && p.md5 !== p.props.md5;
    if (edited) {
      await drive.rename(p.id, { name: p.name.replace(/\.md$/, '') + ' (edited in Drive).md', props: { nowness: 'edited', card: id } });
      remote.edited.push({ ...p, props: { nowness: 'edited', card: id } });
      n.editedNow++;
    } else if (!ours) ours = p;
    else await drive.trash(p.id);   // a second untouched print (two phones wrote at once)
  }
  return ours;
}
// Where each recording and photo of a card is in Drive, or why it is not there.
function linksOf({ mediaBySha, removed, keepAudio }, d) {
  const keep = keepAudio(d.card), out = new Map();
  for (const m of d.media) {
    const f = mediaBySha.get(m.sha);
    out.set(m.id, f ? { id: f.id } : { note: removed.has(m.sha) ? 'not kept' : m.kind === 'audio' && !keep ? 'kept on the phone only' : 'not in your Drive yet' });
  }
  return out;
}
async function writePrint(s, d, ours, taken) {
  const { drive, phone, locale, n } = s, id = d.card.id;
  // `of` is the fingerprint of what the print says, previews left out. Previews are only made when the print is written,
  // so two phones whose previews differ by a few bytes never rewrite each other's print.
  const links = linksOf(s, d);
  const of = md5(printOf(d.card, (kind, item) => links.get(item.id), { locale }));
  // The app names the file after the card's first words, and renames it as they change, but only while the file still
  // has the name the app gave it (`named` is that name's MD5). A file someone renamed in Drive keeps their name.
  const theirs = ours && ours.props.named !== md5(ours.name);
  if (ours && !theirs) taken.delete(ours.name.replace(/\.md$/, ''));
  const name = theirs ? ours.name : printName(d.card, taken) + '.md';
  if (ours && ours.props.of === of && ours.name === name) return;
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

// ---------- 6. clips and photos taken off a card that stays: their files go to Drive's trash ----------
// The card lists the fingerprints of what was taken off it (`dropped`, js/parts.js). A file goes only once Drive holds that
// version of the card, and only if no card here uses the same file. The list stays on the card, so a sync that was stopped, or a
// file sent by a sync that was already under way, is dealt with by the next one.
async function dropFiles(s) {
  const { drive, remote, mediaBySha, mine, n } = s;
  const used = new Set([...mine.values()].flatMap(d => d.media.map(m => m.sha)));
  for (const d of mine.values()) {
    if (!d.card.dropped?.length || dataFile(s, d.card.id)?.props.sha !== d.sha) continue;
    const gone = new Set(d.card.dropped.filter(sha => !used.has(sha)));
    for (const f of remote.media) {
      if (f.gone || !gone.has(f.props.sha)) continue;
      await drive.trash(f.id);
      f.gone = true;
      mediaBySha.delete(f.props.sha);
      n.removed++;
    }
  }
}

// ---------- 7. cards deleted on this phone: the card file, photos and recordings go to Drive's trash, a record goes up, the data file is deleted ----------
// The record says the files are dealt with, so it goes up after them: a sync stopped halfway finds no record and goes on.
async function sendDeletes({ drive, remote, dataOf, printsOf, deletedHere, mine, n }) {
  const used = new Set([...mine.values()].flatMap(d => d.media.map(m => m.sha)));
  const deletedThere = new Set(remote.deleted.map(f => f.props.card));
  const drop = async (f, how) => { await how(f.id); f.gone = true; n.removed++; };
  for (const d of deletedHere.values()) {
    if (!deletedThere.has(d.id)) {
      const files = [...(printsOf.get(d.id) || []), ...remote.media.filter(f => f.props.card === d.id && !used.has(f.props.sha))];
      await Promise.all(files.filter(f => !f.gone).map(f => drop(f, id => drive.trash(id))));
      await drive.createHidden(`deleted ${d.id}.json`, stable({ id: d.id, at: d.at, device: d.device || '' }), 'application/json',
        { nowness: 'deleted', card: d.id, at: String(d.at), device: d.device || '' });
    }
    // The person never sees the data file, so one left by a sync that was stopped is deleted whenever it is found.
    for (const f of dataOf.get(d.id) || []) if (!f.gone) await drop(f, id => drive.remove(id));
  }
}

// ---------- 8. recordings and photos a stopped sync did not bring ----------
async function fetchMissing(s) {
  for (const d of s.mine.values()) {
    if (s.skip(d.card.id) || !d.media.some(m => !m.blob && !s.removed.has(m.sha) && s.mediaBySha.has(m.sha))) continue;
    await fetchMedia(s, d.card);
  }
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

// ---------- free up space: the person picks cards, and their audio leaves Drive and (at each phone's next sync) every phone ----------
// The cards on this phone whose audio is in Drive, largest first: [{ card, bytes, count, shas }]. A card this phone does not hold
// is not listed, so its audio is never touched. A file is counted under every card that uses it.
export async function audioInDrive(drive, phone) {
  const remote = await drive.list(), sizes = new Map(), rows = [];
  for (const f of remote.media) if (f.props.kind === 'audio' && f.props.sha) sizes.set(f.props.sha, Number(f.size) || 0);
  for (const card of await phone.cards()) {
    const shas = new Set();
    for (const r of card.recordings || []) {
      const sha = (await phone.media('audio', r.id))?.sha256;
      if (sizes.has(sha)) shas.add(sha);
    }
    if (shas.size) rows.push({ card, count: shas.size, bytes: [...shas].reduce((n, x) => n + sizes.get(x), 0), shas, sizes });
  }
  return rows.sort((a, b) => b.bytes - a.bytes || a.card.createdAt - b.card.createdAt);
}
// Is a card made at `t` within the chosen days? `days`: { mode: 'all' | 'before' | 'after' | 'between', from, to }, days as YYYY-MM-DD in
// this phone's own time. before: earlier than that day. after: later than that day. between: from the first day through the last.
// Null while a day is still to be chosen, so nothing is decided on half a choice.
export function inDays(t, { mode, from, to }) {
  if (mode === 'all') return true;
  if (!from || (mode === 'between' && !to)) return null;
  const start = (day, plus = 0) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d + plus).getTime(); };
  if (mode === 'before') return t < start(from);
  if (mode === 'after') return t >= start(from, 1);
  return t >= start(from) && t < start(to, 1);
}
// What goes when these cards are picked: { shas, bytes, shared }. `shared`: files that stay because a card not picked uses them too.
export function audioToRemove(rows, picked) {
  const stays = new Set(rows.filter(r => !picked.has(r.card.id)).flatMap(r => [...r.shas]));
  const out = { shas: new Set(), bytes: 0, shared: new Set() };
  for (const r of rows) {
    if (!picked.has(r.card.id)) continue;
    for (const sha of r.shas) {
      if (stays.has(sha)) out.shared.add(sha);
      else if (!out.shas.has(sha)) { out.shas.add(sha); out.bytes += r.sizes.get(sha); }
    }
  }
  return out;
}
// Remove exactly these files. They go to Drive's trash; a small record in the hidden folder tells every phone.
export async function removeAudio(drive, shas, onProgress = () => {}) {
  const remote = await drive.list();
  const have = new Set(remote.removed.map(f => f.props.sha));
  const files = remote.media.filter(f => f.props.kind === 'audio' && shas.has(f.props.sha));
  let done = 0;
  for (const f of files) {
    onProgress(`removing audio… ${++done} of ${files.length}`);
    const { sha, card } = f.props;
    if (!have.has(sha)) {
      await drive.createHidden(`removed ${sha}.json`, stable({ sha256: sha, card, at: Date.now() }), 'application/json', { nowness: 'removed', sha, card });
      have.add(sha);
    }
    await drive.trash(f.id);
  }
}
