import assert from 'node:assert/strict';
import test from 'node:test';
import { getPaginationPages } from './pagination.ts';

test('long page lists keep the ends and the pages around the current one', () => {
  assert.deepEqual(getPaginationPages(1, 1), [1]);
  assert.deepEqual(getPaginationPages(4, 7), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(getPaginationPages(1, 20), [1, 2, 'ellipsis', 20]);
  assert.deepEqual(getPaginationPages(10, 20), [1, 'ellipsis', 9, 10, 11, 'ellipsis', 20]);
  assert.deepEqual(getPaginationPages(20, 20), [1, 'ellipsis', 19, 20]);
});
