// The card file people read in Google Drive (and in exports): a Markdown print of one card, made by the app.
// The app never reads it back. Its order is the card's own order: typed words, then each clip with its words, photos where they were added.
// Links are full Drive links (not paths), so they keep working when the text is copied elsewhere.
// Nothing here touches the browser or the network, so the same code runs in tests.
import { dayOf, picKind, sequenced } from '../format.js';
import { plainWords, printWords } from '../rich.js';

const pad = n => String(n).padStart(2, '0');
export const monthOf = ms => dayOf(ms).slice(0, 7);
export const fileLink = id => `https://drive.google.com/file/d/${id}/view`;

// "2 min 14 s", "48 s"
export function clipLength(ms) {
  const s = Math.round((ms || 0) / 1000);
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
}

// The words of a card, typed and spoken, in one line of text (for names and search).
const phrasesOf = c => c.transcript?.edited || c.transcript?.live || [];
export const wordsOf = c => [c.text, phrasesOf(c).map(w => w.text).join(' '), ...(c.writings || []).map(plainWords)].filter(s => s && s.trim()).join(' ');

// "2026-12-19 2012 walking by the lake" (no extension): the card's title, or its first words when it has none. `taken` holds names already used, so two cards never share one.
export function printName(card, taken = new Set()) {
  const d = new Date(card.createdAt);
  const plain = s => s.replace(/[\\/:*?"<>|#\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  const first = plain(card.title || '').slice(0, 80).trim()
    || plain(wordsOf(card) || card.margin || '').split(' ').slice(0, 5).join(' ').slice(0, 40).trim();
  let name = `${dayOf(card.createdAt)} ${pad(d.getHours())}${pad(d.getMinutes())}${first ? ' ' + first : ''}`;
  if (taken.has(name)) name += ' ' + card.id.slice(-4);
  taken.add(name);
  return name;
}

// The name of a recording, photo or video in Drive: "2026-12-19 2012 clip 1.webm", "2026-12-19 2012 photo 2.jpg", "… video 1.mp4".
// kind: 'audio', 'photo' or 'video'; index counts within that kind.
export function mediaName(card, kind, index, ext) {
  const d = new Date(card.createdAt);
  return `${dayOf(card.createdAt)} ${pad(d.getHours())}${pad(d.getMinutes())} ${kind === 'audio' ? 'clip' : kind} ${index}.${ext}`;
}

// The card's parts in reading order: [{ kind: 'clip' | 'photo' | 'words', ... }].
// Cards from 2026.12.19.2 on carry `seq` on every recording and photo, and written sections (`writings`, from 2026.12.20.2)
// carry it too: each is a 'words' part in its place. Older cards are laid out as the app lays them out:
// photos taken while not talking first, then each recording with its words, photos taken during a recording by their time in it,
// then any written sections.
export function partsOf(card) {
  const recs = card.recordings || [], photos = card.photos || [], phrases = phrasesOf(card);
  const writings = (card.writings || []).filter(w => w.text?.trim());
  const wordsFor = r => phrases.filter(w => w.rec === r.id).map(w => w.text).filter(Boolean).join(' ');
  const out = [];
  if (sequenced(card)) {
    const all = [...recs.map(r => ({ kind: 'clip', item: r, seq: r.seq })), ...photos.map(p => ({ kind: 'photo', item: p, seq: p.seq })),
      ...writings.map(w => ({ kind: 'words', item: w, seq: w.seq }))].sort((a, b) => a.seq - b.seq);
    for (const x of all) {
      if (x.kind === 'words') { out.push({ kind: 'words', text: printWords(x.item) }); continue; }
      out.push({ kind: x.kind, item: x.item });
      if (x.kind === 'clip') { const w = wordsFor(x.item); if (w) out.push({ kind: 'words', text: w }); }
    }
  } else {
    for (const p of photos) if (!p.rec || !recs.some(r => r.id === p.rec)) out.push({ kind: 'photo', item: p });
    for (const r of recs) {
      out.push({ kind: 'clip', item: r });
      const bits = [...phrases.filter(w => w.rec === r.id).map(w => ({ t: w.t || 0, words: w.text })), ...photos.filter(p => p.rec === r.id).map(p => ({ t: p.t || 0, photo: p }))]
        .sort((a, b) => a.t - b.t || (a.photo ? -1 : 0) - (b.photo ? -1 : 0));
      let run = [];
      const flush = () => { if (run.length) out.push({ kind: 'words', text: run.join(' ') }); run = []; };
      for (const b of bits) { if (b.photo) { flush(); out.push({ kind: 'photo', item: b.photo }); } else if (b.words) run.push(b.words); }
      flush();
    }
  }
  // Words whose recording is not in the card (should not happen) still appear, at the end.
  const lost = phrases.filter(w => !recs.some(r => r.id === w.rec)).map(w => w.text).filter(Boolean).join(' ');
  if (lost) out.push({ kind: 'words', text: lost });
  if (!sequenced(card)) for (const w of [...writings].sort((a, b) => a.seq - b.seq)) out.push({ kind: 'words', text: printWords(w) });
  return out;
}

// The Markdown print.
//   where(kind, item): { id } of its file in Drive, or { note } when it is not there ("kept on the phone only", "not kept").
//                      For a photo, { id, preview } with a small picture as a data: URL shows it in place, linked to the photo.
//                      Or { path }: a file beside the card file (exports), linked by that relative path; a photo is shown in place.
//   locale: the phone's language for the date line. footer: the last line.
const FOOTER = 'Made by Nowness. To change this card, change it in the app: edits made here stay in this file only.';
const relative = path => path.split('/').map(encodeURIComponent).join('/');
export function printOf(card, where, { locale, footer = FOOTER } = {}) {
  const d = new Date(card.createdAt);
  const date = d.toLocaleDateString(locale, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const time = d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  const out = card.title ? [`# ${card.title}`, '', `${date} · ${time}`, ''] : [`# ${date} · ${time}`, ''];
  if (card.copyOf) out.push('*Changed on another phone at the same time as another card. Both versions are kept: this is the second one.*', '');
  if (card.text?.trim()) out.push(card.text.trim(), '');
  let clips = 0, shots = 0, videos = 0;
  for (const part of partsOf(card)) {
    if (part.kind === 'words') { out.push(part.text, ''); continue; }
    const at = where(part.kind === 'clip' ? 'audio' : 'photo', part.item) || {};
    if (part.kind === 'clip') {
      const label = `▶ clip ${++clips} · ${clipLength(part.item.duration)}`;
      out.push(at.path ? `[${label}](${relative(at.path)})` : at.id ? `[${label}](${fileLink(at.id)})` : `${label} (${at.note || 'not in your Drive'})`, '');
    } else if (picKind(part.item) === 'video') {
      const label = `▶ video ${++videos} · ${clipLength(part.item.duration)}`;
      out.push(at.path ? `[${label}](${relative(at.path)})` : at.id ? `[${label}](${fileLink(at.id)})` : `${label} (${at.note || 'not in your Drive'})`, '');
    } else {
      const label = `photo ${++shots}`;
      // With a preview: the picture, linked to the photo, then a plain text link too, which survives a paste into apps that drop pictures.
      if (at.path) out.push(`![${label}](${relative(at.path)})`, '');
      else if (at.id && at.preview) out.push(`[![${label}](${at.preview})](${fileLink(at.id)})`, '', `[${label} ↗](${fileLink(at.id)})`, '');
      else out.push(at.id ? `[${label}](${fileLink(at.id)})` : `${label} (${at.note || 'not in your Drive'})`, '');
      if (part.item.seen?.text) out.push('> ' + part.item.seen.text.trim().replace(/\n/g, '\n> '), '');
    }
  }
  if (card.margin?.trim()) out.push('---', '', 'annotation: ' + card.margin.trim(), '');
  out.push('---', '', footer, '');
  return out.join('\n');
}
