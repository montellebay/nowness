import { TEMPLATES, DEFAULT_VIBE, getTemplate, applyTemplate, say, thumb } from './templates.js';
import { Listening, liveWordsSupported, liveWordsNeedsUpdate, IOS_LIVE_WORDS_FROM, releaseMic } from './session.js';
import { takePhoto, byTimeTaken } from './camera.js';
import { prepare, isVideo, PHOTO_SIDE, VIDEO_SECONDS, VIDEO_BYTES, shareParts, audioLength, isClip, clipParts } from './media.js';
import { extOf, picKind, hasContent, sequenced, cleanTitle } from './format.js';
import * as db from './db.js';
import { plainWords, toHTML } from './rich.js';
import { openWriter } from './writer.js';
import { VERSION } from './version.js';
import { log, newTake, opened, logText, logLines, clearLog, logOn, setLogOn } from './reclog.js';
import { API } from './drive/auth.js';
import { readPhoto, MODEL } from './claude.js';
import { asTemplate, unpackVibe, freeURLs } from './vibes.js';
import { communityList, fetchVibe, pictureUrl, shareOf, isLive, unshare, stateLine, refreshShares, ownIds } from './share.js';
import { openMaker, closeMaker } from './maker.js';
import { openSheet, sheetsStepped, leaveStaleSheet } from './sheets.js';
import { initExport, refreshExport } from './export/ui.js';
import { initDrive, renderDrive, VOICE_TAG, voiceKept, editedInDrive, signedIn } from './drive/ui.js';
import { dropClip, keepWords, dropPhoto, dropWriting, noteDropped } from './parts.js';
import { fingerprint } from './zip.js';

const $ = id => document.getElementById(id);
const body = document.body;

// ---------- settings (this browser only) ----------
const LANGS = [
  ['en-US', 'English'], ['zh-CN', '中文 普通话 (简体)'], ['zh-TW', '中文 國語 (繁體)'], ['zh-HK', '粵語'],
  ['en-GB', 'English (UK)'], ['ja-JP', '日本語'], ['ko-KR', '한국어'], ['es-ES', 'Español'], ['fr-FR', 'Français'],
];
// Short names for the "speaking in" row. Each code has its own, so two picked languages never read the same.
const SHORT = { 'en-US': 'English', 'en-GB': 'English UK', 'zh-CN': '中文', 'zh-TW': '國語', 'zh-HK': '粵語', 'ja-JP': '日本語', 'ko-KR': '한국어', 'es-ES': 'Español', 'fr-FR': 'Français' };
const shortName = code => SHORT[code] || code;

const SKEY = 'nowness.settings';
const settings = Object.assign({ live: true, lang: '', langs: null, key: '', template: DEFAULT_VIBE, keepAudio: 'all', textSize: 2 }, safeJSON(localStorage.getItem(SKEY)));
// Once (2026.12.20.8): Sky was the default every phone saved without asking, so a phone on Sky moves to Mt Shasta, the new default.
// After that, Sky stays if picked again.
if (!settings.shastaOnce) { if (settings.template === 'sky') settings.template = DEFAULT_VIBE; settings.shastaOnce = true; }
if (!Array.isArray(settings.langs)) settings.langs = [...new Set([settings.lang || 'en-US', 'en-US', 'zh-CN'])];
if (!settings.langs.includes(settings.lang)) settings.lang = settings.langs[0];
function safeJSON(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
function saveSettings() { try { localStorage.setItem(SKEY, JSON.stringify(settings)); } catch {} }
saveSettings();
// The size of the words on cards, spoken and written: one of five, kept on this phone. The middle one is where everyone starts.
const TEXT_SIZES = [19, 22, 25, 30, 35];
if (!(settings.textSize in TEXT_SIZES)) settings.textSize = 2;
const applyTextSize = () => document.documentElement.style.setProperty('--words', TEXT_SIZES[settings.textSize] + 'px');
applyTextSize();

// ---------- small helpers ----------
const fmtDay = d => d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
const fmtTime = d => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const mmss = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// No space between two pieces of Chinese (or Japanese); a space otherwise.
const CJK = /[\u2e80-\u9fff\u3000-\u303f\uff00-\uffef]/;
const gap = (a, b) => (a && b && CJK.test(a.slice(-1)) && CJK.test(b[0])) ? '' : ' ';
const langAttr = w => (w.lang?.startsWith('zh') || CJK.test(w.text)) ? ` lang="${w.lang?.startsWith('zh-TW') || w.lang?.startsWith('zh-HK') ? 'zh-Hant' : 'zh-Hans'}"` : '';
const joinWords = list => list.reduce((s, w, i) => s + (i ? gap(s, w.text) : '') + w.text, '');

// Lay out phrases and photos in time order; a new paragraph where the speaker paused, a photo or a new recording began.
function paragraphs(items) {
  const ps = [];
  let last;
  for (const w of items) {
    if (!last || w.kind === 'p' || last.kind === 'p' || w.rec !== last.rec || w.t - last.t > 9000) ps.push([]);
    ps[ps.length - 1].push(w);
    last = w;
  }
  return ps;
}
// A card made from 2026.12.19.2 on is a plain sequence: each clip (recording), photo and written section has a number (`seq`)
// given when it was added, and the card reads in that order (sequenced, js/format.js), each clip followed by its own words. Nothing is placed by timing.
// The card's sections in reading order: { kind: 'clip', r, items } (its words, and on older cards the photos taken during it),
// { kind: 'photo', p }, { kind: 'writing', w }.
function sections(c, phrases) {
  const words = phrases.map((w, i) => ({ kind: 'w', i, ...w }));
  const ws = c.writings || [];
  if (sequenced(c)) {
    return [...c.recordings.map(r => ({ kind: 'clip', r, seq: r.seq, items: words.filter(w => w.rec === r.id) })),
      ...(c.photos || []).map(p => ({ kind: 'photo', p, seq: p.seq })),
      ...ws.map(w => ({ kind: 'writing', w, seq: w.seq }))].sort((a, b) => a.seq - b.seq);
  }
  // Cards made before that: each clip in recording order with its words and the photos taken during it, by time
  // (a photo comes before words of the same instant). Photos taken while not talking sit above (#loose). Written sections follow.
  const out = c.recordings.map(r => ({ kind: 'clip', r, items: [...words.filter(w => w.rec === r.id),
    ...(c.photos || []).filter(p => p.rec === r.id).map(p => ({ kind: 'p', ...p }))]
    .sort((a, b) => a.t - b.t || (a.kind === b.kind ? 0 : a.kind === 'p' ? -1 : 1)) }));
  const lost = words.filter(w => !c.recordings.some(r => r.id === w.rec));   // words whose recording is not in the card
  if (lost.length) out.push({ kind: 'clip', r: null, items: lost });
  return out.concat([...ws].sort((a, b) => a.seq - b.seq).map(w => ({ kind: 'writing', w })));
}
// A photo, or a video (its first frame with a play mark; touching it opens the player).
const pic = p => isVideo(p) ? `<video data-photo="${esc(p.id)}" muted playsinline preload="metadata"></video><span class="playmark" aria-hidden="true">▶</span>`
  : `<img data-photo="${esc(p.id)}" alt="">`;
const shot = (p, cls = 'shot') => `<button class="${cls}${isVideo(p) ? ' vid' : ''}" data-photo-id="${esc(p.id)}" contenteditable="false" aria-label="${isVideo(p) ? 'Video' : 'Photo'}">${pic(p)}</button>`;
// Words read from a photo sit under it as a quiet caption: their own layer, not part of what was spoken.
const seen = p => p.seen?.text ? `<p class="seen" contenteditable="false" lang="${CJK.test(p.seen.text) ? 'zh-Hans' : 'en'}">${esc(p.seen.text).replace(/\n/g, '<br>')}</p>` : '';
const flowHTML = (items, span) => paragraphs(items).map(p => p[0].kind === 'p'
  ? shot(p[0]) + seen(p[0])
  : '<p>' + p.map((w, k) => (k ? gap(p[k - 1].text, w.text) : '') + span(w)).join('') + '</p>').join('');

// Can this browser hand files to the phone's Share menu?
const canShareFiles = !!navigator.canShare && (() => { try { return navigator.canShare({ files: [new File([''], 'x.jpg', { type: 'image/jpeg' })] }); } catch { return false; } })();
const photoURLs = new Map(), photoBlobs = new Map();   // blobs are kept so sharing can start at once, inside the tap
async function photoURL(id) {
  if (!photoURLs.has(id)) { const b = await db.getPhoto(id); if (b) photoBlobs.set(id, b); photoURLs.set(id, b ? URL.createObjectURL(b) : ''); }
  return photoURLs.get(id);
}
async function fillPhotos(root) {
  for (const img of root.querySelectorAll('img[data-photo]:not([src]), video[data-photo]:not([src])')) {
    const url = await photoURL(img.dataset.photo);
    // A video shows its frame at 0.1 s (Safari shows no frame for a video that is only loaded, not played).
    if (url) img.src = img.tagName === 'VIDEO' ? url + '#t=0.1' : url;
    else img.parentElement.classList.add('gone');   // its file is not on this phone
  }
}

// The template in use: its colours, drawings and wording.
// Vibes made on this phone sit beside ours; they are read from storage as the app starts.
let customs = [];
const findTpl = id => customs.find(t => t.id === id) || getTemplate(id);
let T = getTemplate(settings.template);
async function loadVibes() {
  try { customs = (await db.allVibes()).map(v => asTemplate(v)); } catch { customs = []; }
  T = findTpl(settings.template);   // a vibe made here has new picture addresses after each reading
  tick();
  render();
}

// ---------- the card ----------
// There is always exactly one card in view. Blank, it is only the vibe's picture and its prompt. Speaking, photos and writing fill it.
// It stays the same card until it is saved (or another is opened from earlier).
let card = db.newCard();
// The card you are making is "home": the now tab always leads back to it. A card opened from earlier is only being looked at
// (`browsing`): the earlier tab stays lit, back returns to the list, and now returns home.
let home = card, browsing = false;
// A card opened from earlier is for reading: its words, photos and players only. "continue editing" brings the rest, save puts it back.
let editing = false;
const isReading = () => browsing && !editing;
// The next place in the card's sequence. Taken the moment something is added, so a recording ended by a photo comes before it.
let seqTaken = { id: null, n: 0 };
function nextSeq() {
  const n = Math.max(card.id === seqTaken.id ? seqTaken.n : 0, ...card.recordings.map(r => r.seq || 0), ...card.photos.map(p => p.seq || 0), ...(card.writings || []).map(w => w.seq || 0)) + 1;
  seqTaken = { id: card.id, n };
  return n;
}
let listening = null;      // the talk under way, if any
let stopping = false;   // while a stretch is being put away, the buttons wait: the card may look blank until it is kept
let writing = false;   // a written section has just been added and has no words yet
let marginOpen = false;
let fixing = null;     // the id of the clip whose transcription is being edited
let picked = null;     // the part of the card that was touched while editing: { kind: 'clip' | 'photo' | 'writing', id }
let typingIn = null;   // the id of the written section that can be typed in now
const canPick = () => !isReading() && !listening && !stopping;

const isEmpty = c => !hasContent(c);
const phrasesOf = c => c.transcript.edited || c.transcript.live;
// A card is kept only once something is in it; an emptied card is removed.
// `content: false` is for a save that only changes the annotation: it does not restart the card's quiet time.
async function keep(c = card, opts) {
  if (isEmpty(c)) return db.deleteCard(c.id);
  await db.saveCard(c, opts);
}

// ---------- the cover ----------
// A new card always starts on the cover: the app opens there, and save leads back to it.
// An earlier card is reached from the earlier tab; the cover never offers one.

// ---------- the cards a card continues ----------
// Above a card that continues another, the earlier ones are shown, oldest first, dimmed, to scroll back through.
// Touching one opens it. A parent that is not on this phone (deleted, or not synced yet) is shown as absent.
const BEFORE_MAX = 40;
async function renderBefore(c) {
  const el = $('before');
  if (!c.parent) { el.hidden = true; el.innerHTML = ''; return; }
  const chain = [], seen = new Set([c.id]);
  for (let id = c.parent; id && !seen.has(id) && chain.length < BEFORE_MAX; ) {
    seen.add(id);
    const p = await db.getCard(id);
    chain.push(p || { id, missing: true });
    id = p?.parent;
  }
  if (card !== c) return;   // another card was opened meanwhile
  const more = chain.length === BEFORE_MAX && chain[chain.length - 1].parent;
  el.innerHTML = (more ? '<p class="small">and more before these</p>' : '') + chain.reverse().map(p => {
    if (p.missing) return '<p class="prior gone small">an earlier moment, not on this phone</p>';
    const d = new Date(p.createdAt);
    const words = [p.title, p.text, joinWords(phrasesOf(p)), ...(p.writings || []).map(plainWords)].filter(s => s && s.trim()).join('\n\n');
    const pics = (p.photos || []).map(x => `<span class="pshot${isVideo(x) ? ' vid' : ''}">${pic(x)}</span>`).join('');
    return `<div class="prior" role="button" tabindex="0" data-open="${esc(p.id)}"><span class="small">${esc(fmtDay(d))} · ${esc(fmtTime(d))}</span>`
      + (pics ? `<span class="pshots">${pics}</span>` : '')
      + (words ? `<span class="pwords">${esc(words).replace(/\n/g, '<br>')}</span>` : '') + '</div>';
  }).join('') + '<p class="small continuing">new card</p>';
  el.hidden = false;
  fillPhotos(el);
  alignBefore();
}
// Bring the card itself into view, with the end of the card before it just above.
function alignBefore() {
  const el = $('before'), flow = $('flow');
  if (el.hidden || !el.childElementCount) return;
  requestAnimationFrame(() => {
    if (listening) return;
    flow.scrollTop = Math.max(0, el.offsetTop - flow.offsetTop + el.offsetHeight - flow.clientHeight * .45);
  });
}
$('before').onclick = async e => {
  const id = e.target.closest('[data-open]')?.dataset.open;
  if (!id || listening || stopping) return;
  const c = await db.getCard(id);
  if (c) openEarlierCard(c);
};
$('before').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.target.click(); } };

