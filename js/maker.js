// Make your own vibe: a cover picture for the blank card, a quieter one behind the words,
// colours, lettering, and every word the app says, grouped by where it shows up.
import * as db from './db.js';
import { DAYPARTS, WORD_GROUPS, FONTS, CJK_FONTS, blankVibe, fontStyle, renderPicture, toBlob, makeThumb, colorsFrom, loadBitmap, packVibe } from './vibes.js';
import { PLAIN, OLD_PLAIN } from './templates.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PAPERS = [['#f4efe6', 'paper'], ['#ffffff', 'mist'], ['#1d2230', 'dusk']];
const COVER_ADJ = { light: 0, colour: 0, warmth: 0, fade: 0, soften: 0, paper: '#f4efe6' };
const CARD_ADJ = { light: .1, colour: -.25, warmth: 0, fade: .45, soften: .3, paper: '#f4efe6' };

let m = null;          // the vibe being made
let hooks = {};
let view = 'cover';    // which screen the little preview shows
let dirty = false;
const bitmaps = new Map();   // blob -> ImageBitmap of the original picture

export function openMaker(vibe, h = {}) {
  hooks = h;
  m = vibe ? structuredClone(vibe) : blankVibe();
  // blobs survive structuredClone; keep the very same blobs, not copies
  if (vibe) for (const k of ['cover', 'card']) if (vibe[k]) { m[k].blob = vibe[k].blob; m[k].src = vibe[k].src; }
  if (vibe) m.thumb = vibe.thumb;
  m.font ||= blankVibe().font;
  dirty = false;
  view = 'cover';
  draw();
  window.scrollTo(0, 0);
}
export const makerOpen = () => !!m;
export async function closeMaker() {
  if (m && dirty && (m.cover || m.name)) await save();
  m = null;
}

// ---------- the form ----------
const dayWords = (key, label, hint) => {
  const v = m.words[key];
  const byDay = typeof v === 'object';
  return `<div class="mk-field"><div class="mk-row"><b>${label}</b>
    <label class="mk-toggle"><input type="checkbox" data-byday="${key}" ${byDay ? 'checked' : ''}> changes through the day</label></div>
    ${byDay
      ? `<div class="mk-days">${DAYPARTS.map(([k, l]) => `<label><span class="small">${l}</span><input data-day="${key}.${k}" value="${esc(v[k] || '')}" maxlength="80" placeholder="${esc(Object.values(v).find(Boolean) || hint)}"></label>`).join('')}</div>`
      : `<input data-word="${key}" value="${esc(v)}" maxlength="80" placeholder="${esc(hint)}">`}</div>`;
};
const colorIn = (k, label) => `<label class="mk-color"><input type="color" data-color="${k}" value="${m.colors[k]}"><span>${label}</span></label>`;
const picRow = (k) => {
  const p = m[k];
  const has = !!p?.blob;
  return `<div class="mk-pic-row"><span class="mk-swatch" data-pic="${k}"></span><div class="mk-pic-acts">
    ${k === 'card' ? `<label class="mk-toggle"><input type="radio" name="cardFrom" value="cover" ${!p || p.from === 'cover' ? 'checked' : ''}> the cover, softened</label>
    <label class="mk-toggle"><input type="radio" name="cardFrom" value="own" ${p?.from === 'own' ? 'checked' : ''}> a picture of its own</label>` : ''}
    <div class="actions">${k === 'cover' || p?.from === 'own' ? `<button type="button" class="pill" data-choose="${k}">${has ? 'another picture' : 'choose a picture'}</button>` : ''}
    ${has || (k === 'card' && m.cover) ? `<button type="button" class="pill" data-adjust="${k}">crop and soften</button>` : ''}</div></div></div>`;
};

