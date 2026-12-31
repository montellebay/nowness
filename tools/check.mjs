#!/usr/bin/env node
// Opens the app in Chrome at phone size, makes a card the way a person would, and stops on any error.
//   node tools/check.mjs            needs Playwright and openssl
// Steps: talk (Chrome's own test microphone), end the clip, write, save, find the card in earlier; open in one of our vibes
// and in one made on the phone, with no other vibe showing first; then stop the server
// and open the app again without a network: the card must still be there and its clip must still play.
// It must open for reading, and be editable only after "continue editing".
// It cannot stand in for an iPhone, a real voice, Google sign-in or how things look: try those on a phone.
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const ROOT = path.resolve(import.meta.dirname, '..');
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json',
  webmanifest: 'application/manifest+json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg' };
const WORDS = 'the kettle is singing 水開了';

// The app keeps itself on the phone only over https, so the test server uses a throwaway certificate.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nowness-check-'));
const pem = n => path.join(tmp, n);
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
  '-keyout', pem('key'), '-out', pem('cert')], { stdio: 'ignore' });
const server = https.createServer({ key: fs.readFileSync(pem('key')), cert: fs.readFileSync(pem('cert')) }, (req, res) => {
  let file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'https://x').pathname));
  if (file.endsWith(path.sep)) file += 'index.html';
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return void res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[path.extname(file).slice(1)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
fs.rmSync(tmp, { recursive: true });
await new Promise(done => server.listen(0, 'localhost', done));
const url = `https://localhost:${server.address().port}/`;

const problems = [];
let step = 'open the app', online = true;
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || undefined,
  args: ['--ignore-certificate-errors', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'],   // no other site: the app must work without them
});
const now = what => { step = what; console.log('  ' + what); };
try {
  const context = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
  context.setDefaultTimeout(15000);
  const page = await context.newPage();
  const bad = text => problems.push(`${text}   (at: ${step})`);
  page.on('pageerror', e => bad(`page error: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) bad(`console: ${m.text()}`); });
  page.on('response', r => { if (r.status() >= 400 && r.url().startsWith(url)) bad(`${r.status()}: ${r.url()}`); });
  page.on('requestfailed', r => { if (online && r.url().startsWith(url) && r.failure()?.errorText !== 'net::ERR_ABORTED') bad(`did not load: ${r.url()}`); });

  now('open the app');
  await page.goto(url);
  await page.locator('#talkBtn').waitFor();
  now('write, then the title before any words, then back to the words');
  const cover = page.locator('body.blank');
  await page.click('#writeBtn');
  await page.click('#titleIn');
  await page.waitForTimeout(100);
  if (await cover.count()) bad('touching the title before any words went back to the cover');
  else {
    await page.keyboard.type('first the title');
    await page.click('#words [data-w]');
    await page.keyboard.type('x');
    await page.keyboard.press('Backspace');   // emptied again: the same must hold
    await page.click('#titleIn');
    await page.waitForTimeout(100);
    if (await page.inputValue('#titleIn') !== 'first the title') bad(`the title reads: ${await page.inputValue('#titleIn')}`);
    await page.fill('#titleIn', '');
    if (!await page.locator('#words [data-w]').count()) bad('the empty writing went while the title was written');
    await page.click('#doneBtn');
    await cover.waitFor();   // nothing was written, so nothing is kept
  }
  now('talk, then end the clip');
  await page.click('#talkBtn');
  await page.locator('#listen').waitFor();
  await page.waitForTimeout(1500);   // a clip under 0.4 s is not kept
  await page.click('#stopBtn');
  await page.locator('#words .clip').waitFor();
  now('write on the card');
  await page.click('#writeBtn');
  await page.locator('#words [data-w] .ProseMirror').fill(WORDS);
  await page.click('#doneBtn');
  now('save');
  await page.click('#settleBtn');
  await page.locator('#words .clip').waitFor({ state: 'detached' });
  now('find the card in earlier');
  await page.click('#card [data-tab=earlier]');
  await page.locator('#list li', { hasText: WORDS }).waitFor();

  now('open in the vibe worn last, with nothing of another vibe before it');
  const fresh = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true, serviceWorkers: 'block' });
  const look = await fresh.newPage();
  look.on('pageerror', e => bad(`page error: ${e.message}`));
  // Every vibe whose words were on screen, in order.
  await look.addInitScript(() => {
    window.seen = [];
    const watch = () => {
      const title = document.getElementById('title');
      if (title && getComputedStyle(title).visibility === 'visible') {
        const vibe = document.documentElement.dataset.tpl || 'none';
        if (window.seen.at(-1) !== vibe) window.seen.push(vibe);
      }
      requestAnimationFrame(watch);
    };
    watch();
  });
  const background = () => look.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  await look.goto(url);
  await look.locator('#talkBtn').waitFor();
  await look.evaluate(async () => {
    const { putVibe } = await import('./js/db.js');
    await putVibe({ id: 'mine', name: 'mine', createdAt: 1, words: { title: 'mine', call: 'mine', buttons: {} },
      colors: { top: '#aa3333', bottom: '#ffdddd', sun: '#ffffff', glow: '.7', ink: '#220000' } });
  });
  for (const [vibe, color] of [['ocean', 'rgb(185, 221, 230)'], ['mine', 'rgb(255, 221, 221)']]) {
    await look.evaluate(id => {   // worn, then opened once so its background is remembered
      const s = JSON.parse(localStorage.getItem('nowness.settings'));
      localStorage.setItem('nowness.settings', JSON.stringify({ ...s, template: id }));
    }, vibe);
    await look.reload();
    await look.locator(`html[data-tpl=${vibe}] #talkBtn`).waitFor();
    let release;
    const held = new Promise(go => { release = go; });
    await look.route('**/js/main.js', async r => { await held; await r.continue(); });   // the moment before the app's code arrives
    await look.reload({ waitUntil: 'commit' });
    await look.locator('#talkBtn').waitFor({ state: 'attached' });
    if (await background() !== color) bad(`${vibe}: the page starts on ${await background()}, not ${color}`);
    if (await look.locator('#talkBtn').isVisible()) bad(`${vibe}: the buttons show before the vibe is on`);
    release();
    await look.locator(`html[data-tpl=${vibe}] #talkBtn`).waitFor();
    const seen = await look.evaluate(() => window.seen.join(', '));
    if (seen !== vibe) bad(`${vibe}: the words on screen went through: ${seen}`);
    await look.unroute('**/js/main.js');
  }
  await fresh.close();

  now('the pictures: wide paintings on a large screen only, and soft sides for a vibe made on the phone');
  const vibes = ['swans', 'kailash', 'shasta', 'ocean', 'forest', 'crystal'], painted = ['swans', 'shasta', 'forest'];   // painted: has wide paintings
  for (const [name, size, wide, sides] of [['phone', [412, 839], false, false], ['phone on its side', [956, 440], false, false],
    ['tablet', [820, 1180], true, false], ['computer', [1440, 820], true, true]]) {
    const screen = await browser.newContext({ viewport: { width: size[0], height: size[1] }, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
    const s = await screen.newPage();
    s.on('pageerror', e => bad(`page error: ${e.message}`));
    await s.goto(url);
    await s.locator('#talkBtn').waitFor();
    const got = await s.evaluate(async vibes => {
      const { dress, getTemplate } = await import('./js/templates.js');
      const seen = {}, scene = document.getElementById('scene');
      const loaded = () => Promise.all([...scene.querySelectorAll('img')].map(i => i.decode()));
      for (const id of vibes) {
        dress(document, getTemplate(id));
        await loaded();
        seen[id] = [...scene.querySelectorAll('img')].map(i => new URL(i.currentSrc).pathname);
      }
      dress(document, { id: 'mine', images: { cover: 'art/ocean-cover.jpg', card: 'art/ocean-card.jpg' } });
      await loaded();
      return { seen, sides: [...scene.querySelectorAll('.sides')].map(i => getComputedStyle(i).display !== 'none') };
    }, vibes);
    for (const id of vibes) {
      const want = ['cover', 'card'].map(k => `/art/${id}-${k}${wide && painted.includes(id) ? '-wide' : ''}.jpg`).join();
      if (got.seen[id].join() !== want) bad(`${name}: ${id} shows ${got.seen[id]}, not ${want}`);
    }
    if (got.sides.join() !== [sides, sides].join()) bad(`${name}: soft sides are ${got.sides}, not ${sides}`);
    await screen.close();
  }

  now('keep the app on the phone');
  await page.evaluate(() => Promise.race([navigator.serviceWorker.ready,
    new Promise((_, no) => setTimeout(() => no(new Error('the offline worker did not install: is a file in the SHELL list of sw.js missing?')), 10000))]));
  await page.goto(url);   // opened again, now through the worker
  await page.locator('#talkBtn').waitFor();

  now('open it with no network');
  online = false;
  server.close();
  server.closeAllConnections();
  await page.reload();
  await page.locator('#talkBtn').waitFor();
  await page.click('#card [data-tab=earlier]');
  now('open the card with no network and play its clip');
  await page.locator('#list li', { hasText: WORDS }).locator('button').first().click();
  await page.click('#words [data-play]');
  await page.locator('#words [data-pos]', { hasText: /^0:01 / }).waitFor();   // a second of the clip has played

  now('the card from earlier is for reading until "continue editing"');
  const controls = ['#talkBtn', '#writeBtn', '#photoBtn', '#settleBtn', '#cardMore', '#addHere'];
  const reading = async when => {
    for (const c of controls) if (await page.locator(c).first().isVisible()) bad(`${when}: ${c} shows while reading`);
    if (await page.locator('#words [data-w] [contenteditable=true]').count()) bad(`${when}: written words can be typed in while reading`);
  };
  await reading('opened');
  await page.click('#editBtn');
  for (const c of controls) await page.locator(c).first().waitFor();
  if (await page.locator('#editBtn').isVisible()) bad('"continue editing" still shows while editing');
  now('touch a part of the card: the bar changes to what can be done with it');
  await page.locator('#words [data-w]').first().click();
  await page.click('#partEdit');
  await page.locator('#words [data-w] .ProseMirror').first().fill(WORDS + ' again');
  await page.click('#partDone');
  await page.locator('#talkBtn').waitFor();
  await page.locator('#words .clip .clipwords').click();
  if (await page.locator('#talkBtn').isVisible()) bad('talk still shows while a clip is picked');
  if (await page.locator('#partWords').isVisible()) bad('"words only" is offered for a clip without words');
  await page.click('#partEdit');
  await page.locator('#words [contenteditable=true]').pressSequentially('hello from the clip');
  await page.click('#partDone');
  now('words only: the clip\'s player goes, its words stay above what was written');
  await page.locator('#words .clip .clipwords').click();
  await page.click('#partWords');
  await page.click('#confirmYes');
  await page.locator('#words .clip').waitFor({ state: 'detached' });
  const left = await page.locator('#words [data-w]').evaluateAll(l => l.map(t => t.innerText.trim()));
  if (left.join('|') !== `hello from the clip|${WORDS} again`) bad(`after "words only" the card reads: ${left.join('|')}`);
  if (await page.evaluate(async () => (await (await import('./js/db.js')).phoneSizes()).audio.count)) bad('the audio is still on the phone after "words only"');
  now('"add here" writes at the end; the new writing can be deleted again');
  await page.click('#addHere');
  await page.locator('#words [data-w] .ProseMirror').last().fill('one more');
  await page.click('#doneBtn');
  await page.locator('#words [data-w]').last().click();
  await page.click('#partDelete');
  await page.click('#confirmYes');
  await page.locator('#words [data-w]').nth(2).waitFor({ state: 'detached' });
  now('a clip talked after writing lands after it, and can be deleted');
  await page.click('#talkBtn');
  await page.locator('#listen').waitFor();
  await page.waitForTimeout(1200);
  await page.click('#stopBtn');
  await page.locator('#words .clip').waitFor();
  if (!await page.locator('#words > :last-child').evaluate(e => e.matches('.clip'))) bad('a new clip landed before what was written');
  await page.locator('#words .clip .clipwords').click();
  await page.click('#partDelete');
  await page.click('#confirmYes');
  await page.locator('#words .clip').waitFor({ state: 'detached' });
  now('bold and bullets: "- ", the shortcut, the buttons, and pasting');
  if (await page.locator('#boldBtn').isVisible()) bad('the formatting buttons show while nothing is being written');
  await page.click('#addHere');
  await page.keyboard.type('- one');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+b');
  await page.keyboard.type('two');
  await page.click('#boldBtn');
  await page.keyboard.type(' plain');
  await page.keyboard.press('Enter');
  await page.click('#listBtn');
  await page.locator('#words .ProseMirror').evaluate(e => {
    const d = new DataTransfer();
    d.setData('text/html', '<h2 style="color:red">Shop</h2><ul><li>milk <a href="https://a.example/">here</a><ul><li><span style="font-weight:700">eggs</span></li></ul></li></ul><ol><li>first</li></ol><p>a<br>b</p><script>x</script>');
    d.setData('text/plain', 'not this');
    e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
  });
  await page.click('#doneBtn');
  const FORMATTED = '<ul><li><p>one</p></li><li><p><strong>two</strong> plain</p></li></ul><p><strong>Shop</strong></p><ul><li><p>milk <a href="https://a.example/" target="_blank" rel="noopener noreferrer">here</a></p><ul><li><p><strong>eggs</strong></p></li></ul></li></ul><p>1. first</p><p>a</p><p>b</p>';
  await page.locator('#words .ProseMirror').waitFor({ state: 'detached' });
  const formatted = await page.locator('#words [data-w]').last().innerHTML();
  if (formatted !== FORMATTED) bad(`the formatted words read: ${formatted}`);
  now('a title: written at the top, one line, apart from the vibe\'s line; Enter ends it');
  const vibe = await page.locator('#vibeLine').innerText();
  if (!vibe || await page.locator('#title').isVisible()) bad('a card without a title does not show the vibe\'s line small, and only there');
  await page.locator('#words [data-w]').first().click();   // a picked part is put down by touching the title
  await page.click('#titleIn');
  if (await page.locator('#partDone').isVisible()) bad('a part is still picked while the title is written');
  await page.keyboard.type('the kettle ');
  await page.evaluate(() => document.getElementById('titleIn').setRangeText('水\n壺', 11, 11, 'end'));
  await page.locator('#titleIn').dispatchEvent('input');
  await page.keyboard.press('Enter');
  await page.locator('#settleBtn').waitFor();
  if (await page.inputValue('#titleIn') !== 'the kettle 水 壺') bad(`the title reads: ${await page.inputValue('#titleIn')}`);
  now('save, back to reading');
  await page.click('#settleBtn');
  await page.locator('#editBtn').waitFor();
  await reading('saved');
  if (await page.locator('#title').innerText() !== 'the kettle 水 壺' || await page.locator('#titleIn').isVisible()) bad('the title does not show for reading');
  if (await page.locator('#vibeLine').innerText() !== vibe) bad('the title changed the vibe\'s line');
  await page.click('#card [data-tab=earlier]');
  const row = page.locator('#list li', { hasText: WORDS + ' again' });
  await row.waitFor();
  if (await row.locator('.first').innerText() !== 'the kettle 水 壺') bad(`earlier leads with: ${await row.locator('.first').innerText()}`);
  await page.click('#findBtn');
  await page.fill('#find', '水 壺');
  await page.locator('#list .first mark', { hasText: '壺' }).waitFor();
  await page.fill('#find', '');
  now('take the title away: the first line leads again');
  await row.locator('button').first().click();
  await page.click('#editBtn');
  await page.fill('#titleIn', '');
  await page.click('#doneBtn');
  await page.click('#settleBtn');
  await page.locator('#editBtn').waitFor();
  if (await page.locator('#title').isVisible()) bad('an empty title still takes its place');
  await page.click('#card [data-tab=earlier]');
  await page.locator('#list .first', { hasText: 'hello from the clip' }).waitFor();
} catch (e) {
  problems.push(`stopped at "${step}": ${e.message}`);
} finally {
  await browser.close();
  server.close();
  server.closeAllConnections();
}
if (problems.length) { console.error('\nthe browser check found:\n' + problems.join('\n')); process.exit(1); }
console.log('browser check passed');
