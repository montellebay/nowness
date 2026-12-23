// Vibes people make themselves: their own pictures, colours, lettering and words.
// Kept on the phone (IndexedDB "vibes"), packed into one file to share, and read back from a file
// or from the community list (community/index.json, published with the app once Hoshun approves).
import * as db from './db.js';
import { PLAIN, OLD_PLAIN } from './templates.js';

export const FORMAT = 'nowness-vibe/1';

// ---------- the words, by where they show up ----------
// Parts of the day a title or prompt can change with. [key, label, from hour]
export const DAYPARTS = [['night', 'night', 0], ['dawn', 'dawn', 5], ['morning', 'morning', 8], ['afternoon', 'afternoon', 12], ['evening', 'evening', 17], ['late', 'late night', 21]];
// Button and status words, grouped by the moment they appear.
export const WORD_GROUPS = [
  ['the bar', [['photo', 'the photo button'], ['talk', 'the talk button'], ['write', 'the write button']]],
  ['while you speak', [['listening', 'beside the moving light'], ['resting', 'as a clip ends']]],
  ['after you speak', [['settle', 'to save the card'], ['letGo', 'to delete the card'], ['settled', 'after the card is saved']]],
  ['at the foot', [['earlier', 'past cards']]],
];

// ---------- lettering ----------
// Title fonts. `gf` is the Google Fonts family spec, loaded only when a vibe uses it.
export const FONTS = [
  { id: 'cormorant', name: 'Cormorant', family: "'Cormorant Garamond'" },
  { id: 'ebgaramond', name: 'EB Garamond', family: "'EB Garamond'", gf: 'EB+Garamond:ital@0;1' },
  { id: 'fraunces', name: 'Fraunces', family: "'Fraunces'", gf: 'Fraunces:ital,wght@0,400;1,400' },
  { id: 'playfair', name: 'Playfair', family: "'Playfair Display'", gf: 'Playfair+Display:ital@0;1' },
  { id: 'lora', name: 'Lora', family: "'Lora'", gf: 'Lora:ital@0;1' },
  { id: 'josefin', name: 'Josefin Sans', family: "'Josefin Sans'", gf: 'Josefin+Sans:ital,wght@0,300;1,300', sans: true },
  { id: 'quicksand', name: 'Quicksand', family: "'Quicksand'", gf: 'Quicksand:wght@400', sans: true, noItalic: true },
  { id: 'instrument', name: 'Instrument Sans', family: "'Instrument Sans'", sans: true },
  { id: 'caveat', name: 'Caveat (hand)', family: "'Caveat'", gf: 'Caveat', noItalic: true, scale: 1.15 },
  { id: 'amatic', name: 'Amatic (hand)', family: "'Amatic SC'", gf: 'Amatic+SC', noItalic: true, scale: 1.2 },
];
// Fonts for 中文 in the same title.
export const CJK_FONTS = [
  { id: 'wenkai', name: '霞鹜文楷 WenKai', family: "'LXGW WenKai', 'LXGW WenKai TC'" },
  { id: 'xiaowei', name: '站酷小薇 XiaoWei', family: "'ZCOOL XiaoWei'", gf: 'ZCOOL+XiaoWei' },
  { id: 'notoserif', name: '思源宋体 Song', family: "'Noto Serif SC'", gf: 'Noto+Serif+SC:wght@400' },
  { id: 'mashan', name: '马善政 brush', family: "'Ma Shan Zheng'", gf: 'Ma+Shan+Zheng' },
  { id: 'longcang', name: '龙藏 hand', family: "'Long Cang'", gf: 'Long+Cang' },
];
const fontOf = (list, id) => list.find(f => f.id === id) || list[0];
const gfHref = (...fs) => {
  const fam = fs.filter(f => f.gf).map(f => 'family=' + f.gf);
  return fam.length ? `https://fonts.googleapis.com/css2?${fam.join('&')}&display=swap` : '';
};
// Every title font at once, for the editor's picker, where each choice is written in its own font.
export const allFontsHref = () => gfHref(...FONTS, ...CJK_FONTS);
export function fontStyle(font = {}) {
  const f = fontOf(FONTS, font.title), c = fontOf(CJK_FONTS, font.cjk);
  const stack = `${f.family}, ${c.family}, ${f.sans ? 'system-ui, sans-serif' : 'Georgia, serif'}`;
  return {
    href: gfHref(f, c), display: stack, upright: f.noItalic || font.italic === false,
    scale: String(Math.round((f.scale || 1) * (Number(font.size) || 1) * 100) / 100),
    words: font.words ? stack : '', kai: font.words ? `${c.family}, var(--kai-base)` : '',
  };
}

