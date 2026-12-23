// Photos and videos as they are kept on a card. Fixed rules, no guessing:
// - Every photo (camera or library) is redrawn once at most PHOTO_SIDE px on its longest side, as JPEG.
//   This keeps it sharp on a phone or tablet and small in Drive, and drops what the file carried inside (such as location).
// - A video from the library is kept exactly as it is, if it is at most VIDEO_SECONDS long and VIDEO_BYTES big
//   and this phone can play it. Otherwise it is left out, and the person is told which one and why.
// Videos sit in the card's `photos` list like photos (same storage, same sync), told apart by their `mime` (video/...).

export const PHOTO_SIDE = 2048, PHOTO_QUALITY = 0.85;
export const VIDEO_SECONDS = 60, VIDEO_BYTES = 100 * 1024 * 1024;
const READ_WAIT = 15000;   // how long a video may take to show its length before it is counted as unreadable

export const isVideo = m => /^video\//i.test(m?.mime || m?.type || '');

// One photo: { blob (JPEG), width, height } or null if this phone cannot open it as a picture.
export async function shrinkPhoto(blob) {
  let bmp;
  try { bmp = await createImageBitmap(blob); } catch { return null; }
  const s = Math.min(1, PHOTO_SIDE / Math.max(bmp.width, bmp.height));
  const width = Math.max(1, Math.round(bmp.width * s)), height = Math.max(1, Math.round(bmp.height * s));
  const c = Object.assign(document.createElement('canvas'), { width, height });
  c.getContext('2d').drawImage(bmp, 0, 0, width, height);
  bmp.close?.();
  const out = await new Promise(r => c.toBlob(r, 'image/jpeg', PHOTO_QUALITY));
  return out ? { blob: out, width, height } : null;
}

// A video's length and size as this phone's player reads them, or null if it cannot read it.
export function videoInfo(blob) {
  return new Promise(resolve => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(blob);
    let settled = false;
    const done = info => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
      resolve(info);
    };
    const timer = setTimeout(() => done(null), READ_WAIT);
    v.preload = 'metadata';
    v.muted = true;
    v.onloadedmetadata = () => done(Number.isFinite(v.duration) && v.duration > 0
      ? { duration: v.duration, width: v.videoWidth || undefined, height: v.videoHeight || undefined } : null);
    v.onerror = () => done(null);
    v.src = url;
  });
}