function showNote(text, ms) {
  const el = $('note');
  el.textContent = text;
  el.hidden = !text;
  clearTimeout(showNote.t);
  if (text && ms) showNote.t = setTimeout(() => showNote(''), ms);
}

let scrollTopNext = false;
function setCard(c, { browse = false } = {}) {
  flushSave();
  stopAudio();
  showNote('');
  $('noSound').hidden = true;
  scrollTopNext = true;
  c.photos ||= [];
  if (c.writings) c.writings = c.writings.filter(w => w.text.trim());   // a written section left without words is not kept
  card = c;
  browsing = browse;
  editing = false;
  if (!browse) home = c;
  writing = marginOpen = false;
  fixing = picked = typingIn = null;
  recIdx = 0;
  render();
  if (c.recordings.length) loadRec(0);
  $('flow').scrollTop = 0;
  renderBefore(c);
}

function render() {
  const c = card;
  const on = !!listening || stopping;   // still the talk until it has been put away
  const fresh = isEmpty(c) && !writing && !on;   // nothing in it yet
  const blank = fresh && !c.parent;              // a card that continues another shows that one above it, so it is never bare
  body.classList.toggle('blank', blank);
  body.classList.toggle('listening', on);
  body.classList.toggle('opencard', !blank);
  body.classList.toggle('reading', isReading());   // styles.css puts the editing controls away

  const making = !fresh && !on && !isReading();   // the card is being edited
  renderTop(blank, making);

  $('flow').hidden = blank;
  // Quiet lines from sync: a second copy kept when two phones changed this card apart, and a copy edited in Drive.
  const notes = [c.copyOf ? 'this card was changed on another phone at the same time as another; both versions are kept, and this is the second' : '',
    editedInDrive(c.id) ? 'a copy of this card edited in Google Drive is kept there beside it' : ''].filter(Boolean);
  $('cardNote').textContent = notes.join('. ');
  $('cardNote').hidden = !notes.length;
  $('player').hidden = c.recordings.length < 2 || on || isReading();   // one clip: its own player is enough
  $('typed').hidden = !c.text && document.activeElement !== $('typed');   // typed words from older versions, above the rest
  if ($('typed').value !== (c.text || '')) $('typed').value = c.text || '';
  $('typed').readOnly = isReading();
  fitTyped();
  $('marginWrap').hidden = isReading() || !(marginOpen || c.margin);
  $('marginText').hidden = !isReading() || !c.margin?.trim();
  $('marginText').textContent = c.margin || '';
  if ($('margin').value !== (c.margin || '')) $('margin').value = c.margin || '';
  const loose = sequenced(c) ? [] : c.photos.filter(p => !p.rec);   // older cards only: photos taken while not talking sit above the words
  $('loose').hidden = !loose.length;
  $('loose').innerHTML = loose.map(p => shot(p, '')).join('');
  fillPhotos($('loose'));
  renderWords();
  if (!on) { $('live').innerHTML = ''; $('live').dataset.html = ''; }

  // Editing: "···" for the whole card, a touched part's actions in the bar, and the place where the next thing lands.
  if (!canPick()) picked = null;
  showPicked();
  $('cardMore').hidden = !making;
  showMenu(false);
  $('addHere').hidden = !making || !!picked || writing;
  $('room').hidden = !making;
  $('marginLink').hidden = !$('marginWrap').hidden;
  // "keep the voice": shown when only marked cards send their recordings to Drive. The mark is a tag in the annotation.
  $('voiceBtn').hidden = on || !c.recordings.length || settings.keepAudio !== 'marked';
  $('voiceBtn').textContent = voiceKept(c) ? 'voice kept ✓' : 'keep the voice';
  const unread = c.photos.filter(p => !p.seen && !isVideo(p)).length;
  const vids = c.photos.filter(isVideo).length, pics = c.photos.length - vids;
  $('shareAllBtn').hidden = !canShareFiles || !c.photos.length || on;
  $('shareAllBtn').textContent = 'share ' + (vids && pics ? 'photos and videos' : vids ? (vids > 1 ? 'videos' : 'video') : (pics > 1 ? 'photos' : 'photo'));
  $('readBtn').hidden = !settings.key || !unread || reading;   // offered only once a Claude API key is filled in
  $('readBtn').textContent = unread > 1 ? `read the words in ${unread} photos` : 'read the words in the photo';

  // The bar: photo · talk · write. While talking: photo · "listening" (not a button) · the square that ends this clip.
  $('photoBtn').textContent = T.w.photo;
  $('talkWord').textContent = T.w.talk;
  $('writeBtn').textContent = T.w.write;
  $('talkBtn').hidden = $('writeBtn').hidden = on;
  $('listen').hidden = $('stopBtn').hidden = !on;
  $('stopBtn').disabled = stopping;   // the clip is being put away
  $('settleBtn').textContent = T.w.settle;
  for (const b of document.querySelectorAll('[data-tab=earlier]')) b.textContent = T.w.earlier;
  $('ending').hidden = on || fresh;
  renderHint();
  $('foot').hidden = on;
}

// The top of the screen. Blank: the vibe's line, large. On a card: the vibe's line small, beside the date, and the card's own
// title under it, if it has one; while editing, a field to write it in.
function renderTop(blank, making) {
  const c = card, d = new Date(c.createdAt), line = say(T.title, d);
  const old = c.settledAt || Date.now() - c.createdAt > 3600e3;
  $('vibeLine').textContent = blank ? '' : line;
  $('cardTime').textContent = !blank && old ? ` · ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) })}, ${fmtTime(d)}` : '';
  $('title').textContent = blank ? line : c.title || '';
  $('title').hidden = !blank && (making || !c.title);
  $('titleIn').hidden = !making;
  if (cleanTitle($('titleIn').value) !== (c.title || '')) $('titleIn').value = c.title || '';   // left alone while it is typed in
  fit($('titleIn'));
}

// The prompt shows only on an empty card. While talking, the bar says "listening"; while a clip is put away, "resting".
function renderHint() {
  $('hint').textContent = say(T.call);
  $('hint').hidden = !isEmpty(card) || writing || !!listening || stopping;
  $('listenWord').textContent = stopping ? T.w.resting : T.w.listening;
}

// The card's sections: each clip with its own player and its words; photos; written sections.
// Written words are set after the layout, so typing never redraws the card (and never loses the cursor).
function renderWords() {
  const c = card;
  const el = $('words');
  const ph = w => `<span class="ph" data-i="${w.i}"${langAttr(w)}>${esc(w.text)}</span>`;
  const html = sections(c, phrasesOf(c)).map(x => {
    if (x.kind === 'photo') return shot(x.p) + seen(x.p);
    if (x.kind === 'writing') return `<div class="typed writing" data-w="${esc(x.w.id)}"></div>`;
    const id = x.r?.id || '';
    const mine = fixing != null && fixing === id;
    const words = flowHTML(x.items, ph)
      || (mine ? '<p><br></p>' : x.r?.from === 'shared'
        ? `<p class="empty" contenteditable="false">shared in${x.r.name ? ' as ' + esc(x.r.name) : ''}, without words. play it, or tap here, then edit, to write them.</p>`
        : (liveWordsNeedsUpdate ? `<p class="empty" contenteditable="false">no transcription for this clip. the audio is kept. update to iOS ${IOS_LIVE_WORDS_FROM.join('.')} or later to fix this.</p>`
        : x.r && canPick() ? '<p class="empty" contenteditable="false">no words. tap to change this clip.</p>' : ''));   // a clip needs somewhere to be touched
    const player = x.r ? `<div class="player mini" data-clip="${esc(id)}">
        <button class="play" data-play="${esc(id)}" aria-label="Play this clip"><span></span></button>
        <div class="track"><input type="range" min="0" max="1000" value="0" data-scrub="${esc(id)}" aria-label="Position in this clip"></div>
        <span class="small" data-pos="${esc(id)}">0:00 / ${mmss(x.r.duration)}</span></div>` : '';
    return `<section class="clip${mine ? ' fixing' : ''}"${id ? ` data-part="${esc(id)}"` : ''}>${player}<div class="clipwords" data-words="${esc(id)}"${mine ? ' contenteditable="true"' : ''}>${words}</div></section>`;
  }).join('');
  if (el.dataset.html !== html) {
    el.dataset.html = html;
    el.innerHTML = html;
    fillPhotos(el);
  }
  if (writer && !(writer.id === typingIn && writer.el.isConnected && !isReading())) closeWriter();
  for (const t of el.querySelectorAll('[data-w]')) {
    const w = (c.writings || []).find(x => x.id === t.dataset.w);
    if (!w || t === writer?.el) continue;
    if (w.id === typingIn && !isReading()) startWriter(t, w);
    else if (t.dataset.shown !== (w.format || '') + w.text) { t.innerHTML = toHTML(w); t.dataset.shown = (w.format || '') + w.text; }
  }
  el.hidden = !html;
  updatePos();
}

