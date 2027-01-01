// The categories above the chapter list: one line that scrolls sideways on a phone, several lines elsewhere.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, vods } from './app-page.mjs';

const NAMES = ['Politics', 'Debate', 'Call-in', 'Law', 'Gaming', 'History', 'Science', 'Music', 'Travel'];
const PHONES = [[360, 740], [390, 844], [844, 390]];

async function openList(t, [width, height], { names = NAMES, touch = true } = {}) {
  const device = { viewport: { width, height }, ...(touch ? { hasTouch: true, isMobile: true } : {}) };
  const { page } = await openApp(t, '/', { device });
  const chapters = Array.from({ length: 36 }, (_, i) => ({
    ...vods[0].chapters[0], id: i + 1, position: i + 1, startSec: i * 200, topic: `Topic ${i + 1}`, subject: names[i % names.length],
  }));
  await page.route('**/api/vods/yt%3Avideo1', route => route.fulfill({ json: { ...vods[0], chapters, chapterCount: 36 } }));
  await page.goto(new URL('/watch/youtube/video1?t=10', page.url()).href);
  await page.getByRole('button', { name: 'Chapters (36)' }).click();
  await page.locator('.chapter-chips').waitFor();
  await page.evaluate(() => document.fonts.ready);
  // The list slides down first.
  await page.waitForFunction(() => document.querySelector('.lid-list').getAnimations().length === 0);
  return page;
}

const left = page => page.getByRole('button', { name: 'Previous categories' });
const right = page => page.getByRole('button', { name: 'More categories' });
const scrolled = page => page.locator('.chapter-chips').evaluate(el => el.scrollLeft);
/** How many lines the categories take. */
const lines = page => page.locator('.chapter-chips > button').evaluateAll(all => new Set(all.map(el => el.offsetTop)).size);

for (const size of PHONES) {
  test(`on a phone of ${size.join(' by ')} the categories are one line, and an arrow leads to the rest`, async t => {
    const page = await openList(t, size);
    assert.equal(await lines(page), 1);
    await right(page).waitFor();
    assert.equal(await left(page).isVisible(), false);
    for (let i = 0; i < 8 && await right(page).isVisible(); i++) {
      const before = await scrolled(page);
      await right(page).tap();
      await page.waitForFunction(from => document.querySelector('.chapter-chips').scrollLeft > from, before);
      await page.waitForTimeout(500);
    }
    assert.equal(await right(page).isVisible(), false, 'nothing is left on the right');
    await left(page).waitFor();
    const last = await page.getByRole('button', { name: /^Travel/ }).boundingBox();
    assert.ok(last.x + last.width <= size[0]);
  });
}

test('a swipe moves the categories and nothing else, and the chosen one stays in view', async t => {
  const page = await openList(t, [390, 844]);
  const others = () => page.evaluate(() => [document.querySelector('.chapter-rows').scrollTop, window.scrollY, window.scrollX]);
  const before = await others();
  const box = await page.locator('.chapter-chips').boundingBox();
  const session = await page.context().newCDPSession(page);
  const touch = (type, x) => session.send('Input.dispatchTouchEvent', { type, touchPoints: x === null ? [] : [{ x, y: box.y + box.height / 2 }] });
  await touch('touchStart', 300);
  for (let x = 280; x >= 80; x -= 20) await touch('touchMove', x);
  await touch('touchEnd', null);
  await page.waitForFunction(() => document.querySelector('.chapter-chips').scrollLeft > 100);
  await page.waitForTimeout(500);
  assert.deepEqual(await others(), before);

  // Choose one that the edge cuts off.
  const cut = await page.locator('.chapter-chips > button').evaluateAll(all =>
    all.find(el => el.getBoundingClientRect().right > innerWidth - 40).textContent.replace(/\d+$/, '').trim());
  const chip = page.getByRole('button', { name: new RegExp(`^${cut}`) });
  await chip.evaluate(el => el.click());
  await page.waitForTimeout(500);
  const chosen = await chip.boundingBox();
  // The arrow is gone if that was the end.
  const arrow = await right(page).isVisible() ? await right(page).boundingBox() : null;
  assert.ok(chosen.x >= box.x && chosen.x + chosen.width <= (arrow?.x ?? box.x + box.width), JSON.stringify([chosen, arrow]));
  assert.equal(await chip.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.chapter-row').count(), 4);
});

test('with less motion the arrow jumps at once', async t => {
  const page = await openList(t, [390, 844]);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.ok(await right(page).evaluate(el => {
    el.click();
    return document.querySelector('.chapter-chips').scrollLeft;
  }) > 100);
});

test('categories that fit on a phone have no arrow', async t => {
  const page = await openList(t, [390, 844], { names: ['Politics', 'Debate'] });
  assert.equal(await right(page).isVisible(), false);
  assert.equal(await left(page).isVisible(), false);
  assert.equal(await page.locator('[data-more-right]').count(), 0);
});

test('on a wide screen the categories wrap and have no arrow', async t => {
  const page = await openList(t, [1280, 800], { touch: false });
  assert.ok(await lines(page) > 1);
  assert.equal(await right(page).isVisible(), false);
});
