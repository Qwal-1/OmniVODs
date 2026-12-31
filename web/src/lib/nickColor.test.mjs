import assert from 'node:assert/strict';
import test from 'node:test';
import { nickColorOnLight } from './nickColor.ts';

const channels = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255);
function luminance(hex) {
  const [r, g, b] = channels(hex).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('light name colours get dark enough for a light chat and keep their strongest channel', () => {
  for (const color of ['#2ADDC8', '#4DB524', '#FCE205', '#ffd88c', '#f082bb', '#59AEEA', '#fff']) {
    const dark = nickColorOnLight(color);
    assert.ok(luminance(dark) <= 0.0701 && luminance(dark) > 0.055, `${color} became ${dark}`);
    if (color.length < 7) continue;
    const [before, after] = [channels(color), channels(dark)];
    assert.equal(after.indexOf(Math.max(...after)), before.indexOf(Math.max(...before)), color);
  }
});

test('dark name colours and unknown formats stay as they are', () => {
  for (const color of ['#123456', '#800000', 'rebeccapurple']) assert.equal(nickColorOnLight(color), color);
});
