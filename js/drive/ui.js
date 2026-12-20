// Google Drive in settings: connect, the one line that says how things stand, sync now, disconnect.
// While connected, a sync runs by itself when the app opens, comes back to the front, and every few minutes.
import * as db from '../db.js';
import { sync } from './sync.js';
import { googleDrive, AuthError } from './drive.js';
import * as auth from './auth.js';

const $ = id => document.getElementById(id);
const EVERY = 3 * 60e3;
const ago = t => { const m = Math.round((Date.now() - t) / 60e3); return m < 2 ? 'just now' : m < 90 ? `${m} minutes ago` : m < 36 * 60 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`; };

let hooks = { busy: () => false, current: () => null, changed: async () => {} };
let running = null, note = auth.refused, progress = '';

const phone = {
  cards: () => db.allCards(), deleted: () => db.allDeleted(),
  state: async () => ({ cards: new Map((await db.allCards()).map(c => [c.id, c])), deleted: new Map((await db.allDeleted()).map(d => [d.id, d])), has: new Set((await db.mediaSizes()).keys()) }),
  media: (kind, id) => db.getMedia(kind, id), remember: (kind, id, marks) => db.rememberMedia(kind, id, marks),
  removeAsRecorded: rec => db.removeAsRecorded(rec),
  store: {
    putCard: c => db.putCardAsIs(c), deleteCard: id => db.removeCardOnly(id), hasCard: async id => !!(await db.getCard(id)),
    putMedia: (kind, id, blob, sha) => db.putMedia(kind, id, blob, sha), deleteMedia: (kind, id) => db.deleteMedia(kind, id),
    forget: id => db.forgetDeleted(id), unforget: d => db.putDeleted(d), bumpMargin: c => db.stampMarginOf(c),
  },
};

export function renderDrive() {
  const s = auth.state(), live = !!auth.token();
  const line = !s.on ? 'Keep every card in your own Google Drive, and bring them to another phone. Nowness sees only the files it makes there. (test version)'
    : running ? progress || 'syncing…'
    : !live ? `${s.email || 'Google Drive'} · connect again to go on syncing (for now Google asks every hour)`
    : `${s.email || 'Google Drive'} · ${s.at ? 'synced ' + ago(s.at) : 'connected'}${s.last ? ' · ' + s.last : ''}`;
  $('drLine').textContent = line + (note ? ' · ' + note : '');
  $('drConnect').hidden = s.on && live;
  $('drConnect').textContent = s.on ? 'connect again' : 'connect Google Drive';
  $('drSync').hidden = !s.on || !live;
  $('drSync').disabled = !!running;
  $('drOff').hidden = !s.on;
  $('sumDrive').textContent = !s.on ? 'not connected' : !live ? 'connect again' : 'connected';
}

const said = n => [n.down && `${n.down} in`, n.up && `${n.up} out`, (n.mediaUp + n.mediaDown) && (n.mediaUp + n.mediaDown === 1 ? '1 recording or photo' : `${n.mediaUp + n.mediaDown} recordings and photos`), (n.gone + n.removed) && 'deletes passed on']
  .filter(Boolean).join(', ') || 'nothing new';

export async function syncNow() {
  if (running) return running;
  if (!auth.state().on || !auth.token() || hooks.busy()) return;
  note = '';
  running = (async () => {
    try {
      const drive = googleDrive(auth.token);
      if (!auth.state().email) auth.remember({ email: await drive.who() });
      const current = hooks.current();
      const n = await sync(drive, phone, { skip: id => id === current, onProgress: t => { progress = t; renderDrive(); } });
      auth.remember({ at: Date.now(), last: said(n) });
      if (n.down || n.gone) await hooks.changed();
    } catch (e) {
      note = e instanceof AuthError ? 'connect again' : 'sync stopped: ' + (e?.message || e);
    } finally { running = null; progress = ''; renderDrive(); }
  })();
  return running;
}

export function initDrive(h) {
  hooks = { ...hooks, ...h };
  $('drConnect').onclick = () => auth.connect();
  $('drSync').onclick = () => syncNow();
  $('drOff').onclick = () => { auth.disconnect(); note = 'disconnected; your files stay in your Drive'; renderDrive(); };
  renderDrive();
  if (auth.justConnected) { try { navigator.storage?.persist?.(); } catch {} }
  setTimeout(syncNow, auth.justConnected ? 300 : 3000);
  setInterval(() => { if (!document.hidden) syncNow(); }, EVERY);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - (auth.state().at || 0) > 60e3) syncNow(); });
}
