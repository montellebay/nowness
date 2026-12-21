import {
  UUID, CODECS, BUTTON, RING, storageProtocol, parseStatus, parseInfo, parseReadBegin, parseDone,
  encodeRead, parseRecord, RecordAssembler, opusPacketSamples48k, frameLooksValid, buildOggOpus, buildWav,
  groupStretches,
} from './protocol.js';
import { to16kMono, whisperRun, whisperStop } from './whisper.js';

const VERSION = '2026.12.21.6';
const $ = (id) => document.getElementById(id);
const fmtTime = (d) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmtDur = (s) => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h}h ${m}m ${x}s` : m ? `${m}m ${x}s` : `${x}s`; };
const fmtBytes = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : b >= 1024 ? (b / 1024).toFixed(1) + ' KB' : b + ' B');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

$('version').textContent = `omi lab · version ${VERSION}`;

// ---------- log ----------
function log(text) {
  const li = document.createElement('li');
  li.textContent = `${fmtTime(new Date())}  ${text}`;
  $('log').prepend(li);
  while ($('log').children.length > 200) $('log').lastChild.remove();
}

// ---------- state ----------
const S = {
  device: null, server: null, chars: {}, codec: null, firmware: '',
  wantConnected: false, wakeLock: null,
  session: null, sessions: [],
  read: null, lastRead: null, secondsPerRecord: null, status: null, info: null,
};

if (!navigator.bluetooth) {
  $('support').hidden = false;
  $('connect').disabled = true;
}

// ---------- connect ----------
$('connect').addEventListener('click', async () => {
  try {
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'Omi' }, { services: [UUID.omiService] }],
      optionalServices: [UUID.omiService, UUID.buttonService, UUID.storageService, UUID.speakerService,
        UUID.settingsService, UUID.batteryService, UUID.infoService],
    });
    S.device = device;
    S.wantConnected = true;
    device.addEventListener('gattserverdisconnected', onDisconnected);
    $('connect').hidden = true;
    $('disconnect').hidden = false;
    await connectGatt();
  } catch (e) {
    log(`connect: ${e.message}`);
  }
});

$('disconnect').addEventListener('click', () => {
  S.wantConnected = false;
  endSession('you tapped disconnect');
  if (S.device?.gatt.connected) S.device.gatt.disconnect();
  $('connect').hidden = false;
  $('disconnect').hidden = true;
  setLiveState('off');
  releaseWake();
});

async function connectGatt() {
  setLiveState('connecting');
  const server = await S.device.gatt.connect();
  S.server = server;
  S.chars = {};
  const get = async (svc, ch) => {
    try { return await (await server.getPrimaryService(svc)).getCharacteristic(ch); } catch { return null; }
  };
  const readText = async (ch) => { if (!ch) return ''; try { return new TextDecoder().decode(await ch.readValue()); } catch { return ''; } };

  const [model, fw, hw, maker] = await Promise.all([
    get(UUID.infoService, UUID.modelNumber), get(UUID.infoService, UUID.firmwareRevision),
    get(UUID.infoService, UUID.hardwareRevision), get(UUID.infoService, UUID.manufacturer)]);
  S.firmware = (await readText(fw)).trim();
  const info = { name: S.device.name || '', model: await readText(model), firmware: S.firmware, hardware: await readText(hw), maker: await readText(maker) };

  S.chars.audio = await get(UUID.omiService, UUID.audioData);
  S.chars.codec = await get(UUID.omiService, UUID.audioCodec);
  S.chars.button = await get(UUID.buttonService, UUID.buttonTrigger);
  S.chars.storageData = await get(UUID.storageService, UUID.storageData);
  S.chars.storageStatus = await get(UUID.storageService, UUID.storageStatus);
  S.chars.haptic = await get(UUID.speakerService, UUID.speakerData);
  S.chars.mute = await get(UUID.settingsService, UUID.settingsMute);
  S.chars.battery = await get(UUID.batteryService, UUID.batteryLevel);

  let codecId = null;
  if (S.chars.codec) { try { codecId = (await S.chars.codec.readValue()).getUint8(0); } catch {} }
  S.codec = CODECS[codecId] ? { id: codecId, ...CODECS[codecId] } : { id: codecId, name: `unknown (${codecId})`, kind: 'unsupported' };

  let mute = 'not offered by this firmware';
  if (S.chars.mute) { try { mute = (await S.chars.mute.readValue()).getUint8(0) ? 'ON (pendant is not capturing)' : 'off'; } catch { mute = 'could not read'; } }

  let battery = '';
  if (S.chars.battery) {
    try { battery = (await S.chars.battery.readValue()).getUint8(0) + '%'; } catch {}
    try {
      await S.chars.battery.startNotifications();
      S.chars.battery.addEventListener('characteristicvaluechanged', onBattery);
    } catch {}
  }

  $('dev-name').textContent = info.name || '—';
  $('dev-model').textContent = [info.maker, info.model, info.hardware].filter(Boolean).join(' · ') || '—';
  $('dev-fw').textContent = info.firmware || '—';
  $('battery').textContent = battery || '—';
  $('dev-codec').textContent = S.codec.name;
  $('dev-mute').textContent = mute;
  $('dev-storage').textContent = storageLabel();
  $('device').hidden = false;
  $('storage').hidden = false;
  log(`connected to ${info.name} (firmware ${info.firmware || '?'}, ${S.codec.name})`);

  if (S.chars.button) {
    await S.chars.button.startNotifications();
    S.chars.button.addEventListener('characteristicvaluechanged', onButton);
  } else log('this pendant offers no button events');

  if (S.chars.storageData) {
    await S.chars.storageData.startNotifications();
    S.chars.storageData.addEventListener('characteristicvaluechanged', onStorageNotify);
  }

  if (S.chars.audio && S.codec.kind !== 'unsupported') {
    await S.chars.audio.startNotifications();
    S.chars.audio.addEventListener('characteristicvaluechanged', onAudio);
    startSession();
  } else log(`live audio not recorded: codec ${S.codec.name} is not handled by this page`);

  if ($('opt-wake').checked) holdWake();
  refreshStorage().catch((e) => log(`storage: ${e.message}`));
}

function onBattery(e) { $('battery').textContent = e.target.value.getUint8(0) + '%'; }

function storageLabel() {
  const p = storageProtocol(S.firmware);
  if (p === 'ring') return 'ring buffer (firmware 3.0.20+): supported here';
  if (!p) return 'unknown firmware version';
  return `${p} (older firmware): storage view not supported by this page`;
}

async function onDisconnected() {
  log('pendant disconnected');
  endSession('pendant disconnected (turned off or out of range)');
  if (S.read) finishRead('connection lost');
  if (!S.wantConnected) return;
  setLiveState('waiting');
  // Keep trying while the page is open, so turning the pendant on again starts a new session.
  while (S.wantConnected && !S.device.gatt.connected && $('opt-reconnect').checked) {
    await sleep(5000);
    if (!S.wantConnected || S.device.gatt.connected) break;
    try { await connectGatt(); } catch { /* pendant still off; try again */ }
  }
}

// ---------- wake lock ----------
async function holdWake() {
  try { S.wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
}
function releaseWake() { try { S.wakeLock?.release(); } catch {} S.wakeLock = null; }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.device?.gatt.connected && $('opt-wake').checked) holdWake();
});
$('opt-wake').addEventListener('change', (e) => (e.target.checked && S.device?.gatt.connected ? holdWake() : releaseWake()));

// ---------- live session ----------
function startSession() {
  S.session = {
    start: new Date(), end: null, paused: false, pauses: 0,
    packets: [], keptSamples48k: 0, pausedSamples48k: 0, pcmBytes: 0,
    received: 0, lost: 0, lastPkt: null, codec: S.codec,
  };
  setLiveState('recording');
  log('session started');
  tickLive();
}

function endSession(reason) {
  const s = S.session;
  if (!s) return;
  S.session = null;
  s.end = new Date();
  s.reason = reason;
  log(`session ended: ${reason}`);
  if (s.packets.length) { S.sessions.unshift(s); renderSessions(); }
  else log('nothing kept in that session, so it is not listed');
  tickLive(s);
}

function onAudio(e) {
  const s = S.session;
  if (!s) return;
  const v = new Uint8Array(e.target.value.buffer.slice(e.target.value.byteOffset, e.target.value.byteOffset + e.target.value.byteLength));
  if (v.length < 4) return;
  const pkt = v[0] | (v[1] << 8);
  const payload = v.slice(3);
  s.received++;
  if (s.lastPkt !== null && pkt !== s.lastPkt) {
    const gap = (pkt - s.lastPkt + 65536) % 65536;
    if (gap > 1) s.lost += gap - 1;
  }
  s.lastPkt = pkt;
  if (s.codec.kind === 'opus') {
    const n = opusPacketSamples48k(payload);
    if (s.paused) { s.pausedSamples48k += n; return; }
    s.packets.push(payload);
    s.keptSamples48k += n;
  } else {
    const n = (payload.length / 2) * (48000 / s.codec.rate);
    if (s.paused) { s.pausedSamples48k += n; return; }
    s.packets.push(payload);
    s.pcmBytes += payload.length;
    s.keptSamples48k += n;
  }
}

function onButton(e) {
  const code = e.target.value.getUint8(0);
  const name = BUTTON[code] || `code ${code}`;
  if (code === 4 || code === 5) { if ($('opt-presses').checked) log(`button ${name}`); return; }
  log(`button ${name}`);
  if (code === 2 && S.session) {
    S.session.paused = !S.session.paused;
    if (S.session.paused) S.session.pauses++;
    setLiveState(S.session.paused ? 'paused' : 'recording');
    log(S.session.paused ? 'paused (double tap again to resume)' : 'resumed');
    if ($('opt-buzz').checked && S.chars.haptic) {
      // 1 = 100 ms buzz for pause, 3 = 500 ms for resume (CV1 haptic mapping)
      S.chars.haptic.writeValue(new Uint8Array([S.session.paused ? 1 : 3])).catch((err) => log(`buzz failed: ${err.message}`));
    }
  }
}

function setLiveState(state) {
  const el = $('live-state');
  el.className = 'state ' + state;
  el.textContent = { off: 'not connected', connecting: 'connecting…', waiting: 'waiting for the pendant to come back…',
    recording: 'recording', paused: 'paused' }[state];
}

let liveTimer = null;
function tickLive(endedSession) {
  clearInterval(liveTimer);
  const paint = (s) => {
    if (!s) return;
    $('live-kept').textContent = fmtDur(s.keptSamples48k / 48000);
    $('live-paused').textContent = fmtDur(s.pausedSamples48k / 48000);
    $('live-open').textContent = fmtDur(((s.end || new Date()) - s.start) / 1000);
    $('live-packets').textContent = `${s.received} received · ${s.lost} missing`;
  };
  if (endedSession) { paint(endedSession); return; }
  liveTimer = setInterval(() => paint(S.session), 500);
}

$('end-session').addEventListener('click', () => {
  if (!S.session) return;
  endSession('you tapped end session');
  if (S.device?.gatt.connected && S.codec.kind !== 'unsupported') startSession();
});

function audioBlob(s) {
  if (s.codec.kind === 'opus') return new Blob([buildOggOpus(s.packets, { inputRate: s.codec.rate })], { type: 'audio/ogg' });
  return new Blob([buildWav(s.packets, s.codec.rate)], { type: 'audio/wav' });
}

function renderSessions() {
  const ul = $('sessions');
  ul.textContent = '';
  for (const s of S.sessions) {
    const li = document.createElement('li');
    const head = document.createElement('div');
    head.textContent = `${fmtTime(s.start)} – ${fmtTime(s.end)} · kept ${fmtDur(s.keptSamples48k / 48000)} · paused ${s.pauses}× · ${s.lost} packets missing`;
    const why = document.createElement('div');
    why.className = 'muted';
    why.textContent = `ended: ${s.reason}`;
    const url = URL.createObjectURL(audioBlob(s));
    const audio = document.createElement('audio');
    audio.controls = true; audio.preload = 'none'; audio.src = url;
    const a = document.createElement('a');
    a.href = url; a.textContent = 'download';
    a.download = `omi-live-${s.start.toISOString().replace(/[:.]/g, '-')}.${s.codec.kind === 'opus' ? 'ogg' : 'wav'}`;
    const tb = document.createElement('button');
    tb.textContent = 'transcribe'; tb.style.marginLeft = '12px';
    tb.addEventListener('click', () => transcribeBlob(audioBlob(s), `live session ${fmtTime(s.start)}`));
    li.append(head, why, audio, a, tb);
    ul.append(li);
  }
}

// ---------- storage ----------
let infoWaiter = null;
let ackWaiter = null;
function onStorageNotify(e) {
  const v = new Uint8Array(e.target.value.buffer.slice(e.target.value.byteOffset, e.target.value.byteOffset + e.target.value.byteLength));
  if (!v.length) return;
  const op = v[0];
  if (op === RING.notifyInfo) { const info = parseInfo(v); if (info && infoWaiter) { infoWaiter(info); infoWaiter = null; } return; }
  if (op === RING.notifyAck && ackWaiter) { const w = ackWaiter; ackWaiter = null; w(v[1] ?? 255); return; }
  const r = S.read;
  if (!r) return;
  r.lastAt = performance.now();
  if (op === RING.notifyReadBegin) { r.begin = parseReadBegin(v); log(`read began at ${r.begin?.startSeq}, ${r.begin?.packetCount} records`); return; }
  if (op === RING.notifyData) {
    r.bytes += v.length - 1;
    for (const rec of r.assembler.append(v.subarray(1))) {
      const p = parseRecord(rec);
      r.records.push(p);
      for (const f of p.frames) { r.samples48k += opusPacketSamples48k(f); if (!frameLooksValid(f)) r.oddFrames++; }
    }
    paintRead();
    return;
  }
  if (op === RING.notifyDone) { const d = parseDone(v); finishRead(d && d.status === 0 ? 'done' : `pendant ended the read (status ${d?.status})`); return; }
  if (op === RING.notifyAck && v[1] !== 0) finishRead(`pendant refused (status ${v[1]}${v[1] === 10 ? ': position out of range' : ''})`);
}

async function getInfo() {
  if (!S.chars.storageData) return null;
  const p = new Promise((res) => { infoWaiter = res; setTimeout(() => { if (infoWaiter === res) { infoWaiter = null; res(null); } }, 5000); });
  await S.chars.storageData.writeValue(new Uint8Array([RING.cmdInfo]));
  return p;
}

async function refreshStorage() {
  if (storageProtocol(S.firmware) !== 'ring') { $('st-note').textContent = storageLabel(); return; }
  if (S.chars.storageStatus) {
    const dv = await S.chars.storageStatus.readValue();
    S.status = parseStatus(new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength));
  } else S.status = null;
  S.info = await getInfo();
  const st = S.status, inf = S.info;
  const unread = inf ? inf.writeSeq - inf.readSeq : st?.unreadPackets ?? 0;
  $('st-unread').textContent = `${unread} records (${fmtBytes(unread * RING.recordSize)})`;
  $('st-estimate').textContent = S.secondsPerRecord
    ? `about ${fmtDur(unread * S.secondsPerRecord)} (estimate from your last read: ${S.secondsPerRecord.toFixed(3)} s of audio per record)`
    : 'read a sample below to estimate';
  $('st-space').textContent = st ? `${fmtBytes(st.usedBytes)} used · ${fmtBytes(st.freeBytes)} free` : '—';
  $('st-capacity').textContent = inf ? `${inf.capacityPackets} records` : '—';
  $('st-seq').textContent = inf ? `${inf.readSeq} → ${inf.writeSeq}` : '—';
  $('st-dropped').textContent = inf ? String(inf.droppedPackets) : '—';
  $('st-clock').textContent = st ? (st.rtcValid ? 'set' : 'not set (times show as unknown)') : '—';
  $('st-note').textContent = `checked ${fmtTime(new Date())}`;
}
// Clear: one CLEAR (0x13) command; the pendant answers with an ACK (0 = done). Asks first, in the page.
function hideClearConfirm() { $('clear-confirm').hidden = true; $('clear-ask').disabled = false; }
$('clear-ask').addEventListener('click', async () => {
  if (S.read) { $('clear-note').textContent = 'stop the sync speed test first'; return; }
  try { await refreshStorage(); } catch (e) { log(`storage: ${e.message}`); }
  const inf = S.info;
  if (!inf) { $('clear-note').textContent = 'no storage info from the pendant'; return; }
  const unread = inf.writeSeq - inf.readSeq;
  const est = S.secondsPerRecord ? `, about ${fmtDur(unread * S.secondsPerRecord)} of audio` : '';
  $('clear-what').textContent = unread > 0
    ? `Delete ${unread} records (${fmtBytes(unread * RING.recordSize)}${est}) from the pendant?`
    : 'Nothing is waiting to sync. Clear anyway?';
  $('clear-ask').disabled = true;
  $('clear-confirm').hidden = false;
});
$('clear-no').addEventListener('click', hideClearConfirm);
$('clear-yes').addEventListener('click', async () => {
  hideClearConfirm();
  if (S.read || !S.chars.storageData) { $('clear-note').textContent = 'not connected'; return; }
  $('clear-ask').disabled = true;
  $('clear-note').textContent = 'clearing…';
  const status = await new Promise((res) => {
    ackWaiter = res;
    setTimeout(() => { if (ackWaiter === res) { ackWaiter = null; res(null); } }, 20000);
    S.chars.storageData.writeValue(new Uint8Array([RING.cmdClear])).catch((e) => { if (ackWaiter === res) { ackWaiter = null; res(`write failed: ${e.message}`); } });
  });
  const msg = status === 0 ? 'cleared' : status === null ? 'no answer from the pendant within 20 s (check again to see)' : typeof status === 'string' ? status : `the pendant refused (status ${status})`;
  log(`clear storage: ${msg}`);
  $('clear-note').textContent = `${msg} · ${fmtTime(new Date())}`;
  $('clear-ask').disabled = false;
  try { await refreshStorage(); } catch (e) { log(`storage: ${e.message}`); }
});

$('st-refresh').addEventListener('click', () => refreshStorage().catch((e) => log(`storage: ${e.message}`)));

$('read-start').addEventListener('click', async () => {
  if (S.read) return;
  try { await refreshStorage(); } catch (e) { log(`storage: ${e.message || e}`); return; }
  const inf = S.info;
  if (!inf) { log('no storage info from the pendant'); return; }
  const unread = inf.writeSeq - inf.readSeq;
  const choice = $('read-count').value;
  const count = choice === 'all' ? unread : Math.min(unread, Number(choice));
  if (count <= 0) { log('nothing unread on the pendant'); return; }
  S.read = { startedAt: performance.now(), lastAt: performance.now(), wanted: count, startSeq: inf.readSeq,
    assembler: new RecordAssembler(), records: [], bytes: 0, samples48k: 0, oddFrames: 0, begin: null };
  $('read-start').disabled = true; $('read-stop').disabled = false;
  $('read-results').textContent = '';
  log(`reading ${count} records from position ${inf.readSeq} (read only)`);
  watchRead();
  try { await S.chars.storageData.writeValue(encodeRead(inf.readSeq, count)); }
  catch (e) { finishRead(`could not ask the pendant to read: ${e.message || e}`); }
});

$('read-stop').addEventListener('click', async () => {
  if (!S.read) return;
  try { await S.chars.storageData.writeValue(new Uint8Array([RING.cmdStop])); } catch {}
  finishRead('you tapped stop');
});

function watchRead() {
  const r = S.read;
  const t = setInterval(() => {
    if (S.read !== r) { clearInterval(t); return; }
    if (r.records.length >= r.wanted) finishRead('done');
    else if (performance.now() - r.lastAt > 15000) finishRead('no data for 15 s');
  }, 1000);
}

function paintRead() {
  const r = S.read;
  if (!r) return;
  const secs = (performance.now() - r.startedAt) / 1000;
  const audio = r.samples48k / 48000;
  $('read-progress').value = r.records.length / r.wanted;
  $('read-stats').textContent =
    `${r.records.length} / ${r.wanted} records · ${fmtBytes(r.bytes)} in ${fmtDur(secs)} · ${fmtBytes(r.bytes / Math.max(secs, 0.001))}/s · ` +
    `${fmtDur(audio)} of audio · ${(audio / Math.max(secs, 0.001)).toFixed(1)}× real time`;
}

function finishRead(reason) {
  const r = S.read;
  if (!r) return;
  S.read = null;
  $('read-progress').value = r.wanted ? r.records.length / r.wanted : 0;
  $('read-start').disabled = false; $('read-stop').disabled = true;
  const secs = (performance.now() - r.startedAt) / 1000;
  const audio = r.samples48k / 48000;
  if (r.records.length) S.secondsPerRecord = audio / r.records.length;
  S.lastRead = r;
  const lines = [
    `ended: ${reason}`,
    `${r.records.length} records (${fmtBytes(r.bytes)}) in ${fmtDur(secs)}: ${fmtDur(audio)} of audio, ${(audio / Math.max(secs, 0.001)).toFixed(1)}× real time`,
    r.records.length ? `so 1 minute of audio took about ${fmtDur(60 * secs / Math.max(audio, 0.001))} to come over` : '',
    r.oddFrames ? `${r.oddFrames} frames did not look like the pendant's usual audio (possible misalignment)` : 'all frames looked like normal pendant audio',
    r.assembler.pending ? `${r.assembler.pending} leftover bytes (an incomplete record)` : '',
  ].filter(Boolean);
  $('read-stats').textContent = lines.join('\n');
  log(`read ${reason}: ${r.records.length} records, ${fmtDur(audio)} of audio in ${fmtDur(secs)}`);
  renderStretches();
  refreshStorage().catch(() => {});
}

