// Templates: the art style lives here, apart from the app.
// A template gives the colours, the backdrop drawing, the thing you touch to speak, the lettering and the wording.
// All drawings are original SVG made for Nowness.
import { applySky, lightWords, lightCall } from './sky.js';

// ---------- small drawing helpers ----------
const ring = (n, r, pr, fill, rot = 0) => Array.from({ length: n }, (_, i) => {
  const a = rot + i * 2 * Math.PI / n;
  return `<circle cx="${(Math.cos(a) * r).toFixed(1)}" cy="${(Math.sin(a) * r).toFixed(1)}" r="${pr}" fill="${fill}"/>`;
}).join('');
const at = (x, y, s, inner, rot = 0) => `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s})">${inner}</g>`;
const peony = (x, y, s, [a, b, c] = ['#e8457a', '#f58fb0', '#ffd9e4']) =>
  at(x, y, s, `${ring(9, 30, 17, a)}${ring(7, 18, 15, b, .3)}${ring(5, 8, 10, c, .6)}<circle r="6" fill="#f6c443"/>`);
const leaf = (x, y, rot, s = 1, fill = '#2f8f4e') =>
  at(x, y, s, `<path d="M0 0 Q18 -16 46 0 Q18 16 0 0Z" fill="${fill}"/><path d="M4 0 H38" stroke="#0002" stroke-width="1.5"/>`, rot);
const swan = (x, y, s, flip = 1) => `<g transform="translate(${x} ${y}) scale(${s * flip} ${s})">
  <path d="M-4 -2 Q14 -50 56 -62 Q40 -34 22 0Z" fill="#e9ebe4"/>
  <path d="M40 -52 Q50 -60 56 -62 Q50 -50 44 -42Z" fill="#d9b25a"/>
  <ellipse rx="27" ry="9" fill="#fff"/>
  <path d="M-22 -2 Q-48 -4 -66 -15" stroke="#fff" stroke-width="5.5" stroke-linecap="round" fill="none"/>
  <path d="M-68 -16 l-9 1 l8 3z" fill="#d9822b"/>
  <path d="M-10 -4 Q-4 -58 34 -78 Q26 -40 14 -2Z" fill="#fff"/>
  <path d="M22 -68 Q30 -76 34 -78 Q32 -66 28 -56Z" fill="#d9b25a"/>
  <path d="M24 2 l16 3 l-15 4z" fill="#fff"/></g>`;
