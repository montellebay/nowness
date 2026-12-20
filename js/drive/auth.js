// Signing in with Google, through the Nowness server, so sync keeps working without asking again.
// The server keeps the person's Google permission and a session (a cookie this page cannot read), and
// hands out one-hour passes for Google Drive. With a pass the phone talks to Drive directly:
// cards and files never go through the server. (Server: montellebay/backend, apps/nowness.)
export const API = 'https://nowness-api.montellebay.com';
const KEY = 'nowness.drive';

export class SignedOut extends Error {}

const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } };
const write = v => { try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); } catch {} };

// Coming back from Google: the server sends the browser here with the outcome after #. Take it, and tidy the address.
const OUTCOMES = {
  cancelled: 'Sign-in was cancelled.',
  nodrive: 'Not signed in: a Google Drive box was not ticked. Try again and leave both ticked.',
  failed: 'Sign-in did not work. Please try again.',
};
export let justConnected = false, refused = '';
(() => {
  const m = typeof location !== 'undefined' && /^#signin=(\w+)$/.exec(location.hash);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search + '#now');
  if (m[1] === 'ok') { write({ on: true }); justConnected = true; }   // a fresh start: whatever an earlier sign-in left is dropped
  else refused = OUTCOMES[m[1]] || OUTCOMES.failed;
})();

// What this phone remembers: { on, email, at, last, drive, used, limit }. Never a pass or a key.
export const state = () => read() || { on: false };
export const remember = extra => write({ ...read(), ...extra });

export function connect() { location.assign(API + '/auth/google/start'); }

// The current one-hour pass, held in memory only.
let held = { token: '', until: 0 };
export const token = () => held.token;
export const dropPass = () => { held = { token: '', until: 0 }; };
// A pass that is good for at least five more minutes; asks the server for a fresh one when needed.
// Throws SignedOut when the server says to sign in again; any other failure (no network) is thrown as it is.
export async function pass() {
  if (held.token && held.until - 5 * 60e3 > Date.now()) return held.token;
  const r = await fetch(API + '/drive/token', { method: 'POST', credentials: 'include' });
  if (r.status === 401) {
    held = { token: '', until: 0 };
    write({ ...read(), on: false });
    // The server says why: signed out, or (after Nowness began keeping its data in Drive's hidden app folder) a permission to renew.
    const why = (await r.json().catch(() => null))?.message;
    throw new SignedOut(typeof why === 'string' && why ? why : 'Please sign in again.');
  }
  if (!r.ok) throw new Error(`the Nowness server answered ${r.status}`);
  const t = await r.json();
  held = { token: t.access_token, until: Date.now() + (Number(t.expires_in) || 3600) * 1000 };
  if (t.email) remember({ email: t.email });
  return held.token;
}

// Leave on this phone only. Other phones keep syncing, and nothing in Drive is touched.
export async function signOut() {
  held = { token: '', until: 0 };
  write(null);
  await fetch(API + '/session/end', { method: 'POST', credentials: 'include' }).catch(() => {});
}
// Leave everywhere: the server forgets the Google permission and cancels it at Google. Files stay in Drive.
// Resolves false when the server could not be reached, so nothing is claimed that did not happen.
export async function disconnectAll() {
  let ok = false;
  try { ok = (await fetch(API + '/drive/disconnect', { method: 'POST', credentials: 'include' })).ok; } catch {}
  if (ok) { held = { token: '', until: 0 }; write(null); }
  return ok;
}