// ---------- a new vibe ----------
export function blankVibe() {
  const now = Date.now();
  return {
    id: 'my-' + db.uid(), format: FORMAT, name: '', blurb: '', by: '',
    createdAt: now, updatedAt: now,
    cover: null,            // { blob, src, crop: {x, y, z}, adjust: {light, colour, warmth, fade, soften} }
    card: null,             // same shape, plus from: 'cover' | 'own'
    thumb: null,            // blob
    colors: { top: '#c9d6df', bottom: '#e8e4dc', sun: '#fff8e6', glow: '.65', ink: '#2b2e33', accent: '#4a5a6a', accentInk: '#fbfaf6' },
    lightCover: false,      // light words on a dark cover
    font: { title: 'cormorant', cjk: 'wenkai', italic: true, size: 1, words: false },
    words: { title: 'the light is here', call: 'speak to the light', buttons: { ...PLAIN } },
    shared: null,           // { at } once packed to send to the community
  };
}

// ---------- undo in the editor ----------
// A copy that later edits cannot reach. Pictures are shared, not copied: they are never changed in place.
const partCopy = p => p && { ...p, crop: p.crop && { ...p.crop }, adjust: p.adjust && { ...p.adjust } };
export const snapshot = m => ({ ...m, colors: { ...m.colors }, font: { ...m.font }, words: structuredClone(m.words), cover: partCopy(m.cover), card: partCopy(m.card) });
// Do two copies look and read the same?
const plain = m => JSON.stringify([m.name, m.blurb, m.by, m.colors, m.lightCover, m.font, m.words, m.cover && [m.cover.crop, m.cover.adjust], m.card && [m.card.from, m.card.crop, m.card.adjust]]);
export const sameVibe = (a, b) => a.cover?.blob === b.cover?.blob && a.card?.blob === b.card?.blob && plain(a) === plain(b);

// ---------- turning a stored vibe into something the app can wear ----------
const urls = new Map();   // vibe id -> object URLs, so they can be freed when the vibe changes
export function freeURLs(id) { for (const u of urls.get(id) || []) URL.revokeObjectURL(u); urls.delete(id); }
const say = (v, d = new Date()) => {
  if (typeof v === 'string') return v;
  const h = d.getHours();
  const part = DAYPARTS.filter(([, , from]) => from <= h).pop()[0];
  return v?.[part] || Object.values(v || {}).find(Boolean) || '';
};
// `urlOf` makes the picture addresses; the editor brings its own, so the ones the app is wearing are left alone.
export function asTemplate(m, urlOf) {
  if (!urlOf) freeURLs(m.id);
  const u = urlOf || (b => { if (!b) return ''; const x = URL.createObjectURL(b); urls.get(m.id)?.push(x) ?? urls.set(m.id, [x]); return x; });
  const cover = u(m.cover?.blob), card = u(m.card?.blob || m.cover?.blob), thumb = u(m.thumb || m.cover?.blob);
  const fs = fontStyle(m.font);
  return {
    id: m.id, custom: true, name: m.name || 'my vibe', blurb: m.blurb || '',
    images: cover ? { cover, card, thumb } : null,
    swatch: [m.colors.top, m.colors.bottom],   // its small picture in the list when it has no cover
    colors: m.colors, lightCover: !!m.lightCover,
    font: { href: fs.href, display: fs.display, upright: fs.upright, scale: fs.scale, words: fs.words, kai: fs.kai },
    title: d => say(m.words.title, d), call: d => say(m.words.call, d),
    w: { ...PLAIN, ...clean(m.words.buttons) },
  };
}
const clean = o => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => k in PLAIN && typeof v === 'string' && v.trim() && v.trim() !== OLD_PLAIN[k]).map(([k, v]) => [k, v.trim()]));

