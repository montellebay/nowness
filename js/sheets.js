// Sheets that the phone's back button (or back gesture) closes: settings and everything opened from it.
// Each open sheet has its own history entry, above the page it covers: history.state.sheets lists the open ones, topmost last.
// Every way out (back, the close button, Escape) takes that one step back, and the step is what closes the sheet,
// so the screen and the history always agree.
let leaving = false;   // a step back has been asked for and has not happened yet
let under = '';        // the page the sheets were opened over
const ids = () => history.state?.sheets || [];
const isOpen = id => !!document.getElementById(id)?.open;
const managed = new Set();

function stepBack() {
  if (leaving) return;   // a second tap on close must not leave the page underneath too
  leaving = true;
  history.back();
}

function manage(dlg) {
  if (managed.has(dlg)) return;
  managed.add(dlg);
  dlg.addEventListener('submit', e => { e.preventDefault(); stepBack(); });   // the close button
  dlg.addEventListener('cancel', e => { if (e.target === dlg && e.cancelable) { e.preventDefault(); stepBack(); } });   // Escape, Android back
  // Closed by the browser without asking (it may refuse to let us hold a cancel): take its entry away as well.
  dlg.addEventListener('close', () => { if (ids().at(-1) === dlg.id && !dlg.open) stepBack(); });
}

// Open a sheet. Over an open sheet it adds a step; if the sheet before it was just closed in code, it takes that one's place.
export function openSheet(dlg) {
  if (leaving) return addEventListener('popstate', () => openSheet(dlg), { once: true });
  manage(dlg);
  const now = ids(), d = history.state?.d || 0;
  if (!now.length) under = location.hash;
  if (now.length && !isOpen(now.at(-1))) history.replaceState({ d, sheets: [...now.slice(0, -1), dlg.id] }, '');
  else history.pushState({ d: d + 1, sheets: [...now, dlg.id] }, '');
  dlg.showModal();
  // The browser puts focus on the first thing that can be tapped, and iPhone draws the focus ring around it. Focus starts on the
  // sheet's title instead (screen readers read it first); the ring still shows when moving through the sheet with a keyboard.
  const title = dlg.querySelector('h2');
  title.tabIndex = -1;
  title.focus();
}

// After any step through history: close what the entry no longer lists. True when that was all there was to do.
export function sheetsStepped() {
  leaving = false;
  const now = ids();
  let closed = false;
  for (const dlg of managed) if (dlg.open && !now.includes(dlg.id)) { dlg.close(); closed = true; }
  if (leaveStaleSheet()) return true;
  return closed && location.hash === under;
}

// An entry for a sheet that is not on screen (the app was reloaded, or "forward" was used): step out of it.
export function leaveStaleSheet() {
  if (!ids().length || isOpen(ids().at(-1))) return false;
  stepBack();
  return true;
}
