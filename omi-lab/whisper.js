// In-browser Whisper. The model runs in a worker (whisper-worker.js); the first use downloads it
// once and the browser keeps it. Stop ends the worker, which really stops the work.
let worker = null;
let nextId = 1;

export async function to16kMono(blob) {
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * 16000)), 16000);
    const src = off.createBufferSource();
    src.buffer = decoded;
    src.connect(off.destination);
    src.start();
    const out = await off.startRendering();
    return { samples: out.getChannelData(0), seconds: decoded.duration };
  } finally { ctx.close(); }
}

// language: 'english', 'chinese', or null to let Whisper detect it.
// onEvent gets {type:'progress', file, loaded, total} and {type:'loaded'}.
export function whisperRun(model, samples, language, onEvent) {
  if (!worker) worker = new Worker(new URL('./whisper-worker.js', import.meta.url), { type: 'module' });
  const id = nextId++;
  const w = worker;
  return new Promise((resolve, reject) => {
    w.onmessage = ({ data }) => {
      if (data.type === 'progress' || data.type === 'loaded') { onEvent?.(data); return; }
      if (data.id !== id) return;
      if (data.type === 'result') resolve(data); else reject(new Error(data.message));
    };
    w.onerror = (e) => reject(new Error(e.message || 'worker failed'));
    w.postMessage({ id, model, samples, language });
  });
}

export function whisperStop() {
  if (worker) { worker.terminate(); worker = null; }
}
