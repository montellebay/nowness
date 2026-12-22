// The vibes list draws every vibe, so one that cannot be drawn would keep the whole list from opening.
import test from 'node:test';
import assert from 'node:assert/strict';
import { asTemplate, blankVibe } from '../js/vibes.js';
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
