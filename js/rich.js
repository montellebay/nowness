// Written sections with simple formatting: bold, bullets and links, nothing else.
// A section with format 'md' keeps its words as Markdown in `text`: one line per paragraph, "- " for a bullet (two spaces per
// level before it), **bold** and [words](address). A section without `format` is plain text, shown exactly as it is.
// Between the two sits a list of blocks: { li: null | 0 | 1 …, runs: [{ t: 'words', b: true, href: 'https://…' }] }.
// Nothing here touches the browser, so the same code runs in tests.

export const goodLink = u => /^(https?:\/\/|mailto:)[^\s]+$/i.test(u || '');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function addRun(runs, t, b, href) {
  if (!t) return;
  const last = runs.at(-1);
  if (last && !!last.b === !!b && (last.href || '') === (href || '')) last.t += t;
  else runs.push({ t, ...(b && { b: true }), ...(href && { href }) });
}
const LINK = /^\[((?:\\.|[^[\]\\])+)\]\(([^()\s]+)\)/;
function readRuns(s) {
  const runs = [];
  let b = false, i = 0;
  while (i < s.length) {
    const rest = s.slice(i);
    if (/^\\[\\*[\]-]/.test(rest)) { addRun(runs, rest[1], b); i += 2; continue; }
    if (rest.startsWith('**') && (b || /^\*\*(?![\s*])(?:\\.|[^\\])*?\*\*/.test(rest))) { b = !b; i += 2; continue; }
    const link = LINK.exec(rest);
    if (link && goodLink(link[2])) { addRun(runs, link[1].replace(/\\([\\*[\]-])/g, '$1'), b, link[2]); i += link[0].length; continue; }
    addRun(runs, s[i], b);
    i++;
  }
  return runs;
}
export const fromMarkdown = text => String(text).split('\n').map(line => {
  const m = /^((?: {2})*)- (.*)$/.exec(line);
  return m ? { li: m[1].length / 2, runs: readRuns(m[2]) } : { li: null, runs: readRuns(line) };
});
export const fromPlain = text => String(text).split('\n').map(line => ({ li: null, runs: line ? [{ t: line }] : [] }));
export const blocksOf = w => w.format === 'md' ? fromMarkdown(w.text) : fromPlain(w.text);

function writeRuns(runs) {
  const brackets = runs.map(r => r.t).join('').includes('](');   // the only place where a "[" could be taken for a link
  let out = '', b = false;
  const flip = () => { out += '**'; b = !b; };
  for (const r of runs) {
    // Spaces at the edge of bold words stay outside the marks: other apps do not read "** words **" as bold.
    const [, before, mid, after] = /^(\s*)([^]*?)(\s*)$/.exec(r.t);
    if (b && (!r.b || before)) flip();
    if (r.href) {
      if (r.b && !b) flip();
      out += `[${r.t.replace(/[\\*[\]]/g, '\\$&')}](${r.href.replace(/[()]/g, c => c === '(' ? '%28' : '%29')})`;
      continue;
    }
    const t = mid.replace(brackets ? /[\\*[]/g : /[\\*]/g, '\\$&');
    out += before;
    if (r.b && mid && !b) flip();
    out += t;
    if (b && after) flip();
    out += after;
  }
  if (b) flip();
  return out;
}
const writeLine = x => x.li != null ? '  '.repeat(x.li) + '- ' + writeRuns(x.runs) : writeRuns(x.runs).replace(/^((?: {2})*)- /, '$1\\- ');
const hasWords = blocks => blocks.some(x => x.runs.some(r => r.t.trim()));
// Bullets with no words in them count as nothing written.
export const toMarkdown = blocks => hasWords(blocks) ? blocks.map(writeLine).join('\n') : '';

// The words alone, without any marks: for search, lists and file names.
export const plainWords = w => w.format === 'md' ? fromMarkdown(w.text).map(x => x.runs.map(r => r.t).join('')).join('\n') : w.text;

// For card files in Drive and exports, read by other apps: a blank line between paragraphs, so they are not run together.
export function printWords(w) {
  if (w.format !== 'md') return w.text.trim();
  const blocks = fromMarkdown(w.text).filter(x => x.runs.some(r => r.t.trim()));
  return blocks.map((x, i) => (!i ? '' : x.li != null && blocks[i - 1].li != null ? '\n' : '\n\n') + writeLine(x)).join('');
}

// A bullet is at most one level deeper than the one before it.
export function levels(blocks) {
  let last = -1;
  return blocks.map(x => ({ ...x, li: x.li == null ? (last = -1, null) : (last = Math.min(x.li, last + 1)) }));
}
export function toHTML(w) {
  let out = '', depth = -1;
  const down = to => { while (depth > to) { out += '</li></ul>'; depth--; } };
  for (const x of levels(blocksOf(w))) {
    const words = x.runs.map(r => {
      const t = r.b ? `<strong>${esc(r.t)}</strong>` : esc(r.t);
      return r.href ? `<a href="${esc(r.href)}" target="_blank" rel="noopener noreferrer">${t}</a>` : t;
    }).join('') || '<br>';
    if (x.li == null) { down(-1); out += `<p>${words}</p>`; continue; }
    if (x.li > depth) { out += '<ul><li>'; depth++; } else { down(x.li); out += '</li><li>'; }
    out += `<p>${words}</p>`;
  }
  down(-1);
  return out;
}

// Plain text pasted from elsewhere: lines that start with a bullet sign become bullets, and **words** become bold.
export function fromPastedText(text) {
  return levels(String(text).replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n').map(line => {
    const m = /^([ \t]*)[-*•◦▪‣·][ \t]+(.*)$/.exec(line);
    return m ? { li: Math.floor(m[1].replace(/\t/g, '  ').length / 2), runs: readRuns(m[2]) } : { li: null, runs: readRuns(line) };
  }));
}
