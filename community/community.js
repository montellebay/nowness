// The community page: every vibe people have shared, newest first.
// It lives next to the app, so on the phone and browser a vibe was shared from it also knows which ones are yours
// (js/share.js) and can delete them. The keeper of Nowness, signed in, also sees the counts and can take any down.
import { communityList, pictureUrl, takeDown, unshare, ownVibeId } from '../js/share.js';

const $ = id => document.getElementById(id);
let vibes = [], keeper = false, shown = null, busy = false;

async function load() {
  try {
    ({ vibes, keeper } = await communityList());
    draw();
  } catch {
    $('status').hidden = false;
    $('status').textContent = 'the vibes could not be reached. are you online?';
  }
  step();
}

const byLine = v => [v.blurb, v.by && `by ${v.by}`].filter(Boolean).join(' · ');
const countLine = v => `added by ${v.people} ${v.people === 1 ? 'person' : 'people'}${v.times > v.people ? `, ${v.times} times` : ''}`;
const make = (tag, props = {}, ...children) => { const el = Object.assign(document.createElement(tag), props); el.append(...children); return el; };

function draw() {
  $('status').hidden = vibes.length > 0;
  $('status').textContent = 'nothing here yet.';
  $('grid').replaceChildren(...vibes.map(v => {
    const b = make('button', { type: 'button' },
      make('img', { src: pictureUrl(v.version, 'cover'), alt: '', loading: 'lazy' }),
      make('b', { textContent: v.name }),
      make('span', { className: 'small', textContent: [ownVibeId(v.id) && 'yours', byLine(v)].filter(Boolean).join(' · ') }));
    if (keeper) b.append(make('span', { className: 'small', textContent: countLine(v) }));
    b.onclick = () => { history.pushState({ opened: true }, '', '#' + v.id); step(); };
    return make('li', {}, b);
  }));
}

// The address says which vibe is open (#s_…), so back closes it and its link can be sent to someone.
function step() {
  const id = location.hash.slice(1);
  shown = vibes.find(v => v.id === id) || null;
  if (!shown) {
    if ($('one').open) $('one').close();
    if (id && vibes.length) { $('status').hidden = false; $('status').textContent = 'that vibe is no longer shared. here are the others.'; }
    return;
  }
  const v = shown, own = ownVibeId(v.id);
  $('pictures').replaceChildren(...['cover', 'card'].map(kind => {
    const img = make('img', { src: pictureUrl(v.version, kind), alt: kind === 'cover' ? 'the opening screen' : 'behind the words in a card' });
    img.onerror = () => img.remove();   // a vibe may have no picture of its own for cards
    return img;
  }));
  $('name').textContent = v.name;
  $('about').textContent = byLine(v);
  $('count').hidden = !keeper;
  $('count').textContent = keeper ? countLine(v) : '';
  $('get').href = '../#vibe-' + v.id;
  $('get').hidden = !!own;
  $('how').hidden = !!own;
  $('remove').hidden = !own && !keeper;
  $('remove').className = 'pill';
  $('remove').textContent = own ? 'delete from community' : 'take down';
  $('note').hidden = !own;
  $('note').textContent = own ? 'This one is yours. If you delete it, people who already added it keep their copy.' : '';
  if (!$('one').open) $('one').showModal();
  $('one').scrollTop = 0;
}
addEventListener('popstate', step);

function close() {
  if (history.state?.opened) history.back();   // the step that opened it
  else { history.replaceState(null, '', location.pathname + location.search); step(); }   // came by a link
}
$('close').onclick = close;
$('one').addEventListener('cancel', e => { e.preventDefault(); close(); });   // Escape, Android back
$('one').addEventListener('click', e => { if (e.target === $('one')) close(); });   // outside the sheet

$('remove').onclick = async () => {
  const b = $('remove'), v = shown;
  if (busy || !v) return;
  if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = 'sure? tap again'; return; }
  const own = ownVibeId(v.id);
  busy = true;
  b.disabled = true;
  let said = '';
  try { if (own) await unshare(own); else await takeDown(v.id); } catch (e) { said = `could not confirm that it was removed: ${e.message} try again.`; }
  busy = false;
  b.disabled = false;
  if (!said) {
    vibes = vibes.filter(x => x !== v);
    draw();
    if (shown === v) close();
  } else if (shown === v) { $('note').hidden = false; $('note').textContent = said; }
};

load();
