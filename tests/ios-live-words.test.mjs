// Live words on iPhone only from iOS 27.3.1 (Apple's once-per-opening bug before it). Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = {};
const { isIOS, iosLiveWordsOk } = await import('../js/session.js');
const ua = v => `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${v} Mobile/15E148 Safari/604.1`;

test('iPhone, iPad and touch Macs count as iOS', () => {
  assert.equal(isIOS(ua('Version/27.3.1')), true);
  assert.equal(isIOS('Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X)'), true);
  assert.equal(isIOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', true), true);
  assert.equal(isIOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', false), false);
  assert.equal(isIOS('Mozilla/5.0 (Linux; Android 15; Pixel 9)'), false);
});

test('27.3.1 and later keep live words; older or unknown do not', () => {
  for (const v of ['Version/27.3.1', 'Version/27.3.2', 'Version/27.4', 'Version/28.0', 'Version/28']) assert.equal(iosLiveWordsOk(ua(v)), true, v);
  for (const v of ['Version/27.3', 'Version/27.2.9', 'Version/27.0', 'Version/26.5', '']) assert.equal(iosLiveWordsOk(ua(v)), false, v || 'no version');
});