// When a video was made, in ms: the creation time in the file's own header (the 'mvhd' box of an MP4 or MOV),
// which the format defines as seconds since 1904-01-01 UTC. Null if the file has none.
export async function videoMade(file) {
  const view = async (from, n) => new DataView(await file.slice(from, from + n).arrayBuffer());
  const type = (v, o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  // The boxes from `start` to `end`: [{ type, body, end }].
  async function* boxes(start, end) {
    for (let o = start; o + 8 <= end;) {
      const h = await view(o, 16);
      let size = h.getUint32(0), head = 8;
      if (size === 1 && h.byteLength >= 16) { size = Number(h.getBigUint64(8)); head = 16; }
      else if (size === 0) size = end - o;
      if (size < head) return;
      yield { type: type(h, 4), body: o + head, end: o + size };
      o += size;
    }
  }
  for await (const b of boxes(0, file.size)) {
    if (b.type !== 'moov') continue;
    for await (const c of boxes(b.body, b.end)) {
      if (c.type !== 'mvhd') continue;
      const v = await view(c.body, 12);
      const s = v.getUint8(0) === 1 ? Number(v.getBigUint64(4)) : v.getUint32(4);
      return s ? (s - 2082844800) * 1000 : null;
    }
    return null;
  }
  return null;
}

const mb = n => `${Math.round(n / 1024 / 1024)} MB`;
const secs = n => n < 60 ? `${Math.round(n)} s` : `${Math.floor(n / 60)} min ${Math.round(n % 60)} s`;

// Make picked or taken files ready for the card, in the order given.
// Returns { ready: [{ blob, mime, takenAt, width, height, duration? }], refused: ['why', ...] }.
export async function prepare(files) {
  const ready = [], refused = [];
  let n = 0;
  for (const f of files) {
    n++;
    const name = f.name ? `"${f.name}"` : `item ${n}`;
    const takenAt = f.takenAt || Date.now();
    if (isVideo(f)) {
      if (f.size > VIDEO_BYTES) { refused.push(`${name} is ${mb(f.size)}; videos can be up to ${mb(VIDEO_BYTES)}`); continue; }
      const info = await videoInfo(f);
      if (!info) { refused.push(`${name} cannot be played on this phone`); continue; }
      if (info.duration > VIDEO_SECONDS) { refused.push(`${name} is ${secs(info.duration)}; videos can be up to ${VIDEO_SECONDS} s`); continue; }
      ready.push({ blob: f, mime: f.type, takenAt, width: info.width, height: info.height, duration: info.duration });
    } else {
      const p = await shrinkPhoto(f);
      if (!p) { refused.push(`${name} cannot be opened as a picture on this phone`); continue; }
      ready.push({ blob: p.blob, mime: 'image/jpeg', takenAt, width: p.width, height: p.height });
    }
  }
  return { ready, refused };
}

// ---------- shared in from another app ----------
// One share (from sw.js's inbox) becomes one new card. Fixed rules, nothing guessed or paired:
// - Photos and videos go in as with "from library" (above), sorted by when they were taken.
// - Each audio file (audio/...) becomes one clip, kept exactly as it came, after the photos, in the order shared.
//   Its length is read by this phone's player; if the player cannot read it, it is left out and the person is told.
//   When it was recorded is not known (the file does not say in a way all apps share), so the clip has no startedAt,
//   only sharedAt.
// - Each plain-text file (text/plain or a name ending .txt) becomes one written section, its words exactly as in the file
//   (read as UTF-8), after the clips. Then the shared text, then the shared link if the text does not already hold it.
//   The shared title is used only when nothing else came with the share (apps send it as the subject of a file or link).
// An entry from before 2026.12.20.27 is a single photo or video file, not a share; each such file is kept the same way.
export const isAudio = f => /^audio\//i.test(f?.type || '');
export const isText = f => /^text\/plain\b/i.test(f?.type || '') || (!f?.type && /\.txt$/i.test(f?.name || ''));

// Splits one share into { at, pictures: [File], audio: [File], textFiles: [File], words: [string] } (words: the text fields).
export function shareParts(share) {
  if (share instanceof Blob) share = { files: [share] };
  const files = share?.files || [];
  const pictures = files.filter(f => !isAudio(f) && !isText(f));
  const audio = files.filter(isAudio), textFiles = files.filter(isText);
  const clean = s => (typeof s === 'string' ? s : '').trim();
  const text = clean(share?.text), url = clean(share?.url), title = clean(share?.title);
  const words = [text, url && !text.includes(url) ? url : ''].filter(Boolean);
  if (!files.length && !words.length && title) words.push(title);
  return { at: share?.at || Date.now(), pictures, audio, textFiles, words };
}

// A clip handed over by MyOmi (same site, see myomi/nowness.js) says more than a share can: when it was recorded and its words
// with their times. Its entry is { at, files: [audio], clip: { id, startedAt, phrases: [{ t, text, lang }] } }; `id` becomes the
// card's id, so taking the same entry twice cannot make two cards.
export const isClip = share => typeof share?.clip?.id === 'string' && share.files?.length === 1 && isAudio(share.files[0]);
export function clipParts({ at, files: [f], clip }, { rec, seq, duration }) {
  return {
    recording: { id: rec, seq, mime: f.type, startedAt: clip.startedAt || null, sharedAt: at, duration, marks: [], lang: clip.phrases[0]?.lang || null, from: 'shared', name: f.name || '' },
    phrases: clip.phrases.map(p => ({ rec, t: p.t, text: p.text, lang: p.lang, source: 'whisper' })),
  };
}

// An audio file's length in ms as this phone's player reads it, or null if it cannot read it.
export function audioLength(blob) {
  return new Promise(resolve => {
    const a = document.createElement('audio');
    const url = URL.createObjectURL(blob);
    let settled = false;
    const done = ms => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      a.removeAttribute('src');
      a.load();
      URL.revokeObjectURL(url);
      resolve(ms);
    };
    const timer = setTimeout(() => done(null), READ_WAIT);
    a.preload = 'metadata';
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) && a.duration > 0 ? Math.round(a.duration * 1000) : null);
    a.onerror = () => done(null);
    a.src = url;
  });
}
