// Make your own vibe, on the cover itself. The cover is the app's real screen, a little smaller (js/cover.js); every part
// that can change has a dashed outline. Touch one and a small sheet holds only its words, lettering or colours.
// The cover never changes size while editing: it slides, so the part being changed stays in sight above the sheet.
import * as db from './db.js';
import { DAYPARTS, WORD_GROUPS, FONTS, CJK_FONTS, blankVibe, asTemplate, snapshot, sameVibe, allFontsHref, renderPicture, toBlob, makeThumb, colorsFrom, loadBitmap, packVibe, vibeObject } from './vibes.js';
import { PLAIN, OLD_PLAIN, TEMPLATES, loadFonts } from './templates.js';
import { makeCover } from './cover.js';
import { share, unshare, shareOf, isLive, stateLine, refreshShares, NoAnswer } from './share.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PAPERS = [['#f4efe6', 'paper'], ['#ffffff', 'mist'], ['#1d2230', 'dusk']];
const COVER_ADJ = { light: 0, colour: 0, warmth: 0, fade: 0, soften: 0, paper: '#f4efe6' };
const CARD_ADJ = { light: .1, colour: -.25, warmth: 0, fade: .45, soften: .3, paper: '#f4efe6' };
const VIEWS = [['cover', 'opening'], ['card', 'in a card'], ['talk', 'talking']];

let m = null;          // the vibe being made
let hooks = {};
let view = 'cover';    // which of the app's screens is shown
let sel = null;        // the part being changed: 'title', 'call', 'words', 'pic', 'name', or a button's key
let tab = 'words';     // which side of that part: its words, its lettering or its colours
let part = null;       // the time of day whose words are shown and changed; null = now
let full = false;      // seeing it at full size, without outlines
let kept = null, last = null, past = [];   // as stored, as of the last finished change, and the ones before it (undo)
let contact = null, sending = false;   // the contact email being typed for a share (null = as it was last sent)
let removing = null;   // the question before deleting: { everywhere, busy, said }
let cover = null, phone = { w: 0, h: 0 };
const bitmaps = new Map();   // blob -> ImageBitmap of the original picture
const urls = new Map();      // blob -> object URL, while the editor is open
const urlOf = b => { if (!b) return ''; if (!urls.has(b)) urls.set(b, URL.createObjectURL(b)); return urls.get(b); };

export function openMaker(vibe, h = {}) {
  shut();
  hooks = h;
  m = vibe ? structuredClone(vibe) : blankVibe();
  // blobs survive structuredClone; keep the very same blobs, not copies
  if (vibe) for (const k of ['cover', 'card']) if (vibe[k]) { m[k].blob = vibe[k].blob; m[k].src = vibe[k].src; }
  if (vibe) m.thumb = vibe.thumb;
  m.font ||= blankVibe().font;
  kept = snapshot(m); last = snapshot(m); past = [];
  view = 'cover'; sel = null; tab = 'words'; part = null; full = false; contact = null; sending = false; removing = null;
  build();
}
export const makerOpen = () => !!m;
// Leaving keeps what was changed. A new vibe that was never touched leaves nothing behind.
export async function closeMaker() {
  if (m && !sameVibe(m, kept)) await save();
  m = null;
  shut();
}
function shut() {
  cover?.destroy();
  cover = null;
  for (const u of urls.values()) URL.revokeObjectURL(u);
  urls.clear();
}

// ---------- the screen ----------
function build() {
  $('maker').innerHTML = `<div id="mkStage" class="mk-stage"></div>
    <header class="mk-top"><button type="button" id="mkBack" class="link">‹ back</button><button type="button" id="mkUndo" class="link">undo</button><button type="button" id="mkSee" class="link">see it full</button><button type="button" id="mkWear" class="pill strong">wear it</button></header>
    <div id="mkDock" class="mk-dock"></div>
    <section id="mkSheet" class="mk-sheet" aria-label="Change this part" hidden></section>
    <button type="button" id="mkFull" class="mk-full" hidden><span>tap anywhere to go back to editing</span></button>`;
  cover = makeCover($('mkStage'), pick, () => place());
  measure(true);
  draw();
}
function draw() { drawSheet(); drawCover(); }
function drawCover() {
  if (!cover) return;
  cover.draw({ t: asTemplate(m, urlOf), view, date: when(), sel, tab, marks: !full });
  $('mkUndo').disabled = !past.length && sameVibe(m, last);
  place();
}
const when = () => { const d = new Date(); if (part) d.setHours(DAYPARTS.find(([k]) => k === part)[2], 0, 0, 0); return d; };
const nowPart = () => part || DAYPARTS.filter(([, , from]) => from <= new Date().getHours()).pop()[0];