function draw() {
  const f = m.font;
  $('maker').innerHTML = `
  <header class="when"><button type="button" id="mkBack" class="link small">back to vibes</button><h1>${m.from ? 'a vibe' : 'your own vibe'}</h1></header>
  <div class="mk-stick">
    <div id="mkPhone" class="mk-phone"><div class="mk-paint"></div><div class="mk-face"></div></div>
    <div class="mk-stick-side">
      <div class="mk-seg" role="group" aria-label="Preview">
        <button type="button" data-view="cover" aria-pressed="${view === 'cover'}">opening</button>
        <button type="button" data-view="card" aria-pressed="${view === 'card'}">in a card</button></div>
      <p class="small">A preview of how it will look. Your cards stay as they are in every vibe.</p>
      <button type="button" id="mkWear" class="pill strong">wear it</button>
    </div>
  </div>

  <section class="mk-sec"><h3>its name</h3>
    <input data-meta="name" value="${esc(m.name)}" maxlength="40" placeholder="e.g. Morning tea">
    <input data-meta="blurb" value="${esc(m.blurb)}" maxlength="80" placeholder="a few words about it (shown in the list)">
    <input data-meta="by" value="${esc(m.by)}" maxlength="40" placeholder="made by (only if you share it)">
  </section>

  <section class="mk-sec"><h3>opening · the blank card</h3>
    <p class="small">What you see when the app opens, before anything is said.</p>
    ${picRow('cover')}
    ${dayWords('title', 'the title', 'the light is here')}
    ${dayWords('call', 'the words under the light', 'touch the light')}
  </section>

  <section class="mk-sec"><h3>inside a card · behind your words</h3>
    <p class="small">A quieter picture, so the words and photos are easy to read.</p>
    ${picRow('card')}
  </section>

  <section class="mk-sec"><h3>light and colour</h3>
    ${m.cover ? '<button type="button" id="mkAuto" class="pill">take the colours from the cover</button>' : ''}
    <div class="mk-colors">${colorIn('sun', 'the light')}${colorIn('ink', 'words')}${colorIn('accent', 'main button')}${colorIn('accentInk', 'its words')}${colorIn('top', 'sky (no picture)')}${colorIn('bottom', 'ground')}</div>
    <label class="mk-range"><span>glow of the light</span><input type="range" data-glow min="0.2" max="1" step="0.05" value="${m.colors.glow}"></label>
    <label class="mk-toggle"><input type="checkbox" data-lightcover ${m.lightCover ? 'checked' : ''}> light words on the cover (for a dark picture)</label>
  </section>

  <section class="mk-sec"><h3>lettering</h3>
    <label class="mk-field"><b>title and prompt</b><select data-font="title">${FONTS.map(x => `<option value="${x.id}" ${x.id === f.title ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    <label class="mk-field"><b>中文</b><select data-font="cjk">${CJK_FONTS.map(x => `<option value="${x.id}" ${x.id === f.cjk ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    <label class="mk-range"><span>size</span><input type="range" data-font="size" min="0.75" max="1.35" step="0.05" value="${f.size || 1}"></label>
    <label class="mk-toggle"><input type="checkbox" data-font="italic" ${f.italic !== false ? 'checked' : ''}> italic</label>
    <label class="mk-toggle"><input type="checkbox" data-font="words" ${f.words ? 'checked' : ''}> use it for the words in my cards too</label>
  </section>

  <section class="mk-sec"><h3>button words</h3>
    <p class="small">Leave one empty to keep the usual word.</p>
    ${WORD_GROUPS.map(([g, list]) => `<fieldset class="mk-group"><legend>${g}</legend>${list.map(([k, l]) =>
      `<label><span class="small">${l}</span><input data-btn="${k}" value="${esc(m.words.buttons[k] === PLAIN[k] || m.words.buttons[k] === OLD_PLAIN[k] ? '' : m.words.buttons[k] || '')}" placeholder="${esc(PLAIN[k])}" maxlength="30"></label>`).join('')}</fieldset>`).join('')}
  </section>

  <section class="mk-sec"><h3>keep and share</h3>
    <div class="actions">
      <button type="button" id="mkSave" class="pill strong">keep this vibe</button>
      <button type="button" id="mkFile" class="pill">save as a file</button>
      <button type="button" id="mkShare" class="pill">share with everyone</button>
    </div>
    <p class="small">${m.shared ? `Sent to share on ${new Date(m.shared.at).toLocaleDateString()}. ` : ''}Sharing packs the vibe into one file (the finished pictures, colours, lettering and words, nothing from your cards) for you to send to the keeper of Nowness. Once it is looked at and approved, anyone can find it under “find more”.</p>
    <p class="small mk-note" id="mkNote" hidden></p>
    ${m.createdAt !== m.updatedAt || m.from ? `<button type="button" id="mkDelete" class="link small">let this vibe go</button>` : ''}
  </section>`;
  preview();
}

// ---------- the little phone ----------
async function preview() {
  const ph = $('mkPhone');
  if (!ph) return;
  const c = m.colors, fs = fontStyle(m.font);
  if (fs.href && !document.querySelector(`link[href="${fs.href}"]`)) document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: fs.href }));
  const st = ph.style;
  st.setProperty('--p-top', c.top); st.setProperty('--p-bottom', c.bottom); st.setProperty('--p-sun', c.sun);
  st.setProperty('--p-ink', c.ink); st.setProperty('--p-accent', c.accent); st.setProperty('--p-accent-ink', c.accentInk);
  st.setProperty('--p-glow', c.glow); st.setProperty('--p-font', fs.display); st.setProperty('--p-style', fs.upright ? 'normal' : 'italic');
  st.setProperty('--p-scale', fs.scale); st.setProperty('--p-words', fs.words || 'var(--serif)');
  const pic = view === 'cover' ? m.cover?.blob : (m.card?.blob || m.cover?.blob);
  const paint = ph.querySelector('.mk-paint');
  if (paint.dataset.blob !== String(pic?.size || '')) {
    if (paint.dataset.url) URL.revokeObjectURL(paint.dataset.url);
    const u = pic ? URL.createObjectURL(pic) : '';
    paint.dataset.url = u; paint.dataset.blob = String(pic?.size || '');
    paint.style.backgroundImage = u ? `url('${u}')` : '';
  }
  ph.classList.toggle('pic', !!pic);
  ph.classList.toggle('cardview', view === 'card');
  ph.classList.toggle('lightcover', view === 'cover' && !!m.lightCover && !!pic);
  const say = v => typeof v === 'string' ? v : (v[DAYPARTS.filter(([, , h]) => h <= new Date().getHours()).pop()[0]] || Object.values(v).find(Boolean) || '');
  const b = m.words.buttons, w = k => esc(b[k] && b[k] !== OLD_PLAIN[k] ? b[k] : PLAIN[k]);
  ph.querySelector('.mk-face').innerHTML = view === 'cover'
    ? `<p class="mk-t">${esc(say(m.words.title))}</p><span class="mk-sun big"></span><p class="mk-c">${esc(say(m.words.call))}</p>
       <div class="mk-pills"><span>${w('photo')}</span><span>${w('write')}</span></div><div class="mk-foot"><span>${w('earlier')}</span><span>vibes</span><span>settings</span></div>`
    : `<p class="mk-t small">${esc(say(m.words.title))}</p><div class="mk-words">so I was thinking about the river this morning, 河边的风很轻</div>
       <div class="mk-pills"><span>${w('keepGoing')}</span><span class="mk-sun"></span><span>${w('photo')}</span></div><p class="mk-c">${w('resting')}</p>
       <div class="mk-pills"><span>${w('letGo')}</span><span class="strong">${w('settle')}</span></div>`;
  // swatches beside the picture buttons
  for (const k of ['cover', 'card']) {
    const el = document.querySelector(`[data-pic="${k}"]`);
    const bl = k === 'cover' ? m.cover?.blob : (m.card?.blob || m.cover?.blob);
    if (!el) continue;
    if (el.dataset.url) URL.revokeObjectURL(el.dataset.url);
    el.dataset.url = bl ? URL.createObjectURL(bl) : '';
    el.style.backgroundImage = bl ? `url('${el.dataset.url}')` : `linear-gradient(${c.top}, ${c.bottom})`;
  }
}

