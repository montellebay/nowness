import { Pendant } from './pendant.js';
import * as store from './store.js';
import { plan, syncNow } from './sync.js';
import { RING } from '../omi-lab/protocol.js';
import { byTime, combine, remove, split } from './edit.js';
import { handOver, phrasesOf, waiting } from './nowness.js';
import { inScript, loadTraditional, shownText } from './script.js';
import { macAddress, macStatus, setMacAddress } from './mac.js';
import { MAC, MODELS, LANGUAGES, audioFile, decode, findSilences, peakCount, peaksOf, transcribe, stopTranscribing } from './transcribe.js';

const VERSION = '2026.12.21.10'; // the same as version.json
const $ = (id) => document.getElementById(id);
const fmtDur = (s) => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h} h ${m} min` : m ? `${m} min ${s % 60} s` : `${s} s`; };
const fmtClock = (s) => { s = Math.floor(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const fmtBytes = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);
const fmtTime = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fmtDay = (d) => d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const whenOf = (rec) => new Date(rec.startTs ? rec.startTs * 1000 : rec.syncedAt);
const titleOf = (rec) => rec.title || timeOf(rec);
const timeOf = (rec) => (rec.startTs ? fmtTime(whenOf(rec)) : `Synced ${fmtTime(whenOf(rec))} (time of recording unknown)`);

let messageTimer;
function say(text) {
  $('message').textContent = text; $('message').hidden = !text;
  clearTimeout(messageTimer);
  if (text) messageTimer = setTimeout(() => { $('message').hidden = true; }, 8000);
}

const S = {
  recs: [], info: null, plan: null, recording: null,
  busy: '', stopSync: false, kept: false, confirm: null, poll: null, pendantNote: '',
  job: null,   // the one transcription running: { id, model, language, status, progress }
  open: null,  // the clip page: { id, url, peaks, zoom (first second shown, or null for all), part ({ from, to } being chosen, or null), until (stop playing here) }
  waiting: new Set(), // clips handed to Nowness that it has not taken in yet
  queue: [],   // clips asked for by hand, done before any others: { id, model, language }
  picked: null, // ids chosen on the list to combine, or null
};
const pendant = new Pendant({ onDisconnect: onGone, onBattery: paintPendant });

// ---------- screen stays on while something is running ----------
let wake = null;
async function holdScreen() { try { wake ||= await navigator.wakeLock?.request('screen'); wake?.addEventListener('release', () => { wake = null; }, { once: true }); } catch {} }
function freeScreen() { if (!S.busy && !S.job) { wake?.release().catch(() => {}); wake = null; } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (S.busy || S.job)) holdScreen(); });

// ---------- screens: #, #settings, #rec/<id> ----------
function route() {
  const h = location.hash.slice(1);
  const id = h.startsWith('rec/') ? h.slice(4) : null;
  const view = id ? 'rec' : h === 'settings' ? 'settings' : 'list';
  if (view !== 'list') S.picked = null;
  for (const v of ['list', 'rec', 'settings']) $(`view-${v}`).hidden = v !== view;
  for (const a of document.querySelectorAll('nav a')) a.toggleAttribute('aria-current', a.dataset.tab === (view === 'settings' ? 'settings' : 'list'));
  if (S.open && S.open.id !== id) closeRecording();
  if (id && S.open?.id !== id) openRecording(id);
  if (view === 'settings') paintDevice();
  if (view === 'list') renderList(); else $('pickbar').hidden = true;
  scrollTo(0, 0);
}
addEventListener('hashchange', route);
$('back').addEventListener('click', () => { location.hash = ''; });

// ---------- pendant ----------
if (!navigator.bluetooth) { $('support').hidden = false; $('sync').disabled = true; $('connect').disabled = true; }

// One pendant task at a time.
const FAILED = { sync: 'Sync stopped', connect: 'Could not connect', check: 'Could not check the pendant', switch: 'Could not switch the pendant', free: 'Could not remove audio', clear: 'Could not delete' };
async function busy(name, fn) {
  if (S.busy) return;
  S.busy = name; paintPendant();
  try { await fn(); } catch (e) {
    say(e.name === 'NotFoundError' ? 'No pendant chosen. If it was not in the list, close the Omi app first: the pendant talks to one app at a time.' : `${FAILED[name]}: ${e.message}`);
  } finally { S.busy = ''; paintPendant(); freeScreen(); }
}

// Chrome asks which pendant once per visit; after that the same one reconnects without asking.
async function link() {
  if (pendant.connected) return;
  S.pendantNote = 'Connecting…'; paintPendant();
  try {
    if (!pendant.device) await pendant.choose();
    await pendant.connect();
    try { await pendant.setClock(); } catch (e) { say(`Could not set the pendant's clock: ${e.message}`); }
    S.recording = await pendant.isRecording();
    await readInfo();
  } catch (e) { if (pendant.connected) pendant.disconnect(); throw e; } finally { S.pendantNote = ''; }
}
function unlink() { if (pendant.connected) pendant.disconnect(); }
function onGone() {
  clearInterval(S.poll); S.poll = null; S.kept = false; S.info = S.plan = null;
  closeConfirm(); paintPendant();
}

async function readInfo(info) {
  S.info = info || await pendant.info();
  S.plan = plan(S.info, (await store.getSynced(S.info.ringKey))?.upTo ?? null);
  paintPendant();
}

// Seconds of audio per record, measured on what this device has synced. Records vary a little, hence "about".
function perRecord() {
  const n = S.recs.reduce((a, r) => a + r.records, 0);
  return n ? S.recs.reduce((a, r) => a + r.seconds, 0) / n : null;
}
function amount(records) {
  const s = perRecord();
  return s ? `about ${fmtDur(records * s)}` : fmtBytes(records * RING.recordSize);
}
const capital = (t) => t[0].toUpperCase() + t.slice(1);

