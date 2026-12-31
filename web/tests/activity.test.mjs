import test from 'node:test';
import assert from 'node:assert/strict';
import { BAR_STEP, bars, columns, mapBins, peaks, wave } from '../src/components/player/activity.ts';
const row = (start, messages = 1) => ({
  start,
  messages,
  selected: 0,
  top: [],
  leader: { name: 'A', count: 3 },
});
test('delay, media source and split Kick wall-clock gaps', () => {
  const rows = [row(15000), row(30000), row(45000), row(60000)];
  assert.deepEqual(
    mapBins(rows, 2000, 60, [], [], false).map((b) => b.sec),
    [13, 28, 43, 58]
  );
  assert.deepEqual(
    mapBins(rows, 0, 60, [{ atVideoSec: 30, extraMs: 30000 }], [], false).map((b) => b.sec),
    [15, 30]
  );
  assert.equal(mapBins(rows, 17000, 5, [], [], false)[0].end, 5);
});
test('dense peaks keep timestamps, earliest ties, quiet and missing intervals', () => {
  const rows = Array.from({ length: 120 }, (_, i) =>
    row(i * 15000, i % 10 === 5 || i % 10 === 6 ? 10 : 1)
  );
  const bins = mapBins(rows, 0, 1800, [], [], false);
  assert.equal(columns(bins, 1, 1800)[0].sec, 75);
  assert.equal(peaks(bins, 1100, 1800, 5, 8).length, 12);
  assert.equal(peaks(bins, 390, 1800, 3, 0).length, 3);
  assert.equal(peaks(bins, 390, 1800, 3, 0)[0].bin.sec, 75);
  assert.deepEqual(
    peaks(
      bins.map((b) => ({ ...b, value: 1 })),
      390,
      1800,
      5,
      8
    ),
    []
  );
  assert.deepEqual(peaks([bins[2], bins[5], bins[6]], 390, 1800, 5, 8), []);
  assert.equal(mapBins(rows, 0, 1800, [], [0], true)[0].value, -1);
});

test('top five emotes and eight dots are independent and never duplicate a peak', () => {
  const rows = Array.from({ length: 200 }, (_, i) => row(i * 15000, i % 10 === 5 ? i + 10 : 1));
  const bins = mapBins(rows, 0, 3000, [], [], false);
  const points = peaks(bins, 1600, 3000, 5, 8);
  assert.deepEqual(
    points.filter((p) => !p.dot).map((p) => p.bin.value),
    [165, 175, 185, 195, 205]
  );
  assert.equal(points.filter((p) => p.dot).length, 8);
  assert.equal(new Set(points.map((p) => p.bin.start)).size, 13);
  assert.equal(peaks(bins, 1600, 3000, 0, 6).length, 6);
  assert.equal(peaks(bins, 1600, 3000, 0, 0).length, 0);
});
test('smooth fill stays inside coverage and keeps the busiest timestamp', () => {
  const bins = mapBins([row(0, 1), row(15000, 20), row(45000, 3)], 0, 60, [], [], false);
  const { bars, heights, path } = wave(bins, 120, 60);
  assert.equal(bars[59].sec, 15);
  assert.equal(heights[59] > 0.9, true);
  assert.ok(heights.slice(60, 90).every((h) => h === 0));
  assert.equal(path.split('M').length, 3);
  assert.equal(wave([], 50, 60).path, '');
});

test('phone widths respect marker limits above three when space permits', () => {
  const bins = mapBins(Array.from({length: 100}, (_, i) => row(i*15000, i%10===5 ? 10 : 1)),0,1500,[],[],false);
  const points = peaks(bins,390,1500,4,6);
  assert.equal(points.filter(p=>p.dot).length,6);
  assert.equal(points.filter(p=>!p.dot).length,4);
});

test('bars leave missing chat empty and keep a short burst visible', () => {
  const bins = mapBins([row(0, 1), row(15000, 20), row(45000, 3)], 0, 60, [], [], false);
  const { filled, heights, path } = bars(bins, 120, 60);
  assert.equal(filled[59].sec, 15);
  assert.equal(heights.length, 120 / BAR_STEP);
  assert.equal(heights[45 / BAR_STEP], 1);
  assert.ok(heights.slice(60 / BAR_STEP, 90 / BAR_STEP).every((h) => h === 0));
  assert.equal(path.split('M').length - 1, 90 / BAR_STEP);
  assert.equal(bars([], 50, 60).path, '');

  // One loud interval among many quiet ones must still stand out when they share a bar.
  const day = mapBins(Array.from({ length: 1000 }, (_, i) => row(i * 15000, i === 500 ? 100 : 5)), 0, 15000, [], [], false);
  const long = bars(day, 300, 15000).heights;
  assert.equal(long.filter((h) => h > 0.5).length, 1);
});