// The size of the phone's screen. While a text field here has the keyboard up the screen may be reported shorter; that is
// the keyboard, not the phone, so the size is only taken again when the width changes or no field is being typed in.
const typing = () => $('maker').contains(document.activeElement) && document.activeElement.matches('input:not([type]), input[type=text]');
function measure(force) {
  if (force || innerWidth !== phone.w || !typing()) phone = { w: innerWidth, h: innerHeight };
}
function place() {
  if (!cover) return;
  const box = $('maker').style, vv = window.visualViewport;
  box.top = `${vv ? vv.offsetTop : 0}px`;
  box.height = `${vv ? vv.height : innerHeight}px`;
  const room = $('maker').clientHeight, top = full ? 0 : document.querySelector('.mk-top').offsetHeight;
  const dock = parseFloat(getComputedStyle($('maker')).getPropertyValue('--dock')) + insets().bottom;
  const s = full ? 1 : Math.min(.9, (phone.h - top - dock) / phone.h);
  cover.size(phone.w, phone.h, s, insets());
  let y = top;
  const at = !full && sel && cover.where(sel);
  if (at) {   // slide so the part sits in the middle of the space left, without pulling the cover's edges into it
    const end = room - $('mkSheet').offsetHeight;
    y = Math.min(top, Math.max(Math.min(top, end - 8 - phone.h * s), top + (end - top) / 2 - (at.top + at.height / 2) * s));
  }
  cover.move((phone.w - phone.w * s) / 2, y);
}
// The strips the phone keeps for its clock and home bar.
function insets() {
  const c = getComputedStyle($('maker'));
  return { top: parseFloat(c.paddingTop) || 0, bottom: parseFloat(c.paddingBottom) || 0 };
}
const refit = () => { if (m && cover) { measure(); place(); } };
addEventListener('resize', refit);
window.visualViewport?.addEventListener('resize', refit);
window.visualViewport?.addEventListener('scroll', refit);

function pick(id) {
  if (!(sel in PLAIN && id in PLAIN) && id !== sel) tab = 'words';
  sel = id;
  draw();
}

// ---------- undo ----------
// One finished change (a field left, a choice made, a slider let go) is one step.
function commit() {
  if (sameVibe(m, last)) return;
  past.push(last);
  last = snapshot(m);
}
function undo() {
  commit();   // a word still being typed counts as a change of its own
  const to = past.pop();
  if (!to) return;
  m = { ...snapshot(to), createdAt: m.createdAt, updatedAt: m.updatedAt, from: m.from };
  last = snapshot(m);
  draw();
}

// ---------- the sheet ----------
const LABEL = Object.fromEntries(WORD_GROUPS.flatMap(([, list]) => list));
const NAMES = { title: 'the title', call: 'the prompt', words: 'your words', pic: 'the picture', name: 'name and share', share: 'share with everyone',
  photo: 'the photo button', talk: 'the talk button', write: 'the write button', listening: 'while you talk', settle: 'the save button', letGo: 'the delete button', earlier: 'the past cards tab' };
// Two words are seen only for a moment, so they are changed beside the button they follow.
const ALSO = { listening: ['resting'], settle: ['settled'] };
const tabsOf = id => id === 'title' || id === 'call' ? ['words', 'lettering', 'colour'] : id === 'earlier' ? null : id in PLAIN ? ['words', 'colour'] : null;
const seg = (list, on, name) => `<div class="mk-seg" role="group">${list.map(([v, l]) => `<button type="button" data-${name}="${v}" aria-pressed="${v === on}">${l}</button>`).join('')}</div>`;
const colorIn = (k, label) => `<label class="mk-color"><input type="color" data-color="${k}" value="${m.colors[k]}"><span>${label}</span></label>`;
const check = (attr, on, label, off = false) => `<label class="mk-toggle"><input type="checkbox" ${attr} ${on ? 'checked' : ''} ${off ? 'disabled' : ''}> ${label}</label>`;

