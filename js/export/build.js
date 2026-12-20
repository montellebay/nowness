// Export: one zip of the person's cards, to take elsewhere (notes apps, AI tools, other services).
// It is not a backup: Nowness never reads it back. Google Drive sync is what keeps cards safe.
//
//   README.txt
//   2026-12/2026-12-19 2012 walking by the lake.md     each card, as in Google Drive, with its photos shown and clips linked
//   2026-12/media/2026-12-19 2012 clip 1.webm          recordings and photos, linked from the card files by relative path
//   cards.json                                         every card's exact fields (format nowness-export/1), for tools
//
// Nothing here touches the phone's database or the page, so the same code runs in tests.
import { ZipWriter } from '../zip.js';
import { dayOf, extOf, stable, picKind } from '../format.js';
import { monthOf, printName, printOf, mediaName } from '../drive/print.js';

export const FORMAT = 'nowness-export/1';

export const zipName = (from, to) => `nowness-export-${from === to ? from : `${from}_to_${to}`}.zip`;

// Roughly how large an export would be, from the sizes of the recordings and photos on the phone (`sizes`: id -> bytes).
export function estimate(cards, sizes, { audio = true } = {}) {
  let bytes = 0, files = 0;
  for (const c of cards) {
    bytes += 600 + 2 * JSON.stringify(c).length;
    for (const [kind, list] of [['audio', c.recordings || []], ['photo', c.photos || []]]) for (const m of list) {
      if (kind === 'audio' && !audio) continue;
      if (sizes.has(m.id)) { bytes += sizes.get(m.id); files++; }
    }
  }
  return { cards: cards.length, files, bytes };
}

const README = (n, from, to, audio) => `Nowness export

${n} card${n === 1 ? '' : 's'}, made between ${from} and ${to}${audio ? '' : ', without recordings'}.

Each month has a folder. In it, each card is a Markdown (.md) file that reads like the card: the typed words,
then each recording with the words heard in it, and photos where they were added. Recordings and photos are
in the month's media folder and are linked from the card files, so the folder opens well in notes apps such
as Obsidian, or in any Markdown viewer. Keep the folders together, or the links break.

cards.json holds every card's exact fields (times, ids, languages, annotation) for tools and AI agents.

This is an export, not a backup: Nowness does not read it back. Your cards stay in the app and in your Google Drive.
`;

// Build the zip.
//   cards: the cards to export
//   media(kind, id): the recording's or photo's Blob, or null if it is not on this phone
//   audio: false leaves recordings out (the card files still list them)
export async function buildExport(cards, { media, audio = true, now = Date.now(), locale, onProgress = () => {} }) {
  const zip = new ZipWriter(new Date(now));
  const list = [...cards].sort((a, b) => a.createdAt - b.createdAt);
  const from = list.length ? dayOf(list[0].createdAt) : dayOf(now), to = list.length ? dayOf(list.at(-1).createdAt) : dayOf(now);
  const names = new Set(), prints = new Set(), out = [];
  const counts = { cards: 0, recordings: 0, photos: 0, missing: 0 };
  const footer = `Exported from Nowness on ${dayOf(now)}.`;
  for (const card of list) {
    const month = monthOf(card.createdAt), where = new Map(), index = { audio: 0, photo: 0, video: 0 };
    for (const [kind, items] of [['audio', card.recordings || []], ['photo', card.photos || []]]) for (const m of items) {
      const label = kind === 'audio' ? 'audio' : picKind(m);
      index[label]++;
      if (kind === 'audio' && !audio) { where.set(m.id, { note: 'not in this export' }); continue; }
      const blob = await media(kind, m.id);
      if (!blob) { where.set(m.id, { note: 'not on the phone this was exported from' }); counts.missing++; continue; }
      let name = mediaName(card, label, index[label], extOf(m.mime || blob.type));
      if (names.has(`${month}/media/${name}`)) name = name.replace(/(\.\w+)$/, ` ${card.id.slice(-4)}$1`);
      await zip.add(`${month}/media/${name}`, blob, { compress: false });
      names.add(`${month}/media/${name}`);
      where.set(m.id, { path: `media/${name}` });
      counts[kind === 'audio' ? 'recordings' : 'photos']++;
    }
    const md = printOf(card, (kind, item) => where.get(item.id), { locale, footer });
    await zip.add(`${month}/${printName(card, prints)}.md`, md);
    const { updatedAt, ...exact } = card;
    out.push(exact);
    counts.cards++;
    onProgress(counts.cards, list.length);
  }
  await zip.add('README.txt', README(counts.cards, from, to, audio));
  await zip.add('cards.json', stable({ format: FORMAT, exportedAt: new Date(now).toISOString(), cards: out }));
  return { blob: zip.finish(), name: zipName(from, to), counts };
}
