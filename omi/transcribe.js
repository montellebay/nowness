// Whisper on this device. The language is always given: left to detect it, Whisper answered Chinese audio with
// only the word "Chinese" (Hoshun's test, 2026-12-21).
import { buildOggOpus } from '../omi-lab/protocol.js';
import { whisperRun, whisperStop } from '../omi-lab/whisper.js';
import { recordsOf } from './sync.js';

export const MODELS = { 'onnx-community/whisper-base': 'Whisper base', 'onnx-community/whisper-small': 'Whisper small' };
export const LANGUAGES = { english: 'English', chinese: 'Chinese' };
export const stopTranscribing = whisperStop;

export const audioFile = (parts) => new Blob([buildOggOpus(parts.flatMap(recordsOf).flatMap((r) => r.frames))], { type: 'audio/ogg' });

export async function transcribe(parts, { model, language, onEvent }) {
  if (!MODELS[model] || !LANGUAGES[language]) throw new Error('pick a model and a language first');
  // Decoded straight to the 16 kHz Whisper needs, so long recordings take a third of the memory.
  const audio = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await audioFile(parts).arrayBuffer());
  onEvent?.({ type: 'decoded' });
  const out = await whisperRun(model, audio.getChannelData(0), language, onEvent);
  return { text: (out.text || '').trim(), chunks: out.chunks, took: out.seconds };
}