function renderStretches() {
  const r = S.lastRead;
  const box = $('read-results');
  box.textContent = '';
  if (!r || !r.records.length) return;
  const gap = Math.max(1, Number($('gap').value) || 30);
  const stretches = groupStretches(r.records, gap);
  const all = { start: 0, end: 0, records: r.records, label: 'everything read' };
  for (const s of [...stretches, all]) {
    const frames = s.records.flatMap((x) => x.frames);
    const audio = frames.reduce((a, f) => a + opusPacketSamples48k(f), 0) / 48000;
    const li = document.createElement('li');
    const head = document.createElement('div');
    const when = s.label || (s.start ? `${fmtTime(new Date(s.start * 1000))} – ${fmtTime(new Date(s.end * 1000))}` : 'time unknown');
    head.textContent = `${when} · ${fmtDur(audio)} of audio · ${s.records.length} records`;
    const url = URL.createObjectURL(new Blob([buildOggOpus(frames)], { type: 'audio/ogg' }));
    const audioEl = document.createElement('audio');
    audioEl.controls = true; audioEl.preload = 'none'; audioEl.src = url;
    const a = document.createElement('a');
    a.href = url; a.textContent = 'download';
    a.download = `omi-pendant-${s.start || 'unknown'}.ogg`;
    const tb = document.createElement('button');
    tb.textContent = 'transcribe'; tb.style.marginLeft = '12px';
    tb.addEventListener('click', () => transcribeBlob(new Blob([buildOggOpus(frames)], { type: 'audio/ogg' }), when));
    li.append(head, audioEl, a, tb);
    box.append(li);
  }
}
$('gap').addEventListener('change', renderStretches);

