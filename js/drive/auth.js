// Google's permission to use the person's Drive, asked for by sending them to Google and back (no server, no secret).
// For this test version the permission lasts about an hour; after that, "connect again" is one tap and usually no questions.
// A later version keeps it going with the help of the Nowness server.
const CLIENT_ID = '280945381138-ejvle6ele45rfm2ug5k29g6bpkev78bf.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const KEY = 'nowness.drive', STATE = 'nowness.drive.state';

const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } };
const write = v => { try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); } catch {} };

// Coming back from Google: the answer is in the address after #. Take it, and put the address back as it was.
export let justConnected = false, refused = '';
(() => {
  if (typeof location === 'undefined' || !/[#&](access_token|error)=/.test(location.hash)) return;
  const a = new URLSearchParams(location.hash.slice(1));
  let want = '';
  try { want = sessionStorage.getItem(STATE) || ''; sessionStorage.removeItem(STATE); } catch {}
  history.replaceState(null, '', location.pathname + location.search + '#now');
  if (!want || a.get('state') !== want) return;
  if (a.get('error')) { refused = a.get('error') === 'access_denied' ? 'Google Drive was not connected.' : 'Google said: ' + a.get('error'); return; }
  if (!String(a.get('scope') || '').includes('drive.file')) { refused = 'Google Drive was not connected: the Drive box was not ticked.'; return; }
  write({ ...read(), on: true, token: a.get('access_token'), until: Date.now() + (Number(a.get('expires_in')) || 3600) * 1000 });
  justConnected = true;
})();

export const state = () => read() || { on: false };
export const token = () => { const s = read(); return s?.token && s.until - 60e3 > Date.now() ? s.token : ''; };
export const remember = extra => write({ ...read(), ...extra });

export function connect() {
  const s = Math.random().toString(36).slice(2) + Date.now().toString(36);
  try { sessionStorage.setItem(STATE, s); } catch {}
  const p = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: location.origin + location.pathname, response_type: 'token',
    scope: SCOPE, state: s, include_granted_scopes: 'true' });
  const email = read()?.email;
  if (email) p.set('login_hint', email);
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + p);
}

// Stop syncing on this phone. Nothing in Drive is touched; Google's own permission can be removed in the Google account.
export function disconnect() {
  const t = read()?.token;
  write(null);
  if (t) fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t), { method: 'POST' }).catch(() => {});
}
