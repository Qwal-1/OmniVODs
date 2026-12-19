import assert from 'node:assert/strict';
import test from 'node:test';
import { isVodWatched, progressPercent } from './libraryProgress.ts';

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
