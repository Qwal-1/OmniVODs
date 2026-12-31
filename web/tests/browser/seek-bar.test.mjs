import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, vods } from './app-page.mjs';

// Two hours: an hour, an hour less ten seconds, and a last chapter of ten seconds.
const vod = vods[0];
vod.chapters.push({ ...vod.chapters[0], id: 99, startSec: 7190, topic: 'Goodbye', position: 99 });

async function openPlayer(t, options = {}) {
  const { page } = await openApp(t, '/');
  if (options.reducedMotion) await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(new URL('/watch/youtube/video1?t=600', page.url()).href);
  const track = page.locator('.player-track');
  await track.waitFor({ state: 'attached' });
  await page.locator('.watch-video').hover();
  await page.waitForFunction(() => document.querySelector('.player-knob')?.style.left.startsWith('8.3'));
  const box = await track.boundingBox();
  const at = fraction => page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2);
  const read = () => page.evaluate(async () => {
    await Promise.all(document.getAnimations()
      .filter(a => a.effect.target?.closest('.player-timeline')).map(a => a.finished.catch(() => {})));
    const rect = el => el && (({ x, width, height, y }) => ({ x, width, height, middle: y + height / 2 }))(el.getBoundingClientRect());
    const lit = document.querySelector('.player-chapter');
    return {
      lit: rect(lit),
      played: rect(lit?.firstElementChild),
      line: rect(document.querySelector('.player-line')),
      timeline: rect(document.querySelector('.player-timeline')),
      parts: [...document.querySelector('.player-timeline').children].map(el => el.classList[0]).filter(name => name !== 'seek-preview'),
      controls: rect(document.querySelector('.player-controls')),
    };
  });
  return { page, box, at, read };
}

test('the chapter under the pointer only stands out on the line of the seek bar', async t => {
  const { page, box, at, read } = await openPlayer(t);
  await page.mouse.move(box.x + box.width / 2, box.y - 150);
  const rest = await read();
  assert.equal(rest.lit, null);

  await at(0.25);
  const first = await read();
  assert.deepEqual(first.parts, rest.parts, 'nothing is added beside the line');
  assert.deepEqual([first.timeline, first.controls], [rest.timeline, rest.controls], 'nothing moves');
  assert.deepEqual(first.line, rest.line, 'the rest of the line stays as it is');
  assert.equal(first.lit.height, rest.line.height * 2);
  assert.ok(Math.abs(first.lit.middle - rest.line.middle) < 0.6);
  assert.ok(Math.abs(first.lit.width - box.width / 2) < 3);
  // Ten minutes of the first hour have been played.
  assert.ok(Math.abs(first.played.width / first.lit.width - 1 / 6) < 0.01);

  await at(0.75);
  const second = await read();
  assert.ok(Math.abs(second.lit.x - box.x - box.width / 2) < 3);
  assert.equal(second.played.width, 0);
});

test('a very short chapter is still visible under the pointer', async t => {
  const { at, read, box } = await openPlayer(t);
  await at(0.9996);
  const { lit } = await read();
  assert.ok(box.width * (10 / 7200) < 5, 'the chapter itself would be a dot');
  assert.equal(lit.width, 10);
});

test('the chapter stands out without motion where the viewer wants none', async t => {
  const { page, at } = await openPlayer(t, { reducedMotion: true });
  await at(0.25);
  assert.equal(await page.locator('.player-chapter').evaluate(el => getComputedStyle(el).animationName), 'none');
});

test('the preview stays while the mouse drags away from the seek bar', async t => {
  const { page, box, at } = await openPlayer(t);
  const card = page.locator('.seek-card');
  const middle = box.y + box.height / 2;
  await at(0.25);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y - 200, { steps: 6 });
  await card.getByText('1:30:00').waitFor();
  assert.equal(await page.locator('.player-chapter').count(), 1);
  await page.mouse.up();
  await card.waitFor({ state: 'detached' });

  // Let go on the bar, the pointer is still there. Without a drag, leaving takes the preview away.
  await at(0.25);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, middle, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  assert.equal(await card.count(), 1);
  await page.mouse.move(box.x + box.width / 2, box.y - 200, { steps: 4 });
  await card.waitFor({ state: 'detached' });
});