// ---------- pictures ----------
const W = 768, H = 1376;   // the same 9:16 size as the painted vibes
export const loadBitmap = async blob => {
  try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
  catch { return await createImageBitmap(blob); }
};
// Draw a picture into a 9:16 frame. crop: x, y = the centre of the frame in the picture (0..1), z = zoom (1 = just fills).
// adjust: light, colour, warmth in -1..1; fade (toward the paper colour) and soften in 0..1.
export function renderPicture(bmp, crop, adjust, w = W, h = H, paper = '#f4efe6') {
  const cv = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const s = Math.max(w / bmp.width, h / bmp.height) * (crop.z || 1);
  const dw = bmp.width * s, dh = bmp.height * s;
  const x = clamp(w / 2 - crop.x * dw, w - dw, 0), y = clamp(h / 2 - crop.y * dh, h - dh, 0);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, x, y, dw, dh);
  const a = adjust || {};
  if (a.soften > 0) {   // blur by shrinking and growing back: works in every browser
    const k = 1 + a.soften * 13;
    const sm = Object.assign(document.createElement('canvas'), { width: Math.max(2, Math.round(w / k)), height: Math.max(2, Math.round(h / k)) });
    const sc = sm.getContext('2d');
    sc.imageSmoothingQuality = 'high';
    sc.drawImage(cv, 0, 0, sm.width, sm.height);
    ctx.drawImage(sm, 0, 0, w, h);
  }
  if (a.light || a.colour || a.warmth || a.fade) {
    const img = ctx.getImageData(0, 0, w, h), d = img.data;
    const [pr, pg, pb] = rgb(paper);
    const L = 1 + (a.light || 0) * .5, S = 1 + (a.colour || 0), Wm = (a.warmth || 0) * 28, F = a.fade || 0;
    for (let i = 0; i < d.length; i += 4) {
      let r = d[i] * L, g = d[i + 1] * L, b = d[i + 2] * L;
      const m = .299 * r + .587 * g + .114 * b;
      r = m + (r - m) * S + Wm; g = m + (g - m) * S + Wm * .25; b = m + (b - m) * S - Wm;
      d[i] = r + (pr - r) * F; d[i + 1] = g + (pg - g) * F; d[i + 2] = b + (pb - b) * F;
    }
    ctx.putImageData(img, 0, 0);
  }
  return cv;
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const toBlob = (cv, q = .86) => new Promise(r => cv.toBlob(r, 'image/jpeg', q));
export async function makeThumb(blob) {
  const bmp = await loadBitmap(blob);
  const cv = Object.assign(document.createElement('canvas'), { width: 168, height: 168 });
  const s = 168 / bmp.width;
  cv.getContext('2d').drawImage(bmp, 0, (168 - bmp.height * s) * .4, 168, bmp.height * s);
  return toBlob(cv, .8);
}

// Colours that suit a picture: the sky at its top, the ground at its foot, an accent from its strongest colour.
export function colorsFrom(cv) {
  const sm = Object.assign(document.createElement('canvas'), { width: 36, height: 64 });
  const c = sm.getContext('2d', { willReadFrequently: true });
  c.drawImage(cv, 0, 0, 36, 64);
  const d = c.getImageData(0, 0, 36, 64).data;
  const avg = (y0, y1) => { let r = 0, g = 0, b = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = 0; x < 36; x++) { const i = (y * 36 + x) * 4; r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; } return [r / n, g / n, b / n]; };
  const top = avg(0, 16), bottom = avg(51, 64), all = avg(0, 64);
  const px = [];
  for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2]]);
  const sat = p => Math.max(...p) - Math.min(...p);
  px.sort((a, b) => sat(b) - sat(a));
  const strong = px.slice(0, 60).reduce((s, p) => s.map((v, k) => v + p[k] / 60), [0, 0, 0]);
  const dark = lum(bottom) < .45;
  let accent = strong;
  while (lum(accent) > .42) accent = accent.map(v => v * .85);
  return {
    top: hex(top), bottom: hex(bottom),
    sun: hex(mixc(all, [255, 250, 236], .82)), glow: '.65',
    ink: dark ? '#fbf6ec' : hex(mixc(all, [20, 20, 24], .82)),
    accent: hex(accent), accentInk: '#fbfaf6',
    lightCover: lum(avg(8, 40)) < .42,
  };
}
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const hex = a => '#' + a.map(v => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
const mixc = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const lum = ([r, g, b]) => (.299 * r + .587 * g + .114 * b) / 255;

// ---------- one file per vibe ----------
// The file other people get: only the finished pictures (not the original photos), the colours, the lettering and the words.
export async function packVibe(m) {
  const data = async b => b ? db.blobToDataURL(b) : null;
  const out = {
    format: FORMAT, id: m.id, name: m.name, blurb: m.blurb, by: m.by || '', made: new Date(m.createdAt).toISOString(),
    colors: m.colors, lightCover: !!m.lightCover, font: m.font, words: m.words,
    images: { cover: await data(m.cover?.blob), card: await data(m.card?.blob), thumb: await data(m.thumb) },
  };
  return new File([JSON.stringify(out)], `${slug(m.name) || 'vibe'}.nowness-vibe.json`, { type: 'application/json' });
}
const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\u4e00-\u9fff]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

