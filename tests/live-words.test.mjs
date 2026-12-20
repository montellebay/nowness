// Live words kept across phrases, however the phone's recognizer reports them. Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';

class FakeSR { start() { FakeSR.last = this; } stop() { this.onend?.(); } }
globalThis.window = { SpeechRecognition: FakeSR };
const { Listening } = await import('../js/session.js');

const said = (...phrases) => ({ results: Object.assign(phrases.map(([text, final]) => Object.assign([{ transcript: text }], { isFinal: final }))), resultIndex: 0 });
function talk() {
  const l = new Listening({ lang: 'en-US' });
  l.state = 'on'; l.runStart = 0; l.stream = { getAudioTracks: () => [] };
  l.listen();
  return { l, send: (e, from = 0) => FakeSR.last.onresult({ ...e, resultIndex: from }) };
}
const text = l => l.words.map(w => w.text).join(' ');

test('one growing list (desktop Chrome)', () => {
  const { l, send } = talk();
  send(said(['hello', false]));
  send(said(['hello there', true]));
  send(said(['hello there', true], ['how are', false]), 1);
  send(said(['hello there', true], ['how are you', true]), 1);
  assert.equal(text(l), 'hello there how are you');
});

test('a fresh list for each phrase keeps the earlier phrases', () => {
  const { l, send } = talk();
  send(said(['first thought', false]));
  send(said(['first thought here', true]));
  send(said(['second', false]));
  send(said(['second thought', true]));
  send(said(['and a third', true]));
  assert.equal(text(l), 'first thought here second thought and a third');
});

test('a fresh list that repeats the phrase before it is not doubled', () => {
  const { l, send } = talk();
  send(said(['one two', true]));
  send(said(['one two three four', true]));
  assert.equal(text(l), 'one two three four');
});