function paintPendant() {
  const on = pendant.connected, { info, plan: p } = S;
  // Home line
  $('p-title').textContent = S.busy === 'sync' ? 'Syncing…' : on ? 'Pendant connected' : 'Pendant';
  const at = Math.max(0, ...S.recs.map((r) => r.syncedAt));
  const last = at ? `Last synced ${fmtDay(new Date(at))}, ${fmtTime(new Date(at))}` : 'Not synced on this device yet';
  $('p-note').textContent = S.pendantNote || (on && p
    ? [S.recording === null ? '' : S.recording ? 'Recording' : 'Stopped', p.count ? `${amount(p.count)} waiting` : 'nothing waiting', `battery ${pendant.battery}%`].filter(Boolean).join(' · ')
    : last);
  $('sync').hidden = S.busy === 'sync'; $('sync-stop').hidden = S.busy !== 'sync';
  $('sync').disabled = !navigator.bluetooth || !!S.busy;
  // Settings section
  $('connect').hidden = on && S.kept; $('pendant').hidden = !(on && S.kept);
  $('connect').disabled = !navigator.bluetooth || !!S.busy;
  if (!on || !S.kept) return;
  $('light').className = S.recording ? 'on' : '';
  $('rec-state').textContent = S.recording ? 'Recording' : 'Stopped';
  $('rec-toggle').textContent = S.recording ? 'Stop recording' : 'Start recording';
  $('about').textContent = `Battery ${pendant.battery}% · firmware ${pendant.firmware}`;
  if (info && p) {
    $('storage').textContent = `${fmtBytes((info.writeSeq - info.readSeq) * 444)} used of ${fmtBytes(info.capacityPackets * 444)}. `
      + (p.count ? `${capital(amount(p.count))} is waiting to sync. ` : '')
      + (p.saved ? `${capital(amount(p.saved))} is already synced and can be removed. ` : '')
      + (p.lost ? `${capital(amount(p.lost))} left the pendant before this device saved it. ` : '')
      + (info.droppedPackets ? `${capital(amount(info.droppedPackets))} was overwritten because the pendant was full.` : 'Nothing was lost to a full pendant.');
  }
  for (const id of ['rec-toggle', 'free', 'clear', 'confirm-yes', 'disconnect']) $(id).disabled = !!S.busy;
  $('free').disabled ||= !p?.saved;
}

// Sync: connect, copy what is waiting, and let go of the pendant again (unless Settings is holding it).
$('sync').addEventListener('click', () => busy('sync', async () => {
  S.stopSync = false; closeConfirm();
  const mine = !pendant.connected;
  holdScreen();
  navigator.storage?.persist?.().catch(() => {});
  try {
    await link();
    $('sync-bar').hidden = false; $('sync-bar').value = 0;
    // A lock, so two open windows never sync at once.
    await navigator.locks.request('myomi-sync', { ifAvailable: true }, async (lock) => {
      if (!lock) throw new Error('another window is already syncing');
      const before = new Map(S.recs.map((x) => [x.id, x.seconds]));
      const r = await syncNow({ pendant, store, firmware: pendant.firmware, shouldStop: () => S.stopSync, onProgress: (n, all) => { $('sync-bar').value = n / all; } });
      const added = r.recordings.reduce((a, x) => a + x.seconds - (before.get(x.id) || 0), 0);
      const fresh = r.recordings.filter((x) => !before.has(x.id)).length;
      say(!r.recordings.length ? 'Nothing new on the pendant.'
        : `${r.stopped ? 'Stopped. Saved' : 'Synced'} ${fmtDur(added)} of audio: ${[fresh ? `${fresh} new clip${fresh === 1 ? '' : 's'}` : '', fresh < r.recordings.length ? 'the rest continues the last one' : ''].filter(Boolean).join(', ')}.`);
    });
  } finally {
    $('sync-bar').hidden = true;
    await refresh();
    if (pendant.connected && mine) unlink(); else if (pendant.connected) await readInfo().catch(() => {});
    pumpJobs();
  }
}));
$('sync-stop').addEventListener('click', () => { S.stopSync = true; say('Stopping after this part is saved…'); });

// Settings: stay connected to look after the pendant itself.
$('connect').addEventListener('click', () => busy('connect', async () => {
  await link();
  S.kept = true;
  S.poll = setInterval(pollRecording, 3000);
}));
$('disconnect').addEventListener('click', unlink);
// The pendant can be switched by double tap, so its real state is read again every few seconds.
async function pollRecording() {
  if (S.busy || document.visibilityState !== 'visible') return;
  try { const on = await pendant.isRecording(); if (on !== S.recording && S.poll) { S.recording = on; paintPendant(); } } catch {}
}
$('rec-toggle').addEventListener('click', () => busy('switch', async () => { S.recording = await pendant.setRecording(!S.recording); }));

// Removing audio from the pendant, always asked first.
function closeConfirm() { $('confirm').hidden = true; S.confirm = null; }
function askFirst(text, name, run) { $('confirm-text').textContent = text; S.confirm = { name, run }; $('confirm').hidden = false; }
$('confirm-no').addEventListener('click', closeConfirm);
$('confirm-yes').addEventListener('click', () => { const c = S.confirm; closeConfirm(); if (c) busy(c.name, c.run); });
$('free').addEventListener('click', () => busy('check', async () => {
  await readInfo();
  const { info, plan: p } = S;
  if (!p.saved) return;
  const upTo = info.readSeq + p.saved;
  askFirst(`Remove ${amount(p.saved)} from the pendant? This device has already synced it. Newer audio stays.`, 'free', async () => {
    await readInfo(await pendant.free(info.ringKey, upTo));
    say('Removed the synced audio from the pendant.');
  });
}));
$('clear').addEventListener('click', () => busy('check', async () => {
  await readInfo();
  const { info, plan: p } = S;
  askFirst(`${p.count ? `${capital(amount(p.count))} was never synced and will be lost. ` : ''}Delete everything on the pendant, including anything it records before you tap Yes?`, 'clear', async () => {
    await readInfo(await pendant.clear(info.ringKey));
    say('The pendant is empty.');
  });
}));

