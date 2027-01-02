import assert from 'node:assert/strict';
import test from 'node:test';
import { parseChatHighlights } from './chatHighlights.ts';

const found = (input, text) => parseChatHighlights(input).find(text).map(([start, end]) => text.slice(start, end));

test('an entry is a username and a word, in any case', () => {
  const highlights = parseChatHighlights(' Anna, ,@Bert ,anna');
  assert.ok(highlights.hasUser('ANNA') && highlights.hasUser('bert'));
  assert.ok(!highlights.hasUser('Anna2'));
  assert.deepEqual(found('anna', 'hey @Anna, ANNA!'), ['Anna', 'ANNA']);
});

test('only whole words are found, also with letters outside ASCII', () => {
  assert.deepEqual(found('art, über', 'start art_ artist Art. überall Über'), ['Art', 'Über']);
});

test('phrases and special characters are found as typed', () => {
  assert.deepEqual(found('world, world war, c++, :), a.b', 'World  War world c++ hi:) axb a.b'), ['World  War', 'world', 'c++', ':)', 'a.b']);
});

test('an empty list finds nothing', () => {
  for (const input of ['', ' , ', '@']) {
    assert.ok(!parseChatHighlights(input).hasUser(''));
    assert.ok(!parseChatHighlights(input).hasText('anything @ all'));
  }
});
