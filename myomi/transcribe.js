// Whisper on this device. The language is always given: left to detect it, Whisper answered Chinese audio with
// only the word "Chinese" (tested 2026-12-21).
import { buildOggOpus } from '../omi-lab/protocol.js';
import { whisperRun, whisperStop } from '../omi-lab/whisper.js';

export const MODELS = { 'onnx-community/whisper-base': 'Whisper base', 'onnx-community/whisper-small': 'Whisper small' };
export const LANGUAGES = { english: 'English', chinese: 'Chinese' };
export const stopTranscribing = whisperStop;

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

export async function transcribe(frames, { model, language, peaks, onEvent }) {
  if (!MODELS[model] || !LANGUAGES[language]) throw new Error('pick a model and a language first');
  const samples = await decode(frames);
  onEvent?.({ type: 'decoded', peaks: peaksOf(samples, peaks) }); // before the samples move to the worker
  const out = await whisperRun(model, samples, language, onEvent);
  return { text: (out.text || '').trim(), chunks: out.chunks, took: out.seconds };
}
