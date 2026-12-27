import assert from 'node:assert/strict';
import test from 'node:test';
import { canResumeAt, isVodWatched, progressPercent, runtimeSec } from './libraryProgress.ts';

test('website and TV show progress only on unfinished recordings', () => {
  const vod = { durationSec: 1000, watchedSec: 200 };
  assert.equal(progressPercent(vod), 20);
  assert.equal(progressPercent({ ...vod, completed: true }), 0);
  assert.equal(progressPercent({ ...vod, watchedSec: 970 }), 0);
  assert.equal(progressPercent({ ...vod, watchedSec: 1 }), 2);
  assert.equal(progressPercent({ ...vod, watchedSec: 0 }), 0);
  assert.equal(progressPercent({ ...vod, durationSec: 0 }), 10);
  assert.equal(isVodWatched({ ...vod, isLive: true, watchedSec: 999 }), false);
});

test('live progress is measured against how long the stream has been running', () => {
  const now = 10_000_000;
  // Only 600 seconds of chapters are logged, but the stream has run for 4000.
  const live = { durationSec: 600, watchedSec: 2000, isLive: true, kickStartMs: now - 4_000_000 };
  assert.equal(runtimeSec(live, now), 4000);
  assert.equal(progressPercent(live, now), 50);
  assert.equal(canResumeAt(live, 2000), true);
  assert.equal(canResumeAt({ ...live, isLive: false }, 2000), false);
  assert.equal(canResumeAt({ ...live, isLive: false }, 300), true);
  assert.equal(canResumeAt({ ...live, completed: true }, 300), false);
  assert.equal(runtimeSec({ ...live, isLive: false }, now), 600);
});
