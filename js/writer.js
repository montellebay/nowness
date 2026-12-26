// The editor for a written section: bold and bullets show as they are typed. It runs on ProseMirror (js/vendor/prosemirror.js),
// which looks after the phones' keyboards and Chinese input; the rules for what is kept are in js/rich.js.
import { Schema, Slice, EditorState, Selection, TextSelection, EditorView, baseKeymap, chainCommands, toggleMark, keymap, history, undo, redo,
  inputRules, wrappingInputRule, undoInputRule, splitListItem, liftListItem, sinkListItem } from './vendor/prosemirror.js';
import { blocksOf, fromPastedText, fromPlain, goodLink, levels, toHTML, toMarkdown } from './rich.js';

const schema = new Schema({
  nodes: {
    doc: { content: '(paragraph | bullet_list)+' },
    paragraph: { content: 'text*', parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] },
    bullet_list: { content: 'list_item+', parseDOM: [{ tag: 'ul' }], toDOM: () => ['ul', 0] },
    list_item: { content: 'paragraph bullet_list*', defining: true, parseDOM: [{ tag: 'li' }], toDOM: () => ['li', 0] },
    text: {},
  },
  marks: {
    link: { attrs: { href: {} }, inclusive: false, parseDOM: [{ tag: 'a[href]', getAttrs: a => goodLink(a.getAttribute('href')) && { href: a.getAttribute('href') } }],
      toDOM: m => ['a', { href: m.attrs.href, rel: 'noopener noreferrer' }, 0] },
    strong: { parseDOM: [{ tag: 'strong' }, { tag: 'b' }], toDOM: () => ['strong', 0] },
  },
});
const { paragraph, bullet_list, list_item } = schema.nodes, { strong, link } = schema.marks;

// ---------- blocks (js/rich.js) to the editor's document, and back ----------
function toDoc(blocks) {
  const para = x => paragraph.create(null, x.runs.filter(r => r.t).map(r => schema.text(r.t, [...(r.href ? [link.create({ href: r.href })] : []), ...(r.b ? [strong.create()] : [])])));
  const list = levels(blocks);
  let i = 0;
  const bullets = depth => {
    const items = [];
    while (i < list.length && list[i].li === depth) {
      const inside = [para(list[i++])];
      if (list[i]?.li > depth) inside.push(bullets(depth + 1));
      items.push(list_item.create(null, inside));
    }
    return bullet_list.create(null, items);
  };
  const out = [];
  while (i < list.length) out.push(list[i].li == null ? para(list[i++]) : bullets(0));
  return schema.node('doc', null, out.length ? out : [paragraph.create()]);
}
function fromDoc(doc) {
  const out = [];
  const walk = (node, li) => node.forEach(n => {
    if (n.type === bullet_list) n.forEach(item => walk(item, li == null ? 0 : li + 1));
    else {
      const runs = [];
      n.forEach(t => runs.push({ t: t.text, ...(strong.isInSet(t.marks) && { b: true }), ...(link.isInSet(t.marks) && { href: link.isInSet(t.marks).attrs.href }) }));
      out.push({ li, runs });
    }
  });
  walk(doc, null);
  return out;
}

