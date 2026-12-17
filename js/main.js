import { applySky, lightWords, lightCall } from './sky.js';
import { Listening, liveWordsSupported } from './session.js';
import { takePhoto, pickFile } from './camera.js';
import * as db from './db.js';
import { VERSION } from './version.js';

const $ = id => document.getElementById(id);
const body = document.body;

// ---------- settings (this browser only) ----------
const LANGS = [
  ['en-US', 'English'], ['zh-CN', '中文 普通话 (简体)'], ['zh-TW', '中文 國語 (繁體)'], ['zh-HK', '粵語'],
  ['en-GB', 'English (UK)'], ['ja-JP', '日本語'], ['ko-KR', '한국어'], ['es-ES', 'Español'], ['fr-FR', 'Français'],
];
const chipName = code => ({ en: 'English', zh: '中文', ja: '日本語', ko: '한국어', es: 'Español', fr: 'Français' }[code.split('-')[0]] || code);

const SKEY = 'nowness.settings';
const settings = Object.assign({ live: true, clock: false, lang: '', langs: null }, safeJSON(localStorage.getItem(SKEY)));
if (!Array.isArray(settings.langs)) settings.langs = [...new Set([settings.lang || 'en-US', 'en-US', 'zh-CN'])];
if (!settings.langs.includes(settings.lang)) settings.lang = settings.langs[0];
delete settings.key;  // the tidy feature is gone; don't keep its key around
function safeJSON(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
function saveSettings() { try { localStorage.setItem(SKEY, JSON.stringify(settings)); } catch {} }
saveSettings();

// ---------- time words ----------
const fmtDay = d => d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
const fmtTime = d => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const mmss = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function tickNow() {
  const d = new Date();
  applySky(d);
  $('nowWords').textContent = lightWords(d);
  if (!body.classList.contains('listening')) $('hint').textContent = lightCall(d);
}
tickNow();
setInterval(tickNow, 30000);

// ---------- words ----------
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

// No space between two pieces of Chinese (or Japanese); a space otherwise.
const CJK = /[\u2e80-\u9fff\u3000-\u303f\uff00-\uffef]/;
const gap = (a, b) => (a && b && CJK.test(a.slice(-1)) && CJK.test(b[0])) ? '' : ' ';
const langAttr = w => (w.lang?.startsWith('zh') || CJK.test(w.text)) ? ` lang="${w.lang?.startsWith('zh-TW') || w.lang?.startsWith('zh-HK') ? 'zh-Hant' : 'zh-Hans'}"` : '';
const joinWords = list => list.reduce((s, w, i) => s + (i ? gap(s, w.text) : '') + w.text, '');

// Lay out phrases and photos in time order; a new paragraph where the speaker paused, a photo or a new recording began.
// items: [{kind:'w'|'p', rec, t, ...}] in order. Returns [[item, index], ...] per paragraph.
function paragraphs(items) {
  const ps = [];
  let last;
  items.forEach((w, i) => {
    if (!last || w.kind === 'p' || last.kind === 'p' || w.rec !== last.rec || w.t - last.t > 9000) ps.push([]);
    ps[ps.length - 1].push([w, i]);
    last = w;
  });
  return ps;
}

// Merge phrases and in-recording photos for one card, ordered by recording then time.
function timeline(c, phrases) {
  const order = Object.fromEntries(c.recordings.map((r, i) => [r.id, i]));
  const items = phrases.map((w, i) => ({ kind: 'w', i, ...w }));
  for (const p of c.photos || []) if (p.rec && p.rec in order) items.push({ kind: 'p', ...p });
  return items.sort((a, b) => (order[a.rec] ?? 1e9) - (order[b.rec] ?? 1e9) || a.t - b.t || (a.kind === 'p' ? -1 : 1));
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Photo thumbnails, made once per photo.
const photoURLs = new Map();
async function photoURL(id, blob) {
  if (photoURLs.has(id)) return photoURLs.get(id);
  blob ||= await db.getPhoto(id);
  const u = blob ? URL.createObjectURL(blob) : '';
  photoURLs.set(id, u);
  return u;
}
async function fillPhotos(root) {
  for (const img of root.querySelectorAll('img[data-photo]')) img.src = await photoURL(img.dataset.photo);
}
const shot = (id, cls = 'shot') => `<button class="${cls}" data-photo-id="${esc(id)}" contenteditable="false" aria-label="Photo"><img data-photo="${esc(id)}" alt=""></button>`;

async function imageSize(blob) {
  try { const b = await createImageBitmap(blob); const s = { width: b.width, height: b.height }; b.close?.(); return s; } catch { return {}; }
}

// ---------- language chip ----------
function renderLang() {
  const chip = $('langChip');
  chip.hidden = settings.langs.length < 2;
  chip.textContent = chipName(settings.lang);
  chip.setAttribute('aria-label', `Speaking ${chipName(settings.lang)}. Tap to switch.`);
}
$('langChip').onclick = () => {
  const i = settings.langs.indexOf(settings.lang);
  settings.lang = settings.langs[(i + 1) % settings.langs.length];
  saveSettings();
  renderLang();
  listening?.setLang(settings.lang);
};
renderLang();

// ---------- the now ----------
let card = db.newCard();      // already started: the blank is the card
let saved = false;            // a card is kept once something is put in it
let listening = null;
let appendTo = null;          // "keep talking" adds to this card
let sessionPhotos = [];       // photos taken during this talk: [{id, blob, takenAt, t}]

// A card is kept only once something is in it; an emptied card is removed.
const isEmpty = c => !c.recordings.length && !(c.photos || []).length && !(c.text || '').trim() && !(c.margin || '').trim();
async function keep(c = card) {
  if (isEmpty(c)) {
    await db.deleteCard(c.id);
    if (c === card) saved = false;
    return;
  }
  await db.saveCard(c);
  if (c === card) saved = true;
}

// The open card stays open until it is settled: talking again adds to it.
function renderOpenLine() {
  const show = saved && !card.settledAt && !isEmpty(card);
  const el = $('openLine');
  el.hidden = !show;
  if (!show) return;
  const dur = card.recordings.reduce((s, r) => s + r.duration, 0);
  const n = card.photos?.length || 0;
  el.textContent = ['this moment is still open', dur ? mmss(dur) : '', n ? `${n} photo${n > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
}
$('openLine').onclick = () => go('card-' + card.id);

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
  sessionPhotos = [];
  listening = new Listening({
    lang: settings.lang || navigator.language || 'en-US',
    liveWords: settings.live,
    onWords: renderLive,
    onLevel: l => document.documentElement.style.setProperty('--level', l.toFixed(3)),
    onState: s => {
      body.classList.toggle('resting', s === 'paused');
      $('restBtn').textContent = s === 'paused' ? 'go on' : 'rest';
      $('hint').textContent = s === 'paused' ? 'resting. touch the light to go on' : '';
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
  $('live').hidden = false;
  $('live').dataset.html = '';
  stickToEnd = true;
  $('live').innerHTML = settings.live && !liveWordsSupported
    ? '<p class="interim">this browser cannot show words as you speak. your voice is being kept.</p>' : '';
  $('during').hidden = false;
  $('hint').textContent = '';
  $('clock').hidden = !settings.clock;
  renderNowPhotos();
}

// Only the person's own scrolling decides whether we follow the newest words.
let stickToEnd = true, touching = false;
{
  const el = $('live');
  const near = () => el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  el.addEventListener('touchstart', () => { touching = true; }, { passive: true });
  el.addEventListener('touchend', () => { touching = false; stickToEnd = near(); }, { passive: true });
  el.addEventListener('wheel', () => { setTimeout(() => { stickToEnd = near(); }, 200); }, { passive: true });
  el.addEventListener('scroll', () => { if (touching) stickToEnd = near(); }, { passive: true });
}

function renderLive(words = listening?.words || []) {
  const el = $('live');
  const list = settings.live ? clean(words).map(w => ({ kind: 'w', rec: 'now', ...w })) : [];
  const items = [...list, ...sessionPhotos.map(p => ({ kind: 'p', rec: 'now', id: p.id, t: p.t }))]
    .sort((a, b) => a.t - b.t || (a.kind === 'p' ? -1 : 1));
  if (!items.length && el.innerHTML) return;
  // Follow the newest words unless the person has scrolled up to look back.
  const follow = stickToEnd;
  const html = paragraphs(items).map(p => p[0][0].kind === 'p'
    ? shot(p[0][0].id)
    : '<p>' + p.map(([w], k) => (k ? gap(p[k - 1][0].text, w.text) : '') + `<span class="${w.final ? '' : 'interim'}"${langAttr(w)}>${esc(w.text)}</span>`).join('') + '</p>').join('');
  if (html === el.dataset.html) return;
  el.dataset.html = html;
  el.innerHTML = html;
  for (const img of el.querySelectorAll('img[data-photo]')) {
    const u = photoURLs.get(img.dataset.photo);
    if (u) img.src = u;
    img.onload = () => { if (follow) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); };
  }
  if (follow) requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }));
}

// Photos on the open card before (or while) talking.
function renderNowPhotos() {
  const pre = (card.photos || []).map(p => p.id);
  const el = $('nowPhotos');
  el.hidden = !pre.length || !!listening;
  el.innerHTML = pre.map(id => shot(id, '')).join('');
  fillPhotos(el);
}

async function addPhoto(blob, target, place) {
  const id = db.uid();
  await db.putPhoto(id, blob);
  photoURLs.set(id, URL.createObjectURL(blob));
  const p = { id, mime: blob.type || 'image/jpeg', takenAt: Date.now(), rec: place?.rec ?? null, t: place?.t ?? null, ...(await imageSize(blob)) };
  (target.photos ||= []).push(p);
  return p;
}

// Photo while talking: the recording keeps going, the photo is pinned to this moment of it.
$('photoBtn').onclick = async () => {
  if (!listening) return;
  const t = Math.round(listening.now());
  const blob = await takePhoto({ listening: true });
  if (blob && listening) await pinPhoto(blob, t);
};
async function pinPhoto(blob, t) {
  const id = db.uid();
  await db.putPhoto(id, blob);
  photoURLs.set(id, URL.createObjectURL(blob));
  sessionPhotos.push({ id, blob, takenAt: Date.now(), t, mime: blob.type || 'image/jpeg', ...(await imageSize(blob)) });
  renderLive();
}

// Photo first, then straight into listening: the photo opens the talk, like an image heading a post.
async function photoThenTalk(target) {
  const blob = await takePhoto();
  if (!blob) return;
  if (target !== card) appendTo = target;
  if (!location.hash.match(/^#(now)?$/)) go('now');
  await begin();
  if (listening) {
    await pinPhoto(blob, 0);
  } else {
    // No microphone: keep the photo on the card anyway.
    await addPhoto(blob, appendTo || card);
    await keep(appendTo || card);
    appendTo = null;
    renderNowPhotos();
  }
}
$('nowPhotoBtn').onclick = () => photoThenTalk(card);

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
  $('hint').textContent = lightCall();
  const target = appendTo || card;
  appendTo = null;
  const shots = sessionPhotos;
  sessionPhotos = [];
  if (!out || (out.duration < 400 && !shots.length)) { renderNowPhotos(); return; }

  const recId = db.uid();
  await db.putAudio(recId, out.blob);
  target.recordings.push({ id: recId, mime: out.mime, startedAt: out.startedAt, duration: out.duration, marks: out.marks, lang: l.lang });
  (target.photos ||= []).push(...shots.map(({ blob, ...p }) => ({ ...p, rec: recId })));
  const heard = clean(out.words).map(w => ({ rec: recId, t: w.t, text: w.text, lang: w.lang, source: 'browser-speech' }));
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

$('writeBtn').onclick = () => go('card-' + card.id, { write: true });
$('earlierBtn').onclick = () => go('earlier');

// ---------- afterwards ----------
let open = null;         // card shown
let editing = false;
const audio = new Audio();
let recIdx = 0, audioURL = null;

function phrasesOf(c) { return c.transcript.edited || c.transcript.live; }

async function showCard(id, opts = {}) {
  const c = id === card.id ? card : await db.getCard(id);
  if (!c) return go('now');
  c.photos ||= [];
  open = c;
  editing = false;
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
  $('moreBtn').textContent = c.recordings.length ? 'keep talking' : 'speak';
  showNote('', $('cardNote'));
  renderCardPhotos();
  renderWords();
  if (c.recordings.length) await loadRec(0);
  if (opts.write) $('typed').focus();
}

// Photos not tied to a moment of talking sit in a strip above the words.
function renderCardPhotos() {
  const loose = open.photos.filter(p => !p.rec);
  const el = $('cardPhotos');
  el.hidden = !loose.length;
  el.innerHTML = loose.map(p => shot(p.id, '')).join('');
  fillPhotos(el);
}

function renderWords() {
  const c = open;
  const el = $('words');
  $('fixBtn').textContent = editing ? 'done fixing' : 'fix words';
  el.contentEditable = editing ? 'true' : 'false';
  const hasWords = c.recordings.length || c.transcript.live.length;
  el.hidden = !hasWords;
  $('fixBtn').hidden = !hasWords;
  const list = phrasesOf(c);
  const items = timeline(c, list);
  if (!list.length && !editing) {
    el.innerHTML = items.filter(x => x.kind === 'p').map(p => shot(p.id)).join('') +
      '<p class="empty">no words were caught as you spoke. your voice is kept: tap play to hear it, fix words to write it, or ask to listen again later.</p>';
    fillPhotos(el);
    return;
  }
  el.innerHTML = paragraphs(items).map(p => p[0][0].kind === 'p'
    ? shot(p[0][0].id)
    : '<p>' + p.map(([w], k) => (k ? gap(p[k - 1][0].text, w.text) : '') + `<span class="ph" data-i="${w.i}"${langAttr(w)}>${esc(w.text)}</span>`).join('') + '</p>').join('')
    || '<p></p>';
  fillPhotos(el);
}

// Read the edited words back, keeping each phrase's place in the audio. Photos are not text and are skipped.
function readEdits() {
  const c = open;
  const el = $('words');
  const before = phrasesOf(c);
  const fallback = before[0] || { rec: c.recordings[0]?.id, t: 0 };
  const out = [];
  let lastEl;
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.parentElement.closest('[data-photo-id]')) continue;
    const ph = n.parentElement.closest('.ph');
    if (ph !== lastEl || !out.length) {
      const base = ph ? before[+ph.dataset.i] : (out[out.length - 1] || fallback);
      out.push({ rec: base.rec, t: base.t, lang: base.lang, text: '', source: ph ? base.source : 'typed' });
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
  const pic = e.target.closest('[data-photo-id]');
  if (pic) { e.preventDefault(); return showPhoto(pic.dataset.photoId); }
  if (editing) return;
  const ph = e.target.closest('.ph');
  if (!ph) return;
  const w = phrasesOf(open)[+ph.dataset.i];
  playFrom(w.rec, w.t);
});
$('cardPhotos').onclick = e => { const b = e.target.closest('[data-photo-id]'); if (b) showPhoto(b.dataset.photoId); };

// ---------- photo view ----------
let shown = null;
async function showPhoto(id) {
  shown = open?.photos.find(p => p.id === id);
  if (!shown) return;
  $('lbImg').src = await photoURL(id);
  $('lbHear').hidden = !shown.rec;
  $('lightbox').showModal();
}
$('lbHear').onclick = () => { $('lightbox').close(); if (shown?.rec) playFrom(shown.rec, Math.max(0, shown.t - 1500)); };
$('lbForget').onclick = async () => {
  if (!shown) return;
  open.photos = open.photos.filter(p => p.id !== shown.id);
  await db.deletePhoto(shown.id);
  await keep(open);
  $('lightbox').close();
  renderCardPhotos();
  renderWords();
};

$('addPhotoBtn').onclick = async () => {
  if (editing) { readEdits(); editing = false; await keep(open); }
  stopAudio();
  photoThenTalk(open);
};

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
  if (!open) return;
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
  if (!audio.paused) document.querySelector(`.words .ph[data-i="${cur}"]`)?.classList.add('now');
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

$('forgetBtn').onclick = () => {
  $('confirmText').textContent = 'Let this moment go? Its recordings, photos and words will be removed from this phone.';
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

// Finish the card for now. It can be reopened from earlier and added to.
$('settleBtn').onclick = async () => {
  if (editing) { readEdits(); editing = false; }
  stopAudio();
  const c = open;
  if (!isEmpty(c)) {
    c.settledAt = Date.now();
    await keep(c);
  }
  if (c === card) { card = db.newCard(); saved = false; }
  go('now');
  if (!isEmpty(c)) {
    showNote('it has settled into the light');
    setTimeout(() => showNote(''), 3500);
  }
};
let cameFrom = 'now';
$('backBtn').onclick = () => go(cameFrom);

// ---------- earlier ----------
async function showEarlier() {
  const all = await db.allCards();
  const cards = all.filter(c => !isEmpty({ photos: [], ...c }) || c.id === card.id);
  for (const c of all) if (!cards.includes(c)) db.deleteCard(c.id);  // clear empty cards kept by older versions
  let day = '';
  $('list').innerHTML = cards.length ? cards.map(c => {
    const d = new Date(c.createdAt);
    const dd = fmtDay(d);
    const head = dd !== day ? `<li><h3>${esc(dd)}</h3></li>` : '';
    day = dd;
    const words = (joinWords(phrasesOf(c)) || c.text || c.margin || 'a moment without words').slice(0, 220);
    const dur = c.recordings.reduce((s, r) => s + r.duration, 0);
    const n = c.photos?.length || 0;
    const bits = [fmtTime(d), dur ? mmss(dur) : '', n ? `${n} photo${n > 1 ? 's' : ''}` : '', c.settledAt ? '' : 'still open', c.retranscribe ? 'to listen again' : '', c.margin ? esc(c.margin) : ''].filter(Boolean).join(' · ');
    return `${head}<li class="item"><button data-id="${esc(c.id)}"><span class="small">${bits}</span><span class="first">${esc(words)}</span></button><button class="letgo" data-go="${esc(c.id)}" aria-label="Let this one go">let go</button></li>`;
  }).join('') : '<li class="small">nothing yet. the first moment is the one you are in.</li>';
}
// Two taps to let a card go: the first asks "sure?", the second removes it.
$('list').onclick = async e => {
  const x = e.target.closest('button[data-go]');
  if (x) {
    if (!x.classList.contains('sure')) {
      x.classList.add('sure');
      x.textContent = 'sure? tap again';
      setTimeout(() => { if (x.isConnected) { x.classList.remove('sure'); x.textContent = 'let go'; } }, 3000);
      return;
    }
    const id = x.dataset.go;
    const li = x.closest('li');
    li.classList.add('going');
    await db.deleteCard(id);
    if (id === card.id) { card = db.newCard(); saved = false; }
    setTimeout(showEarlier, 250);
    return;
  }
  const b = e.target.closest('button[data-id]');
  if (b) go('card-' + b.dataset.id);
};
$('earlierBack').onclick = () => go('now');

// ---------- settings ----------
$('settingsBtn').onclick = () => {
  $('optLive').checked = settings.live;
  $('optClock').checked = settings.clock;
  const known = LANGS.map(l => l[0]);
  $('optLangs').innerHTML = LANGS.map(([code, name]) =>
    `<label class="row"><input type="checkbox" value="${code}" ${settings.langs.includes(code) ? 'checked' : ''}> ${esc(name)}</label>`).join('');
  $('optLangOther').value = settings.langs.filter(l => !known.includes(l)).join(', ');
  $('settings').showModal();
};
$('settings').addEventListener('close', () => {
  settings.live = $('optLive').checked;
  settings.clock = $('optClock').checked;
  const picked = [...$('optLangs').querySelectorAll('input:checked')].map(i => i.value);
  const other = $('optLangOther').value.split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
  settings.langs = [...new Set([...picked, ...other])];
  if (!settings.langs.length) settings.langs = [navigator.language || 'en-US'];
  if (!settings.langs.includes(settings.lang)) settings.lang = settings.langs[0];
  saveSettings();
  renderLang();
});
$('exportBtn').onclick = async () => {
  const blob = await db.exportAll();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `nowness-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
$('nowPhotos').onclick = e => {
  const b = e.target.closest('[data-photo-id]');
  if (!b) return;
  open = card;
  showPhoto(b.dataset.photoId);
};

// ---------- views ----------
let pending = {};
function go(view, opts = {}) {
  pending = opts;
  const h = '#' + view;
  if (location.hash === h) route(); else location.hash = h;
}

let lastView = 'now';
function route() {
  const h = location.hash.slice(1) || 'now';
  const opts = pending; pending = {};
  if (h.startsWith('card-') && !lastView.startsWith('card-')) cameFrom = lastView === 'earlier' ? 'earlier' : 'now';
  if (lastView.startsWith('card-') && !h.startsWith('card-') && open && isEmpty(open)) keep(open);
  lastView = h === 'listen' ? 'now' : h;
  if (!h.startsWith('card-')) { stopAudio(); }
  $('now').hidden = !(h === 'now' || h === 'listen');
  $('card').hidden = !h.startsWith('card-');
  $('earlier').hidden = h !== 'earlier';
  window.scrollTo(0, 0);
  if (h.startsWith('card-')) showCard(h.slice(5), opts);
  if (h === 'earlier') showEarlier();
  if (h === 'now' || h === 'listen') { renderNowPhotos(); renderOpenLine(); }
  if (h === 'listen') {
    // From a home-screen or lock-screen shortcut: start right away if the browser lets us.
    history.replaceState(null, '', '#now');
    if (!listening) begin();
  }
}
addEventListener('hashchange', route);
// Coming back soon after: the card that was still open is still the now.
db.allCards().then(cs => {
  const last = cs.find(c => !isEmpty({ photos: [], ...c }));
  if (last && !last.settledAt && Date.now() - last.updatedAt < 30 * 60 * 1000 && !saved && !listening) {
    last.photos ||= [];
    card = last;
    saved = true;
  }
}).catch(() => {}).finally(route);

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
