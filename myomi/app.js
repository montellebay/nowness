import { Pendant } from './pendant.js';
import * as store from './store.js';
import { plan, syncNow } from './sync.js';
import { MODELS, LANGUAGES, audioFile, transcribe, stopTranscribing } from './transcribe.js';

const VERSION = '2026.12.21.2';
const $ = (id) => document.getElementById(id);
const fmtDur = (s) => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h} h ${m} min` : m ? `${m} min ${s % 60} s` : `${s} s`; };
const fmtBytes = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);
const fmtWhen = (ts) => new Date(ts * 1000).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const say = (t) => { $('message').textContent = t; };
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

$('version').textContent = `version ${VERSION}`;

const S = { info: null, plan: null, recording: null, busy: '', stopSync: false, recs: [], job: null, confirm: null, poll: null };
const pendant = new Pendant({ onDisconnect: onGone, onBattery: paintAbout });

// ---------- screen stays on while something is running ----------
let wake = null;
async function holdScreen() { try { wake ||= await navigator.wakeLock?.request('screen'); wake?.addEventListener('release', () => { wake = null; }, { once: true }); } catch {} }
function freeScreen() { if (!S.busy && !S.job) { wake?.release().catch(() => {}); wake = null; } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (S.busy || S.job)) holdScreen(); });

// ---------- pendant ----------
if (!navigator.bluetooth) { $('support').hidden = false; $('connect').hidden = true; }

$('connect').addEventListener('click', async () => {
  $('connect').disabled = true;
  try {
    await pendant.choose();
    $('link').textContent = 'connecting…';
    await pendant.connect();
    let clock = '';
    try { await pendant.setClock(); } catch (e) { clock = `Could not set the pendant's clock: ${e.message}`; }
    S.recording = await pendant.isRecording();
    $('link').textContent = 'connected';
    $('connect').hidden = true; $('pendant').hidden = false;
    paintRecording(); paintAbout();
    say(clock);
    S.poll = setInterval(pollRecording, 3000);
    await check();
  } catch (e) {
    if (pendant.connected && !S.poll) pendant.disconnect();
    if (!S.poll) $('link').textContent = 'not connected';
    say(e.name === 'NotFoundError' ? 'No pendant chosen. If it was not in the list, close the Omi app first: the pendant talks to one app at a time.' : `Could not connect: ${e.message}`);
  } finally { $('connect').disabled = false; }
});
$('disconnect').addEventListener('click', () => pendant.disconnect());

function onGone() {
  clearInterval(S.poll); S.poll = null; S.info = S.plan = S.recording = null;
  closeConfirm();
  $('pendant').hidden = true; $('connect').hidden = false; $('link').textContent = 'not connected';
}

function paintAbout() { $('about').textContent = `Battery ${pendant.battery}% · firmware ${pendant.firmware}`; }

// The pendant can be switched by double tap, so its real state is read again every few seconds.
async function pollRecording() {
  if (S.busy || document.visibilityState !== 'visible') return;
  try { const on = await pendant.isRecording(); if (on !== S.recording && S.poll) { S.recording = on; paintRecording(); } } catch {}
}
function paintRecording() {
  $('light').className = S.recording ? 'on' : '';
  $('rec-state').textContent = S.recording ? 'Recording' : 'Stopped';
  $('rec-toggle').textContent = S.recording ? 'Stop recording' : 'Start recording';
}
$('rec-toggle').addEventListener('click', () => busy('switch', async () => {
  S.recording = await pendant.setRecording(!S.recording);
  paintRecording();
}));

// One pendant task at a time.
async function busy(name, fn) {
  if (S.busy) return;
  S.busy = name; paintButtons();
  try { await fn(); } catch (e) { say(`${{ sync: 'Sync stopped', check: 'Could not check the pendant', switch: 'Could not switch the pendant', free: 'Could not remove audio', clear: 'Could not delete' }[name]}: ${e.message}`); }
  finally { S.busy = ''; paintButtons(); freeScreen(); }
}
function paintButtons() {
  for (const id of ['rec-toggle', 'check', 'free', 'clear', 'confirm-yes']) $(id).disabled = !!S.busy;
  $('sync').disabled = !!S.busy || !S.plan?.count;
  $('free').disabled ||= !S.plan?.saved;
  $('sync-stop').hidden = S.busy !== 'sync';
}

async function readInfo(info) {
  S.info = info || await pendant.info();
  S.plan = plan(S.info, await store.getSynced(S.info.ringKey));
  paintWaiting();
}
const check = () => busy('check', () => readInfo());
$('check').addEventListener('click', check);

