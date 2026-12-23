// Chinese words shown in Traditional characters (OpenCC, Taiwan standard: characters only, no words swapped for local ones).
// Only what is shown and copied is converted. The saved words stay as Whisper wrote them, so this can be switched any time.
let convert = null, loading = null;

// Loads the dictionary (about 450 KB over the network) the first time it is needed.
export function loadTraditional() {
  loading ||= import('./vendor/opencc-js/cn2t.js')
    .then((m) => { convert = m.Converter({ from: 'cn', to: 'tw' }); })
    .catch((e) => { loading = null; throw e; });
  return loading;
}

export const inScript = (text, language, traditional) => (traditional && language === 'chinese' && convert ? convert(text) : text);

const done = new Map(); // transcript id -> { text, shown }
export function shownText(t, traditional) {
  if (!traditional || t.language !== 'chinese' || !convert) return t.text;
  let d = done.get(t.id);
  if (d?.text !== t.text) done.set(t.id, d = { text: t.text, shown: inScript(t.text, t.language, true) });
  return d.shown;
}
