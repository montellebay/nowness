// The owner's Mac as a transcriber: Whisper large-v3 behind a private address only their own devices reach (mac/server.py).
// The address is kept on this device only. The Mac gets the audio between long silences, as plain 16 kHz samples.
const KEY = 'myomi.mac';
const LANG = { english: 'en', chinese: 'zh' };
const PATIENCE = 60000; // how long the Mac may stay silent before giving up; a phone changes networks, a Mac dozes

export const macAddress = () => localStorage.getItem(KEY) || '';
export function setMacAddress(text) {
  const t = text.trim();
  if (!t) { localStorage.removeItem(KEY); return ''; }
  let u;
  try { u = new URL(t.includes('://') ? t : `https://${t}`); } catch { throw new Error('that is not a web address'); }
  if (u.protocol !== 'https:' && u.hostname !== 'localhost') throw new Error('the address has to start with https://');
  localStorage.setItem(KEY, u.origin);
  return u.origin;
}

class Unreachable extends Error { constructor() { super('your Mac did not answer. Is it awake, and is Tailscale on for both?'); this.unreachable = true; } }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// One request. A network failure throws Unreachable; an answer that says no throws what the Mac said.
async function ask(path, { signal, timeout = 10000, ...options } = {}) {
  let r;
  try {
    r = await fetch(macAddress() + path, { ...options, headers: { 'X-MyOmi': '1', ...options.headers }, cache: 'no-store',
      signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(signal ? [signal] : [])]) });
  } catch { if (signal?.aborted) throw new Error('stopped'); throw new Unreachable(); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `the Mac answered ${r.status}`);
  return body;
}

export async function macStatus() {
  const s = await ask('/status');
  if (s.app !== 'myomi-mac') throw new Error('something else answers at that address');
  return s;
}

function pcm(samples) {
  const out = new DataView(new ArrayBuffer(samples.length * 2));
  for (let i = 0; i < samples.length; i++) out.setInt16(i * 2, Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32768))), true);
  return out.buffer;
}

// The same shape as whisperRun: { chunks: [{ text, timestamp: [from, to] }], seconds }.
export async function macRun(samples, language, { signal, onEvent } = {}) {
  await macStatus(); // a quick no when the Mac is off, before anything is sent
  const path = `/jobs/${crypto.randomUUID()}`, body = pcm(samples);
  // The id is ours, so sending again after a lost answer cannot make a second job.
  const patient = async (fn) => {
    for (let since = 0; ;) {
      try { return await fn(); } catch (e) {
        since ||= Date.now();
        if (!e.unreachable || Date.now() - since > PATIENCE) throw e;
      }
      await wait(2000);
    }
  };
  try {
    onEvent?.({ type: 'sending' });
    await patient(() => ask(`${path}?language=${LANG[language]}`, { method: 'PUT', body, signal, timeout: 600000, headers: { 'Content-Type': 'application/octet-stream' } }));
    onEvent?.({ type: 'loaded' });
    for (;;) {
      const j = await patient(() => ask(path, { signal }));
      if (j.state === 'failed') throw new Error(`the Mac could not do it: ${j.error}`);
      if (j.state === 'done') return { chunks: j.segments.map(([from, to, text]) => ({ text, timestamp: [from, to] })), seconds: j.seconds };
      await wait(1000);
    }
  } finally { ask(path, { method: 'DELETE' }).catch(() => {}); } // done, failed or stopped: the Mac forgets it
}