// ---------- reacting to the form ----------
const onMaker = (type, fn) => document.addEventListener(type, e => { if (m && e.target.closest?.('#maker')) fn(e); });
onMaker('input', e => {
  const t = e.target, d = t.dataset;
  if (d.meta) m[d.meta] = t.value;
  else if (d.word) m.words[d.word] = t.value;
  else if (d.day) { const [k, part] = d.day.split('.'); m.words[k][part] = t.value; }
  else if (d.btn) m.words.buttons[d.btn] = t.value.trim() || PLAIN[d.btn];
  else if (d.color) m.colors[d.color] = t.value;
  else if ('glow' in d) m.colors.glow = t.value;
  else if (d.font === 'size') m.font.size = Number(t.value);
  else return;
  dirty = true;
  preview();
});
onMaker('change', async e => {
  const t = e.target, d = t.dataset;
  if (d.byday) {
    const k = d.byday, v = m.words[k];
    m.words[k] = t.checked ? Object.fromEntries(DAYPARTS.map(([p]) => [p, typeof v === 'string' ? v : ''])) : (Object.values(v).find(Boolean) || '');
    return redraw();
  }
  if ('lightcover' in d) m.lightCover = t.checked;
  else if (d.font === 'title' || d.font === 'cjk') m.font[d.font] = t.value;
  else if (d.font === 'italic' || d.font === 'words') m.font[d.font] = t.checked;
  else if (t.name === 'cardFrom') {
    if (t.value === 'cover') { m.card = m.cover ? { from: 'cover', crop: { ...m.cover.crop }, adjust: { ...CARD_ADJ, paper: m.card?.adjust?.paper || CARD_ADJ.paper } } : null; if (m.card) await renderCard(); }
    else m.card = { ...(m.card || {}), from: 'own', src: null, blob: null };
    dirty = true;
    return redraw();
  } else return;
  dirty = true;
  preview();
});
onMaker('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id === 'mkBack') return hooks.back?.();
  if (b.dataset.view) { view = b.dataset.view; document.querySelectorAll('.mk-seg button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); return preview(); }
  if (b.dataset.choose) return choose(b.dataset.choose);
  if (b.dataset.adjust) return adjust(b.dataset.adjust);
  if (b.id === 'mkAuto') { await autoColors(); return redraw(); }
  if (b.id === 'mkWear') { await save(); return hooks.wear?.(m.id); }
  if (b.id === 'mkSave') { await save(); return note('kept on this phone.'); }
  if (b.id === 'mkFile') return download(await packVibe(m));
  if (b.id === 'mkShare') return share();
  if (b.id === 'mkDelete') {
    if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = 'sure? tap again'; return; }
    await db.deleteVibe(m.id);
    dirty = false;
    return hooks.deleted?.(m.id);
  }
});
function redraw() { const y = scrollY; draw(); scrollTo(0, y); }
function note(t) { const n = $('mkNote'); if (n) { n.textContent = t; n.hidden = !t; } }

