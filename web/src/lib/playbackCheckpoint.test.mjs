import test from 'node:test';
import assert from 'node:assert/strict';
import { resumePosition, saveCheckpoint } from './playbackCheckpoint.ts';

test('tab checkpoint respects account, VOD, completion and newer server progress', () => {
  let value;
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    setItem: (_, data) => { value = data; }, getItem: () => value,
  } });
  try {
    const vod = { id: 'v', watchedSec: 120, lastWatchedAt: new Date(1000).toISOString() };
    saveCheckpoint('alice', 'v', 75.4, 2000);
    assert.equal(resumePosition('alice', vod), 75);
    assert.equal(resumePosition('bob', vod), 120);
    assert.equal(resumePosition('alice', { ...vod, id: 'other' }), 120);
    assert.equal(resumePosition('alice', { ...vod, completed: true }), 120);
    assert.equal(resumePosition('alice', { ...vod, lastWatchedAt: new Date(3000).toISOString() }), 120);
    value = 'invalid';
    assert.equal(resumePosition('alice', vod), 120);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else delete globalThis.sessionStorage;
  }
});
