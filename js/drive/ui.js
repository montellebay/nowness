// Sync and storage in settings.
//   sync:    sign in with Google, the line that says how things stand, sync now, sign out, disconnect everywhere.
//   storage: how much of Nowness is in Drive, which recordings are kept there from now on, and "free up space" for the past.
// While connected, a sync runs by itself when the app opens, comes back to the front, and every few minutes.
import * as db from '../db.js';
import { sync, audioInDrive, audioToRemove, inDays, removeAudio } from './sync.js';
import { googleDrive, AuthError } from './drive.js';
// A drive client on a pass that is fresh now. Throws auth.SignedOut when the person must sign in again.
const driveNow = async () => { await auth.pass(); return googleDrive(auth.token); };
import * as auth from './auth.js';
import { openSheet } from '../sheets.js';

const $ = id => document.getElementById(id);
const EVERY = 3 * 60e3;
const ago = t => { const m = Math.round((Date.now() - t) / 60e3); return m < 2 ? 'just now' : m < 90 ? `${m} minutes ago` : m < 36 * 60 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`; };
const size = b => b < 1e5 ? 'under 0.1 MB' : b < 1e9 ? (b < 1e7 ? (b / 1e6).toFixed(1) : Math.round(b / 1e6)) + ' MB' : (b / 1e9).toFixed(1) + ' GB';
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// The earlier mark "keep the voice": a tag in a card's annotation. No longer offered; it still counts on a phone that was set to
// send only marked cards' audio, until that setting is changed there.
export const VOICE_TAG = '#keepvoice';
export const voiceKept = c => new RegExp(`(^|\\s)${VOICE_TAG}(?![\\p{L}\\p{N}_-])`, 'u').test(c.margin || '');

let hooks = { busy: () => false, current: () => null, changed: async () => {}, keepAudio: () => 'all', words: () => '', ask: async () => false };
let running = null, note = auth.refused, progress = '';
const keepRule = () => { const k = hooks.keepAudio(); return k === 'none' ? () => false : k === 'marked' ? voiceKept : () => true; };

// A small copy of a photo for the card file in Drive: longest side 640 px, JPEG. Null if the photo is not on this phone
// or cannot be read as a picture; the card file then shows a plain link for it.
const PREVIEW_SIDE = 640, PREVIEW_QUALITY = 0.7;
export async function preview(id) {
  const blob = await db.getPhoto(id);
  if (!blob) return null;
  let bmp;
  try { bmp = await createImageBitmap(blob); } catch { return null; }
  const s = Math.min(1, PREVIEW_SIDE / Math.max(bmp.width, bmp.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(bmp.width * s)), height: Math.max(1, Math.round(bmp.height * s)) });
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const url = c.toDataURL('image/jpeg', PREVIEW_QUALITY);
  return url.startsWith('data:image/jpeg') ? url : null;
}

const phone = {
  device: db.deviceId(), preview,
  cards: () => db.allCards(), deleted: () => db.allDeleted(),
  media: (kind, id) => db.getMedia(kind, id), remember: (kind, id, marks) => db.rememberMedia(kind, id, marks),
  removeAsRecorded: rec => db.removeAsRecorded(rec),
  store: {
    putCard: (c, before) => db.putCardAsIs(c, before),   // as Drive holds it, version and all
    putMedia: (kind, id, blob, sha) => db.putMedia(kind, id, blob, sha), deleteMedia: (kind, id) => db.deleteMedia(kind, id),
    letGo: (kind, id, sha, bytes) => db.letGoMedia(kind, id, sha, bytes),
  },
};
// Cards that have a copy someone edited in Drive (kept there beside the card, never read back).
export const signedIn = () => auth.state().on;
export const editedInDrive = id => (auth.state().edited || []).includes(id);

export function renderDrive() {
  const s = auth.state();
  const line = !s.on ? 'A copy of your cards in your own Drive, shared with your other phones.'
    : running ? progress || 'syncing…'
    : `${s.email || 'Google Drive'} · ${s.at ? 'synced ' + ago(s.at) : 'signed in'}${s.last ? ' · ' + s.last : ''}`;
  $('drLine').textContent = line + (note ? ' · ' + note : '');
  $('drConnect').hidden = s.on;
  $('drSync').hidden = !s.on;
  $('drSync').disabled = !!running;
  $('drOff').hidden = !s.on;
  $('sumDrive').textContent = s.on ? 'Google Drive' : 'this phone only';
  // storage
  const d = s.drive;
  $('stLine').textContent = !s.on ? ''
    : !d ? 'Shown after the first sync.'
    : `In Drive: ${plural(d.cards, 'card')} · photos and videos ${size(d.photoBytes)} · audio ${size(d.recordingBytes)}.`
      + (s.used ? ` Google storage: ${size(s.used)}${s.limit ? ' of ' + size(s.limit) : ''}.` : '');
  $('stFree').hidden = !s.on || !d?.recordings;
}

const said = n => [n.down && `${n.down} in`, n.up && `${n.up} out`, n.both && `${plural(n.both, 'card')} changed on two phones at once, both kept`,
  (n.mediaUp + n.mediaDown) && (n.mediaUp + n.mediaDown === 1 ? '1 audio clip or photo' : `${n.mediaUp + n.mediaDown} audio clips and photos`),
  (n.gone + n.removed) && 'deletes passed on', n.freed && `${plural(n.freed, 'audio clip')} let go`]
  .filter(Boolean).join(', ') || 'nothing new';

export async function syncNow() {
  if (running) return running;
  if (!auth.state().on || hooks.busy()) return;
  note = '';
  running = (async () => {
    try {
      const drive = await driveNow();
      const current = hooks.current();
      const n = await sync(drive, phone, { skip: id => id === current || id === hooks.current(),   // also a card opened while the sync runs
        keepAudio: keepRule(), locale: navigator.language,
        onProgress: t => { progress = t; renderDrive(); } });
      auth.remember({ at: Date.now(), last: said(n), drive: n.drive, edited: n.edited, ...(await drive.about()) });
      if (n.down || n.gone || n.freed || n.both || n.editedNow || n.mediaDown) await hooks.changed();
    } catch (e) {
      // Drive refusing a pass is not being signed out: the pass is dropped and the next sync asks the server for a new one.
      if (e instanceof AuthError) auth.dropPass();
      note = e instanceof auth.SignedOut ? e.message : e instanceof AuthError ? 'sync stopped: Google Drive refused the pass. The next sync asks for a new one.' : 'sync stopped: ' + (e?.message || e);
    } finally { running = null; progress = ''; renderDrive(); }
  })();
  return running;
}

// A sync that starts now: one already under way may have read Drive too early, so it is let finish first.
async function freshSync() {
  while (running) await running;
  return syncNow();
}

// ---------- free up space ----------
// The cards whose audio is in Drive, largest first, PAGE at a time. Nothing is picked beforehand. The dates (folded until touched)
// narrow the list; changing them drops the picks outside them, so nothing out of sight is ever removed.
const PAGE = 50;
let rows = [], picked = new Set(), shown = PAGE;
const num = n => n.toLocaleString();
const shortDay = t => { const d = new Date(t); return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) }); };
const long = ms => ms < 60e3 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60e3)} min`;
const days = () => ({ mode: $('fuDays').querySelector('input[name=fuMode]:checked').value, from: $('fuFrom').value, to: $('fuTo').value });
const chosen = () => inDays(0, days()) !== null;   // false while a day is still to be chosen
const listed = () => chosen() ? rows.filter(r => inDays(r.card.createdAt, days())) : rows;
function say(text) { $('fuCount').textContent = text; }
function countFree() {
  const r = audioToRemove(rows, picked), list = listed();
  $('fuGo').disabled = !r.shas.size || !chosen();
  $('fuAll').hidden = !rows.length || (!picked.size && (!chosen() || !list.length));
  $('fuAll').textContent = picked.size ? 'pick none' : `pick all ${num(list.length)}`;
  say(!chosen() ? 'Choose a date.' : !list.length ? 'No card with audio in these dates.' : !picked.size ? 'No card picked.'
    : `${num(picked.size)} ${picked.size === 1 ? 'card' : 'cards'} picked · ${size(r.bytes)}`
    + (r.shared.size ? ` · ${plural(r.shared.size, 'audio clip')} also in a card that is not picked, so kept` : ''));
}
function rowFor({ card, bytes }) {
  const li = document.createElement('li'), row = document.createElement('label'), box = document.createElement('input');
  box.type = 'checkbox';
  box.value = card.id;
  box.checked = picked.has(card.id);
  const words = document.createElement('span'), first = document.createElement('span'), day = document.createElement('span'), much = document.createElement('span');
  words.className = 'fuwords';
  first.className = 'first';
  first.textContent = hooks.words(card).slice(0, 120) || 'a moment without words';
  day.className = much.className = 'small';
  day.textContent = shortDay(card.createdAt);
  much.textContent = `${long(card.recordings.reduce((s, r) => s + (r.duration || 0), 0))} · ${size(bytes)}`;
  words.append(first, day);
  row.append(box, words, much);
  li.append(row);
  return li;
}
function listFree() {
  const list = listed();
  $('fuList').replaceChildren(...list.slice(0, shown).map(rowFor));
  moreFree(list);
  $('fuPick').hidden = !rows.length;
}
// "show 50 more" at the end of the list, while there is more.
function moreFree(list) {
  const left = list.length - shown;
  if (left <= 0) return;
  const li = document.createElement('li'), more = document.createElement('button');
  more.type = 'button';
  more.className = 'link small';
  more.textContent = `show ${Math.min(PAGE, left)} more`;
  more.onclick = () => {
    li.replaceWith(...list.slice(shown, shown + PAGE).map(rowFor));
    shown += PAGE;
    moreFree(list);
  };
  li.append(more);
  $('fuList').append(li);
}
const dayText = v => { const [y, m, d] = v.split('-').map(Number); return shortDay(new Date(y, m - 1, d)); };
function daysChanged() {
  const { mode, from, to } = days();
  $('fuFromRow').hidden = mode === 'all';
  $('fuToRow').hidden = mode !== 'between';
  $('fuFromWord').textContent = mode === 'between' ? 'from' : mode;
  $('fuDaysBtn').textContent = mode === 'all' ? 'all dates' : !chosen() ? mode : mode === 'between' ? `${dayText(from)} – ${dayText(to)}` : `${mode} ${dayText(from)}`;
  if (chosen()) { const keep = new Set(listed().map(r => r.card.id)); picked = new Set([...picked].filter(id => keep.has(id))); }
  shown = PAGE;
  listFree();
  $('fuList').scrollTop = 0;
  countFree();
}
function openDays(on) {
  $('fuDays').hidden = !on;
  $('fuDaysBtn').setAttribute('aria-expanded', on);
}
async function openFree() {
  if (hooks.busy()) return;
  rows = [];
  picked = new Set();
  $('fuDays').querySelector('input[value=all]').checked = true;
  $('fuFrom').value = $('fuTo').value = '';
  openDays(false);
  daysChanged();
  say('reading your Drive…');
  openSheet($('freeup'));
  await freshSync();   // so Drive and this phone agree before anything is listed
  try {
    rows = await audioInDrive(await driveNow(), phone);
    listFree();
    if (rows.length) countFree(); else say('No audio of the cards on this phone is in your Drive.');
  } catch (e) { say('Could not read your Drive: ' + (e?.message || e)); }
}
// "pick all": every card in the chosen dates, also those further down than the list shows. With any picked, it says "pick none".
function pickAll() {
  picked = new Set(picked.size ? [] : listed().map(r => r.card.id));
  for (const i of $('fuList').querySelectorAll('input')) i.checked = picked.has(i.value);
  countFree();
}
const lockFree = on => { $('fuGo').disabled = on; $('fuList').inert = $('fuPick').inert = on; };
async function goFree() {
  const { shas, bytes } = audioToRemove(rows, picked);
  const which = picked.size === 1 ? '1 card' : `${num(picked.size)} cards`;
  if (!await hooks.ask(`Remove the audio of ${which}, ${size(bytes)}? The words and photos stay. The audio waits in your Drive's trash for 30 days.`, 'remove audio')) return;
  lockFree(true);
  try {
    await removeAudio(await driveNow(), shas, say);
    say('letting go of it on this phone…');
    await freshSync();   // this phone lets go of them now; the others at their next sync
    rows = await audioInDrive(await driveNow(), phone);
    picked = new Set();
    listFree();
    countFree();
    say(`${size(bytes)} removed. It waits in your Drive's trash for 30 days.`);
  } catch (e) {
    say('Stopped: ' + (e?.message || e) + '. What was already removed stays removed. Try again for the rest.');
    $('fuGo').disabled = false;
  }
  $('fuList').inert = $('fuPick').inert = false;
}

export function initDrive(h) {
  hooks = { ...hooks, ...h };
  $('drConnect').onclick = () => auth.connect();
  $('drSync').onclick = () => syncNow();
  $('drOff').onclick = async () => { await auth.signOut(); note = 'signed out on this phone; your files stay in your Drive'; renderDrive(); };
  $('stFree').onclick = openFree;
  $('fuList').onchange = e => { if (e.target.checked) picked.add(e.target.value); else picked.delete(e.target.value); countFree(); };
  $('fuDays').onchange = daysChanged;
  $('fuDaysBtn').onclick = () => openDays($('fuDays').hidden);
  $('fuAll').onclick = pickAll;
  $('fuGo').onclick = goFree;
  renderDrive();
  if (auth.justConnected) { try { navigator.storage?.persist?.(); } catch {} }
  setTimeout(syncNow, auth.justConnected ? 300 : 3000);
  setInterval(() => { if (!document.hidden) syncNow(); }, EVERY);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - (auth.state().at || 0) > 60e3) syncNow(); });
}
