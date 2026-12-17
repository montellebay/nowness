// The light of now: the screen takes the sky colour of the hour.
// Each stop: [hour, top, bottom, sun, ink]
const STOPS = [
  [0, '#0d1424', '#1d2540', '#c9cbe0', '#e9e8f2'],
  [5, '#2a2f55', '#c98b8a', '#ffd9a8', '#fbf3ea'],
  [7, '#8fb3d9', '#f4c9a3', '#fff1c9', '#24304a'],
  [10, '#7fb2e5', '#d7e9f7', '#fffbe8', '#1f2c44'],
  [14, '#6aa6e0', '#cfe4f5', '#fff8dc', '#1f2c44'],
  [17, '#e9a46b', '#f6d7a7', '#fff0c2', '#3a2418'],
  [19, '#5b4a7a', '#e58f6f', '#ffd0a0', '#fdf1e7'],
  [21, '#1b2142', '#3b3463', '#dcd3f0', '#eeeaf7'],
  [24, '#0d1424', '#1d2540', '#c9cbe0', '#e9e8f2'],
];

const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => '#' + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, '0')).join('');

export function skyAt(date = new Date()) {
  const h = date.getHours() + date.getMinutes() / 60;
  let i = 0;
  while (STOPS[i + 1][0] <= h) i++;
  const [h0, ...a] = STOPS[i], [h1, ...b] = STOPS[i + 1];
  const t = (h - h0) / (h1 - h0);
  const [top, bottom, sun, ink] = a.map((c, k) => mix(c, b[k], t));
  return { top, bottom, sun, ink, night: h < 5.5 || h >= 20.5 };
}

const WORDS = [
  [0, 'the night is holding still'], [5, 'the light is arriving'], [8, 'the morning is open'],
  [11, 'the light is high'], [14, 'the afternoon is drifting'], [17, 'the light is going'],
  [19.5, 'the evening is settling'], [21, 'the night is listening'],
];
export function lightWords(date = new Date()) {
  const h = date.getHours() + date.getMinutes() / 60;
  return WORDS.filter(([s]) => s <= h).pop()[1];
}

// The invitation under the sun, in the same hours as the words above.
const CALLS = [
  [0, 'the moon will keep it'], [5, 'whisper to the first light'], [8, 'tell the morning what is here'],
  [11, 'speak into the brightness'], [14, 'let it drift with the afternoon'], [17, 'tell the fading light'],
  [19.5, 'give it to the evening'], [21, 'the moon will keep it'],
];
export function lightCall(date = new Date()) {
  const h = date.getHours() + date.getMinutes() / 60;
  return CALLS.filter(([s]) => s <= h).pop()[1];
}

export function applySky(date = new Date()) {
  const s = skyAt(date);
  const r = document.documentElement.style;
  r.setProperty('--top', s.top);
  r.setProperty('--bottom', s.bottom);
  r.setProperty('--sun', s.sun);
  r.setProperty('--ink', s.ink);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', s.top);
  document.documentElement.dataset.night = s.night ? '1' : '';
  return s;
}