// ---------- transcription: one at a time; new recordings wait their turn ----------
const options = (sel, map) => { for (const [v, t] of Object.entries(map)) sel.append(el('option', { value: v, textContent: t })); };
options($('language'), LANGUAGES); options($('r-language'), LANGUAGES);
options($('model'), { 'onnx-community/whisper-base': 'Whisper base (faster)', 'onnx-community/whisper-small': 'Whisper small (better, slower)' });
options($('r-model'), MODELS);
// The Mac is offered once its address is set.
function offerMac() {
  const off = !macAddress(), o = $('r-model').querySelector(`option[value="${MAC}"]`);
  o.hidden = o.disabled = off;
  if (off && $('r-model').value === MAC) $('r-model').value = $('model').value;
}
$('mac-address').value = macAddress();
$('mac-save').addEventListener('click', async () => {
  const show = (t) => { $('mac-state').textContent = t; };
  try {
    $('mac-address').value = setMacAddress($('mac-address').value);
    offerMac(); paintPick();
    if (!macAddress()) { show('Not set up.'); return; }
    show('Checking…');
    await macStatus();
    show('Connected. Pick "Whisper large (my Mac)" on a clip, or Select several.');
  } catch (e) { show(`Not connected: ${e.message}`); }
});
offerMac();
for (const id of ['language', 'model', 'script']) {
  const kept = localStorage.getItem(`myomi.${id}`);
  if ([...$(id).options].some((o) => o.value === kept)) $(id).value = kept;
  $(id).addEventListener('change', () => localStorage.setItem(`myomi.${id}`, $(id).value));
}
$('script').addEventListener('change', async () => { await readyScript(); paintJobs(); });

// Chinese words in Traditional characters, unless Settings says to leave them as they came.
const traditional = () => $('script').value === 'traditional';
async function readyScript() {
  if (!traditional() || !S.recs.some((r) => r.transcripts.some((t) => t.language === 'chinese'))) return;
  try { await loadTraditional(); } catch { say('Could not load the Traditional Chinese dictionary, so words are shown as Whisper wrote them. Reopen MyOmi when online.'); }
}
const wordsIn = (t) => shownText(t, traditional());

// A recording waits for its first transcript unless that was stopped or removed by hand.
const framesOf = async (rec) => (await store.clipEntries(rec)).map((e) => e.data);
const wants = (rec) => (!rec.transcripts.length || rec.stale) && rec.todo !== false;
function pumpJobs() {
  if (S.job) return;
  while (S.queue.length) {
    const { id, model, language } = S.queue.shift(), rec = S.recs.find((r) => r.id === id);
    if (rec) { runTranscribe(rec, model, language); return; }
  }
  const next = [...S.recs].reverse().find((r) => wants(r) && !r.failed); // oldest first
  if (next) runTranscribe(next, $('model').value, $('language').value);
}

async function runTranscribe(rec, model, language) {
  if (S.job) return;
  const job = S.job = { id: rec.id, model, language, status: 'Reading the audio…', progress: null };
  holdScreen(); paintJobs();
  const show = (t, progress = null) => { if (S.job !== job) return; job.status = t; job.progress = progress; paintJobs(); };
  const files = new Map();
  let note = '', part = '';
  try {
    const out = await transcribe(await framesOf(rec), { model, language, seconds: rec.seconds, silences: silencesOf(rec), onEvent: (e) => {
      if (e.type === 'decoded') {
        if (S.job !== job) throw new Error('stopped'); // stopped before the model started
        keepPeaks(rec, e.peaks);
        show('Looking for speech…');
      }
      if (e.type === 'silences' && S.job === job) keepSilences(rec, e.silences);
      if (e.type === 'part') { part = e.of > 1 ? ` (part ${e.n} of ${e.of})` : ''; show(model === MAC ? 'Reaching your Mac…' : `Loading ${MODELS[model]}…`); }
      if (e.type === 'sending') show(`Sending to your Mac${part}…`);
      if (e.type === 'loaded') show(`Transcribing as ${LANGUAGES[language]}${part}…`);
      if (e.type === 'progress' && e.total) {
        files.set(e.file, [e.loaded, e.total]);
        const [a, b] = [...files.values()].reduce(([x, y], [l, t]) => [x + l, y + t], [0, 0]);
        show(`Loading ${MODELS[model]}: ${fmtBytes(a)} of ${fmtBytes(b)}`, a / b);
      }
    } });
    if (S.job !== job) return;
    await store.saveTranscript({ id: crypto.randomUUID(), recId: rec.id, model, language, madeAt: Date.now(), frames: rec.frames, ...out });
  } catch (e) {
    note = `Transcription failed: ${e.message}`;
    if (e.unreachable && S.job === job) { // the others would fail the same way
      const left = S.queue.filter((q) => q.model === MAC).length;
      S.queue = S.queue.filter((q) => q.model !== MAC);
      if (left) note += ` The other ${left} chosen clip${left === 1 ? ' was' : 's were'} not sent.`;
    }
  }
  if (S.job !== job) return; // stopped by the person
  S.job = null; freeScreen();
  await refresh();
  if (note) { say(note); const r = S.recs.find((x) => x.id === rec.id); if (r) r.failed = true; paintJobs(); } // not retried until the app opens again
  pumpJobs();
}
async function stopJob() {
  const job = S.job; if (!job) return;
  S.job = null; stopTranscribing(); freeScreen();
  await store.patchRecording(job.id, { todo: false }).catch(() => {});
  await refresh();
  pumpJobs();
}
$('r-job-stop').addEventListener('click', stopJob);
$('r-transcribe').addEventListener('click', () => { const rec = current(); if (rec) { $('r-transcription').open = false; runTranscribe(rec, $('r-model').value, $('r-language').value); } });