// ---------- pasting ----------
// From a page or another app: keeps the words, bold, bullets and links; headings become bold lines, numbered lists keep their
// numbers as typed text. Fonts, colours, sizes and pictures are dropped.
const BLOCK = /^(P|DIV|H[1-6]|SECTION|ARTICLE|ASIDE|MAIN|HEADER|FOOTER|NAV|BLOCKQUOTE|PRE|TABLE|TR|ADDRESS|DL|DT|DD|FIGURE|FIGCAPTION|HR)$/;
const SKIP = /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|HEAD|TITLE|META|LINK|SVG|BUTTON|SELECT|TEXTAREA)$/i;
export function fromPastedHTML(html) {
  const out = [];
  let cur = null;
  const flush = () => { cur = null; };
  const add = (t, c) => {
    if (!cur) { if (!t.trim()) return; out.push(cur = { li: null, runs: [] }); }
    if (!cur.runs.length) t = t.trimStart();
    else if (/\s$/.test(cur.runs.at(-1).t)) t = t.replace(/^\s+/, '');
    if (t) cur.runs.push({ t, ...(c.b && { b: true }), ...(c.href && { href: c.href }) });
  };
  const walk = (node, c) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) {
        if (c.pre && !c.item) n.data.split('\n').forEach((line, i) => { if (i) flush(); add(line, c); });
        else add(n.data.replace(/\s+/g, ' '), c);
        continue;
      }
      if (n.nodeType !== 1 || SKIP.test(n.tagName) || n.style?.display === 'none') continue;
      const tag = n.tagName, weight = n.style?.fontWeight, d = { ...c };
      if (/^(B|STRONG|TH|H[1-6])$/.test(tag)) d.b = true;
      if (weight) d.b = weight === 'bold' || weight === 'bolder' || +weight >= 600;
      if (tag === 'PRE') d.pre = true;
      if (tag === 'A' && goodLink(n.getAttribute('href'))) d.href = n.getAttribute('href');
      if (tag === 'BR') {
        if (c.item) add(' ', c);   // a bullet is one paragraph
        else if (cur) flush();
        else out.push({ li: null, runs: [] });
      } else if (tag === 'UL' || tag === 'OL') {
        flush();
        walk(n, { ...d, item: false, depth: tag === 'UL' ? c.depth + 1 : c.depth, count: tag === 'OL' ? { n: (+n.getAttribute('start') || 1) - 1 } : null });
        flush();
      } else if (tag === 'LI') {
        out.push(cur = { li: c.count ? null : Math.max(0, c.depth), runs: c.count ? [{ t: `${++c.count.n}. ` }] : [] });
        walk(n, { ...d, item: true });
        flush();
      } else if (BLOCK.test(tag)) {
        if (c.item) { add(' ', c); walk(n, d); } else { flush(); walk(n, d); flush(); }
      } else {
        walk(n, d);
        if (/^T[DH]$/.test(tag)) add(' ', c);
      }
    }
  };
  walk(new DOMParser().parseFromString(html, 'text/html').body, { b: false, href: '', pre: false, item: false, depth: -1, count: null });
  for (const x of out) {
    const last = x.runs.at(-1);
    if (last) last.t = last.t.trimEnd();
    // Word sends its bullets as a sign at the start of a paragraph.
    const sign = x.li == null && /^[•·▪◦‣]\s+/.exec(x.runs[0]?.t || '');
    if (sign) { x.li = 0; x.runs[0].t = x.runs[0].t.slice(sign[0].length); }
    x.runs = x.runs.filter(r => r.t);
  }
  const kept = out.filter(x => x.li == null || x.runs.length);   // a bullet with nothing in it is left out
  while (kept.length && !kept[0].runs.length) kept.shift();
  while (kept.length && !kept.at(-1).runs.length) kept.pop();
  return kept;
}
// Copied to an app that takes only plain text: the words alone, with "- " before each bullet.
function copiedText(content) {
  const out = [];
  const walk = (parent, li) => parent.forEach(n => {
    if (n.isText) return out.length ? out.push(out.pop() + n.text) : out.push(n.text);
    if (n.type !== paragraph) return walk(n, n.type === list_item ? li + 1 : li);
    out.push((li ? '  '.repeat(li - 1) + '- ' : '') + n.textContent);
  });
  walk(content, 0);
  return out.join('\n');
}
const asSlice = blocks => Slice.maxOpen(toDoc(blocks).content);