function lineSheet(k) {
  const v = m.words[k], byDay = typeof v === 'object', p = nowPart();
  const hint = k === 'title' ? 'the light is here' : 'speak to the light';
  return `<input ${byDay ? `data-day="${k}.${p}"` : `data-word="${k}"`} value="${esc(byDay ? v[p] || '' : v)}" maxlength="80" aria-label="${NAMES[k]}" placeholder="${esc(byDay ? Object.values(v).find(Boolean) || hint : hint)}">
    ${check(`data-byday="${k}"`, byDay, 'changes through the day')}
    ${byDay ? `<div class="mk-x" data-keep="day">${DAYPARTS.map(([id, l]) => `<button type="button" class="pill" data-part="${id}" aria-pressed="${id === p}">${l}</button>`).join('')}</div>` : ''}`;
}
function letteringSheet(k) {
  const f = m.font, now = FONTS.find(x => x.id === f.title) || FONTS[0], zh = CJK_FONTS.find(x => x.id === f.cjk) || CJK_FONTS[0];
  const words = asTemplate(m, urlOf)[k](when()) || 'the light is here';
  loadFonts(document, allFontsHref());
  return `<div class="mk-x" data-keep="font" role="group" aria-label="Font">${FONTS.map(x => `<button type="button" class="mk-font" data-title="${x.id}" aria-pressed="${x === now}"><span style="font-family:${x.family}, ${zh.family};font-style:${f.italic !== false && !x.noItalic ? 'italic' : 'normal'}">${esc(words)}</span><small>${esc(x.name)}</small></button>`).join('')}</div>
    <div class="mk-x" data-keep="cjk" role="group" aria-label="中文 font">${CJK_FONTS.map(x => `<button type="button" class="mk-font zh" data-cjk="${x.id}" aria-pressed="${x === zh}"><span style="font-family:${x.family}">${esc(x.name)}</span></button>`).join('')}</div>
    <div class="mk-row"><label class="mk-range"><span>size</span><input type="range" data-size min="0.75" max="1.35" step="0.05" value="${f.size || 1}"></label>
    ${check('data-italic', f.italic !== false && !now.noItalic, 'italic', now.noItalic)}</div>
    <p class="small">The title and the prompt share one lettering.</p>`;
}
const inkSheet = () => `<div class="mk-colors">${colorIn('ink', 'words')}</div>
  ${check('data-lightcover', m.lightCover, 'light words on the cover, for a dark picture')}`;
const buttonColors = () => `<div class="mk-colors">${colorIn('accent', 'main button')}${colorIn('accentInk', 'its words')}${colorIn('sun', 'the light')}</div>
  <label class="mk-range"><span>glow of the light</span><input type="range" data-glow min="0.2" max="1" step="0.05" value="${m.colors.glow}"></label>
  <p class="small">The main button is “save”, in a card.</p>`;
const buttonWords = id => [id, ...(ALSO[id] || [])].map(k => {
  const own = m.words.buttons[k];
  const input = `<input data-btn="${k}" value="${esc(own === PLAIN[k] || own === OLD_PLAIN[k] ? '' : own || '')}" placeholder="${esc(PLAIN[k])}" maxlength="30" aria-label="${LABEL[k]}">`;
  return ALSO[id] ? `<label class="mk-field"><span class="small">${LABEL[k]}</span>${input}</label>` : input;
}).join('') + '<p class="small">Leave it empty to keep the usual word.</p>';
const wordsSheet = () => `${check('data-usewords', m.font.words, 'use the title lettering here too')}<div class="mk-colors">${colorIn('ink', 'words')}</div>`;
function pictureSheet() {
  const k = view === 'cover' ? 'cover' : 'card', p = m[k], own = p?.from === 'own';
  return `${k === 'card' ? `<p class="small">Behind your words, inside a card.</p><div>
      <label class="mk-toggle"><input type="radio" name="cardFrom" value="cover" ${own ? '' : 'checked'}> the cover, softened</label>
      <label class="mk-toggle"><input type="radio" name="cardFrom" value="own" ${own ? 'checked' : ''}> a picture of its own</label></div>` : ''}
    <div class="actions">${k === 'cover' || own ? `<button type="button" class="pill" data-choose="${k}">${p?.blob ? 'another picture' : 'choose a picture'}</button>` : ''}
      ${p?.blob || (k === 'card' && m.cover) ? `<button type="button" class="pill" data-adjust="${k}">crop and soften</button>` : ''}
      ${m.cover ? '<button type="button" id="mkAuto" class="pill">take the colours from the cover</button>' : ''}</div>
    ${k === 'cover' || own ? `<p class="small">or one of ours</p><div class="mk-x" data-keep="ours">${TEMPLATES.filter(t => t.art).map(t =>
      `<button type="button" class="mk-ours" data-ours="${t.id}"><img src="${t.art}-thumb.jpg" alt="">${esc(t.name)}</button>`).join('')}</div><p id="mkNote" class="small mk-note" role="status" hidden></p>` : ''}
    <div class="mk-colors">${m.cover ? '' : colorIn('top', 'sky')}${colorIn('bottom', 'ground')}</div>`;
}
const nameSheet = () => `<input data-meta="name" value="${esc(m.name)}" maxlength="40" aria-label="its name" placeholder="its name, e.g. Morning tea">
  <input data-meta="blurb" value="${esc(m.blurb)}" maxlength="80" aria-label="about it" placeholder="a few words about it (shown in the list)">
  <input data-meta="by" value="${esc(m.by)}" maxlength="40" aria-label="made by" placeholder="made by (only if you share it)">
  <div class="actions"><button type="button" id="mkSave" class="pill strong">keep this vibe</button><button type="button" id="mkFile" class="pill">save as a file</button><button type="button" id="mkShare" class="pill">share with everyone</button></div>
  <p class="small mk-note" id="mkNote" role="status" hidden></p>
  ${stateLine(shareOf(m.id)) ? `<p class="small">${esc(stateLine(shareOf(m.id)))}</p>` : ''}
  ${removing ? deleteAsk() : m.createdAt !== m.updatedAt || m.from ? `<button type="button" id="mkDelete" class="link small">delete this vibe</button>` : ''}`;
