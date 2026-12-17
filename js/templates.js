// Templates: the art style lives here, apart from the app.
// A template gives the colours, the backdrop drawing, the thing you touch to speak, the lettering and the wording.
// The paintings are original images made for Nowness (in art/).
import { applySky, lightWords, lightCall } from './sky.js';

const hourly = list => (d = new Date()) => { const h = d.getHours() + d.getMinutes() / 60; return list.filter(([s]) => s <= h).pop()[1]; };
// A painted template: the full painting is the cover while the card is blank,
// and a quieter painting of the same place sits behind the card once there are words.
const paint = id => ({ art: `art/${id}` });

// ---------- the templates ----------
export const TEMPLATES = [
  {
    id: 'sky', name: 'Sky', blurb: 'the light of the hour',
    swatch: ['#7fb2e5', '#d7e9f7'],
    orb: '<span class="core"></span>',
    title: lightWords, call: lightCall,
    w: { listening: 'listening', resting: 'resting', rest: 'rest', keepGoing: 'keep going', photo: 'photo', write: 'write',
      settle: 'let it settle', letGo: 'let go', settled: 'it has settled into the light', earlier: 'earlier' },
  },
  {
    id: 'swans', name: 'Snow swans', blurb: 'quiet snow, white wings, a small red sun', ...paint('swans'),
    colors: { top: '#b1bcb4', bottom: '#d2d3cd', sun: '#fbfaf3', ink: '#28332f' },
    title: hourly([[0, 'the snow is sleeping'], [5, 'first light on the snow'], [9, 'the snow is quiet'], [17, 'gold on the far hills'], [20, 'the moon is on the snow']]),
    call: hourly([[0, 'whisper it to the wings'], [5, 'tell it to the swans'], [20, 'whisper it to the wings']]),
    w: { listening: 'the swans are listening', resting: 'gliding', rest: 'land', keepGoing: 'fly on', photo: 'a glimpse', write: 'a line',
      settle: 'let it fly home', letGo: 'let snow cover it', settled: 'it has flown home', earlier: 'earlier flights' },
  },
  {
    id: 'kailash', name: '岡仁波齊', blurb: 'Kailash at first light, the lake below', ...paint('kailash'),
    colors: { top: '#c2e4ef', bottom: '#d5ccbe', sun: '#fff4dc', ink: '#3a2a22' },
    title: hourly([[0, 'the mountain keeps the night'], [5, 'first light on the mountain'], [8, 'the mountain is still'], [16, 'the mountain is turning gold'], [20, 'the mountain keeps the night']]),
    call: 'speak toward the peak',
    w: { listening: 'the mountain is listening', resting: 'still as the lake', rest: 'pause', keepGoing: 'walk on', photo: 'a glimpse', write: 'a line',
      settle: 'leave it with the prayer flags', letGo: 'give it to the wind', settled: 'it flutters with the flags', earlier: 'the path walked' },
  },
  {
    id: 'shasta', name: 'Mt Shasta', blurb: 'alpenglow over the lake and the pines', ...paint('shasta'),
    colors: { top: '#8ca9b7', bottom: '#c0c0b7', sun: '#ffe9cf', ink: '#24333a' },
    title: hourly([[0, 'the mountain sleeps under stars'], [5, 'alpenglow on the mountain'], [8, 'the mountain is out'], [16, 'the mountain is turning pink'], [20, 'the mountain sleeps under stars']]),
    call: 'tell the mountain',
    w: { listening: 'the mountain is listening', resting: 'a cloud rests on the peak', rest: 'make camp', keepGoing: 'climb on', photo: 'the view', write: 'trail notes',
      settle: 'leave it at the summit', letGo: 'give it to the wind', settled: 'left at the summit', earlier: 'the trail behind' },
  },
  {
    id: 'ocean', name: 'Ocean', blurb: 'Mori Point, wind and waves on Highway 1', ...paint('ocean'),
    colors: { top: '#abd7f1', bottom: '#b9dde6', sun: '#fffbea', ink: '#1d3a44' },
    title: hourly([[0, 'the sea is breathing in the dark'], [5, 'the fog is lifting'], [9, 'the tide is in'], [16, 'the sun is on the water'], [20, 'the sea is breathing in the dark']]),
    call: 'tell it to the sea',
    w: { listening: 'the sea is listening', resting: 'between waves', rest: 'pause', keepGoing: 'the next wave', photo: 'a snapshot', write: 'a line',
      settle: 'keep it in a shell', letGo: 'let the tide take it', settled: 'tucked into a shell', earlier: 'the shoreline' },
  },
  {
    id: 'forest', name: 'Sequoia forest', blurb: 'light falling between the giants', ...paint('forest'),
    colors: { top: '#9b7057', bottom: '#ebd9bf', sun: '#fff1d0', ink: '#3a2418' },
    title: hourly([[0, 'the giants are sleeping'], [5, 'light comes into the grove'], [9, 'the giants are breathing'], [16, 'gold between the trunks'], [20, 'the giants are sleeping']]),
    call: 'speak to the forest',
    w: { listening: 'the forest is listening', resting: 'standing still', rest: 'pause', keepGoing: 'keep growing', photo: 'look up', write: 'a line',
      settle: 'keep it in the rings', letGo: 'let it fall like a needle', settled: 'it is in the rings now', earlier: 'older rings' },
  },
  {
    id: 'crystal', name: 'Crystal', blurb: 'the amethyst listens, the quartz holds the light', ...paint('crystal'),
    colors: { top: '#c7afce', bottom: '#e2ddde', sun: '#fff7ee', ink: '#33284a' },
    title: hourly([[0, 'the crystal holds the night'], [5, 'breathe with the first light'], [9, 'breathe with the light'], [17, 'the light is softening'], [21, 'the crystal holds the night']]),
    call: 'speak into the crystal',
    w: { listening: 'the crystal is listening', resting: 'resting in the light', rest: 'pause', keepGoing: 'keep flowing', photo: 'a glimpse', write: 'a line',
      settle: 'keep it in the crystal', letGo: 'let it dissolve in light', settled: 'held in the crystal', earlier: 'held moments' },
  },
];