const pine = (x, y, s, fill) => at(x, y, s, `<path d="M0 -60 L14 -30 H7 L20 -6 H10 L26 22 H-26 L-10 -6 H-20 L-7 -30 H-14Z" fill="${fill}"/>`);
const paw = (x, y, rot, s = 1) => at(x, y, s, `<ellipse cy="5" rx="7" ry="6"/><circle cx="-8" cy="-4" r="3"/><circle cx="-3" cy="-9" r="3"/><circle cx="3" cy="-9" r="3"/><circle cx="8" cy="-4" r="3"/>`, rot);
function stars(n, seed = 7) {
  let s = seed, out = '';
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++) out += `<circle cx="${(rnd() * 390).toFixed(0)}" cy="${(rnd() * 700).toFixed(0)}" r="${(rnd() * 1.4 + .4).toFixed(1)}" opacity="${(rnd() * .7 + .3).toFixed(2)}"/>`;
  return out;
}
const svg = (inner, box = '0 0 390 844', fit = 'xMidYMid slice') => `<svg viewBox="${box}" preserveAspectRatio="${fit}" aria-hidden="true">${inner}</svg>`;
const orb = inner => svg(inner, '0 0 200 200', 'xMidYMid meet');
const hourly = list => (d = new Date()) => { const h = d.getHours() + d.getMinutes() / 60; return list.filter(([s]) => s <= h).pop()[1]; };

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
    id: 'swans', name: 'Snow swans', blurb: 'quiet snow, white wings, a small red sun',
    colors: { top: '#aeb9ae', bottom: '#e6e8de', sun: '#fbfaf3', ink: '#2c3733' },
    scene: svg(`
      <circle cx="318" cy="250" r="24" fill="#f6f5ec" opacity=".85"/>
      <path d="M0 500 L58 430 L96 462 L176 372 L236 446 L300 398 L390 480 V640 H0Z" fill="#f5f6f0"/>
      <path d="M176 372 L160 404 L178 396 L190 412 L204 404Z M300 398 L288 420 L302 414 L316 426Z" fill="#cfd6cd"/>
      <path d="M0 560 L84 500 L150 540 L236 486 L312 540 L390 510 V700 H0Z" fill="#d9ded4"/>
      <path d="M0 640 Q120 600 220 630 T390 610 V844 H0Z" fill="#eef0e8"/>
      <circle cx="64" cy="596" r="13" fill="#d9b25a"/>
      ${swan(250, 330, .95)}${swan(118, 268, .6)}
      <g stroke="#5a5247" stroke-width="2.5" fill="none" stroke-linecap="round">
        <path d="M-6 836 Q40 770 52 690 M30 790 Q62 772 84 730 M44 740 Q30 716 30 690"/>
        <path d="M396 836 Q356 790 350 722 M364 780 Q338 760 326 730"/></g>
      <g fill="#fff"><ellipse cx="52" cy="686" rx="4" ry="7"/><ellipse cx="85" cy="727" rx="4" ry="7" transform="rotate(30 85 727)"/><ellipse cx="30" cy="687" rx="4" ry="7"/>
        <ellipse cx="62" cy="752" rx="4" ry="7" transform="rotate(40 62 752)"/><ellipse cx="350" cy="718" rx="4" ry="7"/><ellipse cx="325" cy="727" rx="4" ry="7" transform="rotate(-30 325 727)"/>
        <ellipse cx="356" cy="760" rx="4" ry="7" transform="rotate(-40 356 760)"/></g>`),
    orb: orb(`<circle cx="100" cy="100" r="88" fill="none" stroke="#d9b25a" stroke-width="1.5" class="spin" stroke-dasharray="2 9"/>
      <circle cx="100" cy="100" r="70" fill="#c9442e"/><circle cx="100" cy="100" r="70" fill="none" stroke="#d9b25a" stroke-width="3"/>
      ${swan(108, 118, .82)}`),
    title: hourly([[0, 'the snow is sleeping'], [5, 'first light on the snow'], [9, 'the snow is quiet'], [17, 'gold on the far hills'], [20, 'the moon is on the snow']]),
    call: hourly([[0, 'whisper it to the wings'], [5, 'tell it to the swans'], [20, 'whisper it to the wings']]),
    w: { listening: 'the swans are listening', resting: 'gliding', rest: 'land', keepGoing: 'fly on', photo: 'a glimpse', write: 'a line',
      settle: 'let it fly home', letGo: 'let snow cover it', settled: 'it has flown home', earlier: 'earlier flights' },
  },
  {
    id: 'dahua', name: '東北大花', blurb: '大花布，接地氣，嘮嗑',
    colors: { top: '#cf2030', bottom: '#b3141f', sun: '#ffe1e8', ink: '#fff6dc' },
    night: true,
    font: { display: "'LXGW WenKai TC', 'LXGW WenKai', serif", body: "'LXGW WenKai TC', 'LXGW WenKai', system-ui, sans-serif", upright: true, weight: 400 },
    scene: svg(`
      ${leaf(300, 96, 200, 1.5)}${leaf(318, 120, 150, 1.3, '#3fa35c')}${leaf(352, 150, 80, 1.4)}
      ${peony(336, 110, 1.15)}
      ${leaf(40, 300, 220, 1.3)}${leaf(46, 322, 130, 1.4, '#3fa35c')}
      ${peony(24, 310, .95, ['#fff', '#ffe3ea', '#ffc2d2'])}
      ${leaf(330, 470, 160, 1.3, '#3fa35c')}${leaf(350, 500, 60, 1.2)}
      ${peony(372, 486, .9, ['#f7b733', '#ffd76b', '#fff0b3'])}
      ${leaf(42, 640, 250, 1.6)}${leaf(74, 670, 330, 1.5, '#3fa35c')}${leaf(22, 700, 120, 1.5)}
      ${peony(40, 680, 1.3)}
      ${leaf(330, 650, 200, 1.4)}${leaf(356, 690, 20, 1.5, '#3fa35c')}
      ${peony(366, 676, 1.1, ['#fff', '#ffe3ea', '#ffc2d2'])}
      <g fill="#ffd76b" opacity=".8">${[[130, 210], [250, 300], [120, 470], [230, 600], [200, 150], [150, 760]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3"/><circle cx="${x + 9}" cy="${y + 5}" r="2"/><circle cx="${x - 3}" cy="${y + 10}" r="2"/>`).join('')}</g>`),
    orb: orb(`${leaf(100, 100, 200, 2.1)}${leaf(100, 100, 330, 2.1, '#3fa35c')}${leaf(100, 100, 80, 2)}${leaf(100, 100, 265, 1.9, '#3fa35c')}${leaf(100, 100, 25, 1.9)}${leaf(100, 100, 140, 2, '#3fa35c')}
      ${peony(100, 100, 1.45)}`),
    title: hourly([[0, '夜深了，還不睡？'], [5, '起來啦？'], [9, '嘮會兒嗑唄'], [12, '吃了沒？嘮會兒'], [17, '天擦黑了，嘮嘮'], [21, '炕頭上嘮會兒']]),
    call: '點大花，想說啥說啥',
    w: { listening: '聽著呢，你說', resting: '歇著呢', rest: '歇會兒', keepGoing: '接著嘮', photo: '拍一張', write: '寫兩筆',
      settle: '妥了，收著', letGo: '拉倒吧', settled: '妥妥的，收好了', earlier: '之前嘮的' },
  },
  {
    id: 'samoyed', name: 'Samoyed', blurb: 'a fluffy friend who loves everything you say',
    colors: { top: '#bfe0f5', bottom: '#fdeef2', sun: '#ffffff', ink: '#35485c' },
    font: { href: 'https://fonts.googleapis.com/css2?family=Fredoka:wght@400;500&display=swap', display: "'Fredoka', 'LXGW WenKai', sans-serif", body: "'Fredoka', 'LXGW WenKai', system-ui, sans-serif", upright: true, weight: 500 },
    scene: svg(`
      <circle cx="320" cy="250" r="30" fill="#fff6c9"/>
      <g fill="#fff">${[[40, 210], [110, 330], [350, 400], [60, 480], [300, 560], [200, 250], [250, 120], [150, 560]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.5" opacity=".9"/>`).join('')}</g>
      <path d="M0 640 Q90 590 200 630 T390 600 V844 H0Z" fill="#fff" opacity=".7"/>
      <path d="M0 710 Q130 660 250 700 T390 690 V844 H0Z" fill="#fff"/>
      <g fill="#c9d9ea">${paw(70, 760, -20)}${paw(110, 730, 10)}${paw(160, 765, -15)}${paw(205, 735, 15)}${paw(255, 770, -10)}${paw(300, 742, 20)}</g>`),
    orb: orb(`<g class="fluff"><path d="M46 62 L52 18 L88 44Z" fill="#fff"/><path d="M154 62 L148 18 L112 44Z" fill="#fff"/>
      <path d="M56 52 L58 30 L76 44Z" fill="#ffc9d6"/><path d="M144 52 L142 30 L124 44Z" fill="#ffc9d6"/>
      <g transform="translate(100 104)">${ring(13, 58, 21, '#fff')}<circle r="62" fill="#fff"/></g></g>
      <ellipse cx="62" cy="122" rx="12" ry="7" fill="#ffd3dd" opacity=".8"/><ellipse cx="138" cy="122" rx="12" ry="7" fill="#ffd3dd" opacity=".8"/>
      <ellipse cx="78" cy="96" rx="7" ry="8" fill="#22262e"/><ellipse cx="122" cy="96" rx="7" ry="8" fill="#22262e"/>
      <circle cx="80.500" cy="93" r="2.400" fill="#fff"/><circle cx="124.500" cy="93" r="2.400" fill="#fff"/>
      <ellipse class="tongue" cx="100" cy="140" rx="9" ry="13" fill="#ff8fa5"/>
      <path d="M82 126 Q91 140 100 126 Q109 140 118 126" stroke="#22262e" stroke-width="3.500" fill="#fff" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M90 112 Q100 106 110 112 Q108 124 100 125 Q92 124 90 112Z" fill="#22262e"/>`),
    title: hourly([[0, 'zzz… oh! hi!'], [6, 'good morning!! hi!!'], [10, 'hi! what did you find?'], [17, 'you\u2019re back! tell me!'], [21, 'cuddle time. tell me things']]),
    call: 'boop the nose and tell me',
    w: { listening: 'ears up!', resting: 'tail wagging, waiting', rest: 'sit', keepGoing: 'more, more!', photo: 'show me!', write: 'paw it down',
      settle: 'good one, keep it', letGo: 'shake it off', settled: 'tucked into the fluff', earlier: 'buried treasures' },
  },
  {
    id: 'sloth', name: 'Sloth', blurb: 'no rush. really, none',
    colors: { top: '#9fc9a3', bottom: '#e6f0d2', sun: '#f6eeda', ink: '#2c3f2f' },
    font: { href: 'https://fonts.googleapis.com/css2?family=Caveat:wght@500;600&display=swap', display: "'Caveat', 'LXGW WenKai', cursive", upright: true, weight: 500, scale: 1.2 },
    scene: svg(`
      <path d="M-10 236 Q120 214 240 232 T400 216" stroke="#7a5b3f" stroke-width="13" fill="none" stroke-linecap="round"/>
      <path d="M250 231 Q290 200 330 196" stroke="#7a5b3f" stroke-width="6" fill="none" stroke-linecap="round"/>
      ${leaf(330, 196, -30, 1, '#4f9a5c')}${leaf(326, 198, 40, .9, '#3f8650')}${leaf(60, 228, 70, 1, '#4f9a5c')}${leaf(150, 222, -100, .9, '#3f8650')}
      <g stroke="#4f9a5c" stroke-width="2.500" fill="none"><path d="M352 -10 Q340 60 356 130 T346 200"/><path d="M30 -10 Q44 50 28 110"/></g>
      ${leaf(352, 60, 160, .7, '#4f9a5c')}${leaf(354, 120, 20, .7, '#3f8650')}${leaf(30, 50, 10, .7, '#4f9a5c')}${leaf(32, 100, 170, .7, '#3f8650')}
      ${leaf(-10, 850, -50, 4.4, '#b5d6a4')}${leaf(-20, 850, -20, 3.8, '#c3dfb0')}${leaf(400, 850, -130, 4.4, '#c3dfb0')}${leaf(410, 850, -160, 3.8, '#b5d6a4')}${leaf(200, 880, -90, 2.2, '#cfe5ba')}`),
    orb: orb(`<path d="M52 60 Q40 20 50 -10 M148 60 Q160 20 150 -10" stroke="#8a6c4f" stroke-width="20" fill="none" stroke-linecap="round" class="arms"/>
      <circle cx="100" cy="108" r="74" fill="#9b7b5c"/>
      <path d="M100 36 q-8 -14 4 -20 M112 38 q2 -12 12 -12" stroke="#9b7b5c" stroke-width="5" fill="none" stroke-linecap="round"/>
      <ellipse cx="100" cy="114" rx="56" ry="50" fill="#f3e6cc"/>
      <ellipse cx="72" cy="106" rx="20" ry="12" fill="#6b4f37" transform="rotate(24 72 106)"/><ellipse cx="128" cy="106" rx="20" ry="12" fill="#6b4f37" transform="rotate(-24 128 106)"/>
      <g class="asleep" stroke="#f3e6cc" stroke-width="3" fill="none" stroke-linecap="round"><path d="M68 104 q6 5 12 1"/><path d="M120 105 q6 4 12 -1"/></g>
      <g class="awake" fill="#fff"><circle cx="75" cy="104" r="5.500"/><circle cx="125" cy="104" r="5.500"/><circle cx="76" cy="105" r="3" fill="#1f1a15"/><circle cx="126" cy="105" r="3" fill="#1f1a15"/></g>
      <ellipse cx="100" cy="124" rx="9" ry="6" fill="#4a3526"/>
      <path d="M84 138 Q100 150 116 138" stroke="#4a3526" stroke-width="3" fill="none" stroke-linecap="round"/>`),
    title: hourly([[0, 'still up? no rush'], [6, 'morning. no rush'], [11, 'no rush'], [14, 'nap o\u2019clock, almost'], [18, 'the day is winding down. so are we'], [21, 'almost asleep. go on']]),
    call: 'whenever you\u2019re ready… poke me',
    w: { listening: 'listening… slooowly', resting: 'hanging out', rest: 'nap', keepGoing: 'a bit more', photo: 'look at that', write: 'scribble',
      settle: 'leave it on the branch', letGo: 'let it drop', settled: 'it\u2019s hanging there now', earlier: 'older branches' },
  },
  {
    id: 'mythical', name: 'Mythical', blurb: 'speak, and the stars will remember',
    colors: { top: '#10163a', bottom: '#3b2a63', sun: '#ecc96f', ink: '#f1e7c9' },
    night: true,
    font: { href: 'https://fonts.googleapis.com/css2?family=Cinzel:wght@400;500&display=swap', display: "'Cinzel', 'LXGW WenKai TC', serif", upright: true, weight: 400, scale: .78 },
    scene: svg(`<g fill="#f6eccb">${stars(90)}</g>
      <g stroke="#ecc96f" stroke-width="1" fill="none" opacity=".55"><path d="M40 300 L88 262 L140 286 L196 244 L250 262 L300 222 L348 248"/><path d="M196 244 L214 196 L262 170"/><path d="M300 222 L330 180"/></g>
      <g fill="#ecc96f">${[[40, 300], [88, 262], [140, 286], [196, 244], [250, 262], [300, 222], [348, 248], [214, 196], [262, 170], [330, 180]].map(([x, y]) => `<path transform="translate(${x} ${y})" d="M0 -5 L1.400 -1.400 L5 0 L1.400 1.400 L0 5 L-1.400 1.400 L-5 0 L-1.400 -1.400Z"/>`).join('')}</g>
      <path d="M0 690 L40 640 L62 662 L96 600 L128 664 L170 630 L210 676 L246 610 L270 650 L310 590 L346 652 L390 620 V844 H0Z" fill="#221a4a"/>
      <path d="M306 596 l4 -16 l4 16 M94 606 l2 -12 l2 12" stroke="#221a4a" stroke-width="3" fill="none"/>
      <ellipse cx="120" cy="720" rx="220" ry="26" fill="#8f7cc4" opacity=".28"/><ellipse cx="300" cy="770" rx="240" ry="30" fill="#b9a6e6" opacity=".22"/><ellipse cx="80" cy="820" rx="240" ry="30" fill="#8f7cc4" opacity=".3"/>`),
    orb: orb(`<circle cx="100" cy="100" r="90" fill="none" stroke="#ecc96f" stroke-width="1.500" stroke-dasharray="1 7" class="spin"/>
      <circle cx="100" cy="100" r="78" fill="#1a1f4d" stroke="#ecc96f" stroke-width="2.500"/>
      <path d="M104 44 A56 56 0 1 0 158 108 A46 46 0 1 1 104 44Z" fill="#ecc96f"/>
      <g fill="#f6eccb"><path transform="translate(126 82)" d="M0 -11 L3 -3 L11 0 L3 3 L0 11 L-3 3 L-11 0 L-3 -3Z"/><circle cx="146" cy="60" r="2"/><circle cx="112" cy="112" r="1.800"/><circle cx="140" cy="118" r="1.500"/></g>`),
    title: hourly([[0, 'the oracle keeps the night'], [5, 'the dawn star is rising'], [9, 'the oracle is awake'], [17, 'the veil grows thin'], [21, 'the night sky is open']]),
    call: 'speak, and the stars will remember',
    w: { listening: 'the stars are listening', resting: 'the stars are still', rest: 'hush', keepGoing: 'speak on', photo: 'a vision', write: 'inscribe',
      settle: 'seal it in the stars', letGo: 'return it to mist', settled: 'written among the stars', earlier: 'the chronicle' },
  },
  {
    id: 'shasta', name: 'Mt Shasta', blurb: 'a park-poster mountain under a lens cloud',
    colors: { top: '#16304f', bottom: '#5b4a7d', sun: '#ffd9a0', ink: '#fbeeda' },
    night: true,
    font: { href: 'https://fonts.googleapis.com/css2?family=Josefin+Sans:wght@400;600&display=swap', display: "'Josefin Sans', 'LXGW WenKai TC', sans-serif", body: "'Josefin Sans', 'LXGW WenKai TC', system-ui, sans-serif", upright: true, weight: 400, scale: .74, caps: true },
    scene: svg(`<g fill="#fbeeda">${stars(36, 21)}</g>
      <g fill="#f2b6a0" opacity=".8"><ellipse cx="290" cy="236" rx="62" ry="8"/><ellipse cx="290" cy="224" rx="44" ry="7"/><ellipse cx="290" cy="213" rx="24" ry="5"/></g>
      <g fill="#e8a39a" opacity=".5"><ellipse cx="70" cy="290" rx="50" ry="6"/><ellipse cx="74" cy="281" rx="30" ry="5"/></g>
      <path d="M0 700 Q100 650 200 676 T390 650 V844 H0Z" fill="#e58f6f" opacity=".35"/>
      <path d="M0 720 L50 690 L110 712 L170 680 L240 714 L300 686 L390 716 V844 H0Z" fill="#3c477c"/>
      <path d="M0 760 L70 734 L140 756 L220 730 L300 760 L390 738 V844 H0Z" fill="#27345f"/>
      ${[[20, 800, 1], [58, 812, .8], [96, 806, 1.1], [300, 808, 1], [338, 800, 1.200], [374, 812, .9], [140, 822, .7], [262, 822, .7]].map(([x, y, s]) => pine(x, y, s, '#101d38')).join('')}
      <path d="M0 818 H390 V844 H0Z" fill="#101d38"/>`),
    orb: orb(`<defs><clipPath id="shastaClip"><circle cx="100" cy="100" r="84"/></clipPath><linearGradient id="shastaSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6c98b"/><stop offset=".6" stop-color="#f29f7a"/><stop offset="1" stop-color="#c96f86"/></linearGradient></defs>
      <g clip-path="url(#shastaClip)"><rect width="200" height="200" fill="url(#shastaSky)"/>
        <circle cx="52" cy="62" r="17" fill="#fff3d0"/>
        <g fill="#fff3e0" opacity=".9"><ellipse cx="112" cy="40" rx="34" ry="5"/><ellipse cx="112" cy="32" rx="22" ry="4.500"/><ellipse cx="112" cy="25" rx="11" ry="3"/></g>
        <path d="M-10 160 L50 104 L62 110 L72 98 L112 50 L150 108 L176 132 L210 160Z" fill="#4a5f96"/>
        <path d="M112 50 L150 108 L176 132 L210 160 H120 L128 120 L112 90Z" fill="#34467c"/>
        <path d="M112 50 L88 80 L98 77 L103 92 L112 78 L122 96 L128 84 L138 90Z" fill="#fff"/>
        <path d="M72 98 L60 112 L68 110 L73 118 L80 108 L86 110Z" fill="#fff"/>
        <path d="M-10 150 Q50 128 100 146 T210 138 V210 H-10Z" fill="#27345f"/>
        ${[[30, 176, .5], [52, 182, .42], [150, 178, .5], [172, 184, .44], [100, 190, .36]].map(([x, y, s]) => pine(x, y, s, '#101d38')).join('')}
        <rect y="178" width="200" height="30" fill="#101d38"/></g>
      <circle cx="100" cy="100" r="84" fill="none" stroke="#fbeeda" stroke-width="5"/><circle cx="100" cy="100" r="93" fill="none" stroke="#fbeeda" stroke-width="1.500" class="spin" stroke-dasharray="3 6"/>`),
    title: hourly([[0, 'the mountain sleeps under stars'], [5, 'alpenglow on the mountain'], [8, 'the mountain is out'], [16, 'the mountain is turning pink'], [20, 'the mountain sleeps under stars']]),
    call: 'tell the mountain',
    w: { listening: 'the mountain is listening', resting: 'a cloud rests on the peak', rest: 'make camp', keepGoing: 'climb on', photo: 'the view', write: 'trail notes',
      settle: 'leave it at the summit', letGo: 'give it to the wind', settled: 'left at the summit', earlier: 'the trail behind' },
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
    document.getElementById('scene').innerHTML = t.scene || '';
    const sun = document.getElementById('sun');
    sun.innerHTML = t.orb;
    sun.classList.toggle('art', t.id !== 'sky');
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
export const thumb = t => {
  const [a, b] = t.swatch || [t.colors.top, t.colors.bottom];
  const inner = t.id === 'sky' ? '<i></i>' : t.orb.replace(/shasta(Clip|Sky)/g, 'shasta$1T');
  return `<span class="thumb${t.id === 'sky' ? ' skythumb' : ''}" style="background:linear-gradient(${a},${b})">${inner}</span>`;
};