// The same question as in the vibes list (js/main.js editRow).
const deleteAsk = () => { const off = removing.busy ? 'disabled' : ''; return `<div class="mk-ask"><b>delete “${esc(m.name.trim() || 'my vibe')}”?</b>
    ${isLive(shareOf(m.id)) ? `<label class="mk-toggle"><input type="checkbox" id="mkAll" ${removing.everywhere ? 'checked' : ''} ${off}> also from the community</label>` : ''}
    ${removing.said ? `<p class="small mk-note" role="status">${esc(removing.said)}</p>` : ''}
    <div class="actions"><button type="button" class="pill strong" data-remove="yes" ${off}>delete</button><button type="button" class="pill" data-remove="no" ${off}>keep</button></div></div>`; };

function shareSheet() {
  const s = shareOf(m.id), line = stateLine(s);
  if (!m.cover?.blob) return '<p class="small">A vibe needs a cover picture before it can be shared.</p>';
  return `<div class="tpl"><span class="thumb"><img src="${urlOf(m.thumb || m.cover.blob)}" alt=""></span><b>${esc(m.name.trim() || 'my vibe')}</b><span class="small">${esc(m.blurb)}${m.by ? `${m.blurb ? ' · ' : ''}by ${esc(m.by)}` : ''}</span></div>
    <p class="small">It is public as soon as you share it: anyone can see its pictures, name and words, and add it. Nothing from your cards goes with it. Only share pictures you are happy for anyone to see and use.</p>
    <input id="mkContact" value="${esc(contact ?? s?.contact)}" maxlength="254" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" aria-label="contact email, optional" placeholder="contact email (optional)">
    <p class="small">Only the keeper of Nowness sees the email, to write to you about this vibe.</p>
    ${line ? `<p class="small mk-note">${esc(line)}.</p>` : ''}
    <p class="small mk-note" id="mkNote" role="status" hidden></p>
    <div class="actions"><button type="button" id="mkSend" class="pill strong" ${sending ? 'disabled' : ''}>${isLive(s) ? 'share this version' : 'share'}</button>${isLive(s) ? `<button type="button" id="mkTake" class="pill" ${sending ? 'disabled' : ''}>delete from community</button>` : ''}</div>
    <p class="small">${isLive(s) ? 'Changes you make here stay on your phone until you share again. If you delete it, people who already added it keep their copy.' : 'You can delete it from the community at any time, from this phone.'} <a href="community/">See the community page.</a></p>`;
}

