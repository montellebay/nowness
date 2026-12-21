import { Pendant } from './pendant.js';
import * as store from './store.js';
import { plan, syncNow } from './sync.js';
import { RING } from '../omi-lab/protocol.js';
import { MODELS, LANGUAGES, audioFile, decode, peaksOf, transcribe, stopTranscribing } from './transcribe.js';

const VERSION = '2026.12.21.5'; // the same as version.json
const $ = (id) => document.getElementById(id);
const fmtDur = (s) => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h} h ${m} min` : m ? `${m} min ${s % 60} s` : `${s} s`; };
const fmtClock = (s) => { s = Math.floor(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const fmtBytes = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);
const fmtTime = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fmtDay = (d) => d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const whenOf = (rec) => new Date(rec.startTs ? rec.startTs * 1000 : rec.syncedAt);
const titleOf = (rec) => (rec.startTs ? fmtTime(whenOf(rec)) : `Synced ${fmtTime(whenOf(rec))} (time of recording unknown)`);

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
  open: null,  // the recording page: { id, url, peaks }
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
  for (const v of ['list', 'rec', 'settings']) $(`view-${v}`).hidden = v !== view;
  for (const a of document.querySelectorAll('nav a')) a.toggleAttribute('aria-current', a.dataset.tab === (view === 'settings' ? 'settings' : 'list'));
  if (S.open && S.open.id !== id) closeRecording();
  if (id && S.open?.id !== id) openRecording(id);
  if (view === 'settings') paintDevice();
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
for (const id of ['language', 'model']) {
  const kept = localStorage.getItem(`myomi.${id}`);
  if ([...$(id).options].some((o) => o.value === kept)) $(id).value = kept;
  $(id).addEventListener('change', () => localStorage.setItem(`myomi.${id}`, $(id).value));
}

// A recording waits for its first transcript unless that was stopped or removed by hand.
const wants = (rec) => (!rec.transcripts.length || rec.stale) && rec.todo !== false;
function pumpJobs() {
  if (S.job) return;
  const next = [...S.recs].reverse().find((r) => wants(r) && !r.failed); // oldest first
  if (next) runTranscribe(next, $('model').value, $('language').value);
}

async function runTranscribe(rec, model, language) {
  if (S.job) return;
  const job = S.job = { id: rec.id, model, language, status: 'Reading the audio…', progress: null };
  holdScreen(); paintJobs();
  const show = (t, progress = null) => { if (S.job !== job) return; job.status = t; job.progress = progress; paintJobs(); };
  const files = new Map();
  let note = '';
  try {
    const out = await transcribe(await store.recordingFrames(rec), { model, language, onEvent: (e) => {
      if (e.type === 'decoded') {
        if (S.job !== job) throw new Error('stopped'); // stopped before the model started
        keepPeaks(rec, e.peaks);
        show(`Loading ${MODELS[model]}…`);
      }
      if (e.type === 'loaded') show(`Transcribing as ${LANGUAGES[language]}…`);
      if (e.type === 'progress' && e.total) {
        files.set(e.file, [e.loaded, e.total]);
        const [a, b] = [...files.values()].reduce(([x, y], [l, t]) => [x + l, y + t], [0, 0]);
        show(`Loading ${MODELS[model]}: ${fmtBytes(a)} of ${fmtBytes(b)}`, a / b);
      }
    } });
    if (S.job !== job) return;
    await store.saveTranscript({ id: crypto.randomUUID(), recId: rec.id, model, language, madeAt: Date.now(), frames: rec.frames, ...out });
  } catch (e) { note = `Transcription failed: ${e.message}`; }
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
  if (rec.failed) return 'Transcription failed';
  if (wants(rec)) return rec.transcripts.length ? 'More audio added, waiting to transcribe' : 'Waiting to transcribe';
  return '';
}
function paintJobs() { renderList(); paintRecording(); }

// ---------- recordings list ----------
async function refresh() {
  const failed = new Set(S.recs.filter((r) => r.failed).map((r) => r.id));
  S.recs = (await store.listRecordings()).sort((a, b) => whenOf(b) - whenOf(a));
  for (const r of S.recs) if (failed.has(r.id)) r.failed = true;
  if (S.open && !current()) location.hash = '';
  paintJobs(); paintPendant(); paintDevice();
}

function renderList() {
  $('empty').hidden = S.recs.length > 0;
  const out = [];
  let day = '';
  for (const rec of S.recs) {
    const d = fmtDay(whenOf(rec));
    if (d !== day) { day = d; out.push(el('h3', { textContent: d })); }
    const words = rec.transcripts[0]?.text;
    out.push(el('a', { href: `#rec/${rec.id}` },
      el('b', { textContent: titleOf(rec) }),
      el('div', { className: 'muted', textContent: [fmtDur(rec.seconds), stateOf(rec)].filter(Boolean).join(' · ') }),
      ...(words ? [el('div', { className: 'words', textContent: words })] : [])));
  }
  $('recordings').replaceChildren(...out);
}

// ---------- one recording ----------
const current = () => S.recs.find((r) => r.id === S.open?.id);
const audio = $('audio');