function stateOf(rec) {
  if (S.job?.id === rec.id) return 'Transcribing…';
  if (S.queue.some((q) => q.id === rec.id)) return 'Waiting for your Mac';
  if (rec.failed) return 'Transcription failed';
  if (wants(rec)) return rec.transcripts.length ? 'More audio added, waiting to transcribe' : 'Waiting to transcribe';
  return '';
}
// Where a clip handed to Nowness is: { sent: { id, frames } } is kept on the clip.
function sentOf(rec) {
  if (!rec.sent) return '';
  if (S.waiting.has(rec.sent.id)) return 'Waiting for Nowness to open';
  return rec.sent.frames === rec.frames ? 'Card made in Nowness' : 'Card made in Nowness, before more audio was added';
}
function paintJobs() { renderList(); paintRecording(); }

// ---------- recordings list ----------
// `moved` = the clip to show in place of the open one, which an edit replaced.
async function refresh(moved) {
  const failed = new Set(S.recs.filter((r) => r.failed).map((r) => r.id));
  S.recs = (await store.listRecordings()).sort((a, b) => byTime(b, a));
  for (const r of S.recs) if (failed.has(r.id)) r.failed = true;
  await readyScript();
  await readWaiting();
  if (moved) { history.replaceState(null, '', `#rec/${moved}`); route(); } else if (S.open && !current()) location.hash = '';
  paintJobs(); paintPendant(); paintDevice();
}

// Days fold; the folded ones are remembered on this device.
const DAYS = 'myomi.foldedDays';
const folded = new Set(JSON.parse(localStorage.getItem(DAYS) || '[]'));
function foldDay(day) {
  if (!folded.delete(day)) folded.add(day);
  localStorage.setItem(DAYS, JSON.stringify([...folded].filter((d) => S.recs.some((r) => dayOf(r) === d))));
  renderList();
}
const dayOf = (rec) => whenOf(rec).toLocaleDateString('en-CA'); // 2026-12-21, by this device's clock

const cards = new Map(); // clip id -> { el, head, sig, panel }: kept, so a repaint never disturbs a title being typed
function clipCard(rec) {
  let c = cards.get(rec.id);
  if (!c) {
    const more = el('button', { className: 'more', textContent: '⋯', ariaLabel: 'Title, send, delete', ariaExpanded: 'false' });
    c = { el: el('div', { className: 'clip' }), head: el('a'), sig: '', more, panel: null };
    more.onclick = () => {
      if (c.panel) { c.panel.remove(); c.panel = null; } else { c.panel = clipPanel(rec.id); c.el.append(c.panel); }
      more.ariaExpanded = String(!!c.panel);
      renderList();
    };
    c.el.append(c.head, more);
    cards.set(rec.id, c);
  }
  const picked = !!S.picked?.includes(rec.id), sent = sentOf(rec), state = stateOf(rec), words = rec.transcripts[0] && wordsIn(rec.transcripts[0]);
  const sig = JSON.stringify([titleOf(rec), rec.seconds, sent, state, words, !!S.picked, picked]);
  if (sig !== c.sig) {
    c.sig = sig;
    const head = el('a', { href: `#rec/${rec.id}` },
      el('b', { textContent: titleOf(rec) }),
      el('div', { className: 'muted', textContent: [rec.title && timeOf(rec), fmtDur(rec.seconds), state].filter(Boolean).join(' · ') }),
      ...(sent ? [el('div', { className: 'sent', textContent: sent })] : []),
      ...(words ? [el('div', { className: 'words', textContent: words })] : []));
    if (S.picked) { head.onclick = (e) => { e.preventDefault(); togglePick(rec.id); }; head.role = 'checkbox'; head.ariaChecked = String(picked); }
    c.head.replaceWith(head); c.head = head;
    c.el.classList.toggle('picked', picked);
    c.more.hidden = !!S.picked; if (c.panel) c.panel.hidden = !!S.picked;
  }
  if (c.panel) paintPanel(c.panel, rec);
  return c.el;
}
function clipPanel(id) {
  const rec = () => S.recs.find((r) => r.id === id);
  const title = el('input', { type: 'text', maxLength: 120, value: rec().title || '', placeholder: 'Optional', enterKeyHint: 'done' });
  title.onchange = () => setTitle(id, title.value);
  title.onkeydown = (e) => { if (e.key === 'Enter') title.blur(); };
  const send = el('button', { className: 'send', onclick: () => sendClip(rec(), true) });
  return el('div', { className: 'panel' }, el('label', { textContent: 'Title ' }, title),
    el('div', { className: 'row' }, send, el('a', { className: 'button', href: '../#shared', target: '_blank', textContent: 'Open Nowness' }), twoTap('Delete audio', () => deleteClip(id))));
}
function paintPanel(panel, rec) {
  const wait = !!rec.sent && S.waiting.has(rec.sent.id), send = panel.querySelector('.send');
  send.hidden = wait; panel.querySelector('a.button').hidden = !wait;
  send.textContent = rec.sent ? 'Send again as another card' : 'Send to Nowness'; send.disabled = sending;
}
async function setTitle(id, value) {
  try { await store.patchRecording(id, { title: value.trim() }); } catch (e) { say(`Could not save the title: ${e.message}`); }
  await refresh();
}
async function deleteClip(id) {
  dropJob([id]);
  await store.deleteRecording(id);
  if (S.open?.id === id) location.hash = '';
  await refresh();
  pumpJobs();
}