// Seconds of audio per record, measured on what this device has synced. Records vary a little, hence "about".
function perRecord() {
  const n = S.recs.reduce((a, r) => a + r.endSeq - r.startSeq, 0);
  return n ? S.recs.reduce((a, r) => a + r.seconds, 0) / n : null;
}
function amount(records) {
  const s = perRecord();
  return s ? `about ${fmtDur(records * s)}` : fmtBytes(records * 444);
}
function paintWaiting() {
  const { info, plan: p } = S;
  if (!p) return;
  $('waiting').textContent = p.count ? `${amount(p.count)} waiting to sync`.replace(/^a/, 'A') : 'Everything is synced';
  $('waiting-note').textContent = [
    p.count && !perRecord() ? 'The length in minutes shows after the first sync.' : '',
    p.lost ? `${amount(p.lost)} left the pendant before this device saved it.` : '',
  ].filter(Boolean).join(' ');
  const held = info.writeSeq - info.readSeq;
  $('storage').textContent = `${fmtBytes(held * 444)} used of ${fmtBytes(info.capacityPackets * 444)}. `
    + (p.saved ? `${fmtBytes(p.saved * 444)} of it is already synced. ` : '')
    + (info.droppedPackets ? `${amount(info.droppedPackets)} was overwritten because the pendant was full.` : 'Nothing was lost to a full pendant.');
  paintButtons();
}

$('sync').addEventListener('click', () => busy('sync', async () => {
  S.stopSync = false; closeConfirm();
  holdScreen();
  navigator.storage?.persist?.().then(paintDevice).catch(() => {});
  $('sync-bar').hidden = false; $('sync-bar').value = 0;
  say('Syncing. Keep this page open.');
  try {
    // A lock, so two open tabs never sync at once.
    await navigator.locks.request('myomi-sync', { ifAvailable: true }, async (lock) => {
      if (!lock) throw new Error('another tab is already syncing');
      const r = await syncNow({ pendant, store, shouldStop: () => S.stopSync, onProgress: (n, all) => { $('sync-bar').value = n / all; } });
      say(!r.recording ? 'Nothing new to sync.' : `${r.stopped ? 'Stopped. Saved' : 'Synced'} ${fmtDur(r.recording.seconds)} of audio. It is still on the pendant too.`);
    });
  } finally {
    $('sync-bar').hidden = true;
    await refresh();
    if (pendant.connected) await readInfo();
  }
}));
$('sync-stop').addEventListener('click', () => { S.stopSync = true; say('Stopping after this part is saved…'); });

// ---------- removing audio from the pendant, always asked first ----------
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
  askFirst(`${p.count ? `${amount(p.count)} was never synced and will be lost. `.replace(/^a/, 'A') : ''}Delete everything on the pendant, including anything it records before you tap Yes?`, 'clear', async () => {
    await readInfo(await pendant.clear(info.ringKey));
    say('The pendant is empty.');
  });
}));

// ---------- transcription ----------
for (const id of ['language', 'model']) {
  const kept = localStorage.getItem(`myomi.${id}`);
  if ([...$(id).options].some((o) => o.value === kept)) $(id).value = kept;
  $(id).addEventListener('change', () => { localStorage.setItem(`myomi.${id}`, $(id).value); renderRecordings(); });
}

async function runTranscribe(rec) {
  if (S.job) return;
  const job = S.job = { id: rec.id, model: $('model').value, language: $('language').value, status: 'Reading the audio…', progress: null };
  holdScreen(); renderRecordings();
  const show = (t, progress = null) => { if (S.job !== job) return; job.status = t; job.progress = progress; paintJob(); };
  const files = new Map();
  let note = '';
  try {
    const out = await transcribe(await store.recordingData(rec), { model: job.model, language: job.language, onEvent: (e) => {
      if (e.type === 'decoded' && S.job !== job) throw new Error('stopped'); // stopped before the model started
      if (e.type === 'decoded') show(`Loading ${MODELS[job.model]}…`);
      if (e.type === 'loaded') show(`Transcribing ${fmtDur(rec.seconds)} of audio as ${LANGUAGES[job.language]}…`);
      if (e.type === 'progress' && e.total) {
        files.set(e.file, [e.loaded, e.total]);
        const [a, b] = [...files.values()].reduce(([x, y], [l, t]) => [x + l, y + t], [0, 0]);
        show(`Loading ${MODELS[job.model]}: ${fmtBytes(a)} of ${fmtBytes(b)}`, a / b);
      }
    } });
    if (S.job !== job) return;
    await store.saveTranscript({ id: crypto.randomUUID(), recId: rec.id, model: job.model, language: job.language, madeAt: Date.now(), ...out });
  } catch (e) { note = `Transcription failed: ${e.message}`; }
  if (S.job !== job) return; // stopped by the person
  S.job = null; freeScreen();
  if (note) say(note);
  await refresh();
}
function stopJob() { S.job = null; stopTranscribing(); freeScreen(); renderRecordings(); }
function paintJob() {
  const box = document.querySelector('[data-job]');
  if (!box || !S.job) return;
  box.querySelector('p').textContent = S.job.status;
  const bar = box.querySelector('progress');
  if (S.job.progress === null) bar.removeAttribute('value'); else bar.value = S.job.progress;
}

