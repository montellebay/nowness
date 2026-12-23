// One listening run: raw audio (always kept) + live words (best effort) + voice level.

import { log } from './reclog.js';

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

// iPhone and iPad: iOS 27 has an Apple bug where live words works once per app opening and then leaves the microphone
// silent for every later talk (WebKit fix "SpeechRecognition only works once per tab", github.com/WebKit/WebKit/pull/84786).
// Tested working on Safari 27.3.1 (Hoshun's iPhone, 2026-12-22). On any other iOS version live words stays off,
// so every talk still records; the app says why. Every browser on iOS uses Safari's engine; one that doesn't say its
// Safari version counts as older.
export const IOS_LIVE_WORDS_FROM = [27, 3, 1];
export function isIOS(ua, touchMac = false) {
  return /iPhone|iPad|iPod/.test(ua) || (touchMac && /Macintosh/.test(ua));
}
export function iosLiveWordsOk(ua) {
  const m = /Version\/(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(ua);
  if (!m) return false;
  const v = [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)];
  for (let i = 0; i < 3; i++) if (v[i] !== IOS_LIVE_WORDS_FROM[i]) return v[i] > IOS_LIVE_WORDS_FROM[i];
  return true;
}
const ua = navigator.userAgent || '';
const onIOS = isIOS(ua, navigator.maxTouchPoints > 1);
/** Live words would work here, but this iPhone needs a newer iOS first. */
export const liveWordsNeedsUpdate = !!SR && onIOS && !iosLiveWordsOk(ua);
export const liveWordsSupported = !!SR && !liveWordsNeedsUpdate;

function pickMime() {
  const opts = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
  return opts.find(m => window.MediaRecorder?.isTypeSupported?.(m)) || '';
}