// ---------- sky, title and language ----------
// Remember the background on the page, so the next opening starts with it (the script at the top of index.html).
function keepLook() {
  const root = document.documentElement, color = k => root.style.getPropertyValue(k);
  try { localStorage.setItem('nowness.look', JSON.stringify({ top: color('--top'), bottom: color('--bottom'), paint: root.dataset.paint })); } catch {}
}
function tick() {
  applyTemplate(T, new Date());
  keepLook();
  if (isEmpty(card) && !listening) { card.createdAt = Date.now(); $(body.classList.contains('blank') ? 'title' : 'vibeLine').textContent = say(T.title); }
  renderHint();
}
setInterval(tick, 30000);

// The "speaking in" row above the talk bar: one button per picked language, the one in use pressed.
// It only sets the language of the live words, so it shows only when there is something to choose:
// live words on, this browser can do them, and two or more languages picked in settings.
function renderLang() {
  const row = $('speakIn');
  row.hidden = !(settings.live && liveWordsSupported && settings.langs.length > 1);
  $('speakLangs').innerHTML = settings.langs.map(code =>
    `<button type="button" data-lang="${esc(code)}" aria-pressed="${code === settings.lang}"${code.startsWith('zh') ? ` lang="${code === 'zh-CN' ? 'zh-Hans' : 'zh-Hant'}"` : ''}>${esc(shortName(code))}</button>`).join('');
}
$('speakLangs').onclick = e => {
  const code = e.target.closest('button[data-lang]')?.dataset.lang;
  if (!code || code === settings.lang) return;
  settings.lang = code;
  saveSettings();
  renderLang();
  listening?.setLang(settings.lang);
};

// ---------- speaking ----------
// "talk" starts a clip and the square ends it. Each clip joins the bottom of the card.
let stickToEnd = true, touching = false;
{
  const el = $('flow');
  const near = () => el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  el.addEventListener('touchstart', () => { touching = true; }, { passive: true });
  el.addEventListener('touchend', () => { touching = false; stickToEnd = near(); }, { passive: true });
  el.addEventListener('wheel', () => { setTimeout(() => { stickToEnd = near(); }, 200); }, { passive: true });
  el.addEventListener('scroll', () => { if (touching) stickToEnd = near(); }, { passive: true });
}
const toEnd = (smooth = true) => requestAnimationFrame(() => $('flow').scrollTo({ top: $('flow').scrollHeight, behavior: smooth ? 'smooth' : 'auto' }));

let starting = false;   // the microphone is being reached: a second touch in that moment must not start a second talk
async function begin() {
  if (listening || starting) return;
  starting = true;
  try { return await beginTalk(); } finally { starting = false; }
}
async function beginTalk() {
  if (fixing) await doneFixing();
  newTake(`live words ${settings.live ? (liveWordsSupported ? 'on' : liveWordsNeedsUpdate ? 'on, needs a newer iOS' : 'on, not supported here') : 'off'} · ${settings.lang || navigator.language}`);
  stopAudio();
  showNote('');
  const l = new Listening({
    lang: settings.lang || navigator.language || 'en-US',
    liveWords: settings.live,
    onWords: () => renderLive(),
    onLevel: v => { document.documentElement.style.setProperty('--level', v.toFixed(3)); drawVoice(v); },
    onNote: t => showNote(t, 6000),
  });
  try {
    await l.start();
  } catch (e) {
    showNote(e?.name === 'NotAllowedError'
      ? 'The microphone needs your yes. Allow it for this site, then tap talk again.'
      : 'Could not reach the microphone on this device.', 8000);
    return false;
  }
  listening = l;
  editing = true;   // a card being talked to is being edited, however the talk was started
  picked = typingIn = null;
  stickToEnd = true;
  voiceAmp = 0; voicePhase = 0; voiceAt = 0;
  render();
  renderLive();
  if (settings.live && liveWordsNeedsUpdate) showNote(`words while you speak need iOS ${IOS_LIVE_WORDS_FROM.join('.')} or later. your voice is being kept.`, 6000);
  else if (settings.live && !liveWordsSupported) showNote('this browser cannot show words as you speak. your voice is being kept.', 6000);
  toEnd(false);
  return true;
}

// With no live words, the card shows a slow wave where the words would be, so it is plain that the audio is
// being recorded. It swells with the voice (the same level as the light in the bar) and settles in silence; no timer.
// Calm on purpose: the height eases toward the voice over about a second, and the wave drifts slowly.
let voiceAmp = 0, voicePhase = 0, voiceAt = 0;
function audioOnly() { return !(settings.live && liveWordsSupported); }
function drawVoice(v) {
  if (!listening || !audioOnly()) return;
  const cv = $('voiceLine');
  if (!cv) return;
  const now = performance.now();
  const dt = voiceAt ? Math.min(0.1, (now - voiceAt) / 1000) : 0;
  voiceAt = now;
  voiceAmp += (Math.min(1, v * 1.6) - voiceAmp) * Math.min(1, dt * 1.5);
  voicePhase += dt * 0.9;
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  g.strokeStyle = getComputedStyle(cv).color;
  g.lineCap = 'round';
  const mid = h / 2, height = (0.06 + 0.94 * voiceAmp) * (h / 2 - 2);
  [[1, 1.6, 0, 1.6], [0.55, 2.3, 1.7, 1]].forEach(([alpha, waves, shift, width]) => {
    g.globalAlpha = alpha;
    g.lineWidth = width;
    g.beginPath();
    for (let x = 0; x <= w; x += 2) {
      const t = x / w;
      const edge = Math.sin(Math.PI * t);   // calm at both ends
      const y = mid + Math.sin(t * Math.PI * 2 * waves + voicePhase + shift) * height * edge;
      x ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.stroke();
  });
  g.globalAlpha = 1;
}

function renderLive() {
  if (!listening) return;
  const el = $('live');
  if (audioOnly()) {
    if (el.dataset.html === 'voice') return;
    el.dataset.html = 'voice';
    el.innerHTML = '<div class="voiceline"><canvas id="voiceLine" aria-hidden="true"></canvas><p class="small">recording audio</p></div>';
    if (stickToEnd) toEnd();
    return;
  }
  const items = settings.live ? listening.words.map(w => ({ kind: 'w', rec: 'now', ...w })) : [];
  const html = flowHTML(items, w => `<span class="${w.final ? '' : 'interim'}"${langAttr(w)}>${esc(w.text)}</span>`);
  if (html === el.dataset.html) return;
  el.dataset.html = html;
  el.innerHTML = html;
  if (stickToEnd) toEnd();
}

async function finish() {
  if (!listening || stopping) return;
  const l = listening, c = card;
  stopping = true;
  const seq = nextSeq();   // before anything else: a photo that ended this recording comes after it
  try {
    listening = null;
    render();   // the bar says "resting" and the square waits while the last words come in
    const out = await l.stop();
    document.documentElement.style.setProperty('--level', 0);
    if (!out || out.duration < 400) log('too short to keep');
    if (out && out.duration >= 400) {
      const recId = db.uid();
      await db.putAudio(recId, out.blob);
      c.recordings.push({ id: recId, seq, mime: out.mime, startedAt: out.startedAt, duration: out.duration, lang: l.lang });
      const heard = out.words.map(w => ({ rec: recId, t: w.t, text: w.text, lang: w.lang, source: 'browser-speech' }));
      c.transcript.live.push(...heard);
      if (c.transcript.edited) c.transcript.edited.push(...heard);
      await keep(c);
      log(`kept on the card: ${out.blob.size} bytes, ${heard.length} phrases`);
    }
  } catch (e) {
    log(`putting the talk away failed: ${e?.name || ''} ${e?.message || e}`);
    throw e;
  } finally {
    stopping = false;
  }
  render();
  if (card.recordings.length) loadRec(card.recordings.length - 1);
  toEnd(false);
}

$('talkBtn').onclick = () => {
  if (stopping || listening) return log(`talk touched but ignored: ${stopping ? 'still putting the last talk away' : 'already talking'}`);
  endTyping(); begin();
};
document.addEventListener('visibilitychange', () => {
  if (listening || stopping) log(`app ${document.visibilityState}`);
  // Away from the app and not talking: let the microphone go, so the phone no longer shows it in use.
  else if (document.hidden && !starting) releaseMic();
});
$('stopBtn').onclick = () => stopping || !listening ? null : finish();

// ---------- photos ----------
// A prepared photo or video (see media.js) kept on this phone; returns its entry for the card.
async function storePhoto(m) {
  const id = db.uid();
  await db.putPhoto(id, m.blob);
  photoURLs.set(id, URL.createObjectURL(m.blob));
  photoBlobs.set(id, m.blob);
  const out = { id, mime: m.mime, takenAt: m.takenAt };
  if (m.width && m.height) Object.assign(out, { width: m.width, height: m.height });
  if (m.duration) out.duration = Math.round(m.duration * 1000);   // ms, as for recordings
  return out;
}

// A photo while talking first ends the recording (as resting does), then the camera opens at once.
// The recording and its words are put away in the background; the photo always comes after it on the card.
// Talking starts again only when "talk" is touched.
async function photo() {
  const c = card;
  const ending = listening ? finish() : null;
  const blobs = [await takePhoto()].flat().filter(Boolean);
  await ending;
  if (blobs.length && card === c) await loosePhotos(blobs);
}

// Photos and videos go to the end of the card, in the order given (the library's are ordered by when they were taken).
async function loosePhotos(blobs) {
  const c = card;
  if (blobs.length > 1) showNote(`adding ${blobs.length}…`);
  const { ready, refused } = await prepare(blobs);
  if (card !== c) return;
  for (const m of ready) card.photos.push({ ...(await storePhoto(m)), seq: nextSeq() });
  if (ready.length) await keep();
  render();
  showNote(refused.length ? `left out: ${refused.join('; ')}.` : '', 12000);
}

let shown = null;
async function showPhoto(id) {
  shown = card.photos.find(p => p.id === id);
  if (!shown) return;
  const url = await photoURL(id);
  if (!url) return;   // the photo itself is not on this phone
  const vid = isVideo(shown);
  stopAudio(true);
  $('lbImg').hidden = vid;
  $('lbVideo').hidden = !vid;
  if (vid) { $('lbImg').removeAttribute('src'); $('lbVideo').src = url; }
  else { $('lbVideo').removeAttribute('src'); $('lbImg').src = url; }
  $('lbSeen').textContent = shown.seen ? (shown.seen.text || 'no words were found in this photo') : '';
  $('lbSeen').hidden = !shown.seen;
  $('lbRead').textContent = shown.seen ? 'read again' : 'read the words';
  $('lbRead').hidden = vid || !settings.key || isReading();
  $('lbShare').hidden = !canShareFiles;
  $('lightbox').showModal();
}
// ---------- sharing out ----------
// Photos and videos go to the phone's own Share menu (Google Photos, "Save Image" / "Save Video" into Apple Photos, any app).
// What goes out is what the card keeps: photos at their kept size, videos as they were picked.
function shareFile(c, p, index) {
  const blob = photoBlobs.get(p.id);
  if (!blob) return null;
  const d = new Date(c.createdAt), pad = n => String(n).padStart(2, '0');
  const name = `nowness ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())} ${picKind(p)} ${index}.${extOf(p.mime || blob.type)}`;
  return new File([blob], name, { type: p.mime || blob.type, lastModified: p.takenAt || c.createdAt });
}
async function shareOut(items) {
  const files = items.filter(Boolean);
  if (!files.length) return showNote('these are not on this phone, so they cannot be shared from here.', 6000);
  if (!navigator.canShare({ files })) return showNote('this phone cannot share these files from the app.', 6000);
  try { await navigator.share({ files }); }
  catch (e) { if (e?.name !== 'AbortError') showNote('sharing did not work: ' + (e?.message || e), 8000); }
}
$('lbShare').onclick = () => {
  const p = shown;
  if (!p) return;
  const kind = picKind(p), same = card.photos.filter(x => picKind(x) === kind);
  shareOut([shareFile(card, p, same.indexOf(p) + 1)]);
};
$('shareAllBtn').onclick = () => {
  const n = { photo: 0, video: 0 };
  shareOut([...card.photos].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)).map(p => shareFile(card, p, ++n[picKind(p)])));
};

