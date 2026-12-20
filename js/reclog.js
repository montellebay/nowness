// A plain record of what happened in the last few talks: what the microphone, the recorder and the live-words
// recognizer each reported, in order, with the time. It only writes down events; it changes nothing.
// Kept on this phone (localStorage) so it can be sent with a bug report or copied from settings.
// It is off until turned on in settings > advanced > for developers.

const KEY = 'nowness.reclog';
const ON_KEY = 'nowness.reclog.on';
let on = false;
try { on = localStorage.getItem(ON_KEY) === '1'; } catch {}
export const logOn = () => on;
export function setLogOn(v) {
  on = !!v;
  try { on ? localStorage.setItem(ON_KEY, '1') : localStorage.removeItem(ON_KEY); } catch {}
}
const MAX = 400;   // lines kept, oldest dropped first

let lines = [];
try { lines = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { lines = []; }
if (!Array.isArray(lines)) lines = [];

let take = 0;
let t0 = 0;
const stamp = () => {
  const d = new Date(), p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
};

function save() {
  if (lines.length > MAX) lines = lines.slice(-MAX);
  try { localStorage.setItem(KEY, JSON.stringify(lines)); } catch {}
}

// A new talk begins: a heading line, and times inside the talk count from here.
export function newTake(about = '') {
  if (!on) return;
  take += 1;
  t0 = performance.now();
  lines.push(`— talk ${take} at ${stamp()}${about ? ' · ' + about : ''}`);
  save();
}

export function log(event) {
  if (!on) return;
  const ms = t0 ? Math.round(performance.now() - t0) : 0;
  lines.push(`+${ms}ms ${event}`);
  save();
}

// Once per app opening: which phone and browser, and how the app was opened.
export function opened(version) {
  if (!on) return;
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  lines.push(`=== app opened ${new Date().toISOString()} · version ${version} · ${standalone ? 'home screen' : 'browser tab'}`);
  lines.push(`    ${navigator.userAgent}`);
  save();
}

export const logText = () => lines.join('\n');
export const logLines = () => lines.length;
export function clearLog() { lines = []; save(); }