// ---------- transcribe with Chrome (test) ----------
// The clip is decoded and played into a MediaStream; that stream's audio track is handed to
// SpeechRecognition.start(track). No microphone is requested by this page, so if Chrome
// asks for the microphone it has ignored the track. Nothing falls back silently.
const STT = { run: null };
function sttState(t) { $('stt-state').textContent = t; log(`chrome words: ${t}`); }
async function transcribeBlob(blob, label) {
  const engine = $('stt-engine').value;
  if (engine !== 'chrome') return transcribeWhisper(blob, label, engine);
  return transcribeChrome(blob, label);
}

// Whisper on the phone, in a worker. One run at a time; Stop ends the worker.
let whisperBusy = null;
async function transcribeWhisper(blob, label, model) {
  if (whisperBusy) { sttState(`still working on ${whisperBusy}; tap Stop first`); return; }
  const langSel = $('stt-lang').value;
  const language = langSel === 'auto' ? null : langSel.startsWith('zh') ? 'chinese' : 'english';
  const run = { label, cancelled: false };
  whisperBusy = label;
  STT.whisper = run;
  $('stt-stop').disabled = false;
  $('stt-words').textContent = '';
  const bar = $('stt-progress');
  const name = model.split('/')[1];
  try {
    sttState(`decoding ${label}…`);
    const { samples, seconds } = await to16kMono(blob);
    if (run.cancelled) return;
    sttState(`loading ${name} (the first time downloads it)…`);
    const files = new Map();
    const out = await whisperRun(model, samples, language, (ev) => {
      if (ev.type === 'progress' && ev.total) {
        files.set(ev.file, [ev.loaded, ev.total]);
        let a = 0, b = 0; for (const [l, t] of files.values()) { a += l; b += t; }
        bar.hidden = false; bar.value = a / b;
        $('stt-state').textContent = `downloading ${name}: ${fmtBytes(a)} of ${fmtBytes(b)}`;
      } else if (ev.type === 'loaded') {
        bar.hidden = true;
        sttState(`transcribing ${label} (${fmtDur(seconds)}, ${language || 'language detected by Whisper'}) on this phone…`);
      }
    });
    if (run.cancelled) return;
    const lines = out.chunks.length
      ? out.chunks.map((c) => `[${fmtDur(c.timestamp?.[0] ?? 0)}] ${c.text.trim()}`).join('\n')
      : (out.text || '').trim();
    $('stt-words').textContent = lines || '(no words)';
    sttState(`${label}: done · ${fmtDur(seconds)} of audio in ${fmtDur(out.seconds)} (${(seconds / Math.max(out.seconds, 0.001)).toFixed(1)}× real time) · ${name}`);
  } catch (e) {
    if (!run.cancelled) sttState(`${label}: failed: ${e.message || e}`);
  } finally {
    bar.hidden = true;
    whisperBusy = null;
    if (STT.whisper === run) STT.whisper = null;
    $('stt-stop').disabled = !STT.run;
  }
}

