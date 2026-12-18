// Restore: bring what backup files hold together with what the phone holds.
// Restore adds and updates, never deletes. plan() changes nothing; apply() writes, and keeps what it replaced so it can be undone.
import { inRange, joinCard, contentOf, marginOf, mergeMargin, maxStamp, signature, quiet, dayOf, safeType } from './format.js';

// ---------- many files into one picture (the folder rules) ----------
export function fold(packs) {
  const byAge = [...packs].sort((a, b) => a.madeAt - b.madeAt);
  const cards = new Map(), media = new Map(), listed = new Map(), deleted = new Map(), vibes = [];
  for (const p of byAge) {
    for (const c of p.cards) {
      const had = cards.get(c.id);
      if (!had) { cards.set(c.id, { id: c.id, sealed: c.sealed, content: c.content, margin: c.margin, marginHow: 'same' }); continue; }
      // A sealed copy replaces an open one; between two open copies the one touched later is the moment as it stood last.
      if ((c.sealed && !had.sealed) || (c.sealed === had.sealed && quiet(c.content) >= quiet(had.content))) { had.sealed = c.sealed; had.content = c.content; }
      const m = mergeMargin(had.margin, c.margin);
      had.margin = { text: m.text, stamp: m.stamp, at: m.at, updatedAt: Math.max(had.margin.updatedAt || 0, c.margin.updatedAt || 0) };
      if (m.how === 'both' || (m.how === 'merged' && had.marginHow !== 'both')) had.marginHow = m.how;
    }
    for (const [sha, m] of p.media) if (!media.has(sha)) media.set(sha, m);
    for (const [sha, m] of p.listed) if (!listed.has(sha)) listed.set(sha, m);
    for (const d of p.deleted) if (!deleted.has(d.id)) deleted.set(d.id, d);
    for (const v of p.vibes) vibes.push(v);
  }
  return { cards, media, listed, deleted, vibes };
}

// The days the picked files hold recordings and photos for.
export function coverage(packs) {
  const spans = packs.filter(p => p.range && p.media.size).map(p => [p.range.fromMs, p.range.toMs]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const s of spans) { const l = out[out.length - 1]; if (l && s[0] <= l[1]) l[1] = Math.max(l[1], s[1]); else out.push([...s]); }
  return out.map(([a, b]) => ({ from: dayOf(a), to: dayOf(b - 1) }));
}

const shortHash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };

// ---------- the plan: what restore would do, with nothing changed yet ----------
//   phone: { cards: Map id -> card, deleted: Map id -> its record, has: Set of recording and photo ids whose file is on the phone }
//   opts:  { range (for recordings and photos; null means all the files hold), bringBack (also restore cards deleted on this phone) }
export function plan(folded, phone, { range = null, bringBack = false } = {}) {
  const out = {
    writes: [],          // [{ card, before }]: before is the phone's copy, or null for a card that was not there
    media: [],           // [{ kind, id, sha256, type }] to copy in
    forget: [],          // "deleted" records to remove, because the person asked to bring those cards back
    counts: { fresh: 0, same: 0, updated: 0, kept: 0, gone: 0, split: 0, taken: 0, merged: 0, both: 0, media: 0, bytes: 0, lacking: 0, elsewhere: 0 },
    lackingDays: new Set(),   // days whose recordings or photos are in none of the picked files
    review: [],          // cards whose annotation holds two notes now
  };
  const n = out.counts;
  const want = new Set();
  // `from` is the incoming copy of the same card, which may know fingerprints the phone's copy does not.
  const needMedia = (card, from) => {
    const known = new Map([...(from?.recordings || []), ...(from?.photos || [])].map(m => [m.id, m.sha256]));
    for (const [kind, list] of [['audio', card.recordings || []], ['photo', card.photos || []]]) for (const m of list) {
      if (phone.has.has(m.id) || want.has(m.id)) continue;
      const sha = m.sha256 || known.get(m.id);
      if (!sha) continue;
      if (!inRange(card.createdAt, range)) { n.elsewhere++; continue; }
      const src = folded.media.get(sha);
      if (!src) { n.lacking++; out.lackingDays.add(dayOf(card.createdAt)); continue; }
      want.add(m.id);
      out.media.push({ kind, id: m.id, sha256: sha, type: m.mime || src.type });
      n.media++; n.bytes += src.bytes || 0;
    }
  };

  for (const inc of folded.cards.values()) {
    const mine = phone.cards.get(inc.id);
    if (!mine) {
      if (phone.deleted.has(inc.id)) {
        n.gone++;
        if (!bringBack) continue;
        out.forget.push(phone.deleted.get(inc.id));
      }
      const card = joinCard(inc.content, inc.margin);
      out.writes.push({ card, before: null });
      n.fresh++;
      if (inc.marginHow === 'both') out.review.push(inc.id);
      needMedia(card);
      continue;
    }
    // The card itself.
    let content = null, verdict = 'same';
    const differs = signature(mine) !== signature(inc.content);
    if (differs) {
      if (mine.sealedAt && inc.sealed) {
        // Sealed differently in two places (an open card was restored elsewhere and went on in both). Both are kept.
        const id = `${inc.id}-${shortHash(signature(inc.content))}`;
        if (!phone.cards.has(id)) {
          const card = fork(joinCard(inc.content, inc.margin), id);
          out.writes.push({ card, before: null });
          n.split++;
          needMedia(card);
        } else n.same++;
        needMedia(mine);
        continue;
      }
      if (inc.sealed && !mine.sealedAt) { content = inc.content; verdict = 'updated'; }
      else if (mine.sealedAt) verdict = 'kept';
      else if (quiet(inc.content) > quiet(mine)) { content = inc.content; verdict = 'updated'; }
      else verdict = 'kept';
    } else if (inc.sealed && !mine.sealedAt) content = { ...contentOf(mine), sealedAt: inc.content.sealedAt };   // same words; the seal comes along quietly
    // Its annotation.
    const m = mergeMargin(marginOf(mine), inc.margin);
    const marginChanged = m.how !== 'same' && m.how !== 'keep';
    if (content || marginChanged) {
      const base = content ? carry(content, mine) : contentOf(mine);
      const margin = marginChanged ? { text: m.text, stamp: m.stamp, at: m.at || inc.margin.at, updatedAt: Math.max(mine.updatedAt || 0, inc.margin.updatedAt || 0) }
        : { ...marginOf(mine), stamp: maxStamp(mine.marginStamp, inc.margin.stamp) };
      const card = joinCard(base, margin);
      if (m.how === 'merged' || m.how === 'both') card.marginBump = true;   // a new version, made on this phone
      out.writes.push({ card, before: mine });
      if (m.how === 'take') n.taken++; else if (m.how === 'merged') n.merged++; else if (m.how === 'both') { n.both++; out.review.push(inc.id); }
      needMedia(card);
    } else needMedia(mine, inc.content);
    if (verdict === 'updated') n.updated++; else if (verdict === 'kept') n.kept++; else if (!marginChanged) n.same++;
  }
  out.lackingDays = [...out.lackingDays].sort();
  out.nothing = !out.writes.length && !out.media.length;
  return out;
}

