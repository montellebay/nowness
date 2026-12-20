// Settings → export: pick the days, make the zip, then save it (the share sheet, or a download where there is none).
// Saving is its own tap because phones only open the share sheet straight from a tap, not after a long wait.
import * as db from '../db.js';
import { dayOf } from '../format.js';
import { buildExport, estimate } from './build.js';

const $ = id => document.getElementById(id);
const BIG = 400e6;   // above this, share sheets start to fail
const size = b => b < 1e5 ? 'under 0.1 MB' : b < 1e7 ? (b / 1e6).toFixed(1) + ' MB' : Math.round(b / 1e6) + ' MB';
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const hasContent = c => !!(c.text?.trim() || c.recordings?.length || c.photos?.length || c.margin?.trim() || c.writings?.some(w => w.text?.trim()));

let hooks = { busy: () => false }, made = null;

// The cards in the chosen days (the phone's own calendar days).
async function picked() {
  const cards = (await db.allCards()).filter(hasContent);
  const now = new Date(), today = dayOf(now.getTime());
  const v = $('exRange').value;
  let from = '0000-00-00', to = '9999-99-99';
  if (v === 'month') { from = dayOf(new Date(now.getFullYear(), now.getMonth(), 1).getTime()); to = today; }
  if (v === 'last') { from = dayOf(new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime()); to = dayOf(new Date(now.getFullYear(), now.getMonth(), 0).getTime()); }
  if (v === 'dates') { from = $('exFrom').value || today; to = $('exTo').value || today; if (from > to) [from, to] = [to, from]; }
  return cards.filter(c => { const d = dayOf(c.createdAt); return d >= from && d <= to; });
}

export async function refreshExport() {
  made = null;
  $('exSave').hidden = true;
  $('exMake').hidden = false;
  $('exDates').hidden = $('exRange').value !== 'dates';
  const cards = await picked();
  const e = estimate(cards, await db.mediaSizes(), { audio: $('exAudio').checked });
  $('exSize').textContent = !e.cards ? 'No cards in these days.'
    : `${plural(e.cards, 'card')}${e.files ? ', ' + plural(e.files, 'recording or photo', 'recordings and photos') : ''} · ${e.bytes < 1e5 ? '' : 'about '}${size(e.bytes)}`
      + (e.bytes > BIG ? '. That is large for a phone to hand over in one file; fewer days, or leaving out recordings, is safer.' : '');
  $('exMake').disabled = !e.cards;
}

async function make() {
  if (hooks.busy()) return;
  $('exMake').disabled = true;
  try {
    const cards = await picked();
    const r = await buildExport(cards, { media: async (kind, id) => (await db.getMedia(kind, id))?.blob || null, audio: $('exAudio').checked,
      locale: navigator.language, onProgress: (n, of) => { $('exSize').textContent = `making the zip… ${n} of ${plural(of, 'card')}`; } });
    made = new File([r.blob], r.name, { type: 'application/zip' });
    $('exSize').textContent = `${r.name} · ${size(made.size)} is ready.` + (r.counts.missing ? ` ${plural(r.counts.missing, 'recording or photo', 'recordings and photos')} not on this phone ${r.counts.missing === 1 ? 'is' : 'are'} left out.` : '');
    $('exMake').hidden = true;
    $('exSave').hidden = false;
  } catch (e) {
    $('exSize').textContent = 'The zip could not be made: ' + (e?.message || e);
  } finally { $('exMake').disabled = false; }
}

function download(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
}
async function save() {
  if (!made) return;
  try {
    if (navigator.canShare?.({ files: [made] })) { await navigator.share({ files: [made], title: made.name }); return; }
  } catch (e) {
    if (e?.name === 'AbortError') return;   // the share sheet was closed without choosing a place
  }
  download(made);
}

export function initExport(h) {
  hooks = { ...hooks, ...h };
  $('exRange').onchange = refreshExport;
  $('exAudio').onchange = refreshExport;
  for (const id of ['exFrom', 'exTo']) $(id).onchange = refreshExport;
  $('exMake').onclick = make;
  $('exSave').onclick = save;
}
