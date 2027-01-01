// How windows, menus, chapters and pictures come and go. Animations stand still until a test moves them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, vods } from './app-page.mjs';

const PICTURE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#e8a87c"/></svg>')}`;
const listed = vods.map(vod => ({ ...vod, thumbnailUrl: PICTURE }));

/** `held` selects what stands still. */
async function open(t, path, held, { reducedMotion, size, ...options } = {}) {
  const { page } = await openApp(t, path, { listed, ...options });
  await page.addInitScript(selector => {
    window.held = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      if (this.matches(selector)) {
        animation.pause();
        window.held.push(animation);
      }
      return animation;
    };
  }, held);
  if (reducedMotion) await page.emulateMedia({ reducedMotion });
  if (size) await page.setViewportSize(size);
  await page.reload();
  return page;
}
const running = (page, count = 1) => page.waitForFunction(
  n => window.held.filter(animation => animation.playState !== 'idle' && animation.playState !== 'finished').length >= n, count);
const at = (page, part) => page.evaluate(t => {
  for (const animation of window.held.filter(item => item.playState === 'paused')) {
    animation.currentTime = t * animation.effect.getTiming().duration;
  }
}, part);
const finish = page => page.evaluate(() => window.held.forEach(item => item.playState !== 'idle' && item.finish()));
const box = (page, selector) => page.locator(selector).first().evaluate(el => {
  const { x, y, width, height } = el.getBoundingClientRect();
  return [x, y, width, height];
});
const near = (a, b, what, by = 1) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) <= by, `${what}: ${a} and ${b}`));
const card = page => page.locator('.vod-card a[href="/watch/youtube/video1"]').first();

test('the chapter list slides down, turns around halfway, and straightens the line above it', async t => {
  const page = await open(t, '/watch/youtube/video1?t=600', '.lid-list');
  const lid = page.getByRole('button', { name: 'Chapters (2)' });
  await lid.click();
  await running(page);
  await at(page, 0);
  const body = await box(page, '.lid-body');
  const top = async () => (await box(page, '.lid-list'))[1] - body[1];
  assert.ok(await top() <= -body[3], `starts out of sight, at ${await top()}`);
  await at(page, 0.3);
  const halfway = await top();
  assert.ok(halfway < -20 && halfway > -body[3] + 20, `${halfway}`);
  await lid.click();
  await at(page, 0);
  near([await top()], [halfway], 'turning around');
  await lid.click();
  await finish(page);
  assert.equal(await top(), 0);
  await page.waitForFunction(() => document.querySelector('.lid-track').getBoundingClientRect().height < 1);
  await lid.click();
  await finish(page);
  await page.locator('.lid-list').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelector('.lid-track').getBoundingClientRect().height > 4);
});

test('the next chapter pushes the name of the last one out', async t => {
  const page = await open(t, '/watch/youtube/video1?t=600', '.lid-name *');
  const names = () => page.locator('.lid-name').evaluate(el => [...el.children].map(child => child.textContent));
  await page.getByRole('button', { name: 'Chapters (2), now: Opening the budget' }).waitFor();
  assert.deepEqual(await names(), ['Opening the budget'], 'nothing rolls while the page loads');
  await page.getByRole('button', { name: 'Next chapter' }).click();
  await running(page, 2);
  assert.deepEqual(await names(), ['Audience questions', 'Opening the budget']);
  await finish(page);
  await page.waitForFunction(() => document.querySelector('.lid-name').children.length === 1);
});

for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`the clip window grows out of the video and back, ${size.width} wide`, async t => {
    const page = await open(t, '/watch/youtube/video1?t=600', '.clip-dialog', { size });
    await page.waitForFunction(() => window.fakePlayer?.position === 600);
    await page.evaluate(() => { window.mainPlayer = window.fakePlayer; });
    await page.waitForTimeout(500);
    const video = await box(page, '.watch-video');
    // The buttons are below the picture on an upright phone.
    const picture = [video[0], video[1], video[2], video[2] * 9 / 16];
    const shown = async () => {
      const [x, y, width, height] = await box(page, '.clip-picture');
      const tall = width * 9 / 16;
      return [x, size.width < 1024 ? y : y + (height - tall) / 2, width, tall];
    };
    await page.getByRole('button', { name: 'Clip', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Create a clip' });
    await running(page);
    await at(page, 0);
    near(await shown(), picture, 'opening', 2);
    // It can be used on the way.
    await editor.getByLabel('Clip title').fill('Early');
    await finish(page);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.mainPlayer.state === 1 && window.fakePlayer.state === 2);
    await running(page);
    await at(page, 1);
    near(await shown(), picture, 'closing', 2);
    // The page hears keys and clicks again meanwhile.
    await page.keyboard.press('k');
    await page.waitForFunction(() => window.mainPlayer.state === 2);
    await page.getByRole('button', { name: 'Clip', exact: true }).click();
    await page.locator('.clip-dialog[open]').waitFor();
    assert.equal(await page.locator('.clip-dialog').count(), 1);
    assert.equal(await page.locator('.clip-shade').count(), 0);
    await finish(page);
    await page.keyboard.press('Escape');
    await running(page);
    await finish(page);
    await page.locator('.clip-dialog').waitFor({ state: 'detached' });
  });

  test(`the picture of a card grows into the player and back, ${size.width} wide`, async t => {
    const page = await open(t, '/', '.flying-picture', { size });
    await card(page).waitFor();
    await page.waitForFunction(() => document.querySelector('.vod-card img')?.naturalWidth);
    const thumbnail = await box(page, '.vod-card .aspect-video');
    await card(page).click();
    await running(page);
    await at(page, 0);
    near(await box(page, '.flying-picture'), thumbnail, 'start');
    await page.waitForFunction(() => window.fakePlayer?.state === 1);
    await at(page, 1);
    const video = await box(page, '.watch-video');
    near(await box(page, '.flying-picture'), [video[0], video[1], video[2], video[2] * 9 / 16], 'end');
    // The page under it already works.
    await page.locator('.watch-bar a').first().click();
    await card(page).waitFor();
    await running(page);
    await at(page, 1);
    near(await box(page, '.flying-picture'), thumbnail, 'back in the card');
    assert.equal(await page.locator('.flying-picture').count(), 1);
    await finish(page);
    await running(page);
    await finish(page);
    await page.locator('.flying-picture').waitFor({ state: 'detached' });
    assert.equal(await page.locator('.vod-card .aspect-video').first().evaluate(el => getComputedStyle(el).opacity), '1');
  });
}

