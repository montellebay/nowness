// The cover in the vibe editor: the app's own screen, not a drawing of it. A frame the size of the phone holds a copy of
// the card's markup (index.html) with the app's own stylesheet, dressed by the same code (dress, js/templates.js),
// so what is seen here is what the app will show. Over it lie the outlines of the parts that can be changed.
import { dress } from './templates.js';

// What can be touched on each screen: [part, the element it is, its tag (some share the tag of a neighbour)]
const BAR = [['photo', 'photoBtn'], ['talk', 'talkBtn'], ['write', 'writeBtn', 'buttons']];
const PARTS = {
  cover: [['title', 'title', 'title'], ['call', 'hint', 'prompt'], ...BAR, ['earlier', 'earlierTab']],
  card: [['title', 'vibeLine', 'title'], ['words', 'words', 'your words'], ...BAR, ['settle', 'settleBtn'], ['earlier', 'earlierTab']],
  talk: [['title', 'vibeLine', 'title'], ['words', 'words', 'your words'], ['photo', 'photoBtn'], ['listening', 'listen', 'buttons']],
};
const SAMPLE = '<section class="clip"><div class="clipwords"><p><span class="ph">So I was thinking about the river this morning. </span><span class="ph" lang="zh-Hant">河邊的風很輕。</span></p></div></section>';

const CSS = `
  body { transition: none; overflow: hidden; }
  #card { pointer-events: none; user-select: none; -webkit-user-select: none; padding-top: calc(var(--it, 0px) + 28px); padding-bottom: calc(var(--ib, 0px) + 18px); }
  html[data-paint='1'] .scene::after { height: calc(var(--ib, 0px) + 110px); }
  #marks { position: fixed; inset: 0; z-index: 5; }
  #marks button { position: absolute; margin: 0; padding: 0; background: none; border: calc(2px * var(--inv)) dashed #fff; border-radius: calc(12px * var(--inv)); filter: drop-shadow(0 0 1.5px #000c); }
  #marks .round { border-radius: 999px; }
  #marks button[data-part=pic] { inset: 0; border-color: transparent; filter: none; border-radius: 26px; cursor: default; }
  #marks span { position: absolute; right: 2px; bottom: 100%; translate: 0 calc(5px * var(--inv)); padding: 0 calc(8px * var(--inv)); border-radius: 99px; background: #fff; color: #1d2023; font: 500 calc(13px * var(--inv))/1.5 'Instrument Sans', system-ui, sans-serif; white-space: nowrap; }
  #marks [data-part=title] span { left: 2px; right: auto; }
  #marks [data-part=pic] span { top: 38%; right: 12px; bottom: auto; box-shadow: 0 1px 4px #0006; }
  #marks.busy button:not([aria-pressed=true]) { opacity: .45; }
  #marks.busy button:not([aria-pressed=true]) span { display: none; }
  #marks button[aria-pressed=true] { border-style: solid; border-color: #fff; border-width: calc(3px * var(--inv)); }`;

