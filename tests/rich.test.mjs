// Tests for bold, bullets and links in written sections (js/rich.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromMarkdown, toMarkdown, plainWords, printWords, toHTML, blocksOf, fromPastedText } from '../js/rich.js';
import { printOf, wordsOf } from '../js/drive/print.js';

const md = text => ({ format: 'md', text });
const T = 'For **Sunday**, before the rain:\n- **rice** and 醬油\n  - the dark one\n- see [the shop](https://a.example/x_%281%29)\n\nthen home';

test('what is kept reads back the same', () => {
  assert.equal(toMarkdown(fromMarkdown(T)), T);
  // Words that only look like formatting come back exactly as typed.
  for (const line of ['2 * 3 ** 4', '**not bold**', '- not a bullet', '  - nor this', '\\', 'a\\*b', '[x](https://a.example)', '[[x]](y) [', '*', '****', '- ', ' lead', 'trail ', '-5', '#tag', '「好」**']) {
    const kept = toMarkdown([{ li: null, runs: [{ t: line }] }]);
    assert.deepEqual(fromMarkdown(kept), [{ li: null, runs: [{ t: line }] }], `${line} was kept as ${kept}`);
    const item = [{ li: 1, runs: [{ t: line, b: true }] }];
    assert.equal(plainWords(md(toMarkdown(item))), line.trim() ? line : '');
  }
  const link = [{ li: null, runs: [{ t: '[' }, { t: 'a [b] *c*', href: 'https://a.example/' }, { t: ' and ' }, { t: 'd', b: true, href: 'https://a.example/' }] }];
  assert.deepEqual(fromMarkdown(toMarkdown(link)), link);
});

test('spaces at the edge of bold words stay outside the marks', () => {
  assert.equal(toMarkdown([{ li: null, runs: [{ t: 'a' }, { t: ' b ', b: true }, { t: 'c' }] }]), 'a **b** c');
});

test('bullets without words are nothing', () => assert.equal(toMarkdown([{ li: 0, runs: [] }, { li: 0, runs: [{ t: ' ' }] }]), ''));

test('a section without a format is shown and searched exactly as typed', () => {
  const w = { text: '- milk\n**x** <b>&' };
  assert.equal(plainWords(w), w.text);
  assert.equal(printWords(w), w.text);
  assert.equal(toHTML(w), '<p>- milk</p><p>**x** &lt;b&gt;&amp;</p>');
  assert.equal(plainWords(md(toMarkdown(blocksOf(w)))), w.text);   // and stays so once it is edited
});

test('shown: nested bullets, bold, safe links only', () => {
  assert.equal(toHTML(md('- a\n  - **b**\n- c\nd')), '<ul><li><p>a</p><ul><li><p><strong>b</strong></p></li></ul></li><li><p>c</p></li></ul><p>d</p>');
  assert.equal(toHTML(md('      - deep')), '<ul><li><p>deep</p></li></ul>');
  assert.match(toHTML(md('[a](https://x.example/"onclick=1)')), /href="https:\/\/x\.example\/&quot;onclick=1"/);
  assert.ok(!toHTML(md('[a](javascript:1)')).includes('<a'));
});

test('search, names and card files', () => {
  const card = { id: 'c', createdAt: 5, recordings: [], photos: [], writings: [{ id: 'w', seq: 1, ...md(T) }] };
  assert.match(wordsOf(card), /^For Sunday, before the rain:\nrice and 醬油/);
  assert.ok(printOf(card, () => null).includes('before the rain:\n\n- **rice** and 醬油\n  - the dark one\n- see [the shop](https://a.example/x_%281%29)\n\nthen home\n'));
});

test('pasted plain text: bullet signs and **bold** are read', () => {
  assert.deepEqual(fromPastedText('list\r\n• one\r\n  * **two**\n-5 degrees\n2 ** 3 ** 4\n'), [
    { li: null, runs: [{ t: 'list' }] }, { li: 0, runs: [{ t: 'one' }] }, { li: 1, runs: [{ t: 'two', b: true }] },
    { li: null, runs: [{ t: '-5 degrees' }] }, { li: null, runs: [{ t: '2 ** 3 ** 4' }] }]);
});
