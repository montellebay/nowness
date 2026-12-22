// Handing a clip to Nowness: it goes into the inbox Nowness keeps for things shared into it (IndexedDB "nowness-share", also
// named in ../sw.js and ../js/main.js; both apps are on the same site). Nowness makes the card when it opens at #shared, and
// only then takes the entry out. So: entry there = waiting, entry gone = card made.
const INBOX_DB = 'nowness-share';

function inbox(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(INBOX_DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('inbox', { autoIncrement: true });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const t = open.result.transaction('inbox', mode, { durability: 'strict' });
      let out;
      fn(t.objectStore('inbox'), (v) => { out = v; });
      t.oncomplete = () => { open.result.close(); resolve(out); };
      t.onabort = () => { open.result.close(); reject(t.error || new Error('the save was undone')); };
    };
  });
}

// The ids of clips still waiting for Nowness.
export const waiting = () => inbox('readonly', (s, done) => { s.getAll().onsuccess = (e) => done(new Set(e.target.result.map((x) => x?.clip?.id).filter(Boolean))); });

// A transcript as Nowness's phrases: { t (ms into the clip), text, lang }. `show` gives the words as this app shows them.
export function phrasesOf(t, show, traditional) {
  const lang = t.language === 'chinese' ? (traditional ? 'zh-TW' : 'zh-CN') : 'en-US';
  const timed = t.chunks?.length && t.chunks.every((c) => Number.isFinite(c.timestamp?.[0]));
  return (timed ? t.chunks.map((c) => ({ t: Math.round(c.timestamp[0] * 1000), text: c.text })) : [{ t: 0, text: t.text }])
    .map((p) => ({ t: p.t, text: show(p.text).trim(), lang })).filter((p) => p.text);
}

export async function handOver({ file, startedAt, phrases }) {
  const id = crypto.randomUUID();
  await inbox('readwrite', (s) => { s.add({ at: Date.now(), files: [file], title: '', text: '', url: '', clip: { id, startedAt, phrases } }); });
  return id;
}
