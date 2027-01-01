import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from './app-page.mjs';

const back = page => page.locator('.watch-bar').getByRole('button', { name: 'Back to OmniVODs player' });
const videoBox = page => page.locator('.watch-video iframe').boundingBox();

async function choose(page, name) {
  await page.mouse.move(300, 300);
  await page.getByTitle('Video quality').click();
  await page.getByRole('button', { name }).click();
  await back(page).waitFor();
}

test("YouTube's player has its way back in the top bar, and the video keeps its size", async t => {
  const { page } = await openApp(t, '/watch/youtube/video1');
  await page.getByTitle('Player settings').waitFor();
  const size = await videoBox(page);
  await choose(page, "Use YouTube's player");
  assert.deepEqual(await videoBox(page), size);
  assert.equal(await page.locator('.quality-guide').count(), 0);
  await page.locator('.watch-bar').getByTitle('Theater mode').waitFor();
  await back(page).click();
  await page.getByTitle('Player settings').waitFor();
  assert.deepEqual(await videoBox(page), size);
  assert.equal(await back(page).count(), 0);
});

for (const theater of [false, true]) {
  test(`a guide leads back from picking a quality${theater ? ' in theater mode' : ''}`, async t => {
    const { page } = await openApp(t, '/watch/youtube/video1');
    await page.evaluate(on => localStorage.setItem('omnivods.theaterMode', String(on)), theater);
    await page.reload();
    await page.getByTitle('Player settings').waitFor();
    const size = await videoBox(page);
    await page.mouse.move(300, 300);
    await page.getByTitle('Video quality').click();
    await page.getByRole('button', { name: "Choose in YouTube's menu" }).click();
    const guide = page.locator('.quality-guide');
    await guide.waitFor();
    assert.equal(await back(page).count(), 0, 'only the guide leads back');
    const video = await videoBox(page);
    const below = await guide.boundingBox();
    assert.ok(below.y >= video.y + video.height - 1, 'the guide must not cover YouTube');
    assert.ok(below.y + below.height <= 800, 'the guide must be on the screen');
    if (!theater) assert.ok(Math.abs(video.height - size.height) < 1, 'there is room below the video, so it keeps its size');
    await guide.getByRole('button', { name: 'Back to OmniVODs player' }).click();
    await page.getByTitle('Player settings').waitFor();
    assert.deepEqual(await videoBox(page), size);

    await page.mouse.move(300, 300);
    await page.getByTitle('Video quality').click();
    await page.getByRole('button', { name: "Choose in YouTube's menu" }).click();
    await guide.getByRole('button', { name: "Keep YouTube's player" }).click();
    await back(page).waitFor();
    assert.equal(await guide.count(), 0);
    assert.deepEqual(await videoBox(page), size, "YouTube's player gets the full size");
  });
}

test("a chapter still jumps in YouTube's player", async t => {
  const { page } = await openApp(t, '/watch/youtube/video1');
  await choose(page, "Use YouTube's player");
  await page.getByRole('button', { name: 'Chapters (2)' }).click();
  await page.getByRole('link', { name: /Audience questions/ }).click();
  await page.waitForFunction(() => window.fakePlayer.position === 3600);
  await page.getByTitle('Copy link at current timestamp (1:00:00)').waitFor();
});

test("in theater mode the top bar with the way back from YouTube's player shows at the top edge", async t => {
  const { page } = await openApp(t, '/watch/youtube/video1');
  await page.evaluate(() => localStorage.setItem('omnivods.theaterMode', 'true'));
  await page.reload();
  await page.getByTitle('Player settings').waitFor();

  await choose(page, "Use YouTube's player");
  await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.move(400, 500);
  await page.waitForFunction(() => document.querySelector('.watch-bar').getBoundingClientRect().bottom <= 0);
  await page.mouse.move(400, 4);
  await page.waitForFunction(() => document.querySelector('.watch-bar').getBoundingClientRect().top === 0);
  await back(page).click();
  await page.getByTitle('Player settings').waitFor();
});

test('on a phone the way back is an icon in the top bar', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1');
  await page.evaluate(() => localStorage.setItem('omnivods.youtubeControls', 'youtube'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await back(page).waitFor();
  const box = await back(page).boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.width < 60);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await back(page).click();
  await page.getByTitle('Player settings').waitFor();
});