// Read a vibe file, checking every part, so a file from anywhere can only bring pictures, colours and plain words.
const IMG = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const text = (v, n = 80) => typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').slice(0, n) : '';
const words = v => typeof v === 'string' ? text(v)
  : Object.fromEntries(DAYPARTS.map(([k]) => [k, text(v?.[k])]).filter(([, s]) => s));
export async function unpackVibe(json, source = 'file') {
  const o = typeof json === 'string' ? JSON.parse(json) : json;
  if (o?.format !== FORMAT) throw new Error('this file is not a Nowness vibe');
  const im = o.images || {};
  if (!IMG.test(im.cover || '')) throw new Error('the vibe has no cover picture');
  for (const k of ['card', 'thumb']) if (im[k] && !IMG.test(im[k])) throw new Error('a picture in the vibe could not be read');
  if ((im.cover.length + (im.card || '').length + (im.thumb || '').length) > 6e6) throw new Error('the pictures are too large');
  const blob = async u => u ? (await fetch(u)).blob() : null;
  const m = blankVibe();
  const base = blankVibe();
  m.name = text(o.name, 40) || 'a vibe';
  m.blurb = text(o.blurb, 80);
  m.by = text(o.by, 40);
  for (const k of Object.keys(base.colors)) m.colors[k] = k === 'glow' ? String(clamp(Number(o.colors?.glow) || .65, 0, 1)) : COLOR.test(o.colors?.[k] || '') ? o.colors[k] : base.colors[k];
  m.lightCover = !!o.lightCover;
  const f = o.font || {};
  m.font = { title: fontOf(FONTS, f.title).id, cjk: fontOf(CJK_FONTS, f.cjk).id, italic: f.italic !== false, size: clamp(Number(f.size) || 1, .7, 1.4), words: !!f.words };
  m.words = { title: words(o.words?.title) || base.words.title, call: words(o.words?.call) || base.words.call,
    buttons: { ...PLAIN, ...Object.fromEntries(Object.keys(PLAIN).map(k => [k, text(o.words?.buttons?.[k], 30)]).filter(([, v]) => v)) } };
  m.cover = { blob: await blob(im.cover) };
  m.card = im.card ? { blob: await blob(im.card), from: 'own' } : null;
  m.thumb = im.thumb ? await blob(im.thumb) : await makeThumb(m.cover.blob);
  m.from = { source, id: text(o.id, 60), at: Date.now() };
  return m;
}

// ---------- the community list ----------
// Approved vibes live in community/ next to the app. The list says what is there; each vibe is its own file.
export async function communityList() {
  const r = await fetch('community/index.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error('the list could not be reached');
  const j = await r.json();
  return (j.vibes || []).filter(x => x && x.file && /^community\/vibes\/[\w.-]+\.json$/.test(x.file));
}
export async function fetchCommunityVibe(entry) {
  const r = await fetch(entry.file, { cache: 'no-cache' });
  if (!r.ok) throw new Error('the vibe could not be reached');
  return unpackVibe(await r.json(), 'community');
}
