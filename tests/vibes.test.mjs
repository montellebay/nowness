// The vibes list draws every vibe, so one that cannot be drawn would keep the whole list from opening.
import test from 'node:test';
import assert from 'node:assert/strict';
import { asTemplate, blankVibe, sameVibe, snapshot } from '../js/vibes.js';
import { TEMPLATES, thumb } from '../js/templates.js';

test('every vibe that comes with the app has a small picture', () => {
  for (const t of TEMPLATES) assert.match(thumb(t), /class="thumb/);
});

test('a vibe made without a picture shows its own colours in the list', () => {
  const m = blankVibe();
  assert.ok(thumb(asTemplate(m)).includes(`linear-gradient(${m.colors.top},${m.colors.bottom})`));
});

test('a vibe made with a picture shows the picture in the list', () => {
  const m = blankVibe();
  m.cover = { blob: new Blob(['x']) };
  assert.match(thumb(asTemplate(m)), /url\('blob:/);
});

test('undo steps in the vibe editor are copies that later changes do not reach', () => {
  const m = blankVibe();
  m.cover = { blob: new Blob(['x']), crop: { x: .5, y: .5, z: 1 }, adjust: { light: 0 } };
  const was = snapshot(m);
  assert.ok(sameVibe(m, was));
  assert.equal(was.cover.blob, m.cover.blob);
  m.words.buttons.talk = 'speak'; m.colors.ink = '#000000'; m.cover.crop.z = 2; m.font.size = 1.2;
  assert.ok(!sameVibe(m, was));
  assert.deepEqual([was.words.buttons.talk, was.cover.crop.z, was.font.size], ['talk', 1, 1]);
});

test('a new picture counts as a change', () => {
  const m = blankVibe();
  m.cover = { blob: new Blob(['x']) };
  const was = snapshot(m);
  m.cover.blob = new Blob(['x']);
  assert.ok(!sameVibe(m, was));
});

test('the editor draws a vibe with its own picture addresses', () => {
  const m = blankVibe();
  m.cover = { blob: new Blob(['x']) };
  const worn = asTemplate(m).images.cover;
  assert.equal(asTemplate(m, () => 'blob:editor').images.cover, 'blob:editor');
  assert.notEqual(worn, 'blob:editor');
});

test('the app starts on the colours of the default vibe', async () => {
  const { DEFAULT_VIBE, getTemplate } = await import('../js/templates.js');
  const { readFileSync } = await import('node:fs');
  const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  const { top, bottom } = getTemplate(DEFAULT_VIBE).colors;
  const manifest = JSON.parse(read('manifest.webmanifest')), page = read('index.html');
  assert.equal(manifest.theme_color, top);
  assert.equal(manifest.background_color, bottom);
  assert.ok(page.includes(`<meta name="theme-color" content="${top}">`));
  assert.ok(page.includes(`{ top: '${top}', bottom: '${bottom}', paint: '1' }`));
});
