// One listening run: raw audio (always kept) + live words (best effort) + voice level.

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const liveWordsSupported = !!SR;

function pickMime() {
  const opts = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
  return opts.find(m => window.MediaRecorder?.isTypeSupported?.(m)) || '';
}

export class Listening {
  constructor({ lang = navigator.language || 'en-US', liveWords = true, onWords, onLevel, onState, onNote } = {}) {
    Object.assign(this, { lang, liveWords, onWords, onLevel, onState, onNote });
    this.state = 'idle';
    this.chunks = [];
    this.marks = [];
    this.segs = [];       // one list per recognizer run: [{t, text, final, lang}], t = ms of active (unpaused) audio
    this.activeMs = 0;
    this.runStart = 0;
  }

  // What has been heard so far, as phrases in time order.
  // Some phones repeat earlier phrases inside later ones (dropped here), and some keep one phrase
  // growing for a long time (split at each cut, so words said after a photo come after it).
  get words() {
    const out = [];
    let prev = '';
    for (const seg of this.segs) {
      if (!seg.cont) prev = '';   // a fresh list on the same phone may repeat the phrase before it
      for (const w of seg) {
        if (!w || !w.text) continue;
        const raw = w.text;
        let start = prev && raw.toLowerCase().startsWith(prev.toLowerCase()) ? prev.length : 0;
        prev = raw;
        let t = w.t;
        const push = end => {
          const piece = raw.slice(start, end).trim();
          if (piece) out.push({ t, text: piece, final: w.final, lang: w.lang });
        };
        for (const c of w.cuts || []) {
          const end = Math.min(Math.max(c.len, start), raw.length);
          push(end);
          start = end;
          t = Math.max(t, c.t);
        }
        push(raw.length);
      }
    }
    return out;
  }

  // Draw a line at this moment: whatever is heard from here on is placed after it.
  cut(t = Math.round(this.now())) {
    this.lastCut = t;
    const seg = this.segs[this.segs.length - 1];
    const last = seg?.[seg.length - 1];
    if (last) (last.cuts ||= []).push({ len: last.text.length, t });
  }

  // Milliseconds of audio recorded so far, excluding pauses.
  now() { return this.activeMs + (this.state === 'on' ? performance.now() - this.runStart : 0); }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.startedAt = Date.now();
    const mime = pickMime();
    this.rec = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
    this.mime = this.rec.mimeType || mime || 'audio/webm';
    this.rec.ondataavailable = e => e.data.size && this.chunks.push(e.data);
    this.rec.start(1000);
    this.runStart = performance.now();
    this.state = 'on';
    this.level();
    this.wake();
    if (this.liveWords && SR) this.listen();
    this.onState?.(this.state);
  }

  pause() {
    if (this.state !== 'on') return;
    this.activeMs += performance.now() - this.runStart;
    this.rec.pause();
    this.state = 'paused';
    this.stopping = this.stopListening();
    this.onState?.(this.state);
  }

  async resume() {
    if (this.state !== 'paused') return;
    this.rec.resume();
    this.runStart = performance.now();
    this.state = 'on';
    await this.stopping;
    if (this.liveWords && SR && this.state === 'on' && !this.sr) this.listen();
    this.onState?.(this.state);
  }

  mark() { this.marks.push(Math.round(this.now())); }

  // Switch the live-words language mid-talk (the recording itself is unaffected).
  // The old recognizer is let go fully before the new one starts: phones only allow one at a time.
  async setLang(lang) {
    this.lang = lang;
    if (this.state !== 'on' || !this.liveWords || !SR) return;
    const ticket = this.switching = {};
    await this.stopListening();
    if (this.switching !== ticket || this.state !== 'on') return;
    this.srFailed = null;
    this.listen();
  }

  // Ends the run. Resolves with {blob, mime, startedAt, duration, marks, words}.
  stop() {
    if (this.state === 'idle' || this.state === 'done') return Promise.resolve(null);
    const duration = Math.round(this.now());
    this.state = 'done';
    this.stopListening();
    cancelAnimationFrame(this.raf);
    this.ctx?.close().catch(() => {});
    this.lock?.release?.().catch(() => {});
    return new Promise(resolve => {
      this.rec.onstop = () => {
        this.stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(this.chunks, { type: this.mime });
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
    r.onresult = e => {
      // A result already final never changes. Some phones (Chrome on Android) start a fresh list for each phrase
      // instead of growing one; writing over it would leave only the last phrase. Keep what came before.
      if (mine[e.resultIndex]?.final) {
        mine = Object.assign([], { cont: true });
        this.segs.push(mine);
      }
      const from = e.resultIndex;
      for (let i = from; i < e.results.length; i++) {
        const res = e.results[i];
        const t = mine[i]?.t ?? Math.max(this.lastCut || 0, Math.round(this.now()) - 1200);
        mine[i] = { t, text: res[0].transcript, final: res.isFinal, lang: r.lang, cuts: mine[i]?.cuts };
      }
      this.onWords?.(this.words);
    };
    r.onerror = e => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      this.srFailed = e.error;
      this.onNote?.(e.error === 'not-allowed' || e.error === 'service-not-allowed'
        ? 'Live words are off on this phone. Your voice is still being kept.'
        : 'Live words paused. Your voice is still being kept.');
    };
    // Recognizers stop on their own after silence; quietly start again while we are listening.
    r.onend = () => {
      if (this.sr !== r) return;
      if (this.state === 'on' && !this.srFailed) {
        mine = [];
        this.segs.push(mine);
        try { this.startRecognizer(r); } catch { /* give up quietly */ }
      }
    };
    this.sr = r;
    this.startRecognizer(r);
  }

  startRecognizer(r) {
    // Newer Chrome can listen to our own mic track, so recording and live words don't fight over the mic.
    const track = this.stream.getAudioTracks()[0];
    try { r.start(track); } catch { r.start(); }
  }

  stopListening() {
    const r = this.sr;
    this.sr = null;
    if (!r) return Promise.resolve();
    return new Promise(resolve => {
      const prev = r.onend;
      const t = setTimeout(resolve, 800);
      r.onend = e => { clearTimeout(t); prev?.call(r, e); resolve(); };
      try { r.stop(); } catch { clearTimeout(t); resolve(); }
    });
  }

  // --- voice level for the breathing sun
  level() {
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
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
        this.onLevel?.(this.state === 'on' ? smooth : 0);
        this.raf = requestAnimationFrame(tick);
      };
      tick();
    } catch { /* no level, no problem */ }
  }

  async wake() {
    try { this.lock = await navigator.wakeLock?.request('screen'); } catch {}
  }
}