$('lightbox').addEventListener('close', () => $('lbVideo').pause());
// Reading the words in photos, only when asked.
let reading = false;
async function readPhotos(list) {
  if (!settings.key || reading || !list.length) return;
  reading = true;
  const c = card;
  let found = 0, done = 0;
  try {
    for (const p of list) {
      showNote(list.length > 1 ? `reading photo ${done + 1} of ${list.length}…` : 'reading the photo…');
      const text = await readPhoto(await db.getPhoto(p.id), settings.key);
      p.seen = { text, model: MODEL, at: Date.now() };
      if (text) found++;
      done++;
      await keep(c);
      if (c === card) render();
    }
    showNote(found ? '' : 'no words were found.', 4000);
  } catch (e) {
    showNote('reading did not work: ' + (e?.message || e), 9000);
  } finally {
    reading = false;
    if (c === card) render();
  }
}
$('readBtn').onclick = () => readPhotos(card.photos.filter(p => !p.seen && !isVideo(p)));
$('lbRead').onclick = () => { const p = shown; $('lightbox').close(); if (p) readPhotos([p]); };

$('loose').onclick = e => { const b = e.target.closest('[data-photo-id]'); if (b) touchPhoto(b.dataset.photoId); };

// ---------- the bar ----------
$('photoBtn').onclick = () => { if (stopping) return; endTyping(); photo(); };   // while talking, a photo ends the clip first
$('writeBtn').onclick = () => stopping || listening ? null : write();
$('settleBtn').onclick = settle;
$('editBtn').onclick = () => { editing = true; render(); toEnd(); hintOnce(); };
$('addHere').onclick = () => write();

// ---------- "···": what concerns the whole card ----------
function showMenu(on) {
  $('cardMenu').hidden = !on;
  $('cardMore').setAttribute('aria-expanded', on);
}
$('cardMore').onclick = () => showMenu($('cardMenu').hidden);
$('cardMenu').addEventListener('click', () => showMenu(false));
document.addEventListener('click', e => { if (!e.target.closest('#cardMore, #cardMenu')) showMenu(false); });

// ---------- one part of the card ----------
// While editing, touching a clip, a photo or a written section picks it: it is framed, and the bar holds what can be done with
// it (edit, words only, delete) until "done" or a touch outside it. A clip's player and, once picked, its words play as always.
const isPicked = (kind, id) => picked?.kind === kind && picked.id === id;
const clipWords = id => paragraphs(phrasesOf(card).filter(w => w.rec === id).map(w => ({ kind: 'w', ...w }))).map(joinWords).join('\n\n');
function showPicked() {
  body.classList.toggle('picking', !!picked);
  $('partBar').hidden = $('partEnd').hidden = !picked;
  for (const e of $('flow').querySelectorAll('.picked')) e.classList.remove('picked');
  if (picked) {
    const { kind, id } = picked, v = CSS.escape(id);
    $('flow').querySelector(kind === 'clip' ? `[data-part="${v}"]` : kind === 'photo' ? `[data-photo-id="${v}"]` : `[data-w="${v}"]`)?.classList.add('picked');
    $('partView').hidden = kind !== 'photo';
    $('partEdit').hidden = kind === 'photo';
    $('partWords').hidden = kind !== 'clip' || !clipWords(id);   // a clip without words has nothing to keep
  }
  fitTyped();   // a framed section is a little narrower
}
async function pickPart(kind, id) {
  if (!canPick() || isPicked(kind, id)) return;
  if (fixing != null) await doneFixing();
  endTyping();
  typingIn = null;
  writing = false;
  picked = { kind, id };
  render();
}
async function unpick() {
  if (!picked) return;
  if (fixing != null) await doneFixing();
  endTyping();
  picked = typingIn = null;
  render();
}
function touchPhoto(id) {
  if (!canPick() || isPicked('photo', id)) return showPhoto(id);
  pickPart('photo', id);
}
$('partDone').onclick = unpick;
$('partView').onclick = () => showPhoto(picked.id);
$('partEdit').onclick = () => {
  if (picked.kind === 'clip') return startFixing(picked.id);
  typingIn = picked.id;
  render();
  writer.focus();
};
$('partWords').onclick = () => takeOff(true);
$('partDelete').onclick = () => takeOff(false);
// Take the picked part off the card, after asking once. `wordsOnly`: a clip's audio goes and its words stay.
// The card is saved first and the file goes after, so a card never lists a file that was removed under it.
async function takeOff(wordsOnly) {
  const c = card, { kind, id } = picked;
  if (fixing != null) await doneFixing();
  const video = kind === 'photo' && isVideo(c.photos.find(p => p.id === id));
  const what = wordsOnly ? 'Remove the audio of this clip? Its words stay.'
    : kind === 'clip' ? 'Delete this clip? Its audio and its words go.'
    : kind === 'writing' ? 'Delete this writing?' : `Delete this ${video ? 'video' : 'photo'}?`;
  const after = kind === 'writing' || !signedIn() ? 'This cannot be undone.' : 'If it is in your Google Drive, the file waits in the trash there for 30 days.';
  if (!await ask(`${what} ${after}`, wordsOnly ? 'remove audio' : 'delete')) return;
  if (card !== c || !isPicked(kind, id)) return;
  stopAudio();
  await flushSave();
  const store = kind === 'clip' ? 'audio' : 'photo';
  const entry = (kind === 'clip' ? c.recordings : c.photos).find(x => x.id === id);
  if (kind !== 'writing') {
    const held = await db.getMedia(store, id);
    noteDropped(c, held?.sha256 || entry.sha256 || (held?.blob ? (await fingerprint(held.blob)).sha256 : null));
  }
  if (kind === 'writing') dropWriting(c, id);
  else if (kind === 'photo') dropPhoto(c, id);
  else if (wordsOnly) keepWords(c, id, clipWords(id));
  else dropClip(c, id);
  await keep(c);
  if (kind !== 'writing') await db.deleteMedia(store, id);
  if (card !== c) return;
  picked = null;
  if (isEmpty(c)) return browsing ? go('earlier') : setCard(db.newCard());   // nothing is left on it
  recIdx = 0;
  $('noSound').hidden = true;
  render();
  if (c.recordings.length) loadRec(0);
}
// Said once, the first time a card is opened for editing.
function hintOnce() {
  try { if (localStorage.getItem('nowness.partHint')) return; localStorage.setItem('nowness.partHint', '1'); } catch { return; }
  showNote('tap a part to change it.', 6000);
}

// Write adds a written section at the end of the card, as talk adds a clip and photo adds a photo.
// Touching write again while the last section is an empty written one just returns to it.
async function write() {
  if (fixing) await doneFixing();
  const last = sections(card, phrasesOf(card)).at(-1);
  let w = last?.kind === 'writing' && !last.w.text.trim() ? last.w : null;
  if (!w) {
    w = { id: db.uid(), seq: nextSeq(), at: Date.now(), text: '' };
    (card.writings ||= []).push(w);
  }
  writing = true;
  picked = null;
  typingIn = w.id;
  render();
  writer.focus();
  writer.el.scrollIntoView({ block: 'nearest' });
}
// The section being typed in holds an editor (js/writer.js); every other one is only shown.
let writer = null;   // { id, el, focus, bold, bullets, close }
function startWriter(el, w) {
  writer = { id: w.id, el, ...openWriter(el, w, {
    onChange: text => {
      w.text = text;
      w.format = 'md';
      if (writing && text) { writing = false; render(); }   // the card is no longer empty: show its save and delete
      saveSoon(true);
    },
    onState: ({ bold, list }) => { $('boldBtn').setAttribute('aria-pressed', bold); $('listBtn').setAttribute('aria-pressed', list); },
  }) };
}
function closeWriter() {
  const { el, close } = writer;
  writer = null;
  close();
  delete el.dataset.shown;
}
$('boldBtn').onclick = () => writer?.bold();
$('listBtn').onclick = () => writer?.bullets();
// A clip's spoken words stay plain, so the phone's own bold does nothing there.
$('words').addEventListener('beforeinput', e => { if (/^format/.test(e.inputType) && e.target.closest('[data-words]')) e.preventDefault(); });
// ---------- typing on the card ----------
// While a text field on the card has focus (a written section, the annotation, a clip's words being edited), the keyboard is up
// and the foot of the card shrinks to one bar: photo · talk · done. The state is exactly "a text field on the card has focus".
const isTextField = el => !!el && $('card').contains(el) && ((el.tagName === 'TEXTAREA' && !el.readOnly) || el.isContentEditable);
function syncTyping() {
  const el = document.activeElement;
  body.classList.toggle('typing', isTextField(el));
  body.classList.toggle('inwriting', isTextField(el) && !!el.closest('[data-w]'));   // the bold and bullet buttons show
  fit($('titleIn'));   // its letters are smaller while something else is typed
}
$('card').addEventListener('focusin', syncTyping);
$('card').addEventListener('focusout', () => setTimeout(syncTyping, 0));   // after focus has landed wherever it goes next
// The short bar's buttons keep the text field's focus when pressed, so nothing moves under the finger before the tap lands;
// each button then closes the keyboard itself.
for (const id of ['photoBtn', 'talkBtn', 'doneBtn', 'partDone', 'boldBtn', 'listBtn']) $(id).addEventListener('mousedown', e => { if (body.classList.contains('typing')) e.preventDefault(); });
function endTyping() {
  const el = document.activeElement;
  if (isTextField(el)) el.blur();
  syncTyping();
}
// done: the words are kept as typed (they save as you type); a clip being edited is put back as with its own "done".
$('doneBtn').onclick = () => fixing != null ? doneFixing() : endTyping();
$('marginLink').onclick = () => { marginOpen = true; render(); $('margin').focus(); };
$('voiceBtn').onclick = async () => {
  card.margin = voiceKept(card) ? (card.margin || '').split(/(\s+)/).filter(w => w !== VOICE_TAG).join('').trim() : [(card.margin || '').trim(), VOICE_TAG].filter(Boolean).join(' ');
  await keep(card, { content: false });
  render();
};

// Save: put the card away for now and bring up a blank one. The card can be opened again from earlier and added to, any time.
// A card opened from earlier stays in view, back to reading; one with nothing left on it is gone, so the list shows instead.
async function settle() {
  if (listening) await finish();
  if (fixing) await doneFixing();
  stopAudio();
  const had = !isEmpty(card);
  if (had) { card.settledAt = Date.now(); await keep(card, { content: false }); }
  if (browsing) {
    if (!had) return go('earlier');
    editing = marginOpen = false;
    picked = typingIn = null;
    return render();
  }
  setCard(db.newCard());
  if (had) showNote(T.w.settled, 3500);
}