export const getTemplate = id => TEMPLATES.find(t => t.id === id) || TEMPLATES[0];
export const say = (v, d) => typeof v === 'function' ? v(d) : v;

const VARS = ['--top', '--bottom', '--sun', '--ink', '--display', '--sans', '--display-style', '--display-weight', '--display-scale', '--display-case'];
let drawn = '';
// Put a template on the page. Called again as the hour moves, which only the Sky needs.
export function applyTemplate(t, date = new Date()) {
  const root = document.documentElement, r = root.style;
  if (drawn !== t.id) {
    drawn = t.id;
    VARS.forEach(v => r.removeProperty(v));
    root.dataset.tpl = t.id;
    root.dataset.paint = t.art ? '1' : '';
    document.getElementById('scene').innerHTML = t.art
      ? `<div class="paint cover" style="background-image:url(${t.art}-cover.jpg)"></div><div class="paint card" style="background-image:url(${t.art}-card.jpg)"></div>`
      : '';
    const sun = document.getElementById('sun');
    sun.innerHTML = t.orb || '<span class="core"></span>';
    sun.classList.remove('art');
    const f = t.font || {};
    if (f.href && !document.querySelector(`link[href="${f.href}"]`)) {
      document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: f.href }));
    }
    if (f.display) r.setProperty('--display', f.display);
    if (f.body) r.setProperty('--sans', f.body);
    if (f.upright) r.setProperty('--display-style', 'normal');
    if (f.weight) r.setProperty('--display-weight', f.weight);
    if (f.scale) r.setProperty('--display-scale', f.scale);
    if (f.caps) r.setProperty('--display-case', 'uppercase');
  }
  if (!t.colors) return applySky(date);
  for (const [k, v] of Object.entries(t.colors)) r.setProperty('--' + k, v);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t.colors.top);
  root.dataset.night = t.night ? '1' : '';
}

// A small picture of a template, for the picker.
export const thumb = t => t.art
  ? `<span class="thumb" style="background:center/cover url(${t.art}-thumb.jpg)"></span>`
  : `<span class="thumb skythumb" style="background:linear-gradient(${t.swatch.join(',')})"><i></i></span>`;
