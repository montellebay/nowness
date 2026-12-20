// Sync and storage in settings.
//   sync:    sign in with Google, the line that says how things stand, sync now, sign out, disconnect everywhere.
//   storage: how much of Nowness is in Drive, which recordings are kept there from now on, and "free up space" for the past.
// While connected, a sync runs by itself when the app opens, comes back to the front, and every few minutes.
import * as db from '../db.js';
import { sync, freeUp } from './sync.js';
import { googleDrive, AuthError } from './drive.js';
// A drive client on a pass that is fresh now. Throws auth.SignedOut when the person must sign in again.
const driveNow = async () => { await auth.pass(); return googleDrive(auth.token); };
import * as auth from './auth.js';

const $ = id => document.getElementById(id);
const EVERY = 3 * 60e3;
const ago = t => { const m = Math.round((Date.now() - t) / 60e3); return m < 2 ? 'just now' : m < 90 ? `${m} minutes ago` : m < 36 * 60 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`; };
const size = b => b < 1e5 ? 'under 0.1 MB' : b < 1e9 ? (b < 1e7 ? (b / 1e6).toFixed(1) : Math.round(b / 1e6)) + ' MB' : (b / 1e9).toFixed(1) + ' GB';
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// A card is marked by a tag in its annotation, so the mark is plain to see and travels with the card to every phone.
export const VOICE_TAG = '#keepvoice';
export const voiceKept = c => new RegExp(`(^|\\s)${VOICE_TAG}(?![\\p{L}\\p{N}_-])`, 'u').test(c.margin || '');

let hooks = { busy: () => false, current: () => null, changed: async () => {}, keepAudio: () => 'all' };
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
    putCard: c => db.putCardAsIs(c),   // as Drive holds it, version and all
    putMedia: (kind, id, blob, sha) => db.putMedia(kind, id, blob, sha), deleteMedia: (kind, id) => db.deleteMedia(kind, id),
    letGo: (kind, id, sha) => db.letGoMedia(kind, id, sha),
  },
};
// Cards that have a copy someone edited in Drive (kept there beside the card, never read back).
export const editedInDrive = id => (auth.state().edited || []).includes(id);

export function renderDrive() {
  const s = auth.state();
  const line = !s.on ? 'Keep every card in your own Google Drive, and bring them to another phone. Nowness sees only the files it makes there. Cards and files go straight from this phone to your Drive; the Nowness server keeps only the permission you give, so you sign in once.'
    : running ? progress || 'syncing…'
    : `${s.email || 'Google Drive'} · ${s.at ? 'synced ' + ago(s.at) : 'signed in'}${s.last ? ' · ' + s.last : ''}`;
  $('drLine').textContent = line + (note ? ' · ' + note : '');
  $('drConnect').hidden = s.on;
  $('drSync').hidden = !s.on;
  $('drSync').disabled = !!running;
  $('drOff').hidden = !s.on;
  $('drAll').hidden = !s.on;
  $('sumDrive').textContent = s.on ? 'Google Drive' : 'not signed in';
  // storage
  const d = s.drive;
  $('stLine').textContent = !s.on ? 'Sign in under sync to keep cards in your Google Drive. Until then they are only on this phone.'
    : !d ? 'Shown after the first sync.'
    : `In your Drive: ${plural(d.cards, 'card')} · ${plural(d.photos, 'photo')}, ${size(d.photoBytes)} · ${plural(d.recordings, 'recording')}, ${size(d.recordingBytes)}.`
      + (s.used ? ` Your Google storage: ${size(s.used)}${s.limit ? ' of ' + size(s.limit) : ''} used.` : '');
  $('sumStore').textContent = d ? size(d.photoBytes + d.recordingBytes) : '';
  $('stFree').hidden = !s.on || !d?.recordings;
}

const said = n => [n.down && `${n.down} in`, n.up && `${n.up} out`, n.both && `${plural(n.both, 'card')} changed on two phones at once, both kept`,
  (n.mediaUp + n.mediaDown) && (n.mediaUp + n.mediaDown === 1 ? '1 recording or photo' : `${n.mediaUp + n.mediaDown} recordings and photos`),
  (n.gone + n.removed) && 'deletes passed on', n.moved && 'app data moved out of sight', n.freed && `${plural(n.freed, 'recording')} let go`]
  .filter(Boolean).join(', ') || 'nothing new';

export async function syncNow() {
  if (running) return running;
  if (!auth.state().on || hooks.busy()) return;
  note = '';
  running = (async () => {
    try {
      const drive = await driveNow();
      const current = hooks.current();
      const n = await sync(drive, phone, { skip: id => id === current, keepAudio: keepRule(), locale: navigator.language,
        onProgress: t => { progress = t; renderDrive(); } });
      auth.remember({ at: Date.now(), last: said(n), drive: n.drive, edited: n.edited, ...(await drive.about()) });
      if (n.down || n.gone || n.freed || n.both || n.editedNow) await hooks.changed();
    } catch (e) {
      // Drive refusing a pass is not being signed out: the pass is dropped and the next sync asks the server for a new one.
      if (e instanceof AuthError) auth.dropPass();
      note = e instanceof auth.SignedOut ? e.message : e instanceof AuthError ? 'sync stopped: Google Drive refused the pass. The next sync asks for a new one.' : 'sync stopped: ' + (e?.message || e);
    } finally { running = null; progress = ''; renderDrive(); }
  })();
  return running;
}

// ---------- free up space ----------
let cardsNow = new Map();
function picker() {
  const which = $('fuWhich').value, d = $('fuDate').value;
  const [y, m, x] = d ? d.split('-').map(Number) : [];
  const before = d ? new Date(y, m - 1, x).getTime() : 0;
  return id => {
    const c = cardsNow.get(id);
    if (!c) return false;   // a card this phone does not hold is left alone
    return which === 'all' ? true : which === 'unmarked' ? !voiceKept(c) : before > 0 && c.createdAt < before;
  };
}
async function countFree() {
  $('fuDateRow').hidden = $('fuWhich').value !== 'before';
  $('fuGo').disabled = true;
  if ($('fuWhich').value === 'before' && !$('fuDate').value) { $('fuCount').textContent = 'Choose a date.'; return; }
  $('fuCount').textContent = 'counting…';
  try {
    const r = await freeUp(await driveNow(), { pick: picker() });
    $('fuCount').textContent = r.count ? `${plural(r.count, 'recording')} · ${size(r.bytes)} would be removed.` : 'No recordings match.';
    $('fuGo').disabled = !r.count;
  } catch (e) { $('fuCount').textContent = 'Could not count: ' + (e?.message || e); }
}
async function openFree() {
  if (hooks.busy()) return;
  await syncNow();   // so Drive and this phone agree before anything is counted
  cardsNow = new Map((await db.allCards()).map(c => [c.id, c]));
  $('fuWhich').value = 'unmarked';
  $('freeup').showModal();
  await countFree();
}
async function goFree() {
  $('fuGo').disabled = true;
  try {
    const r = await freeUp(await driveNow(), { pick: picker(), go: true, onProgress: t => { $('fuCount').textContent = t; } });
    $('fuCount').textContent = `${plural(r.count, 'recording')} removed · ${size(r.bytes)}. They are in your Drive's trash for 30 days.`;
    await syncNow();
  } catch (e) { $('fuCount').textContent = 'Stopped: ' + (e?.message || e) + '. What was already removed stays removed.'; }
}

export function initDrive(h) {
  hooks = { ...hooks, ...h };
  $('drConnect').onclick = () => auth.connect();
  $('drSync').onclick = () => syncNow();
  $('drOff').onclick = async () => { await auth.signOut(); note = 'signed out on this phone; your files stay in your Drive'; renderDrive(); };
  $('drAll').onclick = async () => {
    note = await auth.disconnectAll() ? 'disconnected on every phone; your files stay in your Drive' : 'could not reach the Nowness server; nothing was changed';
    renderDrive();
  };
  $('stFree').onclick = openFree;
  $('fuWhich').onchange = countFree;
  $('fuDate').onchange = countFree;
  $('fuGo').onclick = goFree;
  renderDrive();
  if (auth.justConnected) { try { navigator.storage?.persist?.(); } catch {} }
  setTimeout(syncNow, auth.justConnected ? 300 : 3000);
  setInterval(() => { if (!document.hidden) syncNow(); }, EVERY);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - (auth.state().at || 0) > 60e3) syncNow(); });
}
