// Whisper on this device. The language is always given: left to detect it, Whisper answered Chinese audio with
// only the word "Chinese" (tested 2026-12-21).
import { buildOggOpus } from '../omi-lab/protocol.js';
import { whisperRun, whisperStop } from '../omi-lab/whisper.js';
import { macRun } from './mac.js';
import { between, longSilences } from './silence.js';

export const MAC = 'mac/whisper-large-v3';
export const MODELS = { 'onnx-community/whisper-base': 'Whisper base', 'onnx-community/whisper-small': 'Whisper small', [MAC]: 'Whisper large (my Mac)' };
export const LANGUAGES = { english: 'English', chinese: 'Chinese' };

export const audioFile = (frames) => new Blob([buildOggOpus(frames)], { type: 'audio/ogg' });

// Decoded straight to the 16 kHz Whisper needs, so long recordings take a third of the memory.
export async function decode(frames) {
  return (await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await audioFile(frames).arrayBuffer())).getChannelData(0);
}

// The waveform: the loudest sample in each of `n` equal stretches, 0..255. 20 a second, so it can be zoomed.
export const peakCount = (seconds) => Math.max(1000, Math.ceil(seconds * 20));
export function peaksOf(samples, n) {
  const out = new Uint8Array(n);
  const per = samples.length / n;
  for (let i = 0; i < n; i++) {
    let max = 0;
    for (let j = Math.floor(i * per), end = Math.min(samples.length, Math.floor((i + 1) * per)); j < end; j++) {
      const v = Math.abs(samples[j]); if (v > max) max = v;
    }
    out[i] = Math.min(255, Math.round(max * 255));
  }
  return out;
}

// The long silences in decoded audio (see silence.js). Its own worker each time, so it never waits for Whisper.
export function findSilences(samples, seconds, signal) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./speech-worker.js', import.meta.url), { type: 'module' });
    const end = (fn, v) => { w.terminate(); fn(v); };
    signal?.addEventListener('abort', () => end(reject, new Error('stopped')), { once: true });
    w.onmessage = ({ data }) => (data.scores ? end(resolve, longSilences(data.scores, seconds)) : end(reject, new Error(data.error)));
    w.onerror = (e) => end(reject, new Error(e.message || 'the speech detector did not load'));
    w.postMessage(samples);
  });
}

// Whisper makes words up in long silences, so it only gets the audio between them, one stretch at a time.
// `silences`: already known, or null to find them first.
let running = null;
export function stopTranscribing() { running?.abort(); whisperStop(); }
export async function transcribe(frames, { model, language, seconds, silences, onEvent }) {
  if (!MODELS[model] || !LANGUAGES[language]) throw new Error('pick a model and a language first');
  const { signal } = running = new AbortController();
  const samples = await decode(frames);
  onEvent?.({ type: 'decoded', peaks: peaksOf(samples, peakCount(seconds)) });
  if (!silences) { silences = await findSilences(samples, seconds, signal); onEvent?.({ type: 'silences', silences }); }
  const parts = between(silences, seconds);
  const chunks = [];
  let took = 0;
  for (const [i, [from, to]] of parts.entries()) {
    if (signal.aborted) throw new Error('stopped');
    onEvent?.({ type: 'part', n: i + 1, of: parts.length });
    const part = samples.slice(Math.round(from * 16000), Math.round(to * 16000));
    const out = model === MAC ? await macRun(part, language, { signal, onEvent }) : await whisperRun(model, part, language, onEvent);
    took += out.seconds;
    for (const c of out.chunks) chunks.push({ text: c.text, timestamp: c.timestamp.map((t) => (Number.isFinite(t) ? Math.min(t + from, to) : null)) });
  }
  return { text: chunks.map((c) => c.text).join('').trim(), chunks, took };
}