export function makeCover(host, onPick, onReady) {
  const frame = Object.assign(document.createElement('iframe'), { title: 'The cover you are making. Touch a part to change it.' });
  frame.srcdoc = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><base href="${document.baseURI.split('#')[0]}"><link rel="stylesheet" href="styles.css"><style>${CSS}</style></head><body></body></html>`;
  let doc = null, now = null, gone = false;
  const watch = new ResizeObserver(() => outline());
  frame.onload = () => {
    if (gone) return;
    doc = frame.contentDocument;
    // The app's fonts, and the font files it already has.
    for (const l of document.querySelectorAll('head link[rel=stylesheet]')) if (!l.href.endsWith('/styles.css')) doc.head.append(doc.importNode(l));
    const scene = Object.assign(doc.createElement('div'), { id: 'scene', className: 'scene' });
    const card = doc.importNode(document.getElementById('card'), true);
    card.hidden = false;
    card.inert = true;
    card.querySelector('[data-tab=earlier]').id = 'earlierTab';
    const marks = Object.assign(doc.createElement('div'), { id: 'marks' });
    doc.body.append(scene, card, marks);
    marks.onclick = e => { const b = e.target.closest('[data-part]'); if (b) onPick(b.dataset.part); };
    doc.fonts.addEventListener('loadingdone', outline);
    for (const id of ['title', 'vibeLine', 'hint', 'words', 'photoBtn', 'talkBtn', 'writeBtn', 'listen', 'settleBtn', 'earlierTab']) watch.observe(doc.getElementById(id));
    card.querySelector('[data-tab=now]').setAttribute('aria-current', 'page');
    if (now) draw(now);
    onReady();   // its size and the strips at its edges can be set now
  };
  host.append(frame);
  const el = id => doc.getElementById(id);

  // Set the copied card to one of the three screens, as render() in js/main.js would.
  function draw(s) {
    now = s;
    if (!doc) return;
    const { t, view, date } = s, blank = view === 'cover', talking = view === 'talk';
    dress(doc, t);
    doc.body.className = blank ? 'blank' : talking ? 'listening opencard' : 'opencard';
    for (const id of ['before', 'cardNote', 'player', 'noSound', 'loose', 'typed', 'marginWrap', 'marginText', 'note', 'cardMore', 'cardMenu', 'addHere', 'room', 'partBar', 'partEnd', 'titleIn']) el(id).hidden = true;
    el('live').textContent = el('cardTime').textContent = '';
    el('flow').hidden = blank;
    el('words').hidden = false;
    if (!el('words').dataset.sample) { el('words').dataset.sample = '1'; el('words').innerHTML = SAMPLE; }
    // On a card the vibe's line is the small one at the top.
    el('title').hidden = !blank;
    el('title').textContent = blank ? t.title(date) : '';
    el('vibeLine').textContent = blank ? '' : t.title(date);
    el('hint').textContent = t.call(date);
    el('hint').hidden = !blank;
    for (const [id, k] of [['photoBtn', 'photo'], ['talkWord', 'talk'], ['writeBtn', 'write'], ['listenWord', 'listening'], ['settleBtn', 'settle'], ['earlierTab', 'earlier']]) el(id).textContent = t.w[k];
    el('talkBtn').hidden = el('writeBtn').hidden = talking;
    el('listen').hidden = el('stopBtn').hidden = !talking;
    el('ending').hidden = view !== 'card';
    el('foot').hidden = talking;
    outline();
  }

  // Where a part is on the cover, in the cover's own pixels. Lines of words are measured by their words, not by the row they stand in.
  function box(id) {
    const e = el(id);
    if (!['title', 'vibeLine'].includes(id) || !e.textContent) return e.getBoundingClientRect();
    const r = doc.createRange();
    r.selectNodeContents(e);
    return r.getBoundingClientRect();
  }
  function outline() {
    if (!doc || !now) return;
    const marks = el('marks'), { view, sel, tab, marks: on } = now;
    marks.hidden = !on;
    if (!on) return;
    marks.classList.toggle('busy', !!sel);
    const chosen = id => id === sel || (tab === 'lettering' && ['title', 'call'].includes(sel) && ['title', 'call'].includes(id));
    // Drawn once for each screen, then only moved, so the outline in use keeps its place for the keyboard and screen readers.
    if (marks.dataset.view !== view) {
      marks.dataset.view = view;
      marks.innerHTML = ['<button type="button" data-part="pic" aria-label="change the picture"><span>picture</span></button>',
        ...PARTS[view].map(([id, , tag]) => `<button type="button" data-part="${id}" aria-label="change ${tag && tag !== 'buttons' ? tag : 'the ' + ({ settle: 'save button', earlier: 'past cards tab', listening: 'words while you talk' }[id] || id + ' button')}">${tag ? `<span>${tag}</span>` : ''}</button>`)].join('');
    }
    marks.querySelector('[data-part=pic]').setAttribute('aria-pressed', String(sel === 'pic'));
    for (const [id, at] of PARTS[view]) {
      const b = marks.querySelector(`[data-part=${id}]`), r = box(at), button = at.endsWith('Btn'), pad = button ? 3 : 6;
      b.classList.toggle('round', button);
      b.setAttribute('aria-pressed', String(chosen(id)));
      Object.assign(b.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${Math.max(44, r.width) + pad * 2}px`, height: `${Math.max(24, r.height) + pad * 2}px` });
    }
  }

  return {
    draw,
    size(w, h, s, inset) {
      Object.assign(frame.style, { width: `${w}px`, height: `${h}px`, borderRadius: s === 1 ? '0' : '' });
      frame.dataset.scale = s;
      if (!doc) return;
      const r = doc.documentElement.style;
      r.setProperty('--inv', 1 / s); r.setProperty('--it', `${inset.top}px`); r.setProperty('--ib', `${inset.bottom}px`);
      outline();
    },
    move(x, y) { frame.style.transform = `translate(${x}px, ${y}px) scale(${frame.dataset.scale})`; },
    where(id) {
      const p = doc && PARTS[now.view].find(([k]) => k === id);
      return p ? box(p[1]) : null;
    },
    destroy() { gone = true; watch.disconnect(); frame.remove(); },
  };
}
