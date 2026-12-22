// Long silences: 5 s or more in which the speech detector (speech-worker.js) hears no speech, noise included.
// Rule agreed with the owner on real clips (2026-12-21): they are only marked. Removing them takes a tap and can be undone.
export const WINDOW = 512 / 16000; // seconds the detector judges at a time
const SPEECH = 0.3; // the detector's 0..1 score from which a window counts as speech; low, to be careful not to miss any
const LONG = 5;     // seconds without speech that make a long silence
const KEEP = 1;     // seconds left next to speech

// scores: one per window. Returns [[from, to), ...] in seconds, in order: what one tap would remove.
export function longSilences(scores, seconds) {
  const out = [];
  let quiet = 0; // where the present stretch without speech began
  const close = (at, last) => {
    if (at - quiet < LONG) return;
    const from = quiet === 0 ? 0 : quiet + KEEP, to = last ? seconds : at - KEEP;
    if (to > from) out.push([from, to]);
  };
  scores.forEach((s, i) => { if (s >= SPEECH) { close(i * WINDOW, false); quiet = (i + 1) * WINDOW; } });
  close(seconds, true);
  return out;
}

// What is left between them.
export function between(silences, seconds) {
  const out = [];
  let at = 0;
  for (const [from, to] of silences) { if (from > at) out.push([at, from]); at = to; }
  if (at < seconds) out.push([at, seconds]);
  return out;
}
