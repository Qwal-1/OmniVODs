import assert from 'node:assert/strict';
import test from 'node:test';
import { clipPath, defaultClipRange, moveClip, moveClipEdge, parseClip, setClipEdge, trimView } from './clip.ts';
import { parseHMS } from './format.ts';

function reopen(path) {
  const url = new URL(path, 'https://example.test');
  const [, , source, id] = url.pathname.split('/');
  return parseClip(source, decodeURIComponent(id), url.searchParams);
}

test('a clip survives the trip through its link', () => {
  const clip = {
    vodId: 'yt:a-B_1', start: 5025, end: 5070, preferKick: true, title: 'Wait, 50% & more?', chatStartMs: 1715364000000,
  };
  assert.deepEqual(reopen(clipPath(clip)), clip);
  // The link says which player it opens in, but keeps the id that outlives the Kick recording.
  assert.match(clipPath(clip), /^\/clip\/kick\/a-B_1\?t=5025-5070&/);
  const uuid = '0b8f3c1e-1234-4abc-9def-0123456789ab';
  const kickOnly = { vodId: `kick:${uuid}`, start: 0, end: 30, preferKick: true, title: '', chatStartMs: undefined };
  assert.equal(clipPath(kickOnly), `/clip/kick/${uuid}?t=0-30`);
  assert.deepEqual(reopen(clipPath(kickOnly)), kickOnly);
});

test('damaged links are refused and long ones are cut', () => {
  const parse = (query, source = 'youtube') => parseClip(source, 'abc', new URLSearchParams(query));
  for (const query of ['', 't=50', 't=50-40', 't=50-51', 't=a-b', 't=-5-40']) assert.equal(parse(query), null, query);
  assert.equal(parse('t=0-30', 'twitch'), null);
  assert.equal(parse('t=100-99999').end, 700);
  assert.equal(parse('t=0-30&chat=nonsense').chatStartMs, undefined);
  assert.equal(parse(`t=0-30&title=${'x'.repeat(500)}`).title.length, 100);
});

test('a new clip covers the last 30 seconds', () => {
  assert.deepEqual(defaultClipRange(600.4, 7200), { start: 570, end: 600 });
  assert.deepEqual(defaultClipRange(10, 7200), { start: 0, end: 10 });
  assert.deepEqual(defaultClipRange(0, 7200), { start: 0, end: 3 });
  assert.deepEqual(defaultClipRange(7200.9, 7200.5), { start: 7170, end: 7200 });
});

test('an edge stops at the other edge, the longest clip and the ends of the VOD', () => {
  const range = { start: 1000, end: 1030 };
  assert.deepEqual(moveClipEdge(range, 'start', 1029, 7200), { start: 1027, end: 1030 });
  assert.deepEqual(moveClipEdge(range, 'start', 0, 7200), { start: 430, end: 1030 });
  assert.deepEqual(moveClipEdge(range, 'end', 5000, 7200), { start: 1000, end: 1600 });
  assert.deepEqual(moveClipEdge(range, 'end', 1100, 1050), { start: 1000, end: 1050 });
});

test('the whole clip moves without changing its length', () => {
  const range = { start: 1000, end: 1030 };
  assert.deepEqual(moveClip(range, 1200.4, 7200), { start: 1200, end: 1230 });
  assert.deepEqual(moveClip(range, -50, 7200), { start: 0, end: 30 });
  assert.deepEqual(moveClip(range, 7190, 7200), { start: 7170, end: 7200 });
});

test('typed times are read, and anything else is refused', () => {
  assert.deepEqual(['1:02:03', '2:03', ' 45 ', '90'].map(parseHMS), [3723, 123, 45, 90]);
  assert.deepEqual(['', 'abc', '1:2:3:4', '-5', '1:'].map(parseHMS), [null, null, null, null, null]);
});

test('"Set here" outside the clip moves the whole clip', () => {
  const range = { start: 1000, end: 1030 };
  assert.deepEqual(setClipEdge(range, 'start', 1010, 7200), { start: 1010, end: 1030 });
  assert.deepEqual(setClipEdge(range, 'start', 3000, 7200), { start: 3000, end: 3030 });
  assert.deepEqual(setClipEdge(range, 'end', 500, 7200), { start: 470, end: 500 });
});

test('the trim bar centers the clip and stays inside the VOD', () => {
  assert.deepEqual(trimView({ start: 1000, end: 1030 }, 180, 7200), { start: 925, end: 1105 });
  assert.deepEqual(trimView({ start: 0, end: 30 }, 180, 7200), { start: 0, end: 180 });
  assert.deepEqual(trimView({ start: 7170, end: 7200 }, 180, 7200), { start: 7020, end: 7200 });
  assert.deepEqual(trimView({ start: 0, end: 30 }, 180, 60), { start: 0, end: 60 });
});
