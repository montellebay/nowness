// Templates: the art style lives here, apart from the app.
// A template gives the colours, the backdrop drawing, the thing you touch to speak, the lettering and the wording.
// The paintings are original images made for Nowness (in art/).
import { applySky, lightWords, lightCall } from './sky.js';

const hourly = list => (d = new Date()) => { const h = d.getHours() + d.getMinutes() / 60; return list.filter(([s]) => s <= h).pop()[1]; };
// A painted template: the full painting is the cover while the card is blank,
// and a quieter painting of the same place sits behind the card once there are words. Some have a wide twin of both
// (-wide.jpg) for large screens, where the phone-shaped one is stretched until it blurs.
const paint = (id, wide = false) => ({ art: `art/${id}`, wide });

// The words on the buttons are the same in every vibe, so the controls are easy to follow.
// Only the title and the prompt under the light change with the vibe.
export const PLAIN = { listening: 'listening', resting: 'resting', talk: 'talk', photo: 'photo', write: 'write',
  settle: 'save', letGo: 'delete', settled: 'saved', earlier: 'earlier' };
// Action words from before they were made plain. A vibe that still carries one of these gets today's word.
export const OLD_PLAIN = { settle: 'let it settle', letGo: 'let go', settled: 'it has settled' };

// ---------- the vibes ----------
export const TEMPLATES = [
  {
    id: 'sky', name: 'Sky', blurb: 'the light of the hour',
    swatch: ['#7fb2e5', '#d7e9f7'],
    title: lightWords, call: lightCall,
    w: PLAIN,
  },
  {
    id: 'swans', name: 'Snow swans', blurb: 'quiet snow, white wings, a small red sun', ...paint('swans', true),
    colors: { top: '#b1bcb4', bottom: '#d2d3cd', sun: '#f7f4ea', glow: '.7', ink: '#28332f' },
    title: hourly([[0, 'the snow is sleeping'], [5, 'first light on the snow'], [9, 'the snow is quiet'], [17, 'gold on the far hills'], [20, 'the moon is on the snow']]),
    call: hourly([[0, 'whisper it to the wings'], [5, 'tell it to the swans'], [20, 'whisper it to the wings']]),
    w: PLAIN,
  },
  {
    id: 'kailash', name: '岡仁波齊', blurb: 'Kailash at first light, the lake below', ...paint('kailash'),
    colors: { top: '#c2e4ef', bottom: '#d5ccbe', sun: '#ffe4b8', glow: '.6', ink: '#3a2a22' },
    title: hourly([[0, 'the mountain keeps the night'], [5, 'first light on the mountain'], [8, 'the mountain is still'], [16, 'the mountain is turning gold'], [20, 'the mountain keeps the night']]),
    call: 'speak toward the peak',
    w: PLAIN,
  },
  {
    id: 'shasta', name: 'Mt Shasta', blurb: 'alpenglow over the lake and the pines', ...paint('shasta', true),
    colors: { top: '#8ca9b7', bottom: '#c0c0b7', sun: '#f8d6c0', glow: '.6', ink: '#24333a' },
    title: hourly([[0, 'the mountain sleeps under stars'], [5, 'alpenglow on the mountain'], [8, 'the mountain is out'], [16, 'the mountain is turning pink'], [20, 'the mountain sleeps under stars']]),
    call: 'tell the mountain',
    w: PLAIN,
  },
  {
    id: 'ocean', name: 'Ocean', blurb: 'Mori Point, wind and waves on Highway 1', ...paint('ocean'),
    colors: { top: '#abd7f1', bottom: '#b9dde6', sun: '#eef8f5', glow: '.55', ink: '#1d3a44' },
    title: hourly([[0, 'the sea is breathing in the dark'], [5, 'the fog is lifting'], [9, 'the tide is in'], [16, 'the sun is on the water'], [20, 'the sea is breathing in the dark']]),
    call: 'tell it to the sea',
    w: PLAIN,
  },
  {
    id: 'forest', name: 'Sequoia forest', blurb: 'light falling between the giants', ...paint('forest', true),
    colors: { top: '#9b7057', bottom: '#ebd9bf', sun: '#ffe6b0', glow: '.6', ink: '#3a2418' },
    title: hourly([[0, 'the giants are sleeping'], [5, 'light comes into the grove'], [9, 'the giants are breathing'], [16, 'gold between the trunks'], [20, 'the giants are sleeping']]),
    call: 'speak to the forest',
    w: PLAIN,
  },
  {
    id: 'crystal', name: 'Crystal', blurb: 'the amethyst listens, the quartz holds the light', ...paint('crystal'),
    colors: { top: '#c7afce', bottom: '#e2ddde', sun: '#fbf4ff', glow: '.75', ink: '#33284a' },
    title: hourly([[0, 'the crystal holds the night'], [5, 'breathe with the first light'], [9, 'breathe with the light'], [17, 'the light is softening'], [21, 'the crystal holds the night']]),
    call: 'speak into the crystal',
    w: PLAIN,
  },
];