async function transcribeChrome(blob, label) {
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Rec) { sttState('this browser has no speech recognizer'); return; }
  if (STT.run) await stopTranscribe('replaced by a new clip');
  const lang = $('stt-lang').value === 'auto' ? 'en-US' : $('stt-lang').value;
  $('stt-words').textContent = '';
  sttState(`decoding ${label}…`);
  let ctx, buffer;
  try {
    ctx = new AudioContext();
    buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
  } catch (e) { sttState(`could not decode the clip: ${e.message || e}`); try { ctx?.close(); } catch {} return; }
  const dest = ctx.createMediaStreamDestination();
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(dest);
  if ($('stt-hear').checked) src.connect(ctx.destination);
  const track = dest.stream.getAudioTracks()[0];
  const run = { ctx, src, track, finals: [], interim: '', ended: false, label, lang, starts: 0, startedAt: 0, duration: buffer.duration };
  STT.run = run;
  $('stt-stop').disabled = false;
  const paint = () => { $('stt-words').textContent = run.finals.join(' ') + (run.interim ? ` ${run.interim}…` : ''); };
  const startRec = () => {
    const r = new Rec();
    r.lang = lang; r.continuous = true; r.interimResults = true;
    r.onresult = (e) => {
      run.interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript.trim();
        if (e.results[i].isFinal) { if (t) run.finals.push(t); } else run.interim += t;
      }
      paint();
    };
    r.onerror = (e) => { log(`chrome words: error ${e.error}${e.message ? ' ' + e.message : ''}`); if (e.error !== 'no-speech') run.lastError = e.error; };
    // Chrome stops after silence; start again while the clip is still playing.
    r.onend = () => {
      if (STT.run !== run) return;
      if (!run.ended && !run.lastError) { try { startRec(); } catch (e) { finishTranscribe(run, `could not start again: ${e.message || e}`); } return; }
      finishTranscribe(run, run.lastError ? `stopped: ${run.lastError}` : 'done');
    };
    run.rec = r;
    run.starts++;
    r.start(track); // throws if this Chrome does not take an audio track
  };
  try { startRec(); }
  catch (e) { finishTranscribe(run, `Chrome refused the audio track: ${e.name || ''} ${e.message || e}`); return; }
  src.onended = () => { run.ended = true; setTimeout(() => { try { run.rec?.stop(); } catch {} }, 1500); };
  src.start();
  run.startedAt = performance.now();
  sttState(`listening to ${label} (${fmtDur(buffer.duration)}, ${lang}); real time, so this takes as long as the clip`);
}
function finishTranscribe(run, why) {
  if (STT.run !== run) return;
  STT.run = null;
  $('stt-stop').disabled = true;
  try { run.src.stop(); } catch {}
  try { run.ctx.close(); } catch {}
  const words = run.finals.join(' ');
  if (!words && why === 'done') why = 'done, but no words came back (silence, wrong language, or Chrome ignored the clip)';
  sttState(`${run.label}: ${why} · ${words.length} characters · recognizer started ${run.starts}×`);
  $('stt-words').textContent = words;
}
async function stopTranscribe(why) {
  const run = STT.run;
  if (!run) return;
  run.ended = true;
  try { run.rec?.stop(); } catch {}
  finishTranscribe(run, why);
}
$('stt-stop').addEventListener('click', () => { if (STT.whisper) { STT.whisper.cancelled = true; whisperStop(); sttState(`${STT.whisper.label}: stopped by you`); } stopTranscribe('stopped by you'); });
$('stt-file').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) transcribeBlob(f, f.name); e.target.value = ''; });

setLiveState('off');