// One microphone for the whole time the app is open.
// On iPhone, a home-screen app that stops its microphone and asks for it again gets one that sends only silence
// (bug report r_2shv66ez62cjzivzc3ru: every talk after the first had level 0 and a 5-byte recording).
// So the microphone is asked for once and kept between talks; each talk gets its own recorder on it.
// It is let go when the app goes to the background (releaseMic), and asked for again at the next talk.
// Only while live words runs: on iOS 27.2 with live words off (report r_ej565myargg3u1hom42p), the kept microphone
// gave silence on every second talk, while a fresh one worked each time. So a talk without live words lets the
// microphone go when it ends, and the next talk asks for a new one.
let mic = null;
const usable = s => s && s.getAudioTracks().length > 0 && s.getAudioTracks().every(t => t.readyState === 'live' && !t.muted);
async function getMic() {
  if (usable(mic)) { log('using the microphone already open'); return mic; }
  if (mic) { log('the open microphone was ended or muted: asking again'); releaseMic(); }
  log('asking for the microphone');
  let s;
  try {
    s = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (e) {
    log(`microphone refused: ${e?.name || ''} ${e?.message || e}`);
    throw e;
  }
  for (const tr of s.getAudioTracks()) {
    log(`mic track: "${tr.label}" state=${tr.readyState} muted=${tr.muted} enabled=${tr.enabled}`);
    tr.addEventListener('mute', () => log('mic track muted'));
    tr.addEventListener('unmute', () => log('mic track unmuted'));
    tr.addEventListener('ended', () => log('mic track ended'));
  }
  return (mic = s);
}
export function releaseMic() {
  if (!mic) return;
  mic.getTracks().forEach(t => t.stop());
  mic = null;
  log('microphone let go');
}

export class Listening {
  constructor({ lang = navigator.language || 'en-US', liveWords = true, onWords, onLevel, onState, onNote } = {}) {
    Object.assign(this, { lang, liveWords, onWords, onLevel, onState, onNote });
    this.state = 'idle';
    this.chunks = [];
    this.marks = [];
    this.segs = [];       // one list per recognizer run: [{t, text, final, lang}], t = ms into the recording
    this.runStart = 0;
  }

  // What has been heard so far, as phrases in the order heard.
  // Some phones repeat earlier phrases inside later ones; the repeated part is dropped here.
  get words() {
    const out = [];
    let prev = '';
    for (const seg of this.segs) {
      if (!seg.cont) prev = '';   // a fresh list on the same phone may repeat the phrase before it
      for (const w of seg) {
        if (!w || !w.text) continue;
        const raw = w.text;
        const start = prev && raw.toLowerCase().startsWith(prev.toLowerCase()) ? prev.length : 0;
        prev = raw;
        const piece = raw.slice(start).trim();
        if (piece) out.push({ t: w.t, text: piece, final: w.final, lang: w.lang });
      }
    }
    return out;
  }

  // Milliseconds of audio recorded so far.
  now() { return this.state === 'on' ? performance.now() - this.runStart : this.duration || 0; }

  async start() {
    this.stream = await getMic();
    this.startedAt = Date.now();
    const mime = pickMime();
    this.rec = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
    this.mime = this.rec.mimeType || mime || 'audio/webm';
    this.bytes = 0;
    this.rec.ondataavailable = e => {
      if (!e.data.size) return;
      if (!this.chunks.length) log(`recorder: first audio, ${e.data.size} bytes`);
      this.chunks.push(e.data);
      this.bytes += e.data.size;
    };
    this.rec.onstart = () => log(`recorder started (${this.mime})`);
    this.rec.onerror = e => log(`recorder error: ${e?.error?.name || ''} ${e?.error?.message || ''}`);
    this.rec.start(1000);
    this.runStart = performance.now();
    this.state = 'on';
    this.level();
    this.wake();
    if (this.liveWords && liveWordsSupported) this.listen();
    this.onState?.(this.state);
  }

  // Switch the live-words language mid-talk (the recording itself is unaffected).
  // The old recognizer is let go fully before the new one starts: phones only allow one at a time.
  async setLang(lang) {
    this.lang = lang;
    if (this.state !== 'on' || !this.liveWords || !liveWordsSupported) return;
    const ticket = this.switching = {};
    await this.stopListening();
    if (this.switching !== ticket || this.state !== 'on') return;
    this.srFailed = null;
    this.listen();
  }

  // Ends the run. Resolves with {blob, mime, startedAt, duration, marks, words}.
  stop() {
    if (this.state === 'idle' || this.state === 'done') return Promise.resolve(null);
    const duration = this.duration = Math.round(this.now());
    this.state = 'done';
    // The recognizer may still be finishing the last words: wait for it, at most 1 second, then keep exactly what it gave.
    log(`stop touched after ${duration}ms · loudest voice level ${(this.peak || 0).toFixed(2)}`);
    const settled = this.stopListening();
    cancelAnimationFrame(this.raf);
    this.ctx?.close().catch(() => {});
    this.lock?.release?.().catch(() => {});
    return new Promise(resolve => {
      this.rec.onstop = async () => {
        log(`recorder stopped: ${this.chunks.length} pieces, ${this.bytes || 0} bytes`);
        // With live words, the microphone stays open for the next talk; without, it is let go (see getMic).
        if (!(this.liveWords && liveWordsSupported)) releaseMic();
        const blob = new Blob(this.chunks, { type: this.mime });
        await settled;
        log(`talk put away: ${this.words.length} phrases heard`);
        // Let the last interim phrase count: it is all we heard.
        const words = this.words;
        resolve({ blob, mime: this.mime, startedAt: this.startedAt, duration, marks: this.marks, words });
        this.onState?.(this.state);
      };
      this.rec.state === 'inactive' ? this.rec.onstop() : this.rec.stop();
    });
  }

  // --- live words (Web Speech API). Phrases are timed by when we first heard them.
  listen() {
    const r = new SR();
    r.lang = this.lang;
    r.continuous = true;
    r.interimResults = true;
    let mine = [];
    this.segs.push(mine);
    let results = 0;
    r.onstart = () => log(`live words: started (${r.lang})`);
    r.onaudiostart = () => log('live words: hearing audio');
    r.onsoundstart = () => log('live words: sound');
    r.onspeechstart = () => log('live words: speech');
    r.onnomatch = () => log('live words: no match');
    r.onresult = e => {
      if (!results++) log('live words: first words');
      // A result already final never changes. Some phones (Chrome on Android) start a fresh list for each phrase
      // instead of growing one; writing over it would leave only the last phrase. Keep what came before.
      if (mine[e.resultIndex]?.final) {
        mine = Object.assign([], { cont: true });
        this.segs.push(mine);
      }
      const from = e.resultIndex;
      for (let i = from; i < e.results.length; i++) {
        const res = e.results[i];
        const t = mine[i]?.t ?? Math.max(0, Math.round(this.now()) - 1200);
        mine[i] = { t, text: res[0].transcript, final: res.isFinal, lang: r.lang };
      }
      this.onWords?.(this.words);
    };
    r.onerror = e => {
      log(`live words: error ${e.error}${e.message ? ' · ' + e.message : ''}`);
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      this.srFailed = e.error;
      this.onNote?.(e.error === 'not-allowed' || e.error === 'service-not-allowed'
        ? 'Live words are off on this phone. Your voice is still being kept.'
        : 'Live words paused. Your voice is still being kept.');
    };
    // Recognizers stop on their own after silence; quietly start again while we are listening.
    r.onend = () => {
      log(`live words: ended (${results} results)`);
      if (this.sr !== r) return;
      if (this.state === 'on' && !this.srFailed) {
        mine = [];
        this.segs.push(mine);
        log('live words: starting again');
        try { this.startRecognizer(r); } catch (e) { log(`live words: could not start again: ${e?.name || ''} ${e?.message || e}`); }
      }
    };
    this.sr = r;
    this.startRecognizer(r);
  }

  startRecognizer(r) {
    // Newer Chrome can listen to our own mic track, so recording and live words don't fight over the mic.
    const track = this.stream.getAudioTracks()[0];
    try { r.start(track); } catch { r.start(); }
    log('live words: asked to start');
  }

  stopListening() {
    const r = this.sr;
    this.sr = null;
    if (!r) return Promise.resolve();
    return new Promise(resolve => {
      const prev = r.onend;
      const t = setTimeout(() => { log('live words: not ended after 1 s, moving on'); resolve(); }, 1000);
      r.onend = e => { clearTimeout(t); prev?.call(r, e); resolve(); };
      log('live words: asked to stop');
      try { r.stop(); } catch (e) { log(`live words: stop failed: ${e?.name || ''} ${e?.message || e}`); clearTimeout(t); resolve(); }
    });
  }

  // --- voice level for the breathing sun
  level() {
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      log(`voice level: audio context ${this.ctx.state}`);
      this.ctx.onstatechange = () => log(`voice level: audio context ${this.ctx.state}`);
      const src = this.ctx.createMediaStreamSource(this.stream);
      const an = this.ctx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      const buf = new Uint8Array(an.fftSize);
      let smooth = 0;
      const tick = () => {
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += ((v - 128) / 128) ** 2;
        const rms = Math.sqrt(sum / buf.length);
        smooth = smooth * 0.8 + Math.min(1, rms * 4) * 0.2;
        if (this.state === 'on' && smooth > (this.peak || 0)) this.peak = smooth;
        this.onLevel?.(this.state === 'on' ? smooth : 0);
        this.raf = requestAnimationFrame(tick);
      };
      tick();
    } catch (e) { log(`voice level: none (${e?.name || e})`); }
  }

  async wake() {
    try { this.lock = await navigator.wakeLock?.request('screen'); } catch {}
  }
}
