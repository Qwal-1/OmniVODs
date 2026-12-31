import assert from 'node:assert/strict';
import test from 'node:test';
import { formatDay, formatDuration } from './format.ts';

test('dates show the weekday and never shift with the time zone', () => {
  assert.equal(formatDay('2026-12-31'), 'Thu 31 Dec 2026');
  assert.equal(formatDay('2024-03-01'), 'Fri 1 Mar 2024');
});

test('a date that cannot be read is shown as it is', () => {
  assert.equal(formatDay('December 2020'), 'December 2020');
  assert.equal(formatDay('2024-13-45'), '2024-13-45');
});

test('durations round to minutes', () => {
  assert.equal(formatDuration(8880), '2 h 28 min');
  assert.equal(formatDuration(7200), '2 h');
  assert.equal(formatDuration(2700), '45 min');
  assert.equal(formatDuration(10), '1 min');
});