// ---------- editing a clip's transcription ----------
// One clip at a time: its words become editable where they are. Each phrase keeps its place in the audio;
// words typed between phrases belong to the phrase before them. Photos are not text and are skipped.
function readEdits(recId) {
  const c = card;
  const el = [...$('words').querySelectorAll('[data-words]')].find(x => x.dataset.words === recId);
  if (!el) return;
  const before = phrasesOf(c);
  const fallback = { rec: recId, t: 0, lang: c.recordings.find(r => r.id === recId)?.lang };
  const out = [];
  let lastEl;
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.parentElement.closest('[data-photo-id], .seen, .empty')) continue;
    const ph = n.parentElement.closest('.ph');
    if (ph !== lastEl || !out.length) {
      const base = ph ? before[+ph.dataset.i] : (out[out.length - 1] || fallback);
      out.push({ rec: recId, t: base.t, lang: base.lang, text: '', source: ph ? base.source : 'typed' });
      lastEl = ph;
    }
    out[out.length - 1].text += n.textContent;
  }
  const fixed = out.map(w => ({ ...w, text: w.text.replace(/\s+/g, ' ').trim() })).filter(w => w.text);
  const mine = before.filter(w => w.rec === recId);
  if (JSON.stringify(fixed.map(w => [w.text, w.t])) === JSON.stringify(mine.map(w => [w.text, w.t]))) return;   // nothing changed
  // The clip's phrases are replaced where they were; every other clip's words stay exactly as they are.
  const at = before.findIndex(w => w.rec === recId);
  const rest = before.filter(w => w.rec !== recId);
  rest.splice(at < 0 ? rest.length : before.slice(0, at).filter(w => w.rec !== recId).length, 0, ...fixed);
  c.transcript.edited = rest;
}
async function doneFixing() {
  if (fixing != null) readEdits(fixing);
  fixing = null;
  flushSave();
  await keep();
  render();
}
async function startFixing(recId) {
  if (fixing != null) await doneFixing();
  stopAudio(true);
  fixing = recId;
  render();
  const el = [...$('words').querySelectorAll('[data-words]')].find(x => x.dataset.words === recId);
  if (!el) return;
  el.focus();
  const r = document.createRange();   // the cursor at the end of the clip's words
  r.selectNodeContents(el);
  r.collapse(false);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
}

$('words').addEventListener('click', e => {
  const pic = e.target.closest('[data-photo-id]');
  if (pic) { e.preventDefault(); return touchPhoto(pic.dataset.photoId); }
  const play = e.target.closest('[data-play]');
  if (play) return playClip(play.dataset.play);
  if (listening || e.target.closest('[contenteditable=true], [data-scrub]')) return;
  if (canPick() && e.target.closest('a')) e.preventDefault();   // a link opens while reading; while editing, the touch picks its section
  const clip = e.target.closest('[data-part]'), w0 = e.target.closest('[data-w]');
  if (canPick() && w0) return w0.dataset.w === typingIn ? undefined : pickPart('writing', w0.dataset.w);
  if (canPick() && clip && !isPicked('clip', clip.dataset.part)) return pickPart('clip', clip.dataset.part);
  const ph = e.target.closest('.ph');
  if (!ph) return;
  const w = phrasesOf(card)[+ph.dataset.i];
  playFrom(w.rec, w.t);
});
// A touch on the card outside the picked part puts it down.
$('card').addEventListener('click', e => { if (picked && !e.target.closest('.picked, button, input, textarea, [data-part], .stage')) unpick(); });
// A clip's own position bar.
$('words').addEventListener('input', e => {
  const s = e.target.closest('[data-scrub]');
  if (s) return seekClip(s.dataset.scrub, s.value / 1000);
});
// A written section left empty goes away.
function dropEmpty(w) {
  if (isPicked('writing', w.id)) picked = null;
  if (typingIn === w.id) typingIn = null;
  card.writings = card.writings.filter(x => x.id !== w.id);
  writing = false;
  flushSave();
  keep();
  render();
}
$('words').addEventListener('focusout', e => {
  const t = e.target.closest?.('[data-w]');
  if (!t) return;
  setTimeout(() => {
    if (t.contains(document.activeElement)) return;   // only the app went to the back
    const w = (card.writings || []).find(x => x.id === t.dataset.w);
    // On to the title before any words: the section stays open to come back to, until the title is left too (titleIn.onblur).
    if (w && typingIn === w.id && !w.text.trim() && document.activeElement === $('titleIn')) { writing = true; return; }
    if (typingIn === t.dataset.w) typingIn = null;
    if (!w || w.text.trim()) return renderWords();   // shown again, no longer an editor
    dropEmpty(w);
  }, 0);
});

// ---------- player ----------
const audio = new Audio();
let recIdx = 0, audioURL = null;

async function loadRec(i) {
  const r = card.recordings[i];
  if (!r) return;
  recIdx = i;
  const blob = await db.getAudio(r.id);
  if (audioURL) URL.revokeObjectURL(audioURL);
  audioURL = blob ? URL.createObjectURL(blob) : '';
  audio.src = audioURL;
  $('noSound').hidden = !!blob;   // its file is not on this phone (let go to free space, or not synced yet)
  const m = card.recordings[recIdx];
  $('markDots').innerHTML = (m?.marks || []).map(x => `<i style="left:${(x / m.duration * 100).toFixed(2)}%"></i>`).join('');
  updatePos();
}
function stopAudio(keepSrc) {
  audio.pause();
  $('playBtn').classList.remove('on');
  if (!keepSrc) audio.removeAttribute('src');
  updatePos();
}
// The player at the top plays every clip, one after another. A clip's own player, or a touched phrase, plays that clip only.
let playAll = false;
async function playFrom(recId, t, { play = true } = {}) {
  const i = card.recordings.findIndex(r => r.id === recId);
  if (i < 0) return;
  playAll = false;
  if (i !== recIdx || !audio.src) await loadRec(i);
  const start = () => { try { audio.currentTime = Math.max(0, t / 1000); } catch {} if (play) audio.play().catch(() => {}); updatePos(); };
  audio.readyState >= 1 ? start() : audio.addEventListener('loadedmetadata', start, { once: true });
}
async function playClip(recId) {
  const r = card.recordings[recIdx];
  if (r?.id === recId && audio.src) { playAll = false; return audio.paused ? audio.play().catch(() => {}) : audio.pause(); }
  playFrom(recId, 0);
}
function seekClip(recId, frac) {
  const r = card.recordings.find(x => x.id === recId);
  if (!r) return;
  const ms = frac * r.duration;
  if (card.recordings[recIdx]?.id === recId && audio.src) { try { audio.currentTime = ms / 1000; } catch {} updatePos(); }
  else playFrom(recId, ms, { play: false });
}
const curDur = () => card.recordings[recIdx]?.duration || 0;
function updatePos() {
  const ms = audio.currentTime * 1000;
  const d = curDur();
  $('scrub').value = d ? Math.round(ms / d * 1000) : 0;
  const n = card.recordings.length;
  $('pos').textContent = `${mmss(ms)} / ${mmss(d)}` + (n > 1 ? ` · ${recIdx + 1} of ${n}` : '');
  const rec = card.recordings[recIdx]?.id;
  let cur = -1;
  phrasesOf(card).forEach((w, i) => { if (w.rec === rec && w.t <= ms) cur = i; });
  document.querySelectorAll('.words .ph.now').forEach(e => e.classList.remove('now'));
  if (!audio.paused) document.querySelector(`#words .ph[data-i="${cur}"]`)?.classList.add('now');
  // Each clip's own player: the one playing follows the audio; the others rest at their start.
  for (const p of $('words').querySelectorAll('[data-clip]')) {
    const r = card.recordings.find(x => x.id === p.dataset.clip);
    if (!r) continue;
    const here = r.id === rec && !!audio.src;
    const at = here ? ms : 0;
    p.querySelector('[data-scrub]').value = here && r.duration ? Math.round(at / r.duration * 1000) : 0;
    p.querySelector('[data-pos]').textContent = `${mmss(at)} / ${mmss(r.duration)}`;
    p.querySelector('[data-play]').classList.toggle('on', here && !audio.paused);
  }
}
$('playBtn').onclick = () => {
  playAll = true;
  if (!audio.src) return loadRec(recIdx).then(() => audio.play().catch(() => {}));
  audio.paused ? audio.play().catch(() => {}) : audio.pause();
};
audio.onplay = () => { $('playBtn').classList.add('on'); updatePos(); };
audio.onpause = () => { $('playBtn').classList.remove('on'); updatePos(); };
audio.ontimeupdate = updatePos;
audio.onended = async () => {
  if (playAll && recIdx + 1 < card.recordings.length) { await loadRec(recIdx + 1); audio.play().catch(() => {}); }
};
$('scrub').oninput = e => {
  try { audio.currentTime = e.target.value / 1000 * curDur() / 1000; } catch {}
  updatePos();
};

// ---------- writing, annotation, later, deleting ----------
// Typing is saved a moment after it stops. The save belongs to the card that was typed in, even if another is opened meanwhile.
let typeTimer, pending = null;
function flushSave() {
  clearTimeout(typeTimer);
  const p = pending;
  pending = null;
  return p ? keep(p.card, { content: p.content }) : null;
}
const saveSoon = content => {
  if (pending && pending.card !== card) flushSave();
  pending = { card, content: content || !!pending?.content };
  clearTimeout(typeTimer);
  typeTimer = setTimeout(flushSave, 400);
};
// The typing field has no box and no scrollbar: it is as tall as its words.
function fit(t) {
  if (t.hidden) return;
  t.style.height = 'auto';
  t.style.height = t.scrollHeight ? t.scrollHeight + 'px' : '';   // measured 0 while the card is out of view: measure again when it is shown
}
const fitTyped = () => { fit($('typed')); };
$('typed').oninput = e => { fit(e.target); card.text = e.target.value; saveSoon(true); };
// The title is one line: a pasted line break becomes a space, and Enter ends the typing (not the Enter that picks a 中文 word).
$('titleIn').oninput = e => {
  if (!e.isComposing && /\n/.test(e.target.value)) e.target.value = e.target.value.replace(/\s*\n\s*/g, ' ');
  fit(e.target);
  const title = cleanTitle(e.target.value);
  if (title) card.title = title; else delete card.title;
  saveSoon(true);
};
$('titleIn').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); endTyping(); } };
$('titleIn').onfocus = async () => {   // a part that was picked is put down
  if (fixing != null) await doneFixing();
  if (!picked) return;
  picked = null;
  if (!openEmpty()) typingIn = null;
  render();
};
// The written section that is open with no words in it yet, if any.
const openEmpty = () => (card.writings || []).find(w => w.id === typingIn && !w.text.trim());
$('titleIn').onblur = () => setTimeout(() => {
  if (document.activeElement === $('titleIn')) return;   // only the app went to the back
  const w = openEmpty();
  if (w && !$('words').contains(document.activeElement)) return dropEmpty(w);   // left without words: it goes, as when left from its own place
  if (!card.title) render();
}, 0);
$('margin').oninput = e => { card.margin = e.target.value; saveSoon(false); };
$('typed').onblur = () => { if (!card.text) render(); };
$('margin').onblur = () => { if (!card.margin) { marginOpen = false; render(); } };

// Ask before something is removed. Resolves true only for the yes button.
function ask(text, yes) {
  const d = $('confirm');
  $('confirmText').textContent = text;
  $('confirmYes').textContent = yes;
  d.returnValue = '';
  d.showModal();
  return new Promise(done => d.addEventListener('close', () => done(d.returnValue === 'yes'), { once: true }));
}
$('forgetBtn').onclick = async () => {
  if (!await ask('Delete this card? Its audio, photos and words will be removed from this phone.', 'delete')) return;
  stopAudio();
  clearTimeout(typeTimer); pending = null;
  await db.deleteCard(card.id);
  if (browsing) return go('earlier');   // a card opened from earlier: back to the list
  setCard(db.newCard());
};

// ---------- earlier ----------
// Everything a card says, for searching: its title, spoken words, typed words, words read from photos, the annotation.
// Its title first, then its lines in the order they read on the card.
const linesOf = c => [c.title, c.text, ...sections(c, phrasesOf(c)).map(x => x.kind === 'writing' ? plainWords(x.w) : x.kind === 'clip' ? joinWords(x.items.filter(i => i.kind === 'w')) : ''),
  c.margin, ...(c.photos || []).map(p => p.seen?.text)].filter(Boolean).join('\n').split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
