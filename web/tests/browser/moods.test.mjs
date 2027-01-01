// A new look spreads from its button, the big eyes react, and the chat spikes rise.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from './app-page.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const openMenu = page => page.getByRole('button', { name: 'Theme and colours' }).click();
const doing = (page, what) => page.locator(`.mood-eye[data-doing="${what}"]`).waitFor({ state: 'attached' });
/** The animations of the spreading look, with where they start. */
const spreading = page => page.evaluate(() => document.getAnimations()
  .filter(item => item.effect.pseudoElement?.startsWith('::view-transition') && item.playState === 'running' && !item.animationName)
  .map(item => [item.effect.pseudoElement, item.effect.getKeyframes()[0].clipPath ?? item.effect.getKeyframes()[0].width]));
/** Waits until a new look is spreading, or no longer is. */
const spreads = (page, expected = true) => page.waitForFunction(wanted => wanted === document.getAnimations()
  .some(item => item.effect.pseudoElement === '::view-transition-new(root)' && item.playState === 'running' && !item.animationName), expected);
const slowly = page => page.evaluate(() => {
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (frames, options) { return animate.call(this, frames, { ...options, duration: options.duration * 8 }); };
});

test('a new palette spreads from its button, and the next click does not wait for it', async t => {
  const { page } = await openApp(t, '/');
  await openMenu(page);
  await page.waitForFunction(() => document.querySelector('.theme-menu').getAnimations().length === 0);
  await slowly(page);
  const peach = button(page, 'Peach');
  const middle = await peach.evaluate(el => { const b = el.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; });
  await peach.click();
  await page.waitForFunction(() => document.documentElement.dataset.palette === 'peach');
  await spreads(page);
  const [[, from]] = (await spreading(page)).filter(([name]) => name === '::view-transition-new(root)');
  const numbers = from.match(/[\d.]+/g).map(Number);
  assert.ok(numbers[0] === 0 && Math.abs(numbers[1] - middle[0]) < 1 && Math.abs(numbers[2] - middle[1]) < 1, `${from} and ${middle}`);
  // A click on the way goes to the button under it.
  const clickOn = async name => {
    const box = await button(page, name).boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };
  for (const name of ['Mint', 'Rose', 'Sky']) {
    await clickOn(name);
    await page.waitForFunction(id => document.documentElement.dataset.palette === id, name.toLowerCase(), { timeout: 1000 });
    await spreads(page);
  }
  await clickOn('Light');
  await page.waitForFunction(() => !document.documentElement.classList.contains('dark'), undefined, { timeout: 1000 });
  await spreads(page, false);
});

test('the video stays out of the spreading look, and nothing of it is left behind', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1');
  await page.waitForFunction(() => window.fakePlayer);
  await openMenu(page);
  await slowly(page);
  await button(page, 'Rose').click();
  await page.waitForFunction(() => document.getAnimations().some(item => item.effect.pseudoElement === '::view-transition-new(look-menu)'));
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement, '::view-transition-old(look-video)').display), 'none');
  await page.waitForFunction(() => [...document.querySelectorAll('.watch-video, .watch-menu')].map(el => getComputedStyle(el).viewTransitionName).join() === 'none,none');
});

test('with reduced motion the look changes at once and the eyes keep still', async t => {
  const { page } = await openApp(t, '/', { listed: [] });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await doing(page, 'sleepy');
  await openMenu(page);
  await button(page, 'Peach').click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.palette), 'peach');
  await spreads(page, false);
});

test('the eye looks for what was not found, and then gets sleepy', async t => {
  const { page } = await openApp(t, '/', { listed: [] });
  await doing(page, 'searching');
  await page.locator('.library-empty p').waitFor();
  await doing(page, 'sleepy');
  assert.equal(await page.locator('.mood-eye .sleepy-lid').evaluate(el => getComputedStyle(el).animationName), 'eye-doze');
  assert.equal(await page.locator('.mood-spiral').evaluate(el => getComputedStyle(el).opacity), '0');
});

