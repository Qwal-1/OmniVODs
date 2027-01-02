// The search field of the chapter list: an icon before the categories on an upright phone, a whole field elsewhere.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, vods } from './app-page.mjs';

async function openList(t, [width, height], { names = ['Politics', 'Debate', 'Gaming', 'History', 'Science', 'Music'], touch = true } = {}) {
  const device = { viewport: { width, height }, ...(touch ? { hasTouch: true, isMobile: true } : {}) };
  const { page } = await openApp(t, '/', { device });
  const chapters = Array.from({ length: 36 }, (_, i) => ({
    ...vods[0].chapters[0], id: i + 1, position: i + 1, startSec: i * 200, topic: `Topic ${i + 1}`, subject: names[i % names.length],
  }));
  await page.route('**/api/vods/yt%3Avideo1', route => route.fulfill({ json: { ...vods[0], chapters, chapterCount: 36 } }));
  await page.goto(new URL('/watch/youtube/video1?t=10', page.url()).href);
  await page.getByRole('button', { name: 'Chapters (36)' }).click();
  await page.locator('.chapter-find').waitFor();
  await page.evaluate(() => document.fonts.ready);
  await settled(page);
  return page;
}

const settled = page => page.waitForFunction(() =>
  document.querySelector('.lid-list').getAnimations({ subtree: true }).every(a => a.playState !== 'running'));
const box = (page, selector) => page.locator(selector).boundingBox();
const field = page => page.getByPlaceholder('Find a chapter');
const close = page => page.getByRole('button', { name: 'Close search' });
const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });

test('on an upright phone the search is an icon that opens over the categories', async t => {
  const page = await openList(t, [390, 844]);
  await shot(page, 'closed');
  const icon = await box(page, '.chapter-find');
  const chips = await box(page, '.chapter-categories');
  const chip = await box(page, '.chapter-chips > button:first-child');
  const rows = await box(page, '.chapter-rows');
  assert.ok(icon.width < 40 && icon.x + icon.width <= chips.x, JSON.stringify([icon, chips]));
  assert.ok(Math.abs(icon.y + icon.height / 2 - (chip.y + chip.height / 2)) <= 1, 'on one line with the categories');
  assert.ok(chip.y >= chips.y && chip.y + chip.height <= chips.y + chips.height, 'the categories are not cut off');
  assert.ok(rows.y >= icon.y + icon.height, 'the chapters start below');

  const colour = selector => page.locator(selector).evaluate(el => getComputedStyle(el).backgroundColor);
  assert.equal(await colour('.chapter-find'), await colour('.chips-right svg'), 'it looks like the arrow, not like a category');

  await page.locator('.chapter-find').tap();
  await settled(page);
  await shot(page, 'open');
  assert.equal(await colour('.chapter-find'), await colour('.chapter-chips > button:last-child'));
  assert.equal(await field(page).evaluate(el => el === document.activeElement), true);
  assert.ok((await box(page, '.chapter-find')).width > 350);
  assert.equal(await page.locator('.chapter-categories').isVisible(), false);
  assert.deepEqual(await box(page, '.chapter-rows'), rows, 'the chapters stay where they are');

  // The X closes an empty field.
  await close(page).tap();
  await settled(page);
  assert.deepEqual(await box(page, '.chapter-find'), icon);
  assert.equal(await field(page).evaluate(el => el === document.activeElement), false);
  assert.equal(await page.locator('.chapter-categories').isVisible(), true);
});

test('the field stays open while it has text, and closes without', async t => {
  const page = await openList(t, [390, 844]);
  await page.locator('.chapter-find').tap();
  await page.keyboard.type('topic 36');
  assert.equal(await page.locator('.chapter-row').count(), 1);
  await field(page).blur();
  await settled(page);
  await shot(page, 'text');
  assert.ok((await box(page, '.chapter-find')).width > 350);
  await close(page).tap();
  await settled(page);
  assert.ok((await box(page, '.chapter-find')).width < 40);
  assert.equal(await page.locator('.chapter-row').count(), 36);

  // A tap beside an empty field closes it too.
  await page.locator('.chapter-find').tap();
  await field(page).blur();
  await settled(page);
  assert.ok((await box(page, '.chapter-find')).width < 40);
});

test('a search names the category it is in when nothing matches', async t => {
  const page = await openList(t, [390, 844]);
  await page.getByRole('button', { name: /^Politics/ }).tap();
  await page.locator('.chapter-find').tap();
  await page.keyboard.type('zzz');
  await page.getByText('No chapter matches in Politics.').waitFor();
});

test('without categories to share the line with, an upright phone shows the whole field', async t => {
  const page = await openList(t, [390, 844], { names: ['Politics'] });
  assert.ok((await box(page, '.chapter-find')).width > 350);
  assert.equal(await close(page).isVisible(), false);
});

for (const [size, touch] of [[[844, 390], true], [[1280, 800], false]]) {
  test(`at ${size.join(' by ')} the whole field is above the categories`, async t => {
    const page = await openList(t, size, { touch });
    await shot(page, size.join('x'));
    const find = await box(page, '.chapter-find');
    const chips = await box(page, '.chapter-categories');
    assert.ok(find.width > 200 && find.y + find.height <= chips.y + 4, JSON.stringify([find, chips]));
    await field(page).fill('topic 36');
    assert.equal(await close(page).isVisible(), false);
    assert.equal(await page.locator('.chapter-categories').isVisible(), true);
  });
}
