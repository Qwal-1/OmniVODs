import assert from 'node:assert/strict';
import test from 'node:test';
import { buildEffectiveQuery, extractHighlightTerms, getHighlightRegex } from './librarySearch.ts';

test('the search box and filters combine into one query', () => {
  assert.equal(buildEffectiveQuery('', '', '', 'all'), '');
  assert.equal(buildEffectiveQuery('  budget  ', '', '', 'all'), 'budget');
  assert.equal(buildEffectiveQuery('budget', '', '', 'title'), 'in:title budget');
  assert.equal(buildEffectiveQuery('budget', '', '', 'chapters'), 'in:chapters budget');
  assert.equal(buildEffectiveQuery('', 'hasan', '', 'all'), 'hasan');
  assert.equal(
    buildEffectiveQuery('budget', 'hasan, ben shapiro, ', 'gaming, "dark souls"', 'title'),
    'in:title budget (hasan OR "ben shapiro") -gaming -"dark souls"'
  );
});

test('only words the search looks for are highlighted, longest first', () => {
  assert.deepEqual(extractHighlightTerms('', ''), []);
  assert.deepEqual(extractHighlightTerms('chess "budget debate" -poker', ''), ['budget debate', 'chess']);
  assert.deepEqual(extractHighlightTerms('(chess OR poker) AND NOT gaming in:title a', ''), ['chess', 'poker']);
  assert.deepEqual(extractHighlightTerms('Chess', 'chess, ben shapiro'), ['ben shapiro', 'chess']);
  assert.equal(extractHighlightTerms('aa bb cc dd ee ff gg hh ii jj kk ll mm nn', '').length, 12);
});

test('highlighting ignores case and treats symbols as plain text', () => {
  assert.equal(getHighlightRegex([]), null);
  assert.deepEqual('Learn C++ and c++'.split(getHighlightRegex(['c++'])), ['Learn ', 'C++', ' and ', 'c++', '']);
});