function renderList() {
  $('empty').hidden = S.recs.length > 0;
  if (S.picked) S.picked = S.picked.filter((id) => S.recs.some((r) => r.id === id));
  paintPick();
  for (const id of cards.keys()) if (!S.recs.some((r) => r.id === id)) cards.delete(id);
  const days = new Map();
  for (const rec of S.recs) { const d = dayOf(rec); days.set(d, [...(days.get(d) || []), rec]); }
  const out = [];
  for (const [d, recs] of days) {
    const open = !folded.has(d), id = `day-${d}`;
    const line = $(id) || el('button', { id, className: 'day', onclick: () => foldDay(d) });
    line.ariaExpanded = String(open);
    line.textContent = `${fmtDay(whenOf(recs[0]))} · ${recs.length} clip${recs.length === 1 ? '' : 's'}`;
    out.push(line, ...(open ? recs.map(clipCard) : []));
  }
  const now = [...$('recordings').children];
  if (now.length !== out.length || now.some((x, i) => x !== out[i])) $('recordings').replaceChildren(...out);
}

// Select: choose clips to combine. They are always joined oldest first.
function togglePick(id) {
  S.picked = S.picked.includes(id) ? S.picked.filter((x) => x !== id) : [...S.picked, id];
  renderList();
  $('recordings').querySelector(`a[href="#rec/${id}"]`)?.focus();
}
function paintPick() {
  const on = !!S.picked;
  $('pickbar').hidden = !on || $('view-list').hidden; document.querySelector('nav').hidden = !$('pickbar').hidden;
  $('select').hidden = on || S.recs.length < 2;
  if (!on) return;
  const n = S.picked.length;
  $('pick-note').textContent = !n ? 'Choose clips' : [`${n} clip${n === 1 ? '' : 's'}.`, n > 1 && 'Combine joins them oldest first.', macAddress() && `Your Mac will take them as ${LANGUAGES[$('language').value]}.`].filter(Boolean).join(' ');
  $('combine').disabled = n < 2;
  $('pick-mac').hidden = !macAddress(); $('pick-mac').disabled = !n;
}
$('select').addEventListener('click', () => { S.picked = []; renderList(); });
$('pick-cancel').addEventListener('click', () => { S.picked = null; renderList(); });
$('pick-mac').addEventListener('click', () => {
  const ids = S.recs.filter((r) => S.picked.includes(r.id)).sort(byTime).map((r) => r.id);
  S.queue = [...S.queue.filter((q) => !ids.includes(q.id)), ...ids.map((id) => ({ id, model: MAC, language: $('language').value }))];
  for (const r of S.recs) if (ids.includes(r.id)) r.failed = false;
  S.picked = null;
  paintJobs(); pumpJobs();
});
$('combine').addEventListener('click', () => editing(async () => {
  const recs = S.recs.filter((r) => S.picked?.includes(r.id)).sort(byTime);
  if (recs.length < 2) return;
  const parts = [];
  for (const rec of recs) parts.push({ rec, entries: await store.clipEntries(rec) });
  await swap('combine', recs, [combine(parts)]);
  say(`Joined ${recs.length} clips into one. To take it back, use Undo under Audio editing.`);
}));

// ---------- editing: the synced audio itself never changes, clips only point at other stretches of it ----------
let editBusy = false;
async function editing(fn) {
  if (editBusy) return;
  editBusy = true; paintEditing();
  try {
    // The same lock as Sync: a sync may be adding audio to the clip being edited.
    await navigator.locks.request('myomi-sync', { ifAvailable: true }, async (lock) => {
      if (!lock) throw new Error('wait for the sync to finish');
      await fn();
    });
  } catch (e) { say(`Nothing was changed: ${e.message}`); } finally { editBusy = false; paintEditing(); pumpJobs(); }
}
function dropJob(ids) { if (S.job && ids.includes(S.job.id)) { S.job = null; stopTranscribing(); freeScreen(); } }
async function swap(kind, recs, news) {
  const ids = recs.map((r) => r.id);
  dropJob(ids); // whatever it was making belongs to the old clip
  await moveTo((await store.replaceClips(kind, recs, news))[0]);
}
// Shows the clip that now stands in the old one's place.
async function moveTo(id) {
  const from = S.open;
  S.picked = null;
  await refresh(from ? id : null);
  if (from) $('r-editing').open = true; else location.hash = `rec/${id}`;
}
const UNDO = { split: 'Undo split', remove: 'Undo removal', combine: 'Undo combine' };
function paintEditing() {
  const rec = current(); if (!rec) return;
  const part = S.open.part, off = editBusy || !S.open.url;
  $('edit-main').hidden = !!part; $('edit-part').hidden = !part;
  $('e-undo').hidden = !rec.undo; $('e-undo').textContent = UNDO[rec.undo] || '';
  for (const id of ['e-split', 'e-select', 'e-undo', 'e-cancel']) $(id).disabled = off;
  const silences = silencesOf(rec), quiet = total(silences || []);
  $('e-silences').hidden = !quiet; $('e-silences').textContent = `Remove long silences (${fmtDur(quiet)})`;
  $('e-silences').disabled = off || quiet >= rec.seconds; // nothing but silence: Delete audio is the button for that
  $('e-looking').hidden = !!part || (!!silences && quiet < rec.seconds);
  $('e-looking').textContent = silences ? 'No speech was found in this clip.' : S.open.noSilences || 'Looking for long silences…';
  const long = part ? part.to - part.from : 0;
  $('e-play').disabled = $('e-remove').disabled = off || !long;
  if (part) $('e-range').textContent = long ? `${fmtFine(part.from)} to ${fmtFine(part.to)} (${long.toFixed(1)} s). Drag an edge to adjust.` : 'Drag across the waveform to choose what to remove.';
}
const fmtFine = (s) => `${Math.floor(s / 60)}:${(Math.floor(s * 10) % 600 / 10).toFixed(1).padStart(4, '0')}`;
$('e-split').addEventListener('click', () => editing(async () => {
  const rec = current(), at = audio.currentTime;
  audio.pause();
  await swap('split', [rec], split(await store.clipEntries(rec), rec, at));
  say('Split into two clips. This is the first one.');
}));
$('e-select').addEventListener('click', () => { audio.pause(); S.open.part = { from: 0, to: 0 }; paintEditing(); drawWave(); $('wave').scrollIntoView({ block: 'nearest' }); });
$('e-cancel').addEventListener('click', () => { S.open.part = null; S.open.until = null; paintEditing(); drawWave(); });
$('e-play').addEventListener('click', () => { const { from, to } = S.open.part; seek(from); S.open.until = to; audio.play().catch((e) => say(`Could not play: ${e.message}`)); });
$('e-remove').addEventListener('click', () => editing(async () => {
  const rec = current(), { from, to } = S.open.part;
  audio.pause();
  await swap('remove', [rec], [remove(await store.clipEntries(rec), rec, [[from, to]])]);
  say(`Removed ${(to - from).toFixed(1)} s. Undo brings it back.`);
}));
$('e-silences').addEventListener('click', () => editing(async () => {
  const rec = current(), silences = silencesOf(rec);
  audio.pause();
  await swap('remove', [rec], [remove(await store.clipEntries(rec), rec, silences)]);
  say(`Removed ${fmtDur(total(silences))} of silence. Undo brings it back.`);
}));
$('e-undo').addEventListener('click', () => editing(async () => {
  const rec = current();
  audio.pause();
  dropJob(S.recs.filter((r) => r.edit === rec.edit).map((r) => r.id));
  await moveTo((await store.undoEdit(rec.id))[0]);
  say('Undone.');
}));
$('r-editing').addEventListener('toggle', () => { if (!$('r-editing').open && S.open?.part) $('e-cancel').click(); });

