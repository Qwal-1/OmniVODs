import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, activeCue } from './transcript.ts';

test('YouTube segments form ordered, timestamped lines without control events', () => {
  const cues = parseTranscript({ events: [
    { tStartMs: 5200, dDurationMs: 600, segs: [{ utf8: ' Second ' }] },
    { tStartMs: 2000, segs: [{ utf8: '\n' }] },
    { tStartMs: 4000 },
    { tStartMs: 123, dDurationMs: 1000, segs: [{ utf8: 'First' }, { utf8: '  line' }] },
  ] });
  assert.deepEqual(cues.map(c => [c.start, c.text]), [[0.123, 'First line'], [5.2, 'Second']]);
  assert.equal(activeCue(cues, 0), -1);
  assert.equal(activeCue(cues, 0.123), 0);
  assert.equal(activeCue(cues, 1.123), -1);
  assert.equal(activeCue(cues, 5.2), 1);
  assert.equal(activeCue(cues, 6), -1);
});

test('empty tracks and overlapping rolling captions', () => {
  assert.equal(activeCue(parseTranscript({}), 1), -1);
  const cues = parseTranscript({ events: [0, 1000].map(tStartMs => ({
    tStartMs, dDurationMs: 3000, segs: [{ utf8: 'caption' }],
  })) });
  assert.equal(activeCue(cues, 1), 1);
});