function drawSheet() {
  if (sel !== 'name' && !removing?.busy) removing = null;   // moved on to another part: the question is dropped
  const el = $('mkSheet'), at = {};
  el.querySelectorAll('[data-keep]').forEach(x => { at[x.dataset.keep] = x.scrollLeft; });
  $('mkFull').hidden = !full;
  document.querySelector('.mk-top').hidden = full;
  $('mkDock').hidden = full || !!sel;
  el.hidden = full || !sel;
  $('mkDock').innerHTML = `${seg(VIEWS, view, 'view')}<div class="actions"><button type="button" class="pill" data-open="pic">picture</button><button type="button" class="pill" data-open="name">name and share</button></div>`;
  if (!sel) { el.innerHTML = ''; return; }
  const tabs = tabsOf(sel);
  if (tabs && !tabs.includes(tab)) tab = 'words';
  const line = sel === 'title' || sel === 'call';
  const body = sel === 'name' ? nameSheet() : sel === 'share' ? shareSheet() : sel === 'pic' ? pictureSheet() : sel === 'words' ? wordsSheet()
    : line ? (tab === 'words' ? lineSheet(sel) : tab === 'lettering' ? letteringSheet(sel) : inkSheet())
      : tab === 'colour' ? buttonColors() : buttonWords(sel);
  el.innerHTML = `<div class="mk-head"><h2>${NAMES[sel]}</h2><button type="button" id="mkDone" class="pill strong">done</button></div>${tabs ? seg(tabs.map(t => [t, t]), tab, 'tab') : ''}${body}`;
  el.querySelectorAll('[data-keep]').forEach(x => { x.scrollLeft = at[x.dataset.keep] || 0; });
}

// ---------- reacting ----------
const onMaker = (type, fn) => document.addEventListener(type, e => { if (m && e.target.closest?.('#maker')) fn(e); });
onMaker('input', e => {
  const t = e.target, d = t.dataset;
  if (t.id === 'mkContact') { contact = t.value; return; }
  if (d.meta) m[d.meta] = t.value;
  else if (d.word) m.words[d.word] = t.value;
  else if (d.day) { const [k, p] = d.day.split('.'); m.words[k][p] = t.value; }
  else if (d.btn) m.words.buttons[d.btn] = t.value.trim() || PLAIN[d.btn];
  else if (d.color) m.colors[d.color] = t.value;
  else if ('glow' in d) m.colors.glow = t.value;
  else if ('size' in d) m.font.size = Number(t.value);
  else return;
  drawCover();
});
onMaker('change', async e => {
  const t = e.target, d = t.dataset;
  if (d.byday) {
    const k = d.byday, v = m.words[k];
    m.words[k] = t.checked ? Object.fromEntries(DAYPARTS.map(([p]) => [p, typeof v === 'string' ? v : ''])) : (Object.values(v).find(Boolean) || '');
  } else if ('lightcover' in d) m.lightCover = t.checked;
  else if ('italic' in d) m.font.italic = t.checked;
  else if ('usewords' in d) m.font.words = t.checked;
  else if (t.name === 'cardFrom') {
    if (t.value === 'cover') { m.card = m.cover ? { from: 'cover', crop: { ...(m.cover.crop || { x: .5, y: .5, z: 1 }) }, adjust: { ...CARD_ADJ, paper: m.card?.adjust?.paper || CARD_ADJ.paper } } : null; if (m.card) await renderCard(); }
    else m.card = { ...(m.card || {}), from: 'own', src: null, blob: null };
  } else { commit(); return drawCover(); }   // a field, colour or slider that has been let go: already drawn, now one undo step
  commit();
  draw();
});
onMaker('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (b.id === 'mkBack') return hooks.back?.();
  if (b.id === 'mkUndo') return undo();
  if (b.id === 'mkSee' || b.id === 'mkFull') { commit(); full = b.id === 'mkSee'; document.activeElement?.blur?.(); return draw(); }
  if (b.id === 'mkDone') { commit(); sel = null; removing = null; return draw(); }
  if (d.view) { view = d.view; sel = null; return draw(); }
  if (d.open) return pick(d.open);
  if (d.tab) { commit(); tab = d.tab; return draw(); }
  if (d.part) { commit(); part = d.part; return draw(); }
  if (d.title || d.cjk) { if (d.title) m.font.title = d.title; else m.font.cjk = d.cjk; commit(); return draw(); }
  if (d.choose) return choose(d.choose);
  if (d.ours) return useOurs(d.ours);
  if (d.adjust) return adjust(d.adjust);
  if (b.id === 'mkAuto') { await autoColors(); commit(); return draw(); }
  if (b.id === 'mkWear') { await save(); return hooks.wear?.(m.id); }
  if (b.id === 'mkSave') { await save(); draw(); return note('kept on this phone.'); }
  if (b.id === 'mkFile') return download(await packVibe(m));
  if (b.id === 'mkShare') return openShare();
  if (b.id === 'mkSend') return send();
  if (b.id === 'mkTake') return takeBack(b);
  if (b.id === 'mkDelete') { commit(); removing = { everywhere: true }; draw(); return $('mkSheet').scrollTo(0, $('mkSheet').scrollHeight); }
  if (d.remove) return remove(d.remove === 'yes');
});
async function remove(yes) {
  const vibe = m, it = removing;
  if (!it || it.busy) return;
  if (!yes) { removing = null; return draw(); }
  it.everywhere = !!$('mkAll')?.checked;
  it.busy = true; it.said = 'deleting…';
  draw();
  const failed = t => { if (m?.id === vibe.id) { it.busy = false; it.said = t; draw(); } };
  try { if (it.everywhere) await unshare(vibe.id); }   // first, so that when it fails nothing has been deleted yet
  catch (e) { return failed(`not deleted: ${e.message}`); }
  try { await db.deleteVibe(vibe.id); } catch { return failed('this phone could not delete it. try again.'); }
  if (m?.id === vibe.id) kept = snapshot(m);   // nothing left to keep on the way out
  hooks.deleted?.(vibe.id);
}
function note(t) { const n = $('mkNote'); if (n) { n.textContent = t; n.hidden = !t; place(); } }