// ---------- recordings ----------
async function refresh() { S.recs = await store.listRecordings(); renderRecordings(); paintWaiting(); await paintDevice(); }

const opened = new Map(); // recording id -> { url }, so a player survives repainting
async function withAudio(rec, use) {
  try {
    if (!opened.has(rec.id)) opened.set(rec.id, { url: URL.createObjectURL(audioFile(await store.recordingData(rec))) });
    use(opened.get(rec.id).url);
  } catch (e) { say(`Could not open the recording: ${e.message}`); }
}
const nameOf = (rec) => `myomi-${new Date(rec.startTs ? rec.startTs * 1000 : rec.syncedAt).toISOString().slice(0, 19).replace(/:/g, '-')}`;

const items = new Map(); // recording id -> its <li>, reused so a playing recording is not cut off
function renderRecordings() {
  $('empty').hidden = S.recs.length > 0;
  for (const [id, li] of items) if (!S.recs.some((r) => r.id === id)) { li.remove(); items.delete(id); }
  let prev = null;
  for (const rec of S.recs) {
    let li = items.get(rec.id);
    if (!li) {
      const player = el('div', {}, el('button', { textContent: 'Play', onclick: () => withAudio(rec, (url) => { const a = el('audio', { controls: true, src: url }); player.replaceChildren(a); a.play().catch(() => {}); }) }));
      li = el('li', {}, el('div', {}, el('b', { textContent: rec.startTs ? fmtWhen(rec.startTs) : 'Time unknown' }),
        el('div', { className: 'muted', textContent: `${fmtDur(rec.seconds)} of audio${rec.endTs ? ` · until ${fmtWhen(rec.endTs)}` : ''} · ${fmtBytes(rec.bytes)}` })), player, el('div'));
      items.set(rec.id, li);
    }
    li.lastChild.replaceChildren(...detail(rec));
    if (prev ? prev.nextSibling !== li : $('recordings').firstChild !== li) prev ? prev.after(li) : $('recordings').prepend(li);
    prev = li;
  }
  paintJob();
}

function detail(rec) {
  const out = [];
  for (const t of rec.transcripts) {
    const copy = el('button', { textContent: 'Copy', onclick: async () => { try { await navigator.clipboard.writeText(t.text); copy.textContent = 'Copied'; } catch { say('The browser did not allow copying.'); } } });
    out.push(el('div', { className: 'transcript' },
      el('div', { className: 'muted', textContent: `${MODELS[t.model]} · ${LANGUAGES[t.language]} · took ${fmtDur(t.took)}` }),
      el('p', { className: 'words', textContent: t.text || '(no words)' }),
      el('div', { className: 'row' }, copy, twoTap('Remove transcript', async () => { await store.deleteTranscript(t.id); await refresh(); }))));
  }
  if (S.job?.id === rec.id) {
    const box = el('div', {}, el('p'), el('progress', { max: 1 }), el('button', { textContent: 'Stop', onclick: stopJob }));
    box.dataset.job = '';
    out.push(box);
    return out;
  }
  out.push(el('div', { className: 'row' },
    el('button', { textContent: `Transcribe${rec.transcripts.length ? ' again' : ''} as ${LANGUAGES[$('language').value]}`, disabled: !!S.job, onclick: () => runTranscribe(rec) }),
    el('button', { textContent: 'Save audio', onclick: () => withAudio(rec, (url) => el('a', { href: url, download: `${nameOf(rec)}.ogg` }).click()) }),
    twoTap('Delete', async () => {
      await store.deleteRecording(rec.id);
      const o = opened.get(rec.id); if (o) { URL.revokeObjectURL(o.url); opened.delete(rec.id); }
      await refresh();
    })));
  return out;
}
// Deleting takes two taps on the same button.
function twoTap(label, run) {
  let armed = false;
  const b = el('button', { textContent: label, className: 'danger', onclick: async () => {
    if (!armed) { armed = true; b.textContent = 'Tap again to delete for good'; setTimeout(() => { armed = false; b.textContent = label; }, 4000); return; }
    try { await run(); } catch (e) { say(`Could not delete: ${e.message}`); }
  } });
  return b;
}

async function paintDevice() {
  const bytes = S.recs.reduce((a, r) => a + r.bytes, 0);
  const kept = await navigator.storage?.persisted?.().catch(() => false);
  $('device-storage').textContent = S.recs.length
    ? `${fmtBytes(bytes)} of recordings, only on this device. ${kept ? 'The browser keeps them until you delete them or clear site data.' : 'The browser has not promised to keep them if the device runs low on space, so save out what matters.'}` : '';
}

refresh().catch((e) => say(`Could not open the saved recordings: ${e.message}`));
