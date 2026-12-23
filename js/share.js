// Sharing a vibe with everyone, through the Nowness server (montellebay/backend, apps/nowness/src/vibes.ts).
// A shared vibe is public at once: under "find more" and on the community page (community/).
// Each vibe has a key made on this phone. The key is the only thing that can change or delete what was shared, so it is
// kept here before anything is sent, apart from the vibe itself (editing or deleting the vibe never touches it).
import { API } from './drive/auth.js';

const KEY = 'nowness.shares', APP_ID = 'nowness.vibeCounter';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
function keep(vibeId, change) {
  const all = read();
  all[vibeId] = { ...all[vibeId], ...change };
  localStorage.setItem(KEY, JSON.stringify(all));   // a phone that cannot keep the key must not send: this throws, and share() says so
}
// What this phone knows about a vibe it shared: { key, contact, id, at, state }, or null. `at` is when the server took it.
// state: live | deleted (by its maker) | down (by the keeper of Nowness) | '' (never arrived)
export const shareOf = vibeId => read()[vibeId] || null;
export const isLive = s => s?.state === 'live';
export const ownIds = () => Object.values(read()).map(s => s.id).filter(Boolean);
// The vibe on this phone that was shared under this id, for the community page.
export const ownVibeId = id => Object.entries(read()).find(([, s]) => s.id === id)?.[0];

function randomKey() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export class NoAnswer extends Error {}   // the server could not be reached, so nobody knows whether it arrived
export async function ask(path, body) {
  let r;
  try {
    r = await fetch(API + path, body === undefined ? { credentials: 'include', cache: 'no-store' }
      : { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new NoAnswer('no answer from the server. are you online?'); }
  const out = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(out?.message || `the server answered ${r.status}`), { status: r.status });
  if (!out) throw new NoAnswer('the server\'s answer could not be read.');
  return out;
}

// `vibe` is the finished vibe (vibeObject in js/vibes.js). Sending again replaces what is shared: same key.
export async function share(vibeId, vibe, contact) {
  const key = shareOf(vibeId)?.key || randomKey();
  try { keep(vibeId, { key, contact }); } catch { throw new Error('this phone has no room to remember the share, so it was not sent.'); }
  const r = await ask('/vibes/share', { key, contact, vibe });
  keep(vibeId, { id: r.id, state: r.state, at: Date.now() });
}
export async function unshare(vibeId) {
  await ask('/vibes/delete', { key: shareOf(vibeId).key });
  keep(vibeId, { state: 'deleted', at: Date.now() });
}
// Ask how everything this phone has shared is doing. True when anything changed.
export async function refreshShares() {
  const all = Object.entries(read()).filter(([, s]) => s.key);
  let changed = false;
  for (let i = 0; i < all.length; i += 40) {
    const some = all.slice(i, i + 40);
    const { shares } = await ask('/vibes/status', { keys: some.map(([, s]) => s.key) });
    some.forEach(([vibeId, was], n) => {
      const now = shares[n];
      if (shareOf(vibeId)?.at !== was.at) return;   // sent again or deleted while we were asking: this answer is about before
      if (now.state === (was.state || '') && now.id === (was.id || '')) return;
      keep(vibeId, now);
      changed = true;
    });
  }
  return changed;
}

// The state in words, for the list and the share sheet. Empty when it was never shared.
export const stateLine = s => ({
  live: 'shared with everyone',
  deleted: 'no longer shared: you deleted it from the community',
  down: 'taken down by the keeper of Nowness',
}[s?.state] || '');

// ---------- everyone's vibes ----------
export const communityList = () => ask('/vibes');   // { keeper, vibes }
export const pictureUrl = (version, kind) => `${API}/vibes/pictures/${encodeURIComponent(version)}/${kind}`;
export const takeDown = id => ask('/vibes/down/' + encodeURIComponent(id), {});
// The whole vibe, to add it. The server counts how many people added each one: by account when signed in, otherwise by a
// random number made here for this count alone.
export function fetchVibe(id) {
  let app;
  try { app = localStorage.getItem(APP_ID); if (!app) localStorage.setItem(APP_ID, app = randomKey()); } catch { app ||= randomKey(); }
  return ask('/vibes/get/' + encodeURIComponent(id), { app });
}
