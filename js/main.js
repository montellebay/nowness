import { applySky, lightWords } from './sky.js';
import { Listening, liveWordsSupported } from './session.js';
import * as db from './db.js';
import { tidy } from './claude.js';
import { VERSION } from './version.js';

const $ = id => document.getElementById(id);
const body = document.body;

// ---------- settings (this browser only) ----------
const SKEY = 'nowness.settings';
const settings = Object.assign({ live: true, clock: false, lang: '', key: '' }, safeJSON(localStorage.getItem(SKEY)));
function safeJSON(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
function saveSettings() { try { localStorage.setItem(SKEY, JSON.stringify(settings)); } catch {} }

// ---------- time words ----------
const fmtDay = d => d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
const fmtTime = d => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const mmss = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function tickNow() {
  const d = new Date();
  applySky(d);
  $('nowTime').textContent = `${fmtDay(d)} · ${fmtTime(d)}`;
  $('nowWords').textContent = lightWords(d);
}
tickNow();
setInterval(tickNow, 30000);

// ---------- words: tidy up what the recognizer gives ----------
// Some Android recognizers repeat earlier phrases inside later ones; keep only what is new.
function clean(words) {
  const out = [];
  let prevRaw = '';
  for (const w of words) {
    if (!w || !w.text) continue;
    const raw = w.text.trim();
    let text = raw;
    if (prevRaw && raw.toLowerCase().startsWith(prevRaw.toLowerCase())) text = raw.slice(prevRaw.length).trim();
    prevRaw = raw;
    if (text) out.push({ ...w, text });
  }
  return out;
}

// Group phrases into paragraphs where the speaker paused or a new recording began.
function paragraphs(phrases) {
  const ps = [];
  let last;
  phrases.forEach((w, i) => {
    if (!last || w.rec !== last.rec || w.t - last.t > 9000) ps.push([]);
    ps[ps.length - 1].push([w, i]);
    last = w;
  });
  return ps;
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- the now ----------
let card = db.newCard();      // already started: the blank is the card
let saved = false;            // a card is kept once something is put in it
let listening = null;
let appendTo = null;          // "keep talking" adds to this card

async function keep(c = card) { await db.saveCard(c); if (c === card) saved = true; }

function showNote(text, el = $('note')) {
  el.textContent = text;
  el.hidden = !text;
}

async function begin() {
  if (listening) {
    listening.state === 'on' ? listening.pause() : listening.resume();
    return;
  }
  showNote('');
  listening = new Listening({
    lang: settings.lang || navigator.language || 'en-US',
    liveWords: settings.live,
    onWords: renderLive,
    onLevel: l => document.documentElement.style.setProperty('--level', l.toFixed(3)),
    onState: s => {
      body.classList.toggle('resting', s === 'paused');
      $('restBtn').textContent = s === 'paused' ? 'go on' : 'rest';
      $('hint').textContent = s === 'paused' ? 'resting. tap the sun to go on' : '';
      $('sun').setAttribute('aria-label', s === 'paused' ? 'Go on' : 'Rest');
    },
    onNote: t => showNote(t),
  });
  try {
    await listening.start();
  } catch (e) {
    listening = null;
    showNote(e?.name === 'NotAllowedError'
      ? 'The microphone needs your yes. Allow it for this site, then tap the sun again.'
      : 'Could not reach the microphone on this device.');
    return;
  }
  body.classList.add('listening');
  $('live').hidden = !settings.live;
  $('live').innerHTML = settings.live && !liveWordsSupported
    ? '<p class="interim">this browser cannot show words as you speak. your voice is being kept.</p>' : '';
  $('during').hidden = false;
  $('hint').textContent = '';
  $('clock').hidden = !settings.clock;
}

function renderLive(words) {
  const el = $('live');
  const list = clean(words);
  el.innerHTML = paragraphs(list).map(p =>
    '<p>' + p.map(([w]) => `<span class="${w.final ? '' : 'interim'}">${esc(w.text)} </span>`).join('') + '</p>').join('');
  el.scrollTop = el.scrollHeight;
}

async function finish() {
  if (!listening) return;
  const l = listening;
  listening = null;
  const out = await l.stop();
  body.classList.remove('listening', 'resting');
  document.documentElement.style.setProperty('--level', 0);
  $('during').hidden = true;
  $('live').hidden = true;
  $('clock').hidden = true;
  $('hint').textContent = 'tap the sun and think out loud';
  if (!out || out.duration < 400) return;

  const target = appendTo || card;
  appendTo = null;
  const recId = db.uid();
  await db.putAudio(recId, out.blob);
  target.recordings.push({ id: recId, mime: out.mime, startedAt: out.startedAt, duration: out.duration, marks: out.marks });
  const heard = clean(out.words).map(w => ({ rec: recId, t: w.t, text: w.text, source: 'browser-speech' }));
  target.transcript.live.push(...heard);
  if (target.transcript.edited) target.transcript.edited.push(...heard);
  if (!heard.length && settings.live) target.retranscribe = true;  // nothing caught live: offer a later listen
  await keep(target);
  go('card-' + target.id);
}

$('sun').onclick = begin;
$('restBtn').onclick = begin;
$('markBtn').onclick = () => {
  listening?.mark();
  const b = $('markBtn');
  b.textContent = 'marked';
  setTimeout(() => { b.textContent = 'mark'; }, 1200);
};
$('doneBtn').onclick = finish;
setInterval(() => { if (listening && settings.clock) $('clock').textContent = mmss(listening.now()); }, 500);

$('writeBtn').onclick = async () => {
  await keep();
  go('card-' + card.id, { write: true });
};
$('earlierBtn').onclick = () => go('earlier');

// ---------- afterwards ----------
let open = null;         // card shown
let layer = 'spoken';    // or 'tidy'
let editing = false;
const audio = new Audio();
let recIdx = 0, audioURL = null;

function phrasesOf(c) { return c.transcript.edited || c.transcript.live; }

async function showCard(id, opts = {}) {
  const c = await db.getCard(id);
  if (!c) return go('now');
  open = c;
  editing = false;
  layer = 'spoken';
  stopAudio();
  const d = new Date(c.createdAt);
  $('cardTime').textContent = `${fmtDay(d)} · ${fmtTime(d)}`;
  $('cardWords').textContent = lightWords(d);
  $('player').hidden = !c.recordings.length;
  $('typed').hidden = !(opts.write || c.text);
  $('typed').value = c.text || '';
  $('margin').value = c.margin || '';
  $('againBtn').setAttribute('aria-pressed', String(!!c.retranscribe));
  $('againBtn').hidden = !c.recordings.length;
  $('tidyBtn').hidden = !c.recordings.length;
  $('moreBtn').textContent = c.recordings.length ? 'keep talking' : 'speak';
  showNote('', $('cardNote'));
  renderWords();
  if (c.recordings.length) await loadRec(0);
  if (opts.write) $('typed').focus();
}

function renderWords() {
  const c = open;
  const el = $('words');
  $('layerTidy').hidden = !c.transcript.tidy;
  $('layerSpoken').classList.toggle('on', layer === 'spoken');
  $('layerTidy').classList.toggle('on', layer === 'tidy');
  $('fixBtn').textContent = editing ? 'done fixing' : 'fix words';
  el.contentEditable = editing ? 'true' : 'false';
  $('words').hidden = !c.recordings.length && !c.transcript.live.length;
  $('fixBtn').hidden = $('words').hidden;
  if (layer === 'tidy') {
    el.innerHTML = c.transcript.tidy.text.split(/\n\s*\n/).map(p => `<p>${esc(p)}</p>`).join('');
    return;
  }
  const list = phrasesOf(c);
  if (!list.length) {
    el.innerHTML = editing ? '<p></p>' : '<p class="empty">no words were caught as you spoke. your voice is kept: tap play to hear it, fix words to write it, or ask to listen again later.</p>';
    return;
  }
  el.innerHTML = paragraphs(list).map(p => '<p>' + p.map(([w, i]) =>
    `<span class="ph" data-i="${i}">${esc(w.text)}</span> `).join('') + '</p>').join('');
}

// Read the edited words back, keeping each phrase's place in the audio.
function readEdits() {
  const c = open;
  const el = $('words');
  if (layer === 'tidy') {
    c.transcript.tidy.text = [...el.querySelectorAll('p')].map(p => p.innerText.trim()).filter(Boolean).join('\n\n') || el.innerText.trim();
    return;
  }
  const before = phrasesOf(c);
  const fallback = before[0] || { rec: c.recordings[0]?.id, t: 0 };
  const out = [];
  let lastEl = undefined;
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const ph = n.parentElement.closest('.ph');
    if (ph !== lastEl || !out.length) {
      const base = ph ? before[+ph.dataset.i] : (out[out.length - 1] || fallback);
      out.push({ rec: base.rec, t: base.t, text: '', source: ph ? base.source : 'typed' });
      lastEl = ph;
    }
    out[out.length - 1].text += n.textContent;
  }
  c.transcript.edited = out.map(w => ({ ...w, text: w.text.replace(/\s+/g, ' ').trim() })).filter(w => w.text);
}

$('fixBtn').onclick = async () => {
  if (editing) {
    readEdits();
    editing = false;
    await keep(open);
    renderWords();
  } else {
    stopAudio(true);
    editing = true;
    renderWords();
    $('words').focus();
  }
};

$('words').addEventListener('click', e => {
  if (editing) return;
  const ph = e.target.closest('.ph');
  if (!ph) return;
  const w = phrasesOf(open)[+ph.dataset.i];
  playFrom(w.rec, w.t);
});

$('layerSpoken').onclick = () => { if (editing) return; layer = 'spoken'; renderWords(); };
$('layerTidy').onclick = () => { if (editing) return; layer = 'tidy'; renderWords(); };

// ---------- player ----------
async function loadRec(i) {
  const r = open.recordings[i];
  if (!r) return;
  recIdx = i;
  const blob = await db.getAudio(r.id);
  if (audioURL) URL.revokeObjectURL(audioURL);
  audioURL = blob ? URL.createObjectURL(blob) : '';
  audio.src = audioURL;
  drawMarks();
  updatePos();
}

function stopAudio(keepSrc) {
  audio.pause();
  $('playBtn').classList.remove('on');
  if (!keepSrc) { audio.removeAttribute('src'); }
}

async function playFrom(recId, t) {
  const i = open.recordings.findIndex(r => r.id === recId);
  if (i < 0) return;
  if (i !== recIdx || !audio.src) await loadRec(i);
  const go = () => { try { audio.currentTime = Math.max(0, t / 1000); } catch {} audio.play().catch(() => {}); };
  audio.readyState >= 1 ? go() : audio.addEventListener('loadedmetadata', go, { once: true });
}

const curDur = () => open?.recordings[recIdx]?.duration || 0;

function updatePos() {
  const ms = audio.currentTime * 1000;
  const d = curDur();
  $('scrub').value = d ? Math.round(ms / d * 1000) : 0;
  const n = open.recordings.length;
  $('pos').textContent = `${mmss(ms)} / ${mmss(d)}` + (n > 1 ? ` · ${recIdx + 1} of ${n}` : '');
  // glow the phrase being heard
  const rec = open.recordings[recIdx]?.id;
  let cur = -1;
  phrasesOf(open).forEach((w, i) => { if (w.rec === rec && w.t <= ms) cur = i; });
  document.querySelectorAll('.words .ph.now').forEach(e => e.classList.remove('now'));
  if (!audio.paused && layer === 'spoken') document.querySelector(`.words .ph[data-i="${cur}"]`)?.classList.add('now');
}

function drawMarks() {
  const r = open.recordings[recIdx];
  $('markDots').innerHTML = (r?.marks || []).map(m => `<i style="left:${(m / r.duration * 100).toFixed(2)}%"></i>`).join('');
}

$('playBtn').onclick = () => {
  if (!audio.src) return loadRec(recIdx).then(() => audio.play());
  audio.paused ? audio.play().catch(() => {}) : audio.pause();
};
audio.onplay = () => $('playBtn').classList.add('on');
audio.onpause = () => { $('playBtn').classList.remove('on'); updatePos(); };
audio.ontimeupdate = updatePos;
audio.onended = async () => {
  if (recIdx + 1 < open.recordings.length) { await loadRec(recIdx + 1); audio.play().catch(() => {}); }
};
$('scrub').oninput = e => {
  const t = e.target.value / 1000 * curDur() / 1000;
  try { audio.currentTime = t; } catch {}
  updatePos();
};

// ---------- card actions ----------
let typeTimer;
$('typed').oninput = e => { open.text = e.target.value; clearTimeout(typeTimer); typeTimer = setTimeout(() => keep(open), 400); };
$('margin').oninput = e => { open.margin = e.target.value; clearTimeout(typeTimer); typeTimer = setTimeout(() => keep(open), 400); };

$('againBtn').onclick = async () => {
  open.retranscribe = !open.retranscribe;
  $('againBtn').setAttribute('aria-pressed', String(open.retranscribe));
  await keep(open);
  showNote(open.retranscribe ? 'marked. a better ear will listen to this one later.' : '', $('cardNote'));
};

$('moreBtn').onclick = async () => {
  if (editing) { readEdits(); editing = false; await keep(open); }
  stopAudio();
  appendTo = open;
  go('now');
  begin();
};

$('tidyBtn').onclick = async () => {
  if (!settings.key) {
    showNote('add your Claude API key in settings to tidy.', $('cardNote'));
    $('settings').showModal();
    return;
  }
  if (editing) { readEdits(); editing = false; }
  const text = paragraphs(phrasesOf(open)).map(p => p.map(([w]) => w.text).join(' ')).join('\n\n');
  if (!text.trim()) return showNote('there are no words to tidy yet.', $('cardNote'));
  const b = $('tidyBtn');
  b.disabled = true;
  b.textContent = 'tidying…';
  try {
    const t = await tidy(text, settings.key);
    open.transcript.tidy = { text: t, model: 'claude', at: Date.now(), from: open.transcript.edited ? 'edited' : 'live' };
    await keep(open);
    layer = 'tidy';
    renderWords();
    showNote('', $('cardNote'));
  } catch (e) {
    showNote('tidying did not work: ' + (e?.message || e), $('cardNote'));
  } finally {
    b.disabled = false;
    b.textContent = 'tidy with Claude';
  }
};

$('forgetBtn').onclick = () => {
  $('confirmText').textContent = 'Let this moment go? Its recording and words will be removed from this phone.';
  $('confirm').returnValue = '';
  $('confirm').showModal();
};
$('confirm').addEventListener('close', async () => {
  if ($('confirm').returnValue !== 'yes' || !open) return;
  stopAudio();
  await db.deleteCard(open.id);
  if (open.id === card.id) { card = db.newCard(); saved = false; }
  go('now');
});

$('newBtn').onclick = () => fresh();
$('backBtn').onclick = () => fresh();
function fresh() {
  if (saved) { card = db.newCard(); saved = false; }
  go('now');
}

// ---------- earlier ----------
async function showEarlier() {
  const cards = await db.allCards();
  let day = '';
  $('list').innerHTML = cards.length ? cards.map(c => {
    const d = new Date(c.createdAt);
    const dd = fmtDay(d);
    const head = dd !== day ? `<li><h3>${esc(dd)}</h3></li>` : '';
    day = dd;
    const words = (c.transcript.tidy?.text || phrasesOf(c).map(w => w.text).join(' ') || c.text || c.margin || 'a moment without words').slice(0, 220);
    const dur = c.recordings.reduce((s, r) => s + r.duration, 0);
    const bits = [fmtTime(d), dur ? mmss(dur) : '', c.retranscribe ? 'to listen again' : '', c.margin ? esc(c.margin) : ''].filter(Boolean).join(' · ');
    return `${head}<li><button data-id="${esc(c.id)}"><span class="small">${bits}</span><span class="first">${esc(words)}</span></button></li>`;
  }).join('') : '<li class="small">nothing yet. the first moment is the one you are in.</li>';
}
$('list').onclick = e => { const b = e.target.closest('button[data-id]'); if (b) go('card-' + b.dataset.id); };
$('earlierBack').onclick = () => go('now');

// ---------- settings ----------
$('settingsBtn').onclick = () => {
  $('optLive').checked = settings.live;
  $('optClock').checked = settings.clock;
  $('optLang').value = settings.lang;
  $('optKey').value = settings.key;
  $('settings').showModal();
};
$('settings').addEventListener('close', () => {
  settings.live = $('optLive').checked;
  settings.clock = $('optClock').checked;
  settings.lang = $('optLang').value.trim();
  settings.key = $('optKey').value.trim();
  saveSettings();
});
$('exportBtn').onclick = async () => {
  const blob = await db.exportAll();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `nowness-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

// ---------- views ----------
let pending = {};
function go(view, opts = {}) {
  pending = opts;
  const h = '#' + view;
  if (location.hash === h) route(); else location.hash = h;
}

function route() {
  const h = location.hash.slice(1) || 'now';
  const opts = pending; pending = {};
  if (!h.startsWith('card-')) { stopAudio(); }
  $('now').hidden = !(h === 'now' || h === 'listen');
  $('card').hidden = !h.startsWith('card-');
  $('earlier').hidden = h !== 'earlier';
  window.scrollTo(0, 0);
  if (h.startsWith('card-')) showCard(h.slice(5), opts);
  if (h === 'earlier') showEarlier();
  if (h === 'listen') {
    // From a home-screen or lock-screen shortcut: start right away if the browser lets us.
    history.replaceState(null, '', '#now');
    if (!listening) begin();
  }
}
addEventListener('hashchange', route);
route();

// Leaving mid-thought: keep what we have.
addEventListener('pagehide', () => { if (listening) finish(); });

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// ---------- version and refresh ----------
// The app's version is its release date (2026.12.16, then 2026.12.16.2 …), kept in js/version.js and version.json.
const newer = (a, b) => {   // is a newer than b?
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};
async function latestVersion() {
  try { return (await (await fetch('version.json?' + Date.now(), { cache: 'no-store' })).json()).version; } catch { return null; }
}
function versionLine(text, fresh) {
  $('versionText').textContent = text;
  $('versionLine').classList.toggle('fresh', !!fresh);
}
async function checkVersion() {
  const v = await latestVersion();
  if (v && newer(v, VERSION)) versionLine(`version ${VERSION} · ${v} is ready`, true);
  return v;
}
async function hardRefresh() {
  if (listening) return;
  versionLine('checking…');
  const v = await latestVersion();
  try { sessionStorage.setItem('nowness.was', VERSION); sessionStorage.setItem('nowness.saw', v || ''); } catch {}
  try {
    const regs = await navigator.serviceWorker?.getRegistrations() || [];
    await Promise.all(regs.map(r => r.update().catch(() => {})));
    for (const k of await caches.keys()) await caches.delete(k);
  } catch {}
  location.reload();
}
$('refreshBtn').onclick = hardRefresh;
{
  let was = null, saw = null;
  try { was = sessionStorage.getItem('nowness.was'); saw = sessionStorage.getItem('nowness.saw'); sessionStorage.removeItem('nowness.was'); } catch {}
  if (was && was !== VERSION) versionLine(`updated to ${VERSION}`, true);
  else if (was && saw && newer(saw, VERSION)) versionLine(`version ${VERSION} · ${saw} is still on its way, try again in a minute`, true);
  else if (was) versionLine(`version ${VERSION} · already the newest`);
  else { versionLine(`version ${VERSION}`); checkVersion(); }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkVersion(); });
}