test('no picture flies to a card that is out of sight', async t => {
  const page = await open(t, '/watch/youtube/video1', '.flying-picture', { size: { width: 390, height: 500 }, listed: [...listed.slice(1), listed[0]] });
  await page.locator('.watch-bar a').first().click();
  await card(page).waitFor({ state: 'attached' });
  assert.equal(await page.evaluate(() => window.held.length), 0);
});

test('a window grows out of the button and leaves at once for everything else', async t => {
  const page = await open(t, '/', '.library-dialog, [data-leaving]');
  const button = page.getByRole('button', { name: '2 chapters' });
  await button.click();
  const dialog = page.getByRole('dialog', { name: /Chapters of/ });
  await running(page);
  await at(page, 0);
  const middle = ([x, y, width, height]) => [x + width / 2, y + height / 2];
  const from = middle(await button.evaluate(el => { const b = el.getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; }));
  const origin = async () => page.locator('.library-dialog').evaluate(el => {
    const [x, y] = getComputedStyle(el).transformOrigin.split(' ').map(parseFloat);
    const rect = el.getBoundingClientRect();
    return [rect.x + x * 0.3, rect.y + y * 0.3];
  });
  near(await origin(), from, 'origin');
  await finish(page);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-leaving]').count(), 1);
  await button.click();
  await dialog.waitFor();
  await finish(page);
  await page.waitForFunction(() => !document.querySelector('[data-leaving]'));
});

test('a menu folds back into its button', async t => {
  const page = await open(t, '/watch/youtube/video1', '.watch-menu');
  const more = page.getByRole('button', { name: 'More', exact: true });
  await more.click();
  await running(page);
  await page.getByRole('link', { name: 'LWOD sheet' }).waitFor();
  await finish(page);
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'LWOD sheet' }).waitFor({ state: 'detached' });
  await finish(page);
  await page.locator('.watch-menu').waitFor({ state: 'detached' });
});

test('the video grows into theater mode and chat leaves at its side', async t => {
  const page = await open(t, '/watch/youtube/video1?t=600', '.watch-video, .watch-side, .leaving-chat');
  await page.locator('.msg-chat').first().waitFor();
  const before = await box(page, '.watch-video');
  const chat = await box(page, '.watch-side');
  await page.getByRole('button', { name: 'Theater mode' }).click();
  await running(page, 2);
  await at(page, 0);
  const scaled = await page.locator('.watch-video').evaluate(el => {
    const scale = el.getBoundingClientRect().width / el.offsetWidth;
    const width = Math.min(el.offsetWidth, el.offsetHeight * 16 / 9) * scale;
    const rect = el.getBoundingClientRect();
    return [rect.x + (rect.width - width) / 2, rect.y + (rect.height - width * 9 / 16) / 2, width, width * 9 / 16];
  });
  near(scaled, before, 'video', 2);
  near(await box(page, '.leaving-chat'), chat, 'chat');
  await finish(page);
  await page.locator('.leaving-chat').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Exit theater mode' }).click();
  await running(page, 2);
  await finish(page);
  near(await box(page, '.watch-video'), before, 'back');
  near(await box(page, '.watch-side'), chat, 'chat back');
});

test('with reduced motion everything is there and gone at once', async t => {
  const page = await open(t, '/', '*', { reducedMotion: 'reduce' });
  await page.getByRole('button', { name: '2 chapters' }).click();
  await page.keyboard.press('Escape');
  await page.locator('.library-dialog').waitFor({ state: 'detached' });
  await card(page).click();
  await page.waitForFunction(() => window.fakePlayer?.state === 1);
  const lid = page.getByRole('button', { name: 'Chapters (2)' });
  await lid.click();
  await page.locator('.lid-list').waitFor();
  await lid.click();
  await page.locator('.lid-list').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Theater mode' }).click();
  await page.getByRole('button', { name: 'Exit theater mode' }).click();
  await page.getByRole('button', { name: 'Clip', exact: true }).click();
  await page.getByRole('dialog', { name: 'Create a clip' }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.clip-dialog').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.held.length), 0);
});