function closeRecording() {
  audio.pause(); audio.removeAttribute('src');
  if (S.open?.url) URL.revokeObjectURL(S.open.url);
  S.open = null;
}
async function openRecording(id) {
  const page = S.open = { id, url: null, peaks: null };
  const rec = current();
  if (!rec) { location.hash = ''; return; }
  $('r-language').value = $('language').value; $('r-model').value = $('model').value;
  $('r-transcription').open = false; $('r-editing').open = false;
  paintRecording(); drawWave();
  try {
    const frames = await store.recordingFrames(rec);
    if (S.open !== page) return;
    page.url = URL.createObjectURL(audioFile(frames));
    audio.src = page.url;
    if (rec.peaks && rec.peaksFor === rec.frames) page.peaks = rec.peaks;
    else if (S.job?.id !== id) { // the transcription of this recording makes the waveform on its way
      const peaks = peaksOf(await decode(frames));
      await keepPeaks(rec, peaks);
    }
    if (S.open === page) drawWave();
  } catch (e) { say(`Could not open the audio: ${e.message}`); }
}
async function keepPeaks(rec, peaks) {
  rec.peaks = peaks; rec.peaksFor = rec.frames;
  if (S.open?.id === rec.id) { S.open.peaks = peaks; drawWave(); }
  await store.patchRecording(rec.id, { peaks, peaksFor: rec.frames }).catch(() => {});
}

function paintRecording() {
  const rec = current();
  if (!rec) return;
  $('r-title').textContent = titleOf(rec);
  $('r-sub').textContent = `${fmtDay(whenOf(rec))} · ${fmtDur(rec.seconds)} · ${fmtBytes(rec.bytes)}`;
  const mine = S.job?.id === rec.id;
  $('r-job').hidden = !mine;
  if (mine) {
    $('r-job-text').textContent = S.job.status;
    if (S.job.progress === null) $('r-job-bar').removeAttribute('value'); else $('r-job-bar').value = S.job.progress;
  }
  const state = mine ? '' : S.job && wants(rec) ? 'Waiting for another clip to finish.' : rec.failed ? 'The last try failed.' : !rec.transcripts.length ? 'No words yet.' : '';
  $('r-words').replaceChildren(...(state ? [el('p', { className: 'muted', textContent: state })] : []), ...rec.transcripts.map((t) => {
    const copy = el('button', { textContent: 'Copy', onclick: async () => { try { await navigator.clipboard.writeText(t.text); copy.textContent = 'Copied'; } catch { say('The browser did not allow copying.'); } } });
    return el('div', {},
      el('div', { className: 'muted by', textContent: `${MODELS[t.model]} · ${LANGUAGES[t.language]} · ${fmtTime(new Date(t.madeAt))}` }),
      el('p', { className: 'text', textContent: t.text || '(no words)' }),
      el('div', { className: 'row' }, copy, twoTap('Remove these words', async () => {
        await store.deleteTranscript(t.id);
        await store.patchRecording(rec.id, { todo: false });
        await refresh();
      })));
  }));
  $('r-transcribe').textContent = rec.transcripts.length ? 'Transcribe again' : 'Transcribe';
  $('r-transcribe').disabled = !!S.job;
  $('r-language').disabled = $('r-model').disabled = !!S.job;
  paintTime();
}

// Waveform: drawn from the saved peaks; the played part is darker. Tap or drag to move.
function drawWave() {
  const c = $('wave'), rec = current();
  if (!rec || !c.clientWidth) return;
  const ratio = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
  if (c.width !== w * ratio) { c.width = w * ratio; c.height = h * ratio; }
  const g = c.getContext('2d');
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, h);
  const at = rec.seconds ? Math.min(1, audio.currentTime / rec.seconds) : 0;
  const peaks = S.open?.peaks;
  if (!peaks) {
    g.fillStyle = '#6d756f'; g.font = '14px system-ui'; g.textAlign = 'center';
    g.fillText('Drawing the waveform…', w / 2, h / 2 + 5);
  } else {
    const bars = Math.floor(w / 3);
    for (let i = 0; i < bars; i++) {
      let max = 0;
      for (let j = Math.floor(i * peaks.length / bars), end = Math.max(j + 1, Math.floor((i + 1) * peaks.length / bars)); j < end; j++) max = Math.max(max, peaks[j]);
      const bar = Math.max(2, (max / 255) * (h - 16));
      g.fillStyle = i / bars < at ? '#26302b' : '#b4bbb3';
      g.fillRect(i * 3, (h - bar) / 2, 2, bar);
    }
  }
  g.fillStyle = '#2e8b57'; g.fillRect(Math.min(w - 2, at * w), 0, 2, h);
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
  audio.currentTime = Math.max(0, Math.min(rec.seconds, seconds));
  paintTime(); drawWave();
}
let dragging = false;
const seekAt = (e) => { const r = $('wave').getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * (current()?.seconds || 0)); };
$('wave').addEventListener('pointerdown', (e) => { dragging = true; $('wave').setPointerCapture(e.pointerId); seekAt(e); });
$('wave').addEventListener('pointermove', (e) => { if (dragging) seekAt(e); });
for (const n of ['pointerup', 'pointercancel']) $('wave').addEventListener(n, () => { dragging = false; });
$('wave').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') seek(audio.currentTime - 5); else if (e.key === 'ArrowRight') seek(audio.currentTime + 5); else return;
  e.preventDefault();
});
$('play').addEventListener('click', () => { if (!S.open?.url) return; if (audio.paused) audio.play().catch((e) => say(`Could not play: ${e.message}`)); else audio.pause(); });
for (const n of ['play', 'pause', 'ended', 'timeupdate']) audio.addEventListener(n, () => { paintTime(); drawWave(); });
addEventListener('resize', drawWave);

$('r-save').addEventListener('click', () => {
  const rec = current(); if (!rec || !S.open?.url) return;
  el('a', { href: S.open.url, download: `myomi-${new Date(whenOf(rec) - whenOf(rec).getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.ogg` }).click();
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
twoTap('Delete audio', async () => {
  const rec = current(); if (!rec) return;
  if (S.job?.id === rec.id) { S.job = null; stopTranscribing(); freeScreen(); }
  await store.deleteRecording(rec.id);
  location.hash = '';
  await refresh();
  pumpJobs();
}, $('r-delete'));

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
