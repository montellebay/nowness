// Scores how likely each 32 ms of 16 kHz audio is speech (Silero VAD, MIT, 2 MB), off the page's main thread.
import { AutoModel, Tensor } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';

const WINDOW = 512, BEFORE = 64; // the model wants each window with the 64 samples before it
onmessage = async ({ data: samples }) => {
  try {
    const model = await AutoModel.from_pretrained('onnx-community/silero-vad', { config: { model_type: 'custom' }, dtype: 'fp32', device: 'wasm' });
    const sr = new Tensor('int64', [16000n], []);
    let state = new Tensor('float32', new Float32Array(256), [2, 1, 128]);
    const scores = new Float32Array(Math.ceil(samples.length / WINDOW));
    for (let i = 0; i < scores.length; i++) {
      const at = i * WINDOW, input = new Float32Array(BEFORE + WINDOW);
      const from = Math.max(0, at - BEFORE);
      input.set(samples.subarray(from, at + WINDOW), BEFORE - (at - from));
      const out = await model({ input: new Tensor('float32', input, [1, BEFORE + WINDOW]), sr, state });
      state = out.stateN;
      scores[i] = out.output.data[0];
    }
    postMessage({ scores });
  } catch (e) { postMessage({ error: String(e?.message || e) }); }
};
