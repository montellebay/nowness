// Optional: read the words in a photo with Claude (signs, pages, handwriting, 中文 and English).
// Runs only when asked. The photo itself is never changed; the words are kept beside it as their own layer.
// The API key stays in this browser's storage and is sent only to api.anthropic.com.

const SDK_URL = './vendor/anthropic-sdk.js';  // @anthropic-ai/sdk 1.16.0, bundled with esbuild so it works offline
export const MODEL = 'claude-opus-5-5';
const NONE = '∅';

const SYSTEM = `You read the words that appear in a photo: signs, pages, screens, labels, handwriting.
Write out exactly the text you can see, in its original language and script (Chinese stays Chinese, English stays English), keeping line breaks where they carry meaning.
Do not translate, describe the picture, explain, or add anything that is not written in it. If a word is unreadable, write [?] in its place.
If the photo holds no readable words, reply with only ${NONE}`;

// Shrink big photos before sending: plenty for reading, far cheaper.
async function toJpegBase64(blob, max = 1568) {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const out = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
  const buf = new Uint8Array(await out.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

// Returns the words in the photo ('' when there are none).
export async function readPhoto(blob, apiKey) {
  const { default: Anthropic } = await import(SDK_URL);
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  const msg = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: 'low' },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await toJpegBase64(blob) } },
        { type: 'text', text: 'Read the words in this photo.' },
      ],
    }],
  });
  if (msg.stop_reason === 'refusal') throw new Error('Claude declined to read this one.');
  const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
  return text === NONE ? '' : text;
}