async function save() {
  if (!m.thumb && m.cover?.blob) m.thumb = await makeThumb(m.cover.blob);
  if (!m.name.trim()) m.name = 'my vibe';
  await db.putVibe(m);
  dirty = false;
  await hooks.saved?.(m);
}
function download(file) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function share() {
  if (!m.cover?.blob) return note('a vibe needs a cover picture before it can be shared.');
  await save();
  const file = await packVibe(m);
  try {
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: `Nowness vibe: ${m.name}`, text: `A vibe for Nowness: ${m.name}` });
    else download(file);
  } catch (err) { if (err?.name === 'AbortError') return; download(file); }
  m.shared = { at: Date.now() };
  await db.putVibe(m);
  redraw();
  note('packed. once it is approved it will show under “find more”.');
}

// ---------- pictures ----------
async function choose(k) {
  const inp = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
  inp.onchange = async () => {
    const f = inp.files?.[0];
    if (!f) return;
    const src = await shrink(f);
    const before = { cover: m.cover && { ...m.cover }, card: m.card && { ...m.card } };
    const prev = m[k] || {};
    m[k] = { ...prev, src, crop: { x: .5, y: .5, z: 1 }, adjust: { ...(k === 'cover' ? COVER_ADJ : CARD_ADJ), ...(prev.adjust || {}) }, from: k === 'card' ? 'own' : undefined };
    if (k === 'cover' && !m.card) m.card = { from: 'cover', crop: { x: .5, y: .5, z: 1 }, adjust: { ...CARD_ADJ } };
    if (k === 'cover' && m.card?.from === 'cover') m.card.crop = { ...m[k].crop };
    adjust(k, before);
  };
  inp.click();
}
// Keep the original at a sensible size, so re-cropping later is still sharp but the phone isn't filled.
async function shrink(file) {
  const bmp = await loadBitmap(file);
  const s = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const cv = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * s), height: Math.round(bmp.height * s) });
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  return toBlob(cv, .9);
}
const srcOf = k => k === 'card' && m.card?.from !== 'own' ? m.cover?.src : m[k]?.src;
async function bitmap(blob) {
  if (!bitmaps.has(blob)) bitmaps.set(blob, await loadBitmap(blob));
  return bitmaps.get(blob);
}
async function renderCard() {
  const src = srcOf('card');
  if (!src) { if (m.card) m.card.blob = null; return; }
  m.card.blob = await toBlob(renderPicture(await bitmap(src), m.card.crop, m.card.adjust, undefined, undefined, m.card.adjust.paper));
}
async function autoColors() {
  if (!m.cover?.blob) return;
  const cv = renderPicture(await bitmap(m.cover.blob), { x: .5, y: .5, z: 1 }, null, 144, 256);
  const c = colorsFrom(cv);
  m.lightCover = c.lightCover;
  delete c.lightCover;
  // behind the words the card picture decides how dark the words should be
  if (m.card?.blob || m.card?.from === 'cover') {
    const cc = colorsFrom(renderPicture(await bitmap(m.card.blob || m.cover.blob), { x: .5, y: .5, z: 1 }, null, 144, 256));
    c.ink = cc.ink; c.bottom = cc.bottom;
  }
  Object.assign(m.colors, c);
  dirty = true;
}