// The vibe a new phone starts with (Hoshun, 2026-12-20), and the one used when a vibe is missing.
export const DEFAULT_VIBE = 'shasta';
export const getTemplate = id => TEMPLATES.find(t => t.id === id) || TEMPLATES.find(t => t.id === DEFAULT_VIBE);
export const say = (v, d) => typeof v === 'function' ? v(d) : v;

// A tablet, a computer's window or an unfolded phone. Other phones are smaller than this one way or the other, however they
// are held, so they never load the wide paintings.
const LARGE = '(min-width: 600px) and (min-height: 500px)';
const ours = (t, k) => `<picture>${t.wide ? `<source media="${LARGE}" srcset="${t.art}-${k}-wide.jpg">` : ''}<img class="paint ${k}" src="${t.art}-${k}.jpg" alt=""></picture>`;
// A person's own picture is only phone-shaped. In a wide window it stands in the middle, over a soft copy of itself (styles.css).
const theirs = (src, k) => `<div class="paint ${k}"><img class="sides" src="${src}" alt=""><img class="whole" src="${src}" alt=""></div>`;

const VARS = ['--top', '--bottom', '--sun', '--glow', '--ink', '--display', '--sans', '--serif', '--display-style', '--display-weight', '--display-scale', '--display-case', '--accent', '--accent-ink', '--kai'];
// Put a template's art, lettering and colours on a page: the app's own, or the cover in the vibe editor (js/cover.js),
// so both always look the same. The scene is only rebuilt when its pictures change, so it never flickers.
export function dress(doc, t) {
  const root = doc.documentElement, r = root.style;
  VARS.forEach(v => r.removeProperty(v));
  root.dataset.tpl = t.id;
  // A painted vibe: ours in art/, or someone's own pictures (t.images, kept on the phone).
  const pic = t.images || (t.art && { cover: `${t.art}-cover.jpg`, card: `${t.art}-card.jpg` });
  root.dataset.paint = pic ? '1' : '';
  root.dataset.custom = t.custom ? '1' : '';
  root.dataset.lightcover = t.lightCover ? '1' : '';
  const scene = doc.getElementById('scene'), key = pic ? `${pic.cover} ${pic.card}` : '';
  if (scene.dataset.pics !== key) {
    scene.dataset.pics = key;
    scene.innerHTML = pic
      ? ['cover', 'card'].map(k => t.images ? theirs(pic[k], k) : ours(t, k)).join('')
      : '';
  }
  const f = t.font || {};
  if (f.href) loadFonts(doc, f.href);
  if (f.display) r.setProperty('--display', f.display);
  if (f.body) r.setProperty('--sans', f.body);
  if (f.upright) r.setProperty('--display-style', 'normal');
  if (f.weight) r.setProperty('--display-weight', f.weight);
  if (f.scale) r.setProperty('--display-scale', f.scale);
  if (f.caps) r.setProperty('--display-case', 'uppercase');
  if (f.words) r.setProperty('--serif', f.words);
  if (f.kai) r.setProperty('--kai', f.kai);
  if (t.colors?.accent) { r.setProperty('--accent', t.colors.accent); r.setProperty('--accent-ink', t.colors.accentInk || '#fff'); }
  if (t.colors) for (const k of ['top', 'bottom', 'sun', 'glow', 'ink']) if (t.colors[k]) r.setProperty('--' + k, t.colors[k]);
}
export function loadFonts(doc, href) {
  if (!doc.querySelector(`link[href="${href}"]`)) doc.head.append(Object.assign(doc.createElement('link'), { rel: 'stylesheet', href }));
}

let drawn = '';
// Put a template on the page. Called again as the hour moves, which only the Sky needs.
export function applyTemplate(t, date = new Date()) {
  const root = document.documentElement;
  const key = t.id + (t.images?.cover || '');
  if (drawn !== key) { drawn = key; dress(document, t); }
  if (!t.colors) return applySky(date);
  for (const k of ['top', 'bottom', 'sun', 'glow', 'ink']) if (t.colors[k]) root.style.setProperty('--' + k, t.colors[k]);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t.colors.top);
  root.dataset.night = t.night ? '1' : '';
}

// A small picture of a template, for the picker.
export const thumb = t => t.images || t.art
  ? `<span class="thumb" style="background:center/cover url('${t.images ? t.images.thumb : t.art + '-thumb.jpg'}')"></span>`
  : `<span class="thumb skythumb" style="background:linear-gradient(${t.swatch.join(',')})"><i></i></span>`;