// ---------- one clip ----------
const current = () => S.recs.find((r) => r.id === S.open?.id);
const audio = $('audio');

function closeRecording() {
  audio.pause(); audio.removeAttribute('src');
  if (S.open?.url) URL.revokeObjectURL(S.open.url);
  S.open?.looking?.abort();
  S.open = null;
}
async function openRecording(id) {
  const page = S.open = { id, url: null, peaks: null, zoom: null, part: null, until: null };
  const rec = current();
  if (!rec) { location.hash = ''; return; }
  $('r-language').value = $('language').value; $('r-model').value = $('model').value;
  $('r-transcription').open = false; $('r-editing').open = false; $('r-nowness').open = false; $('n-words').checked = true;
  setZoom(null); paintRecording();
  try {
    const frames = await framesOf(rec);
    if (S.open !== page) return;
    page.file = audioFile(frames);
    page.url = URL.createObjectURL(page.file);
    audio.src = page.url;
    paintEditing(); paintNowness();
    const drawn = rec.peaks?.length === peakCount(rec.seconds) && rec.peaksFor === rec.frames;
    if (drawn) { page.peaks = rec.peaks; drawWave(); }
    if (S.job?.id !== id && !(drawn && silencesOf(rec))) { // a transcription of this clip finds both on its way
      const samples = await decode(frames);
      if (!drawn) await keepPeaks(rec, peaksOf(samples, peakCount(rec.seconds)));
      if (!silencesOf(rec) && S.open === page) {
        page.looking = new AbortController();
        try { await keepSilences(rec, await findSilences(samples, rec.seconds, page.looking.signal)); }
        catch (e) { page.noSilences = `Could not look for long silences: ${e.message}`; }
      }
    }
    if (S.open === page) { drawWave(); paintEditing(); }
  } catch (e) { say(`Could not open the audio: ${e.message}`); }
}
const total = (parts) => parts.reduce((a, [from, to]) => a + to - from, 0);
const silencesOf = (rec) => (rec.silences && rec.silencesFor === rec.frames ? rec.silences : null);
async function keepSilences(rec, silences) {
  rec.silences = silences; rec.silencesFor = rec.frames;
  if (S.open?.id === rec.id) { current().silences = silences; current().silencesFor = rec.frames; paintEditing(); drawWave(); }
  await store.patchRecording(rec.id, { silences, silencesFor: rec.frames }).catch(() => {});
}
async function keepPeaks(rec, peaks) {
  rec.peaks = peaks; rec.peaksFor = rec.frames;
  if (S.open?.id === rec.id) { S.open.peaks = peaks; drawWave(); }
  await store.patchRecording(rec.id, { peaks, peaksFor: rec.frames }).catch(() => {});
}

function paintRecording() {
  const rec = current();
  if (!rec) return;
  if (document.activeElement !== $('r-title')) $('r-title').value = rec.title || '';
  $('r-sub').textContent = `${fmtDay(whenOf(rec))}, ${timeOf(rec)} · ${fmtDur(rec.seconds)} · ${fmtBytes(rec.bytes)}`;
  const mine = S.job?.id === rec.id;
  $('r-job').hidden = !mine;
  if (mine) {
    $('r-job-text').textContent = S.job.status;
    if (S.job.progress === null) $('r-job-bar').removeAttribute('value'); else $('r-job-bar').value = S.job.progress;
  }
  const state = mine ? '' : S.job && wants(rec) ? 'Waiting for another clip to finish.' : rec.failed ? 'The last try failed.' : !rec.transcripts.length ? 'No words yet.' : '';
  $('r-words').replaceChildren(...(state ? [el('p', { className: 'muted', textContent: state })] : []), ...rec.transcripts.map((t) => {
    const copy = el('button', { textContent: 'Copy', onclick: async () => { try { await navigator.clipboard.writeText(wordsIn(t)); copy.textContent = 'Copied'; } catch { say('The browser did not allow copying.'); } } });
    return el('div', {},
      el('div', { className: 'muted by', textContent: `${MODELS[t.model]} · ${LANGUAGES[t.language]} · ${fmtTime(new Date(t.madeAt))}` }),
      el('p', { className: 'text', textContent: wordsIn(t) || '(no words)' }),
      el('div', { className: 'row' }, copy, twoTap('Remove these words', async () => {
        await store.deleteTranscript(t.id);
        await store.patchRecording(rec.id, { todo: false });
        await refresh();
      })));
  }));
  $('r-transcribe').textContent = rec.transcripts.length ? 'Transcribe again' : 'Transcribe';
  $('r-transcribe').disabled = !!S.job;
  $('r-language').disabled = $('r-model').disabled = !!S.job;
  $('zoom').hidden = rec.seconds <= ZOOM;
  paintTime(); paintEditing(); paintNowness();
}