// The crop-and-soften screen. Drag to move, pinch or slide to zoom; light, colour, warmth, fade and soften.
async function adjust(k, before = null) {
  const fresh = !!before;
  // a vibe brought in from a file has only its finished pictures: those become the originals
  if (m.cover && !m.cover.src) m.cover.src = m.cover.blob;
  if (m.card?.from === 'own' && !m.card.src) m.card.src = m.card.blob;
  const src = srcOf(k);
  if (!src) return choose(k);
  if (k === 'card' && !m.card) m.card = { from: 'cover', crop: { ...m.cover.crop }, adjust: { ...CARD_ADJ } };
  const p = m[k];
  p.crop ||= { x: .5, y: .5, z: 1 };
  p.adjust = { ...(k === 'cover' ? COVER_ADJ : CARD_ADJ), ...(p.adjust || {}) };
  const crop = { ...p.crop }, adj = { ...p.adjust };
  const bmp = await bitmap(src);
  const box = $('cropper');
  const sliders = [['z', 'zoom', 1, 4, .01], ['light', 'light', -1, 1, .02], ['colour', 'colour', -1, 1, .02], ['warmth', 'warmth', -1, 1, .02], ['fade', 'fade', 0, .9, .01], ['soften', 'soften', 0, 1, .01]];
  box.innerHTML = `<div class="cr-stage"><canvas id="crCanvas"></canvas><p class="cr-hint small">drag to move · pinch to zoom</p></div>
    <div class="cr-panel">
      ${sliders.map(([key, label, lo, hi, st]) => `<label class="mk-range"><span>${label}</span><input type="range" data-adj="${key}" min="${lo}" max="${hi}" step="${st}" value="${key === 'z' ? crop.z : adj[key]}"></label>`).join('')}
      <div class="cr-papers"><span class="small">fade toward</span>${PAPERS.map(([c, l]) => `<button type="button" data-paper="${c}" aria-pressed="${adj.paper === c}" style="--c:${c}">${l}</button>`).join('')}</div>
      <div class="actions"><button type="button" data-cr="reset" class="pill">start over</button><button type="button" data-cr="cancel" class="pill">cancel</button><button type="button" data-cr="use" class="pill strong">use it</button></div>
    </div>`;
  box.hidden = false;
  document.body.classList.add('cropping');
  const cv = $('crCanvas'), stage = box.querySelector('.cr-stage');
  const fit = () => {
    const r = stage.getBoundingClientRect();
    const h = Math.max(160, r.height - 34), w = Math.min(r.width - 24, h * 9 / 16);
    cv.style.width = w + 'px'; cv.style.height = (w * 16 / 9) + 'px';
    const dpr = Math.min(2, devicePixelRatio || 1);
    cv.width = Math.round(w * dpr); cv.height = Math.round(w * 16 / 9 * dpr);
  };
  fit();
  let raf = 0;
  const paint = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => {
    const out = renderPicture(bmp, crop, adj, cv.width, cv.height, adj.paper);
    cv.getContext('2d').drawImage(out, 0, 0);
  }); };
  const keepIn = () => {   // the frame never leaves the picture
    const s = Math.max(cv.width / bmp.width, cv.height / bmp.height) * crop.z;
    const hx = cv.width / 2 / (bmp.width * s), hy = cv.height / 2 / (bmp.height * s);
    crop.x = Math.min(1 - hx, Math.max(hx, crop.x)); crop.y = Math.min(1 - hy, Math.max(hy, crop.y));
  };
  keepIn(); paint();
  // moving and pinching
  const pts = new Map();
  let pinch = 0;
  cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; };
  cv.onpointermove = e => {
    if (!pts.has(e.pointerId)) return;
    const [px, py] = pts.get(e.pointerId);
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    const scale = cv.width / cv.getBoundingClientRect().width;
    const s = Math.max(cv.width / bmp.width, cv.height / bmp.height) * crop.z;
    if (pts.size === 1) {
      crop.x -= (e.clientX - px) * scale / (bmp.width * s);
      crop.y -= (e.clientY - py) * scale / (bmp.height * s);
    } else if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      const dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) crop.z = Math.min(4, Math.max(1, crop.z * dist / pinch));
      pinch = dist;
      box.querySelector('[data-adj=z]').value = crop.z;
    }
    keepIn(); paint();
  };
  cv.onpointerup = cv.onpointercancel = e => { pts.delete(e.pointerId); pinch = 0; };
  cv.onwheel = e => { e.preventDefault(); crop.z = Math.min(4, Math.max(1, crop.z * (e.deltaY < 0 ? 1.06 : 1 / 1.06))); box.querySelector('[data-adj=z]').value = crop.z; keepIn(); paint(); };
  box.oninput = e => {
    const key = e.target.dataset.adj;
    if (!key) return;
    if (key === 'z') { crop.z = Number(e.target.value); keepIn(); } else adj[key] = Number(e.target.value);
    paint();
  };
  const close = () => { box.hidden = true; box.innerHTML = ''; document.body.classList.remove('cropping'); removeEventListener('resize', onResize); };
  const onResize = () => { fit(); keepIn(); paint(); };
  addEventListener('resize', onResize);
  box.onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.paper) { adj.paper = b.dataset.paper; box.querySelectorAll('[data-paper]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); return paint(); }
    if (b.dataset.cr === 'reset') {
      Object.assign(crop, { x: .5, y: .5, z: 1 }); Object.assign(adj, k === 'cover' ? COVER_ADJ : CARD_ADJ);
      box.querySelectorAll('[data-adj]').forEach(i => { i.value = i.dataset.adj === 'z' ? 1 : adj[i.dataset.adj]; });
      keepIn(); return paint();
    }
    if (b.dataset.cr === 'cancel') {
      close();
      if (before) { m.cover = before.cover; m.card = before.card; }
      return redraw();
    }
    if (b.dataset.cr === 'use') {
      b.disabled = true; b.textContent = 'one moment…';
      p.crop = crop; p.adjust = adj;
      p.blob = await toBlob(renderPicture(bmp, crop, adj, undefined, undefined, adj.paper));
      if (k === 'cover') {
        m.thumb = await makeThumb(p.blob);
        if (m.card?.from === 'cover') { if (fresh) m.card.crop = { ...crop }; await renderCard(); }
        if (fresh) await autoColors();
      }
      dirty = true;
      close();
      view = k;
      redraw();
    }
  };
}