async function save() {
  if (!m.thumb && m.cover?.blob) m.thumb = await makeThumb(m.cover.blob);
  if (!m.name.trim()) m.name = 'my vibe';
  await db.putVibe(m);
  commit();
  kept = snapshot(m);
  await hooks.saved?.(m);
}
function download(file) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- sharing ----------
async function openShare() {
  if (m.cover?.blob) await save();   // what is shown is what is kept, and what will be sent
  pick('share');
  const it = m;
  // The answer may have come since. Not reachable: what this phone last heard is still shown.
  if (shareOf(it.id)) refreshShares().then(changed => { if (changed && m === it && sel === 'share' && !sending) drawSheet(); }).catch(() => {});
}
async function send() {
  if (sending) return;
  const it = m;
  sending = true;
  drawSheet();
  note('sharing…');
  let said = '';
  try {
    await save();
    await share(it.id, await vibeObject(it), (contact ?? shareOf(it.id)?.contact ?? '').trim());
    contact = null;
  } catch (e) {
    said = e instanceof NoAnswer ? `could not confirm that it was shared: ${e.message} try again, it will not be shared twice.` : `not shared. ${e.message}`;
  }
  sending = false;
  if (m === it && sel === 'share') { drawSheet(); place(); note(said); }
}
async function takeBack(b) {
  if (sending) return;
  if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = 'sure? tap again'; return; }
  const it = m;
  sending = true;
  let said = '';
  try { await unshare(it.id); } catch (e) { said = `could not confirm that it was deleted: ${e.message} try again.`; }
  sending = false;
  if (m === it && sel === 'share') { drawSheet(); place(); note(said); }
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
// A painting of one of our own vibes. It already has the right shape, so it goes straight on, untouched; "crop and soften" can change it after.
async function useOurs(id) {
  const vibe = m, k = view === 'cover' ? 'cover' : 'card';
  let src = null;
  try {
    const r = await fetch(`${TEMPLATES.find(t => t.id === id).art}-cover.jpg`);
    if (r.ok) src = await r.blob();
  } catch { /* no connection, and the painting is not on this phone yet */ }
  if (m !== vibe) return;   // the editor was closed, or shows another vibe, while it loaded
  if (!src) return note('could not get that picture. check the connection and try again.');
  const crop = { x: .5, y: .5, z: 1 };
  if (k === 'cover') {
    m.cover = { src, blob: src, crop, adjust: { ...COVER_ADJ } };
    m.thumb = await makeThumb(src);
    if (!m.card || m.card.from === 'cover') { m.card = { from: 'cover', crop: { ...crop }, adjust: { ...CARD_ADJ } }; await renderCard(); }
    await autoColors();
  } else {
    m.card = { from: 'own', src, crop, adjust: { ...CARD_ADJ } };
    await renderCard();
  }
  commit();
  draw();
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
      return draw();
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
      close();
      commit();
      if (k === 'cover') view = 'cover'; else if (view === 'cover') view = 'card';
      draw();
    }
  };
}
