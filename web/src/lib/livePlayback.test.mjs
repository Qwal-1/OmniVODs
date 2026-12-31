import assert from 'node:assert/strict';
import test from 'node:test';
import { LiveEdgeTracker, nextCatchUpRate, timelinePosition, YouTubeLiveEnd } from './livePlayback.ts';

test('the live point moves smoothly while the playlist grows in steps', () => {
  const t = new LiveEdgeTracker(22);
  assert.equal(t.position(0), null);
  t.observe(1000, 100);
  assert.equal(t.position(100), 978);
  assert.equal(t.position(110), 988);
  t.observe(1000, 110);
  assert.equal(t.position(110), 988);
  t.observe(1012.5, 114);
  assert.equal(t.position(114), 992);
  // The stream ended: the live point settles on the last frame.
  assert.equal(t.position(500), 1012.5);
});

test('a pause in the broadcast does not leave the live point too far ahead', () => {
  const t = new LiveEdgeTracker(22);
  t.observe(1000, 0);
  for (let i = 1; i <= 6; i++) t.observe(1000 + i * 12.5, 60 + i * 12.5);
  assert.equal(t.position(135), 1053);
});

test('catch-up cycles through its speeds', () => {
  assert.deepEqual([1, 1.5, 2, 1.25].map(nextCatchUpRate), [1.5, 2, 1, 1.5]);
});

test('opening just before a playlist refresh still counts as live', () => {
  const t = new LiveEdgeTracker(45);
  t.observe(1000, 0);
  assert.equal(t.position(0), 955);
  // The playlist grows by 37.5s two seconds later. The viewer is at 957.
  t.observe(1037.5, 2, 957);
  assert.equal(t.position(2), 957);
  assert.equal(t.position(30), 985);
  // Asking for live moves to the closest safe point.
  t.clearSlack();
  assert.equal(t.position(30), 1020.5);
});

test('the YouTube live end ignores a duration that is an hour too high', () => {
  const end = new YouTubeLiveEnd();
  assert.equal(end.read(undefined, 8600, 0), 8600);
  assert.equal(end.known, false);
  assert.equal(end.read(5000, 8600, 1000), 5000);
  // Nothing new is reported while paused, but the stream keeps going.
  assert.equal(end.read(5000, 8600, 31_000), 5030);
  assert.equal(end.read(undefined, 8600, 41_000), 5040);
  assert.equal(end.read(5041, 8600, 42_000), 5041);
});

test('the timeline position covers recordings and live streams', () => {
  assert.deepEqual(timelinePosition(false, 1800, 7200), { behindLiveSec: 0, isAtLive: false, playedPct: 25 });
  assert.deepEqual(timelinePosition(false, 0, 0), { behindLiveSec: 0, isAtLive: false, playedPct: 0 });
  assert.deepEqual(timelinePosition(true, 1800, 7200), { behindLiveSec: 5400, isAtLive: false, playedPct: 25 });
  assert.deepEqual(timelinePosition(true, 7190, 7200), { behindLiveSec: 10, isAtLive: true, playedPct: 100 });
});