// Fingerprints the phone already knew for its recordings and photos stay, so a later backup names them the same way.
function carry(content, mine) {
  const known = new Map([...(mine.recordings || []), ...(mine.photos || [])].map(m => [m.id, m]));
  const keep = list => (list || []).map(m => m.sha256 || !known.get(m.id)?.sha256 ? m : { ...m, sha256: known.get(m.id).sha256 });
  return { ...content, recordings: keep(content.recordings), photos: keep(content.photos) };
}

// A second card made from an incoming copy: its own id, and its own ids for recordings and photos, so the two never share a file.
function fork(card, id) {
  const tail = id.slice(id.lastIndexOf('-'));
  const re = x => x ? x + tail : x;
  const words = list => list ? list.map(w => ({ ...w, rec: re(w.rec) })) : list;
  return { ...card, id, forkOf: card.id,
    margin: [card.margin, '#from-backup'].filter(Boolean).join(' '),
    recordings: (card.recordings || []).map(r => ({ ...r, id: re(r.id) })),
    photos: (card.photos || []).map(p => ({ ...p, id: re(p.id), rec: re(p.rec) })),
    transcript: card.transcript ? { ...card.transcript, live: words(card.transcript.live) || [], edited: words(card.transcript.edited) } : card.transcript };
}

// ---------- writing it ----------
//   store: { putCard(card), deleteCard(id), putMedia(kind, id, blob, sha256), deleteMedia(kind, id), forget(id), unforget(record),
//            bumpMargin(card), saveUndo(record) }
export async function apply(p, folded, store, { now = Date.now(), onProgress = () => {} } = {}) {
  const undo = { id: 'last', at: now, before: [], media: [], forgot: [], counts: p.counts };
  const total = p.writes.length + p.media.length;
  let done = 0;
  // What is about to be replaced is kept first, so a restore that stops halfway can still be undone.
  for (const w of p.writes) undo.before.push({ id: w.card.id, card: w.before });
  for (const m of p.media) undo.media.push({ kind: m.kind, id: m.id });
  for (const d of p.forget) undo.forgot.push(d);
  await store.saveUndo(undo);
  for (const m of p.media) {
    const src = folded.media.get(m.sha256);
    const blob = await src.get();
    await store.putMedia(m.kind, m.id, safeType(m.type) && blob.type !== m.type ? new Blob([blob], { type: m.type }) : blob, m.sha256);
    onProgress(++done, total);
  }
  for (const w of p.writes) {
    const { marginBump, ...card } = w.card;
    if (marginBump) store.bumpMargin(card);
    await store.putCard(card);
    onProgress(++done, total);
  }
  for (const d of p.forget) await store.forget(d.id);
  return undo;
}

export async function undoRestore(undo, store) {
  for (const b of undo.before) {
    if (!b.card) await store.deleteCard(b.id);
    else if (await store.hasCard(b.id)) await store.putCard(b.card);   // a card deleted since the restore stays deleted
  }
  for (const m of undo.media) await store.deleteMedia(m.kind, m.id);
  for (const d of undo.forgot || []) await store.unforget(d);
}