test('an error makes the eye dizzy until it has shaken it off', async t => {
  const { page } = await openApp(t, '/');
  await page.route('**/api/vods?*', route => route.fulfill({ status: 500, json: {} }));
  await page.reload();
  await doing(page, 'dizzy');
  assert.equal(await page.locator('.mood-spiral').evaluate(el => getComputedStyle(el).opacity), '1');
  await button(page, 'Try again').waitFor();
  await doing(page, 'sleepy');
  assert.equal(await page.locator('.mood-spiral').evaluate(el => getComputedStyle(el).opacity), '0');
});

test('the loading eye only loses its patience with a slow video', async t => {
  const { page } = await openApp(t, '/');
  await page.addInitScript(() => {
    // The player never gets ready.
    window.YT.Player = class {
      getPlayerState() { return 3; }
      getCurrentTime() { return 0; }
      getDuration() { return 0; }
      destroy() {}
    };
  });
  await page.goto(new URL('/watch/youtube/video1', page.url()).href, { waitUntil: 'commit' });
  const began = Date.now();
  await doing(page, 'waiting');
  await doing(page, 'impatient');
  assert.ok(Date.now() - began > 2000, `${Date.now() - began} ms`);
  await doing(page, 'fed-up');
});

/** Opens a VOD whose video never starts by itself. */
async function openWithSpikes(t) {
  const { page } = await openApp(t, '/');
  const start = Date.UTC(2024, 4, 10, 18);
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: null, providers: [], defaults: { chatActivity: true } } }));
  await page.route('**/chat-activity?*', route => route.fulfill({ json: {
    intervals: Array.from({ length: 480 }, (_, i) => ({ start: start + i * 15_000, messages: 5 + i % 40, selected: 0, top: [] })),
    available: [], reactionsPending: [], pending: false, generate: false, automatic: false, covered: [start],
  } }));
  await page.addInitScript(() => {
    window.tops = [];
    const note = () => {
      const d = document.querySelector('.activity-plot svg path')?.getAttribute('d');
      if (d) window.tops.push(Math.min(...[...d.matchAll(/L\d+ ([\d.]+)/g)].map(m => Number(m[1]))));
      requestAnimationFrame(note);
    };
    note();
  });
  // The fake player says that it plays from the start.
  await page.addInitScript(() => {
    const { Player } = window.YT;
    window.YT.Player = class extends Player { constructor(...args) { super(...args); this.state = 5; } };
  });
  await page.goto(new URL('/watch/youtube/video1', page.url()).href);
  return page;
}

test('the spikes rise once, when the video plays', async t => {
  const page = await openWithSpikes(t);
  // Flat until the video plays.
  await page.locator('.activity-plot[data-rising]').waitFor({ state: 'attached', timeout: 8000 });
  await page.waitForTimeout(1000);
  const before = await page.evaluate(() => window.tops);
  assert.ok(Math.min(...before) > 95, `${before.map(Math.round)}`);
  await page.evaluate(() => { window.tops = []; window.fakePlayer.setState(1); });
  await page.locator('.activity-plot:not([data-rising])').waitFor({ state: 'attached' });
  const tops = await page.evaluate(() => window.tops);
  assert.ok(tops.some(top => top > 60) && tops.at(-1) < 10, `${tops.map(Math.round)}`);
  // Hidden and shown again, it is just there.
  await page.evaluate(() => { window.tops = []; });
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.waitForTimeout(500);
  assert.ok(Math.max(...await page.evaluate(() => window.tops)) < 10);
});

test('pointing at the spikes before the video plays shows them', async t => {
  const page = await openWithSpikes(t);
  await page.locator('.activity-plot[data-rising]').waitFor({ state: 'attached', timeout: 8000 });
  await page.locator('.activity-surface').hover();
  await page.locator('.activity-plot:not([data-rising])').waitFor({ state: 'attached' });
});