// Waveform: drawn from the saved peaks; the played part is darker. Tap or drag to move, or to choose a part.
const ZOOM = 30; // seconds across when zoomed in
function view() { // [first second shown, seconds across]
  const all = current()?.seconds || 0, z = S.open?.zoom ?? null;
  return z === null ? [0, all] : [Math.max(0, Math.min(all - ZOOM, z)), ZOOM];
}
function drawWave() {
  const c = $('wave'), rec = current();
  if (!rec || !c.clientWidth) return;
  const ratio = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * ratio)) { c.width = Math.round(w * ratio); c.height = Math.round(h * ratio); }
  const g = c.getContext('2d');
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, h);
  const [first, across] = view(), x = (t) => ((t - first) / across) * w;
  const { peaks, part } = S.open;
  g.fillStyle = '#fbeeeb';
  for (const [from, to] of (!part && silencesOf(rec)) || []) g.fillRect(x(from), 0, x(to) - x(from), h);
  if (part && part.to > part.from) { g.fillStyle = '#f3dcd8'; g.fillRect(x(part.from), 0, x(part.to) - x(part.from), h); }
  if (!peaks) {
    g.fillStyle = '#6d756f'; g.font = '14px system-ui'; g.textAlign = 'center';
    g.fillText('Drawing the waveform…', w / 2, h / 2 + 5);
  } else {
    const bars = Math.floor(w / 3), per = peaks.length / rec.seconds;
    for (let i = 0; i < bars; i++) {
      const t = first + (i / bars) * across;
      let max = 0;
      for (let j = Math.floor(t * per), end = Math.max(j + 1, Math.floor((t + across / bars) * per)); j < end && j < peaks.length; j++) max = Math.max(max, peaks[j]);
      const bar = Math.max(2, (max / 255) * (h - 16));
      g.fillStyle = part && t >= part.from && t < part.to ? '#a5342a' : t < audio.currentTime ? '#26302b' : '#b4bbb3';
      g.fillRect(i * 3, (h - bar) / 2, 2, bar);
    }
  }
  if (part && part.to > part.from) { g.fillStyle = '#a5342a'; for (const t of [part.from, part.to]) g.fillRect(Math.min(w - 3, Math.max(0, x(t) - 1)), 0, 3, h); }
  const at = x(audio.currentTime);
  if (at >= 0 && at <= w) { g.fillStyle = '#2e8b57'; g.fillRect(Math.min(w - 2, at), 0, 2, h); }
  c.setAttribute('aria-valuemin', 0); c.setAttribute('aria-valuemax', Math.round(rec.seconds));
  c.setAttribute('aria-valuenow', Math.round(audio.currentTime)); c.setAttribute('aria-valuetext', fmtClock(audio.currentTime));
}
function paintTime() {
  const rec = current(); if (!rec) return;
  $('r-time').textContent = `${fmtClock(audio.currentTime)} / ${fmtClock(rec.seconds)}`;
  $('play').textContent = audio.paused ? 'Play' : 'Pause';
}
function seek(seconds) {
  const rec = current(); if (!rec || !S.open?.url) return;
  S.open.until = null;
  audio.currentTime = Math.max(0, Math.min(rec.seconds, seconds));
  follow(); paintTime(); drawWave();
}
// Zoomed in, the view moves on when the playing position leaves it.
function follow() {
  const [first, across] = view(), t = audio.currentTime;
  if (S.open?.zoom != null && !drag && (t < first || t > first + across)) S.open.zoom = Math.max(0, t - 1);
}
function setZoom(start) {
  S.open.zoom = start;
  if (start !== null) S.open.zoom = view()[0];
  $('zoom').textContent = start === null ? 'Zoom in' : 'Zoom out'; $('zoomed').hidden = start === null;
  drawWave();
}
$('zoom').addEventListener('click', () => setZoom(S.open.zoom === null ? audio.currentTime - ZOOM / 2 : null));
$('earlier').addEventListener('click', () => setZoom(view()[0] - ZOOM / 2));
$('later').addEventListener('click', () => setZoom(view()[0] + ZOOM / 2));

let drag = null; // null, 'seek', or the fixed end (in seconds) of the part being chosen
const secondsAt = (e) => {
  const r = $('wave').getBoundingClientRect(), [first, across] = view();
  return Math.max(0, Math.min(current()?.seconds || 0, first + ((e.clientX - r.left) / r.width) * across));
};
function dragTo(e) {
  const t = secondsAt(e);
  if (drag === 'seek') { seek(t); return; }
  S.open.part = { from: Math.min(drag, t), to: Math.max(drag, t) };
  paintEditing(); drawWave();
}
$('wave').addEventListener('pointerdown', (e) => {
  if (!current() || editBusy) return;
  $('wave').setPointerCapture(e.pointerId);
  const p = S.open.part;
  if (!p) { drag = 'seek'; dragTo(e); return; }
  // Close to an edge: move that edge. Anywhere else: start a new part.
  const t = secondsAt(e), near = (24 / $('wave').clientWidth) * view()[1];
  const toFrom = Math.abs(t - p.from), toTo = Math.abs(t - p.to);
  drag = p.to > p.from && Math.min(toFrom, toTo) <= near ? (toFrom < toTo ? p.to : p.from) : t;
  if (drag === t) dragTo(e);
});
$('wave').addEventListener('pointermove', (e) => { if (drag !== null && current()) dragTo(e); });
for (const n of ['pointerup', 'pointercancel']) $('wave').addEventListener(n, () => { drag = null; });
$('wave').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') seek(audio.currentTime - 5); else if (e.key === 'ArrowRight') seek(audio.currentTime + 5); else return;
  e.preventDefault();
});
$('play').addEventListener('click', () => { if (!S.open?.url) return; if (audio.paused) audio.play().catch((e) => say(`Could not play: ${e.message}`)); else audio.pause(); });
for (const n of ['play', 'pause', 'ended', 'timeupdate']) audio.addEventListener(n, () => {
  if (S.open?.until != null && audio.currentTime >= S.open.until) { S.open.until = null; audio.pause(); }
  follow(); paintTime(); drawWave();
});
addEventListener('resize', drawWave);

