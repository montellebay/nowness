// Optional "tidy" layer with Claude. Claude does not hear audio: it only reads the words
// we already have and gives back a cleaner copy. The original words are always kept.
// The API key stays in this browser's storage and is sent only to api.anthropic.com.

const SDK_URL = 'https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.16.0/+esm';
export const MODEL = 'claude-opus-5-5';

const SYSTEM = `You tidy a spoken, free-form thinking session that a speech recognizer wrote down.
Keep the speaker's own words, voice and order. Fix obvious mis-hearings only when the context makes the intended word clear.
Remove filler sounds (um, uh, like as filler) and false starts, add punctuation, and break it into paragraphs where the thought turns.
Do not summarize, add, explain, title or organize. If a passage is unclear, keep it as heard.
Reply with the tidied text only.`;

export async function tidy(text, apiKey) {
  const { default: Anthropic } = await import(SDK_URL);
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  const msg = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: 'low' },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    messages: [{ role: 'user', content: text }],
  });
  if (msg.stop_reason === 'refusal') throw new Error('Claude declined to tidy this one.');
  return msg.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
}