const cardText = c => linesOf(c).join('\n');
const tagsOf = c => [...new Set(((c.margin || '').match(/#[^\s#,，。]+/g) || []).map(t => t.toLowerCase()))];
const FILTERS = { photos: ['with photos', c => (c.photos || []).length] };
let earlier = [], pick = new Set();

async function showEarlier() {
  await flushSave();
  const all = await db.allCards();
  earlier = all.filter(c => !isEmpty(c));
  for (const c of all) if (!earlier.includes(c) && c.id !== card.id) db.deleteCard(c.id);  // clear empty cards kept by older versions
  $('finderTools').hidden = !earlier.length;
  renderEarlier();
}

const continuesWhat = c => {
  const p = earlier.find(x => x.id === c.parent);
  return p ? new Date(p.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : 'an earlier card';
};
function renderEarlier() {
  const q = $('find').value.trim().toLowerCase();
  const terms = q.split(/\s+/).filter(Boolean);
  // chips: quick filters that match something, then the most used #tags from annotations
  const counts = {};
  for (const c of earlier) for (const t of tagsOf(c)) counts[t] = (counts[t] || 0) + 1;
  const tags = Object.keys(counts).sort((x, y) => counts[y] - counts[x]).slice(0, 12);
  for (const k of pick) if (!(k in FILTERS) && !tags.includes(k)) pick.delete(k);
  const chips = [...Object.keys(FILTERS).filter(k => earlier.some(FILTERS[k][1])), ...tags];
  $('chips').innerHTML = chips.map(k => `<button class="chip${pick.has(k) ? ' on' : ''}" data-k="${esc(k)}">${esc(FILTERS[k]?.[0] || k)}</button>`).join('');
  // No filters to offer: no filter icon, and the row closes.
  $('filterBtn').hidden = !chips.length;
  if (!chips.length) showFilters(false);

  const cards = earlier.filter(c => {
    for (const k of pick) if (k in FILTERS ? !FILTERS[k][1](c) : !tagsOf(c).includes(k)) return false;
    if (!terms.length) return true;
    const hay = (cardText(c) + '\n' + fmtDay(new Date(c.createdAt))).toLowerCase();
    return terms.every(t => hay.includes(t));
  });

  let day = '';
  $('list').innerHTML = cards.length ? cards.map(c => {
    const d = new Date(c.createdAt);
    const dd = fmtDay(d);
    const head = dd !== day ? `<li><h3>${esc(dd)}</h3></li>` : '';
    day = dd;
    // The title leads, or without one the card's first line; what follows is under it.
    const [lead = 'a moment without words', ...more] = linesOf(c), under = more.join(' ');
    // Show the part where the first search word appears.
    const cut = (text, room) => {
      const at = terms.length ? text.toLowerCase().indexOf(terms[0]) : -1, from = at > room ? at - Math.round(room * .6) : 0;
      let out = esc((from ? '… ' : '') + text.slice(from, from + 220));
      for (const t of terms) out = out.replace(new RegExp(esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), m => `<mark>${m}</mark>`);
      return out;
    };
    const words = `<span class="first">${cut(lead, 60)}</span>` + (under ? `<span class="under">${cut(under, 25)}</span>` : '');
    const dur = c.recordings.reduce((s, r) => s + r.duration, 0);
    const v = (c.photos || []).filter(isVideo).length, n = (c.photos?.length || 0) - v;
    const bits = [fmtTime(d), c.parent ? 'from ' + continuesWhat(c) : '', dur ? mmss(dur) : '', n ? `${n} photo${n > 1 ? 's' : ''}` : '', v ? `${v} video${v > 1 ? 's' : ''}` : '', c.id === home.id ? 'the one you are making' : '', c.copyOf ? 'second copy' : ''].filter(Boolean).join(' · ');
    return `${head}<li class="item"><button data-id="${esc(c.id)}"><span class="small">${bits}</span>${words}</button><button class="letgo" data-go="${esc(c.id)}" aria-label="Delete this card">delete</button></li>`;
  }).join('') : `<li class="small">${earlier.length ? 'nothing here matches. try fewer words.' : 'nothing yet. the first moment is the one you are in.'}</li>`;
}
$('find').oninput = renderEarlier;
// Search and filters open from their icons. Closing either one clears it, so the list is never narrowed by something out of sight.
function showSearch(on) {
  $('findRow').hidden = !on;
  $('findBtn').setAttribute('aria-pressed', on);
  if (on) $('find').focus();
  else if ($('find').value) { $('find').value = ''; renderEarlier(); }
}
function showFilters(on) {
  $('chips').hidden = !on;
  $('filterBtn').setAttribute('aria-pressed', on);
  if (!on && pick.size) { pick.clear(); renderEarlier(); }
}
$('findBtn').onclick = () => showSearch($('findRow').hidden);
$('filterBtn').onclick = () => showFilters($('chips').hidden);
$('find').onkeydown = e => { if (e.key === 'Escape') showSearch(false); };
$('chips').onclick = e => {
  const k = e.target.closest('[data-k]')?.dataset.k;
  if (!k) return;
  pick.has(k) ? pick.delete(k) : pick.add(k);
  renderEarlier();
};
// Two taps to delete a card: the first asks "sure?", the second removes it.
$('list').onclick = async e => {
  const x = e.target.closest('button[data-go]');
  if (x) {
    if (!x.classList.contains('sure')) {
      x.classList.add('sure');
      x.textContent = 'sure? tap again';
      setTimeout(() => { if (x.isConnected) { x.classList.remove('sure'); x.textContent = 'delete'; } }, 3000);
      return;
    }
    x.closest('li').classList.add('going');
    await db.deleteCard(x.dataset.go);
    if (x.dataset.go === home.id) home = db.newCard();
    setTimeout(showEarlier, 250);
    return;
  }
  const b = e.target.closest('button[data-id]');
  if (!b) return;
  if (b.dataset.id === home.id) return go('now');   // the card you are making
  const c = await db.getCard(b.dataset.id);
  if (c) openEarlierCard(c);
};
// Look at a card from earlier. Back returns to the list; going from it to another earlier card does not stack up.
function openEarlierCard(c) {
  if (listening || stopping) return;
  setCard(c, { browse: true });
  if (location.hash === '#card') route(); else go('card');
}

// ---------- settings ----------
function openSettings() {
  showTextSize();
  $('optLive').checked = settings.live;
  $('liveNeedsUpdate').hidden = !liveWordsNeedsUpdate;
  $('liveNeedsUpdate').textContent = `On iPhone, this needs iOS ${IOS_LIVE_WORDS_FROM.join('.')} or later. Until you update, Nowness keeps your audio without the words.`;
  const known = LANGS.map(l => l[0]);
  $('optLangs').innerHTML = LANGS.map(([code, name]) =>
    `<label class="row"><input type="checkbox" value="${code}" ${settings.langs.includes(code) ? 'checked' : ''}> <span lang="${code}">${esc(name)}</span></label>`).join('');
  $('optLangOther').value = settings.langs.filter(l => !known.includes(l)).join(', ');
  $('optKey').value = settings.key;
  // "only marked" is an earlier choice: shown only on a phone that still uses it, and gone once changed.
  const marked = $('optKeepAudio').querySelector('[value=marked]');
  marked.hidden = marked.disabled = settings.keepAudio !== 'marked';
  $('optKeepAudio').value = settings.keepAudio;
  settingsSummaries();
  renderDrive();
  renderPhone();
  openSheet($('settings'));
}
// Sync and storage → on this phone: what this phone itself holds, counted from its own storage.
const mb = b => !b ? '0 MB' : b < 1e5 ? 'under 0.1 MB' : b < 1e7 ? (b / 1e6).toFixed(1) + ' MB' : Math.round(b / 1e6) + ' MB';
const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
async function renderPhone() {
  try {
    const p = await db.phoneSizes();
    const on = $('drConnect').hidden;   // signed in to Google Drive
    $('phLine').textContent = `In the app's storage: ${count(p.cards, 'card')} · photos and videos ${mb(p.photos.bytes)} · audio ${mb(p.audio.bytes)}. `
      + (on ? 'Google Drive holds a copy.' : 'No backup until you sign in.');
  } catch (e) { $('phLine').textContent = 'Could not read this phone\'s storage: ' + (e?.message || e); }
}
// Signing out while settings are open changes what the phone part says.
new MutationObserver(() => renderPhone()).observe($('drConnect'), { attributes: true, attributeFilter: ['hidden'] });
// Sync settings: the fixed rules for photos and videos, said with the same numbers the code uses.
$('ssPhoto').textContent = `always, up to ${PHOTO_SIDE} px`;
$('ssVideo').textContent = `always, up to ${VIDEO_SECONDS} s and ${Math.round(VIDEO_BYTES / 1024 / 1024)} MB`;
$('exOpen').onclick = () => { refreshExport(); openSheet($('exportSheet')); };
// What each folded group shows on its one line.
const pickedLangs = () => [...new Set([...[...$('optLangs').querySelectorAll('input:checked')].map(i => i.value), ...$('optLangOther').value.split(/[,\s]+/).map(s => s.trim()).filter(Boolean)])];
function showTextSize() {
  $('sizeDots').innerHTML = TEXT_SIZES.map((_, i) => `<i${i === settings.textSize ? ' class="on"' : ''}></i>`).join('');
  $('sizeDown').disabled = settings.textSize === 0;
  $('sizeUp').disabled = settings.textSize === TEXT_SIZES.length - 1;
  $('sumText').textContent = ['smallest', 'small', 'medium', 'large', 'largest'][settings.textSize];
}
function stepTextSize(by) {
  settings.textSize = Math.min(TEXT_SIZES.length - 1, Math.max(0, settings.textSize + by));
  saveSettings();
  applyTextSize();
  showTextSize();
}
$('sizeDown').onclick = () => stepTextSize(-1);
$('sizeUp').onclick = () => stepTextSize(1);
function settingsSummaries() {
  $('sumSpeak').textContent = !$('optLive').checked ? 'off' : pickedLangs().map(shortName).join(', ') || 'no language picked';
  $('sumAdv').textContent = [$('optKey').value.trim() && 'AI API key added', $('optLog').checked && 'log on'].filter(Boolean).join(' · ');
  $('sumVibe').textContent = T.name;
}
$('settings').addEventListener('input', settingsSummaries);
$('settings').addEventListener('close', () => {
  settings.live = $('optLive').checked;
  settings.langs = pickedLangs();
  if (!settings.langs.length) settings.langs = [navigator.language || 'en-US'];
  if (!settings.langs.includes(settings.lang)) settings.lang = settings.langs[0];
  settings.key = $('optKey').value.trim();
  settings.keepAudio = $('optKeepAudio').value;
  saveSettings();
  renderLang();
  render();   // the photo reading link comes and goes with the API key
});
// Export (settings → export) lives in js/export/: a zip of cards to use elsewhere. Nothing is ever read back from it.
initExport({ busy: () => !!listening || stopping });
// Google Drive sync lives in js/drive/. It never changes the card on screen; after it brings cards in, the list is read afresh.
initDrive({
  busy: () => !!listening || stopping,
  current: () => card.id,   // a card opened from earlier, while it is in view; else the card being made
  keepAudio: () => settings.keepAudio,
  ask,
  words: c => cardText(c).replace(/\s+/g, ' ').trim(),
  changed: async () => { if (location.hash === '#earlier') showEarlier(); },
});

// ---------- vibes ----------
// A shared vibe says so in its line; only the states worth knowing here.
const lineOf = t => { const s = customs.includes(t) && shareOf(t.id); return [t.blurb, s && s.state !== 'deleted' && stateLine(s)].filter(Boolean).join(' · '); };
const tplButton = t => `<button type="button" class="tpl" data-tpl="${esc(t.id)}" aria-pressed="${t.id === T.id}">${thumb(t)}<b>${esc(t.name)}</b><span class="small">${esc(lineOf(t))}</span></button>`;
// One list, in the order the person arranged (settings.vibeOrder, ids). A vibe that is not in it yet goes to the top if it
// is their own and to the end if it came with an update; with nothing arranged that means their own first.
function vibesInOrder() {
  const order = settings.vibeOrder || [], all = [...customs, ...TEMPLATES];
  return [...customs.filter(t => !order.includes(t.id)), ...order.map(id => all.find(t => t.id === id)).filter(Boolean), ...TEMPLATES.filter(t => !order.includes(t.id))];
}
// "edit list": simpler rows, each with a grip to move it. Your own also have delete.
let arranging = false;
let removing = null;   // the vibe whose delete was tapped: { id, everywhere, busy, said }, until deleted or kept
const icon = d => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;   // drawn like the search icon
const PENCIL = icon('M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19zM14.5 6.5l3 3'), BIN = icon('M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10.5 11v5M13.5 11v5'), GRIP = icon('M5 9h14M5 15h14');
function editRow(t) {
  const name = esc(t.name), head = `<div class="tpl mover" data-move="${esc(t.id)}">${thumb(t)}`;
  if (removing?.id !== t.id) return `${head}<b>${name}</b><span class="acts">${customs.includes(t) ? `<button type="button" class="iconbtn" data-delete="${esc(t.id)}" aria-label="delete ${name}">${BIN}</button>` : ''}<button type="button" class="iconbtn grip" aria-label="move ${name}: drag, or use the up and down keys">${GRIP}</button></span></div>`;
  const off = removing.busy ? 'disabled' : '';
  return `${head.replace('tpl mover', 'tpl mover asking')}<b>delete “${name}”?</b>${isLive(shareOf(t.id)) ? `<label class="small under"><input type="checkbox" id="rmAll" ${removing.everywhere ? 'checked' : ''} ${off}> also from the community</label>` : ''}${removing.said ? `<span class="small under" role="status">${esc(removing.said)}</span>` : ''}
    <span class="under"><button type="button" class="pill strong" data-remove="yes" ${off}>delete</button><button type="button" class="pill" data-remove="no" ${off}>keep</button></span></div>`;
}
// Your own have a pencil right in the list: one tap to change that vibe.
const listRow = t => customs.includes(t) ? `<div class="tplmine">${tplButton(t)}<button type="button" class="iconbtn" data-edit="${esc(t.id)}" aria-label="edit ${esc(t.name)}">${PENCIL}</button></div>` : tplButton(t);
function renderTemplates() {
  $('tplList').innerHTML = vibesInOrder().map(arranging ? editRow : listRow).join('');
  $('tplList').classList.toggle('arranging', arranging);
  for (const id of ['tplMore', 'tplArrange', 'tplIntro']) $(id).hidden = arranging;
  for (const id of ['tplArranged', 'tplHow']) $(id).hidden = !arranging;
}
// Gone from this phone. If it was being worn, the default vibe takes its place.
async function dropVibe(id) {
  await db.deleteVibe(id);
  freeURLs(id);
  if (T.id === id) wear(DEFAULT_VIBE);
  await loadVibes();
}
async function removeVibe(yes) {
  const it = removing;
  if (!it || it.busy) return;
  if (!yes) { removing = null; return renderTemplates(); }
  it.everywhere = !!$('rmAll')?.checked;
  it.busy = true; it.said = 'deleting…';
  renderTemplates();
  try {
    if (it.everywhere) await unshare(it.id);   // first, so that when it fails nothing has been deleted yet
  } catch (e) {
    it.busy = false; it.said = `not deleted: ${e.message}`;
    return renderTemplates();
  }
  try { await dropVibe(it.id); removing = null; } catch { it.busy = false; it.said = 'this phone could not delete it. try again.'; }
  renderTemplates();
}
function arrange(on) {
  arranging = on; removing = null; $('tplNote').hidden = true;
  renderTemplates();
  $('tplList').scrollTop = 0;
}
$('tplArrange').onclick = () => arrange(true);
$('tplArranged').onclick = () => arrange(false);
function keepOrder() {
  settings.vibeOrder = [...$('tplList').querySelectorAll('[data-move]')].map(r => r.dataset.move);
  saveSettings();
}
// Drag by the grip. The rows it passes step over it; the dragged row itself never leaves the page, so the finger is not lost.
$('tplList').addEventListener('pointerdown', e => {
  const grip = e.target.closest('.grip');
  if (!grip || e.button) return;
  const list = $('tplList'), row = grip.closest('[data-move]');
  let y = e.clientY, frame = 0;
  const middle = r => { const b = r.getBoundingClientRect(); return b.top + b.height / 2; };
  const step = () => {
    const box = list.getBoundingClientRect();
    if (y < box.top + 36) list.scrollTop -= 6; else if (y > box.bottom - 36) list.scrollTop += 6;
    while (row.previousElementSibling && y < middle(row.previousElementSibling)) row.after(row.previousElementSibling);
    while (row.nextElementSibling && y > middle(row.nextElementSibling)) row.before(row.nextElementSibling);
    frame = requestAnimationFrame(step);
  };
  const move = ev => { if (ev.pointerId === e.pointerId) y = ev.clientY; };
  const end = ev => {
    if (ev.pointerId !== e.pointerId) return;
    cancelAnimationFrame(frame);
    for (const [k, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) grip.removeEventListener(k, f);
    row.classList.remove('held');
    keepOrder();
  };
  grip.setPointerCapture(e.pointerId);
  for (const [k, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) grip.addEventListener(k, f);
  row.classList.add('held');
  frame = requestAnimationFrame(step);
});
$('tplList').addEventListener('keydown', e => {
  const grip = e.target.closest('.grip'), row = grip?.closest('[data-move]');
  if (!row || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  e.preventDefault();
  if (e.key === 'ArrowUp') row.previousElementSibling?.before(row); else row.nextElementSibling?.after(row);
  grip.focus();
  keepOrder();
});
$('tplBtn').onclick = () => {
  removing = null; arranging = false;
  $('settings').close(); renderTemplates(); openSheet($('templates'));
  refreshShares().then(changed => { if (changed && $('templates').open && !arranging) renderTemplates(); }).catch(() => {});   // offline: as last heard
};
function wear(id) {
  T = findTpl(id);
  settings.template = T.id;
  saveSettings();
  tick();
  render();
}
$('tplList').onclick = async e => {
  const ed = e.target.closest('[data-edit]')?.dataset.edit;
  if (ed) { const vibe = await db.getVibe(ed); $('templates').close(); if (vibe) { openMaker(vibe, makerHooks); go('make'); } return; }
  const del = e.target.closest('[data-delete]')?.dataset.delete;
  if (del) { if (!removing?.busy) { removing = { id: del, everywhere: true }; renderTemplates(); } return; }
  const how = e.target.closest('[data-remove]')?.dataset.remove;
  if (how) return removeVibe(how === 'yes');
  const id = e.target.closest('button[data-tpl]')?.dataset.tpl;   // the page itself has a data-tpl too
  if (!id) return;
  wear(id);
  renderTemplates();
};
$('tplMake').onclick = () => { $('templates').close(); openMaker(null, makerHooks); go('make'); };
$('tplImport').onclick = () => $('vibeFile').click();
$('vibeFile').onchange = async () => {
  const f = $('vibeFile').files?.[0];
  $('vibeFile').value = '';
  if (!f) return;
  try {
    const vibe = await unpackVibe(await f.text(), 'file');
    await db.putVibe(vibe);
    await loadVibes();
    wear(vibe.id);
    renderTemplates();
    $('tplNote').textContent = `“${vibe.name}” is here, and you are wearing it.`;
  } catch (err) { $('tplNote').textContent = err.message || 'that file could not be read'; }
  $('tplNote').hidden = false;
};
// More vibes, shared by the people who made them. `first` is one picked on the community page: it is shown at the top.
async function findMore(first = '') {
  if ($('templates').open) $('templates').close();
  openSheet($('community'));
  const list = $('comList');
  list.innerHTML = '<p class="small">looking…</p>';
  try {
    const vibes = (await communityList()).vibes;
    const picked = vibes.find(x => x.id === first);
    if (picked) vibes.unshift(...vibes.splice(vibes.indexOf(picked), 1));
    const have = new Set((await db.allVibes()).map(x => x.from?.id).filter(Boolean)), own = new Set(ownIds());
    list.innerHTML = (first && !picked ? '<p class="small">the vibe you picked is no longer shared.</p>' : '')
      + (vibes.length ? vibes.map(x => `<div class="tpl com${x === picked ? ' picked' : ''}"><span class="thumb"><img src="${esc(pictureUrl(x.version, 'thumb'))}" alt="" loading="lazy"></span><b>${esc(x.name)}</b>
      <span class="small">${esc(x.blurb || '')}${x.by ? `${x.blurb ? ' · ' : ''}by ${esc(x.by)}` : ''}</span>
      <button type="button" class="pill" data-get="${esc(x.id)}" ${have.has(x.id) || own.has(x.id) ? 'disabled' : ''}>${own.has(x.id) ? 'yours' : have.has(x.id) ? 'you have it' : 'add'}</button></div>`).join('')
      : '<p class="small">nothing here yet. make your own vibe and share it, and it shows here.</p>');
    list.onclick = async e => {
      const b = e.target.closest('[data-get]');
      if (!b) return;
      b.disabled = true; b.textContent = 'bringing it…';
      try {
        const vibe = await unpackVibe(await fetchVibe(b.dataset.get), 'community');
        vibe.from.id = b.dataset.get;
        await db.putVibe(vibe);
        await loadVibes();
        wear(vibe.id);
        b.textContent = 'wearing it';
      } catch (err) { b.textContent = 'could not bring it'; b.disabled = false; }
    };
  } catch { list.innerHTML = '<p class="small">the list could not be reached. are you online?</p>'; }
}
$('tplFind').onclick = () => findMore();

const makerHooks = {
  back: () => go('now'),
  saved: async vibe => { freeURLs(vibe.id); await loadVibes(); },
  wear: id => { wear(id); go('now'); },
  deleted: async id => {
    freeURLs(id);
    if (T.id === id) wear(DEFAULT_VIBE);
    await loadVibes();
    closeMaker();
    go('now');
  },
};

// ---------- shared into Nowness ----------
// What is shared from another app (photos, videos, audio such as an Omi recording, text such as an Omi transcript) waits in
// a small inbox that sw.js fills. Each share becomes a new card; the rules for what goes where are in js/media.js (shareParts).
// A clip from MyOmi leaves the inbox only once its card is kept: that is how MyOmi knows the card was made.
const INBOX_DB = 'nowness-share';   // also named in sw.js
function takeInbox() {
  return new Promise(resolve => {
    const open = indexedDB.open(INBOX_DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('inbox', { autoIncrement: true });
    open.onerror = () => resolve([]);
    open.onsuccess = () => {
      const t = open.result.transaction('inbox', 'readwrite'), s = t.objectStore('inbox');
      const shares = [];
      s.openCursor().onsuccess = e => {
        const c = e.target.result;
        if (!c) return;
        shares.push({ key: c.primaryKey, share: c.value });
        if (!isClip(c.value)) c.delete();
        c.continue();
      };
      t.oncomplete = () => { open.result.close(); resolve(shares); };
      t.onerror = () => { open.result.close(); resolve([]); };
    };
  });
}
function leaveInbox(key) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(INBOX_DB, 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const t = open.result.transaction('inbox', 'readwrite');
      t.objectStore('inbox').delete(key);
      t.oncomplete = () => { open.result.close(); resolve(); };
      t.onerror = () => { open.result.close(); reject(t.error); };
    };
  });
}
// Makes the card of a MyOmi clip. Returns why not, if it cannot.
async function fromClip(key, share) {
  const f = share.files[0];
  if (!(await db.getCard(share.clip.id))) {
    const duration = await audioLength(f);
    if (!duration) return `${f.name ? `"${f.name}"` : 'a clip'} cannot be played on this phone`;
    if (!isEmpty(card)) { flushSave(); await keep(); }   // the open card is kept as it is, not saved
    setCard({ ...db.newCard(), id: share.clip.id });
    const rec = db.uid();
    await db.putAudio(rec, f);
    const { recording, phrases } = clipParts(share, { rec, seq: nextSeq(), duration });
    card.recordings.push(recording);
    card.transcript.live.push(...phrases);
    await keep(card);
  }
  await leaveInbox(key);
}
async function fromShare() {
  const shares = await takeInbox();
  if (!shares.length) return;
  if (listening) await finish();
  const left = [];
  for (const { key, share } of shares) {
    if (isClip(share)) { const why = await fromClip(key, share); if (why) left.push(why); continue; }
    const { at, pictures, audio, textFiles, words } = shareParts(share);
    if (!isEmpty(card)) { flushSave(); await keep(); setCard(db.newCard()); }   // the open card is kept as it is, not saved
    const c = card;
    if (pictures.length) {
      const { ready, refused } = await prepare(await byTimeTaken(pictures));
      for (const m of ready) c.photos.push({ ...(await storePhoto(m)), seq: nextSeq() });
      left.push(...refused);
    }
    for (const f of audio) {
      const name = f.name ? `"${f.name}"` : 'a recording';
      const duration = await audioLength(f);
      if (!duration) { left.push(`${name} cannot be played on this phone`); continue; }
      const id = db.uid();
      await db.putAudio(id, f);
      c.recordings.push({ id, seq: nextSeq(), mime: f.type, startedAt: null, sharedAt: at, duration, lang: null, from: 'shared', name: f.name || '' });
    }
    for (const f of textFiles) {
      let text = '';
      try { text = await f.text(); } catch { left.push(`${f.name ? `"${f.name}"` : 'a text file'} could not be read`); continue; }
      if (text.trim()) (c.writings ||= []).push({ id: db.uid(), seq: nextSeq(), at, text, from: 'shared' });
    }
    for (const text of words) (c.writings ||= []).push({ id: db.uid(), seq: nextSeq(), at, text, from: 'shared' });
    await keep(c);
  }
  render();
  if (card.recordings.length) loadRec(card.recordings.length - 1);
  showNote(left.length ? `left out: ${left.join('; ')}.` : '', 12000);
}

// ---------- views ----------
// Three tabs, always the same: earlier · now · settings (a sheet). History never piles up: each entry knows its depth above
// "now" (history.state.d), so the now tab goes straight back to it, and back from earlier always lands on now.
//   #now      the card you are making
//   #earlier  the list of past cards                      (depth 1)
//   #card     a past card opened from the list           (depth 2; the earlier tab stays lit)
//   #make     making a vibe
//   #vibe-<id>  from the community page: "find more" opens over the now tab, with that vibe first
// Settings and the sheets opened from it add steps of their own on top of these, so back closes them (js/sheets.js).
const depth = () => history.state?.d || 0;
function go(view) {
  const h = location.hash.slice(1) || 'now';
  if (view === 'now') {
    if (depth() > 0) return history.go(-depth());
    history.replaceState({ d: 0 }, '', '#now');
    return route();
  }
  if (view === h) return route();
  if (view === 'earlier' && h === 'card' && depth() === 2) return history.back();   // the list it was opened from
  if (view === 'earlier' && h !== 'now') { history.replaceState({ d: depth() || 1 }, '', '#earlier'); return route(); }
  // From a sheet (making a vibe, from the vibes sheet), the page takes the sheet's place, so back from it does not land on a closed sheet.
  if (history.state?.sheets) history.replaceState({ d: depth() }, '', '#' + view);
  else history.pushState({ d: depth() + 1 }, '', '#' + view);
  route();
}
function tab(t) {
  if (listening || stopping) return;
  if (t === 'settings') return openSettings();
  go(t);
}
for (const b of document.querySelectorAll('[data-tab]')) b.addEventListener('click', () => tab(b.dataset.tab));

async function route() {
  let h = location.hash.slice(1) || 'now';
  // Opened by a share from another app (see sw.js): shown as the now tab, then the shared items are taken in.
  const shared = h === 'shared' || h === 'share-failed' ? h : null;
  if (shared) { history.replaceState({ d: 0 }, '', '#now'); h = 'now'; }
  const picked = h.startsWith('vibe-') ? h.slice(5) : '';
  if (picked) { history.replaceState({ d: 0 }, '', '#now'); h = 'now'; }
  if (h === 'card' && !browsing) { history.replaceState(history.state, '', '#now'); h = 'now'; }   // opened afresh: nothing to look at
  if (h === 'earlier' && listening) await finish();
  if (h === 'make' && listening) await finish();
  if (h !== 'now' && h !== 'card' && h !== 'listen') stopAudio(true);
  if (h === 'now' && browsing) setCard((await db.getCard(home.id)) || db.newCard());   // back to the card you are making
  if (h !== 'make' && $('maker').childElementCount) { await closeMaker(); $('maker').innerHTML = ''; }
  if (h === 'make' && !$('maker').childElementCount) openMaker(null, makerHooks);
  $('card').hidden = h === 'earlier' || h === 'make';
  if (!$('card').hidden) fitTyped();
  $('earlier').hidden = h !== 'earlier';
  $('maker').hidden = h !== 'make';
  body.classList.toggle('making', h === 'make');
  body.classList.toggle('past', h === 'earlier');
  const lit = h === 'card' ? 'earlier' : h === 'listen' ? 'now' : h;
  for (const b of document.querySelectorAll('[data-tab]')) {
    if (b.dataset.tab === lit) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  if (h !== 'earlier' && scrollTopNext) { scrollTopNext = false; $('flow').scrollTop = 0; alignBefore(); }
  if (h === 'earlier' || h === 'make') window.scrollTo(0, 0);
  if (h === 'earlier') showEarlier();
  if (shared === 'shared') await fromShare();
  if (shared === 'share-failed') showNote('what was shared could not be taken in. try again, or use "from library".', 9000);
  if (picked) findMore(picked);
  if (h === 'listen') {
    // From a home-screen or lock-screen shortcut: start right away if the browser lets us.
    history.replaceState({ d: 0 }, '', '#now');
    begin();
  }
}
addEventListener('popstate', () => { if (!sheetsStepped()) route(); });

// Start: the vibe, then the cover. A card left open a little while ago is offered there, not reopened.
// One of our vibes shows at once. One made on this phone shows when it has been read from storage; until then only its background does.
// (If storage has not answered by the first 30 s tick, the default vibe shows instead.)
renderLang();
if (T.id === settings.template) { tick(); render(); }
loadVibes();
route();
leaveStaleSheet();   // reloaded while settings were open

// Leaving mid-thought: keep what we have.
addEventListener('pagehide', () => { if (listening) finish(); });

// ---------- home screen and sharing ----------
// Ask the phone to keep our data even when space runs low (Android grants it to installed apps; iPhone keeps
// home-screen apps' data, while a Safari tab can be cleared after weeks away).
if (!/Firefox\//.test(navigator.userAgent)) try { navigator.storage?.persist?.(); } catch {}  // Firefox would ask with a popup
const onHomeScreen = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const getUrl = new URL('get/', location.href).href;
$('sumHome').textContent = onHomeScreen ? 'added' : 'not yet';
$('homeLine').textContent = onHomeScreen
  ? 'Share the link and others get the same steps for their phone.'
  : 'On the home screen, Nowness opens like an app and your phone keeps its cards safer than in a browser tab.';
$('homeBtn').hidden = onHomeScreen;
$('shareBtn').onclick = async () => {
  try {
    if (navigator.share) return await navigator.share({ title: 'Nowness', text: 'Think out loud. Keep the moment as it was.', url: getUrl });
    await navigator.clipboard.writeText(getUrl);
    $('shareBtn').textContent = 'link copied';
  } catch {}
};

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
// Log and bug reports (settings > advanced > for developers).
opened(VERSION);
$('optLog').checked = logOn();
$('optLog').onchange = () => {
  setLogOn($('optLog').checked);
  if (logOn()) opened(VERSION);
  $('logLine').textContent = logOn() ? 'the log is on. it starts with your next talk.' : 'the log is off. what it holds stays until you clear it.';
};
$('bugOpen').onclick = () => {
  const n = logLines();
  $('bugLog').checked = n > 0;
  $('bugLog').disabled = n === 0;
  $('bugLogLabel').textContent = n ? `include the log (${n} lines)` : 'include the log (empty: turn on "keep a log" first)';
  $('bugLine').textContent = '';
  $('bugSend').disabled = false;
  openSheet($('bugSheet'));
};
$('bugSend').onclick = async () => {
  const note = $('bugNote').value.trim();
  const withLog = $('bugLog').checked && logLines() > 0;
  if (!note && !withLog) return void ($('bugLine').textContent = 'write what went wrong first.');
  $('bugSend').disabled = true;
  $('bugLine').textContent = 'sending…';
  try {
    const r = await fetch(API + '/reports', {
      method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ note, log: withLog ? logText().slice(-48000) : '', version: VERSION }),
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.message || `the server answered ${r.status}`);
    $('bugNote').value = '';
    $('bugLine').textContent = 'sent. thank you.';
  } catch (e) {
    $('bugSend').disabled = false;
    $('bugLine').textContent = `not sent: ${e?.message || e}. try again, or copy the log instead.`;
  }
};
$('logCopy').onclick = async () => {
  const text = logText();
  if (!text) return void ($('logLine').textContent = 'the log is empty.');
  try {
    await navigator.clipboard.writeText(text);
    $('logLine').textContent = 'copied. paste it in a message.';
    $('logText').hidden = true;
  } catch {
    // The phone would not copy: show the log so it can be selected by hand.
    $('logText').value = text;
    $('logText').hidden = false;
    $('logLine').textContent = 'this phone would not copy it. select the text below and copy it.';
  }
};
$('logClear').onclick = () => { clearLog(); $('logText').hidden = true; $('logLine').textContent = 'cleared.'; };

function versionLine(text, fresh) {
  $('versionText').textContent = text;
  $('versionLine').classList.toggle('fresh', !!fresh);
  for (const b of document.querySelectorAll('[data-tab=settings]')) b.classList.toggle('fresh', !!fresh);
}
async function checkVersion() {
  const v = await latestVersion();
  if (v && newer(v, VERSION)) versionLine(`version ${VERSION}`, true);  // a newer one is out: the line just brightens
  return v;
}
async function hardRefresh() {
  if (listening) return;
  try {
    const regs = await navigator.serviceWorker?.getRegistrations() || [];
    await Promise.all(regs.map(r => r.update().catch(() => {})));
    for (const k of await caches.keys()) await caches.delete(k);
  } catch {}
  location.reload();
}
$('refreshBtn').onclick = hardRefresh;
versionLine(`version ${VERSION}`);
checkVersion();
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkVersion(); });