// Send to Nowness: the clip becomes a new card there, with or without its words. The clip stays here too.
async function readWaiting() { try { S.waiting = await waiting(); } catch { S.waiting = new Set(); } }
let sending = false;
function paintNowness() {
  const rec = current(); if (!rec) return;
  const words = rec.transcripts[0], sent = sentOf(rec), wait = !!rec.sent && S.waiting.has(rec.sent.id);
  $('n-status').textContent = sent ? `${sent}.` : 'Makes a new card there with this audio. It stays here too.';
  $('n-with').hidden = wait; $('n-words').disabled = !words?.text;
  $('n-words-text').textContent = !words?.text ? 'With the words (none yet)' : rec.stale ? 'With the words (the newest audio is not transcribed yet)' : 'With the words';
  $('n-send').hidden = wait; $('n-open').hidden = !wait;
  $('n-send').textContent = rec.sent ? 'Send again as another card' : 'Send to Nowness';
  $('n-send').disabled = sending || !S.open.file;
}
$('n-send').addEventListener('click', () => sendClip(current(), $('n-words').checked));
$('r-title').addEventListener('change', () => { const rec = current(); if (rec) setTitle(rec.id, $('r-title').value); });
$('r-title').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('r-title').blur(); });
async function sendClip(rec, withWords) {
  if (sending || !rec) return;
  sending = true; paintJobs();
  try {
    const file = audioFile(await framesOf(rec));
    const t = withWords ? rec.transcripts[0] : null;
    const id = await handOver({
      file: new File([file], fileName(rec), { type: file.type }),
      startedAt: rec.startTs ? rec.startTs * 1000 : null,
      phrases: t ? phrasesOf(t, (x) => inScript(x, t.language, traditional()), traditional()) : [],
    });
    await store.patchRecording(rec.id, { sent: { id, frames: rec.frames } });
    window.open('../#shared', '_blank'); // if the browser does not allow it, the page offers Open Nowness
  } catch (e) { say(`Could not send it: ${e.message}`); } finally { sending = false; await refresh(); }
}
for (const [target, name] of [[document, 'visibilitychange'], [window, 'focus']]) target.addEventListener(name, async () => {
  if (document.visibilityState !== 'visible' || !S.waiting.size) return;
  await readWaiting(); paintJobs();
});

const fileName = (rec) => `myomi-${new Date(whenOf(rec) - whenOf(rec).getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace(/[:T]/g, '-')}${rec.title ? ` ${rec.title.replace(/[\\/:*?"<>|\s]+/g, ' ').trim()}` : ''}.ogg`;
$('r-save').addEventListener('click', () => {
  const rec = current(); if (!rec || !S.open?.url) return;
  el('a', { href: S.open.url, download: fileName(rec) }).click();
});
// Deleting takes two taps on the same button.
function twoTap(label, run, b = el('button', { className: 'danger' })) {
  let armed = false;
  b.textContent = label;
  b.onclick = async () => {
    if (!armed) { armed = true; b.textContent = 'Tap again to delete for good'; setTimeout(() => { armed = false; b.textContent = label; }, 4000); return; }
    armed = false; b.textContent = label;
    try { await run(); } catch (e) { say(`Could not delete: ${e.message}`); }
  };
  return b;
}
twoTap('Delete audio', () => deleteClip(S.open.id), $('r-delete'));

// ---------- this device, version ----------
async function paintDevice() {
  const bytes = S.recs.reduce((a, r) => a + r.bytes, 0);
  const kept = await navigator.storage?.persisted?.().catch(() => false);
  $('device-storage').textContent = `${S.recs.length} audio clip${S.recs.length === 1 ? '' : 's'}, ${fmtBytes(bytes)}, kept only on this device. `
    + (kept ? 'The browser keeps them until you delete them or clear this site\'s data.' : 'The browser has not promised to keep them if the device runs low on space, so save out what matters.');
}

// The version is the release date (2026.12.21, then .2, .3 …). When a newer one is out, the line turns green.
const newer = (a, b) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};
$('version').textContent = `version ${VERSION}`;
async function checkVersion() {
  try {
    const v = (await (await fetch(`version.json?${Date.now()}`, { cache: 'no-store' })).json()).version;
    if (!newer(v, VERSION)) return false;
    $('version').textContent = `version ${VERSION} · ${v} is ready`;
    $('version-line').classList.add('fresh');
    document.querySelector('nav [data-tab=settings]').classList.add('fresh');
    return true;
  } catch { return null; }
}
$('refresh').addEventListener('click', async () => {
  if (S.busy || S.job) { say('Something is still running. Refresh when it is done.'); return; }
  if (await checkVersion() === null) { say('Could not reach the site. Check the connection and try again.'); return; }
  try { await Promise.all((await navigator.serviceWorker?.getRegistrations() || []).map((r) => r.update().catch(() => {}))); } catch {}
  location.reload(); // files come from the network first, so this loads the newest
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion(); });

refresh().then(() => { route(); pumpJobs(); checkVersion(); }).catch((e) => say(`Could not open the saved audio: ${e.message}`));
