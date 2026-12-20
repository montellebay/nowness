// The back up and restore screens, and the quiet line about backups in settings.
import * as db from '../db.js';
import { VERSION } from '../version.js';
import { packVibe, unpackVibe } from '../vibes.js';
import { buildPack, estimate } from './pack.js';
import { readBackup } from './read.js';
import { fold, plan, apply, undoRestore, coverage } from './restore.js';
import { BIG, dayOf, rangeOf, packName, quiet } from './format.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DAY = 86400e3, UNDO_FOR = 7 * DAY, NUDGE_AFTER = 14 * DAY;
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const size = b => b < 1e5 ? 'under 0.1 MB' : b < 1e7 ? (b / 1e6).toFixed(1) + ' MB' : Math.round(b / 1e6) + ' MB';
const day = d => { const [y, m, x] = d.split('-').map(Number); return new Date(y, m - 1, x).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(y === new Date().getFullYear() ? {} : { year: 'numeric' }) }); };
const span = (from, to) => from === to ? day(from) : `${day(from)} to ${day(to)}`;
const ago = t => { const m = Math.round((Date.now() - t) / 60e3); return m < 2 ? 'just now' : m < 90 ? `${m} minutes ago` : m < 36 * 60 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`; };
const hasContent = c => !!(c.text?.trim() || c.recordings?.length || c.photos?.length || c.margin?.trim());

let hooks = { busy: () => false, restored: () => {} };

// ---------- what is backed up ----------
// A card counts as backed up once a pack the person said they saved held its recordings and photos, and it has not changed since.
async function standing() {
  const [cards, packs] = [(await db.allCards()).filter(hasContent), await db.allPacks()];
  const safe = new Map();
  for (const p of packs) for (const id of p.cardIds || []) safe.set(id, Math.max(safe.get(id) || 0, p.madeAt));
  const waiting = cards.filter(c => !(safe.get(c.id) >= quiet(c)));
  return { cards, packs, waiting };
}
export async function refreshBackupLine() {
  const { cards, packs, waiting } = await standing();
  const last = packs[0];
  const left = waiting.length ? `${plural(waiting.length, 'card')} not yet backed up` : cards.length ? 'everything is backed up' : 'no cards yet';
  $('bkLine').textContent = (last ? `last backup ${ago(last.madeAt)}` : 'no backup yet') + ' · ' + left;
  $('sumData').textContent = !cards.length ? 'kept on this phone' : waiting.length ? `${waiting.length} not backed up` : 'backed up';
  $('bkList').innerHTML = packs.slice(0, 6).map(p => `<li>${esc(span(p.range.from, p.range.to))} · ${esc(size(p.bytes))} · made ${esc(day(dayOf(p.madeAt)))}</li>`).join('');
  // After two weeks with cards waiting, a soft dot on "settings". Never a pop-up.
  const since = Math.max(last?.madeAt || 0, Math.min(...waiting.map(c => c.createdAt)));
  $('settingsBtn').classList.toggle('due', waiting.length > 0 && Date.now() - since > NUDGE_AFTER);
  const undo = await db.getUndo();
  if (undo && Date.now() - undo.at > UNDO_FOR) await db.clearUndo();
  $('undoLine').hidden = !undo || Date.now() - undo.at > UNDO_FOR;
  if (undo) $('undoText').textContent = `restored ${ago(undo.at)}`;
  let kept = false;
  try { kept = await navigator.storage?.persisted?.(); } catch {}
  $('keepLine').textContent = kept ? 'This browser has promised not to clear your cards.' : 'This browser may clear what it holds if the phone runs low on space. A saved backup is the safe copy.';
}

// ---------- back up ----------
let made = null;   // { file, record } once a pack is built
const show = (id, on) => { $(id).hidden = !on; };
function stage(which) { for (const s of ['bkPick', 'bkBusy', 'bkReady']) show(s, s === which); }

async function pickedRange() {
  const { cards, packs, waiting } = await standing();
  const today = dayOf(Date.now()), now = new Date();
  const firstCard = cards.length ? dayOf(Math.min(...cards.map(c => c.createdAt))) : today;
  const v = $('bkRange').value;
  let from = $('bkFrom').value || today, to = $('bkTo').value || today;
  if (v === 'since') { from = waiting.length ? dayOf(Math.min(...waiting.map(c => c.createdAt))) : packs[0] ? packs[0].range.to : firstCard; to = today; }
  if (v === 'month') { from = dayOf(new Date(now.getFullYear(), now.getMonth(), 1).getTime()); to = today; }
  if (v === 'last') { from = dayOf(new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime()); to = dayOf(new Date(now.getFullYear(), now.getMonth(), 0).getTime()); }
  if (v === 'all') { from = firstCard; to = today; }
  if (from > to) [from, to] = [to, from];
  if (v !== 'dates') { $('bkFrom').value = from; $('bkTo').value = to; }
  return { range: rangeOf(from, to), cards };
}
async function showSize() {
  const { range, cards } = await pickedRange();
  const e = estimate(cards, await db.mediaSizes(), range);
  $('bkSize').textContent = !e.all ? 'There are no cards to back up yet.'
    : `${e.cards ? plural(e.cards, 'card') + ' with ' + (e.files ? plural(e.files, 'recording or photo', 'recordings and photos') : 'no recordings or photos') : 'No cards were made in these days'}, and the words of all ${plural(e.all, 'card')} · about ${size(e.bytes)}`
      + (e.bytes > BIG ? '. That is large for a phone to hand over in one file; a shorter range is safer.' : '');
  $('bkMake').disabled = !e.all;
}
async function openBackup() {
  if (hooks.busy()) return;
  made = null;
  $('bkRange').value = 'since';
  stage('bkPick');
  show('bkAsk', false);
  await showSize();
  $('backup').showModal();
  try { await navigator.storage?.persist?.(); } catch {}
}
async function makeBackup() {
  const { range, cards } = await pickedRange();
  stage('bkBusy');
  $('bkBusyText').textContent = 'making the backup…';
  try {
    const device = db.deviceId();
    const vibes = [];
    for (const m of await db.allVibes()) { try { vibes.push({ id: m.id, json: await (await packVibe(m)).text() }); } catch {} }
    const src = { cards, deleted: await db.allDeleted(), vibes, media: (kind, id) => db.getMedia(kind, id), remember: (kind, id, marks) => db.rememberMedia(kind, id, marks) };
    const now = Date.now();
    const { blob, manifest } = await buildPack(src, { range, device, version: VERSION, now,
      onProgress: (n, of) => { $('bkBusyText').textContent = `making the backup… ${n} of ${plural(of, 'card')}`; } });
    const again = (await db.allPacks()).filter(p => p.device === device && p.range.from === range.from && p.range.to === range.to).length;
    const file = new File([blob], packName(range, device, again + 1), { type: 'application/zip' });
    const here = new Map();
    for (const m of manifest.media) here.set(m.card, (here.get(m.card) ?? true) && m.here);
    const cardIds = cards.filter(c => c.createdAt >= range.fromMs && c.createdAt < range.toMs && here.get(c.id) !== false).map(c => c.id);
    made = { file, record: { id: manifest.pack, name: file.name, madeAt: now, range, bytes: file.size, device, cardIds } };
    $('bkReadyText').textContent = `${file.name} · ${size(file.size)} is ready.`;
    show('bkAsk', false);
    show('bkSave', true);
    stage('bkReady');
  } catch (e) {
    stage('bkPick');
    $('bkSize').textContent = 'The backup could not be made: ' + (e?.message || e);
  }
}
function download(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
}
async function saveBackup() {
  if (!made) return;
  const { file } = made;
  let shared = false;
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: file.name }); shared = true; }
  } catch (e) {
    if (e?.name === 'AbortError') return;   // the share sheet was closed without choosing a place
  }
  if (!shared) download(file);
  show('bkAsk', true);
}
async function savedIt(yes) {
  if (yes && made) await db.putPack(made.record);
  made = null;
  $('backup').close();
  await refreshBackupLine();
}

// ---------- restore, and "check a backup" (the same steps, stopped before anything changes) ----------
let rs = { check: false, packs: [], failed: [], folded: null, plan: null };
function openRestore(check) {
  if (hooks.busy()) return;
  rs = { check, packs: [], failed: [], folded: null, plan: null };
  $('rsTitle').textContent = check ? 'check a backup' : 'restore';
  $('rsIntro').textContent = check ? 'Choose backup files to open them and check every file inside. Nothing on this phone changes.'
    : 'Choose one or more backup files. Restore adds and updates; it never deletes, and nothing changes until you have seen what it would do.';
  $('rsChoose').textContent = 'choose backup files';
  $('rsPacks').innerHTML = '';
  $('rsRange').value = 'all';
  $('rsGone').checked = false;
  for (const id of ['rsOptions', 'rsDone', 'rsGo', 'rsBusy', 'rsDates']) show(id, false);
  show('rsChoose', true);
  $('restore').showModal();
}
async function phoneNow() {
  return { cards: new Map((await db.allCards()).map(c => [c.id, c])), deleted: new Map((await db.allDeleted()).map(d => [d.id, d])), has: new Set((await db.mediaSizes()).keys()) };
}
async function readFiles(files) {
  show('rsBusy', true); show('rsGo', false); show('rsDone', false);
  for (const f of files) {
    if (rs.packs.some(p => p.name === f.name && p.bytes === f.size)) continue;
    $('rsBusy').textContent = `reading ${f.name}…`;
    try {
      const pack = await readBackup(f, { onProgress: (n, of) => { if (n % 5 === 0 || n === of) $('rsBusy').textContent = `checking ${f.name}… ${n} of ${of} files`; } });
      rs.packs.push(Object.assign(pack, { bytes: f.size }));
    } catch (e) { rs.failed.push({ name: f.name, why: e?.message || String(e) }); }
  }
  show('rsBusy', false);
  $('rsChoose').textContent = 'add more files';
  $('rsPacks').innerHTML = rs.packs.map(p => {
    const hurt = p.problems.length ? ` · <span class="bad">${plural(p.problems.length, 'problem')}: ${esc(p.problems.slice(0, 3).join('; '))}${p.problems.length > 3 ? '…' : ''}</span>` : ' · whole';
    return `<li>${esc(p.name)} · ${p.range ? esc(span(p.range.from, p.range.to)) : 'no days'}${p.madeAt ? ' · made ' + esc(day(dayOf(p.madeAt))) : ''}${hurt}</li>`;
  }).join('') + rs.failed.map(f => `<li class="bad">${esc(f.why)}</li>`).join('');
  if (!rs.packs.length) return;
  rs.folded = fold(rs.packs);
  const cov = coverage(rs.packs);
  if (cov.length && !$('rsFrom').value) { $('rsFrom').value = cov[0].from; $('rsTo').value = cov[cov.length - 1].to; }
  await showPlan();
}
async function showPlan() {
  if (!rs.folded) return;
  const dates = $('rsRange').value === 'dates' && $('rsFrom').value && $('rsTo').value;
  show('rsDates', $('rsRange').value === 'dates');
  const [from, to] = dates ? [$('rsFrom').value, $('rsTo').value].sort() : [];
  const p = rs.plan = plan(rs.folded, await phoneNow(), { range: dates ? rangeOf(from, to) : null, bringBack: $('rsGone').checked });
  const n = p.counts, would = rs.check ? 'would be ' : 'will be ';
  const line = (count, words, quietly) => count ? `<li${quietly ? ' class="quiet"' : ''}><b>${count}</b><span>${esc(words)}</span></li>` : '';
  $('rsSummary').innerHTML = [
    line(n.fresh, `${n.fresh === 1 ? 'card' : 'cards'} not on this phone, ${would}restored`),
    line(n.updated, `newer in the backup, ${would}updated`),
    line(n.taken, `${n.taken === 1 ? 'annotation' : 'annotations'} newer in the backup, ${would}taken`),
    line(n.merged, `${n.merged === 1 ? 'annotation' : 'annotations'} changed in both places, tags ${would}combined`),
    line(n.both, `${n.both === 1 ? 'annotation' : 'annotations'} changed in both places, both notes ${would}kept, one after the other`),
    line(n.split, `sealed differently in two places, ${would}kept as a second card tagged #from-backup`),
    line(n.media, `${n.media === 1 ? 'recording or photo' : 'recordings and photos'} ${would}copied in · ${size(n.bytes)}`),
    line(n.same, 'the same on this phone', true),
    line(n.kept, 'newer on this phone, kept as they are', true),
    line(!$('rsGone').checked && n.gone, 'deleted on this phone, left deleted', true),
    line(n.elsewhere, 'recordings and photos outside the dates you chose', true),
  ].join('') || '<li class="quiet"><b>0</b><span>cards in these files</span></li>';
  show('rsGoneRow', n.gone > 0 && !rs.check);
  $('rsGoneText').textContent = `also restore the ${plural(n.gone, 'card')} deleted on this phone`;
  const notes = [];
  if (n.lacking) {
    const d = p.lackingDays;
    notes.push(`${plural(n.lacking, 'recording or photo', 'recordings and photos')} from ${span(d[0], d[d.length - 1])} ${n.lacking === 1 ? 'is' : 'are'} not in these files. Add the backup that covers those days, or go on without: the words are restored either way.`);
  }
  if (rs.check) notes.push(rs.packs.some(x => x.problems.length) || rs.failed.length ? 'Some files have problems, listed above. Everything else can be restored.' : 'These files are whole, and can be restored.');
  else if (p.nothing) notes.push('Nothing to restore: this phone already holds everything in these files.');
  $('rsNote').textContent = notes.join(' ');
  show('rsOptions', true);
  show('rsGo', !rs.check && !p.nothing);
}
const store = {
  putCard: c => db.putRestored(c), deleteCard: id => db.removeCardOnly(id), hasCard: async id => !!(await db.getCard(id)),
  putMedia: (kind, id, blob, sha) => db.putMedia(kind, id, blob, sha), deleteMedia: (kind, id) => db.deleteMedia(kind, id),
  forget: id => db.forgetDeleted(id), unforget: d => db.putDeleted(d), bumpMargin: c => db.stampMarginOf(c), saveUndo: u => db.putUndo(u),
};
// A pack that was just restored from is a saved backup too: the cards whose recordings and photos it holds count as backed up.
async function rememberPacks(packs) {
  const have = new Set((await db.allPacks()).map(p => p.id));
  for (const p of packs) {
    if (!p.id || !p.range || have.has(p.id) || p.problems.length) continue;
    const whole = c => [...(c.content.recordings || []), ...(c.content.photos || [])].every(m => m.sha256 && p.media.has(m.sha256));
    const cardIds = p.cards.filter(c => c.content.createdAt >= p.range.fromMs && c.content.createdAt < p.range.toMs && whole(c)).map(c => c.id);
    await db.putPack({ id: p.id, name: p.name, madeAt: p.madeAt, range: p.range, bytes: p.bytes, device: p.device, cardIds, restored: true });
  }
}
async function restoreVibes(texts) {
  let n = 0;
  const have = new Set((await db.allVibes()).flatMap(v => [v.id, v.from?.id]).filter(Boolean));
  for (const t of texts) {
    try {
      const id = JSON.parse(t).id;
      if (have.has(id)) continue;
      await db.putVibe(await unpackVibe(t, 'backup'));
      have.add(id); n++;
    } catch {}
  }
  return n;
}
async function goRestore() {
  if (!rs.plan || rs.check) return;
  show('rsGo', false); show('rsChoose', false); show('rsOptions', false);
  show('rsBusy', true);
  $('rsBusy').textContent = 'restoring…';
  try {
    await showPlan();   // the phone as it is this moment
    show('rsOptions', false); show('rsGo', false);
    const p = rs.plan;
    await apply(p, rs.folded, store, { onProgress: (n, of) => { if (n % 3 === 0 || n === of) $('rsBusy').textContent = `restoring… ${n} of ${of}`; } });
    await rememberPacks(rs.packs);
    const vibes = await restoreVibes(rs.folded.vibes);
    const parts = [p.writes.length && plural(p.writes.length, 'card'), p.counts.media && plural(p.counts.media, 'recording or photo', 'recordings and photos'), vibes && plural(vibes, 'vibe')].filter(Boolean);
    $('rsDone').textContent = `Restored ${parts.join(', ')}. For 7 days this can be undone, in settings under backup files.`
      + (p.review.length ? ` ${plural(p.review.length, 'annotation')} now ${p.review.length === 1 ? 'holds' : 'hold'} two notes, one after the other; edit them as you like.` : '');
  } catch (e) {
    $('rsDone').textContent = 'Restore stopped: ' + (e?.message || e) + '. What it had changed can be undone in settings, under backup files.';
  }
  show('rsBusy', false); show('rsDone', true);
  rs.plan = null;
  await hooks.restored();
  await refreshBackupLine();
}
async function undo() {
  const u = await db.getUndo();
  if (!u) return;
  $('undoBtn').disabled = true;
  await undoRestore(u, store);
  await db.clearUndo();
  $('undoBtn').disabled = false;
  await hooks.restored();
  await refreshBackupLine();
}

export function initBackup(h) {
  hooks = { ...hooks, ...h };
  $('backupBtn').onclick = openBackup;
  $('bkRange').onchange = showSize;
  for (const id of ['bkFrom', 'bkTo']) $(id).onchange = () => { $('bkRange').value = 'dates'; showSize(); };
  $('bkMake').onclick = makeBackup;
  $('bkSave').onclick = saveBackup;
  $('bkYes').onclick = () => savedIt(true);
  $('bkNo').onclick = () => savedIt(false);
  $('restoreBtn').onclick = () => openRestore(false);
  $('checkBtn').onclick = () => openRestore(true);
  $('rsChoose').onclick = () => $('rsFiles').click();
  $('rsFiles').onchange = async () => { const files = [...$('rsFiles').files]; $('rsFiles').value = ''; if (files.length) await readFiles(files); };
  for (const id of ['rsRange', 'rsFrom', 'rsTo', 'rsGone']) $(id).onchange = showPlan;
  $('rsGo').onclick = goRestore;
  $('undoBtn').onclick = undo;
  refreshBackupLine();
}
