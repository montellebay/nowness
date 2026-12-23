// Runs Whisper (transformers.js) off the page's main thread, so the page stays responsive.
const TRANSFORMERS = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';
const pipes = new Map();

async function load(model) {
  if (pipes.has(model)) return pipes.get(model);
  const { pipeline } = await import(TRANSFORMERS);
  const p = await pipeline('automatic-speech-recognition', model, {
    // 8-bit weights on the CPU (WebAssembly): the same on every phone.
    dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
    device: 'wasm',
    progress_callback: (e) => { if (e.status === 'progress') postMessage({ type: 'progress', file: e.file, loaded: e.loaded, total: e.total }); },
  });
  pipes.set(model, p);
  return p;
}

onmessage = async ({ data }) => {
  const { id, model, samples, language } = data;
  try {
    const pipe = await load(model);
    postMessage({ type: 'loaded', id });
    const opts = { task: 'transcribe', chunk_length_s: 30, stride_length_s: 5, return_timestamps: true };
    if (language) opts.language = language;
    const t0 = performance.now();
    const out = await pipe(samples, opts);
    postMessage({ type: 'result', id, text: out.text, chunks: out.chunks || [], seconds: (performance.now() - t0) / 1000 });
  } catch (e) {
    postMessage({ type: 'error', id, message: String(e?.message || e) });
  }
};