// ---------- what the keys and buttons do ----------
const inList = state => { const { $from } = state.selection; return $from.depth > 1 && $from.node(-1).type === list_item; };
// Every paragraph (a bullet's words are one too), in order: { from: where its words start, picked: touched by the selection }.
function lines(doc, { from, to } = { from: -1, to: -1 }) {
  const out = [];
  doc.descendants((n, pos) => { if (n.type === paragraph) out.push({ from: pos + 1, picked: pos + 1 <= to && pos + 1 + n.content.size >= from }); });
  return out;
}
const allBullets = state => { const all = fromDoc(state.doc); return lines(state.doc, state.selection).every((x, i) => !x.picked || all[i].li != null); };
// The bullet button: the picked lines become bullets, or, when all of them are bullets already, plain lines. The words and the
// selection stay; a deeper bullet left without the one it belonged to moves up.
function bullets(state, dispatch) {
  const off = allBullets(state), before = lines(state.doc, state.selection);
  const doc = toDoc(fromDoc(state.doc).map((x, i) => !before[i].picked ? x : { ...x, li: off ? null : x.li ?? 0 }));
  const tr = state.tr.replaceWith(0, state.doc.content.size, doc.content), after = lines(tr.doc);
  const moved = (pos, fallback) => { const i = before.findLastIndex(x => x.from <= pos); return i < 0 ? fallback : after[i].from + pos - before[i].from; };
  const { anchor, head } = state.selection, end = Selection.atEnd(tr.doc).to;
  const at = pos => tr.doc.resolve(Math.min(end, moved(pos, after[0].from)));
  dispatch?.(tr.setSelection(TextSelection.between(at(anchor), at(head))).scrollIntoView());
  return true;
}
// Backspace at the very start of a bullet takes the bullet away, not the line.
const unbullet = (state, dispatch) => {
  const { $cursor } = state.selection;
  return !!$cursor && $cursor.parentOffset === 0 && $cursor.depth > 1 && $cursor.node(-1).type === list_item && liftListItem(list_item)(state, dispatch);
};
// Backspace at the start of a line under a list joins it to the last bullet.
const joinList = (state, dispatch) => {
  const { $cursor } = state.selection;
  if (!$cursor || $cursor.parentOffset || $cursor.depth !== 1 || $cursor.nodeBefore) return false;
  const start = $cursor.before();
  if (state.doc.resolve(start).nodeBefore?.type !== bullet_list) return false;
  const end = Selection.near(state.doc.resolve(start), -1).to;
  const tr = state.tr.delete(start, $cursor.after()).insert(end, $cursor.parent.content);
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, end)).scrollIntoView());
  return true;
};
const boldActive = state => {
  const { from, $from, to, empty } = state.selection;
  return empty ? !!strong.isInSet(state.storedMarks || $from.marks()) : state.doc.rangeHasMark(from, to, strong);
};
const enter = chainCommands(splitListItem(list_item), baseKeymap.Enter);
const keys = {
  'Mod-b': toggleMark(strong), 'Mod-Shift-8': bullets,
  'Mod-z': undo, 'Shift-Mod-z': redo, 'Mod-y': redo,
  Enter: enter, 'Shift-Enter': enter,
  Backspace: chainCommands(undoInputRule, unbullet, joinList, baseKeymap.Backspace),
  Tab: (s, d) => inList(s) && (sinkListItem(list_item)(s, d) || true),   // stays in the text when a bullet can go no deeper
  'Shift-Tab': (s, d) => inList(s) && (liftListItem(list_item)(s, d) || true),
};

// Put the editor for section `w` into `el`. onChange(text) comes with every change, as Markdown; onState({ bold, list }) says
// what is on at the cursor, for the buttons.
export function openWriter(el, w, { onChange, onState }) {
  const tell = state => {
    const { doc } = state;
    el.classList.toggle('bare', doc.childCount === 1 && doc.firstChild.type === paragraph && !doc.firstChild.content.size);
    onState({ bold: boldActive(state), list: allBullets(state) });
  };
  const doc = toDoc(blocksOf(w));
  el.replaceChildren();
  const view = new EditorView(el, {
    state: EditorState.create({ doc, selection: Selection.atEnd(doc), plugins: [
      history(), inputRules({ rules: [wrappingInputRule(/^[-*•]\s$/, bullet_list)] }), keymap(keys), keymap(baseKeymap)] }),
    attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Written words', autocapitalize: 'sentences', spellcheck: 'true' },
    dispatchTransaction(tr) {
      view.updateState(view.state.apply(tr));
      if (tr.docChanged) onChange(toMarkdown(fromDoc(view.state.doc)));
      tell(view.state);
    },
    transformPastedHTML: html => toHTML({ format: 'md', text: toMarkdown(fromPastedHTML(html)) }),
    clipboardTextParser: (text, $context, plain) => asSlice(plain ? fromPlain(text.replace(/\r\n?/g, '\n')) : fromPastedText(text)),
    clipboardTextSerializer: slice => copiedText(slice.content),
    handleDOMEvents: {
      // The phone's own "Bold" in its text menu, and italics or underline, which are not kept and so must not show.
      beforeinput: (v, e) => {
        if (!/^format/.test(e.inputType)) return false;
        e.preventDefault();
        if (e.inputType === 'formatBold') toggleMark(strong)(v.state, v.dispatch);
        return true;
      },
    },
  });
  tell(view.state);
  return {
    view,
    focus: () => view.focus(),
    bold: () => { toggleMark(strong)(view.state, view.dispatch); view.focus(); },
    bullets: () => { bullets(view.state, view.dispatch); view.focus(); },
    close: () => { view.destroy(); el.classList.remove('bare'); },
  };
}
