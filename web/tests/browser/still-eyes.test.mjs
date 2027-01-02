// "Moving eyes" in the colour menu, and the compact chapter list.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, vods } from './app-page.mjs';

const openMenu = page => page.getByRole('button', { name: 'Theme and colours' }).click();
const eyesSwitch = page => page.getByRole('switch', { name: 'Moving eyes' });
const gaze = page => page.locator('.brand-eye .eye-pupil').evaluate(el => el.style.transform);

test('the logo stops looking at the mouse once the eyes are switched off, and looks again after', async t => {
  const { page } = await openApp(t, '/');
  await page.mouse.move(600, 500);
  await page.waitForFunction(() => document.querySelector('.brand-eye .eye-pupil').style.transform !== '');
  await openMenu(page);
  assert.equal(await eyesSwitch(page).getAttribute('aria-checked'), 'true');
  await eyesSwitch(page).click();
  assert.equal(await eyesSwitch(page).getAttribute('aria-checked'), 'false');
  await page.mouse.move(300, 600);
  await page.waitForTimeout(100);
  assert.equal(await gaze(page), '', 'it has to look straight ahead');

  await page.reload();
  await page.locator('.brand-eye').waitFor();
  await page.mouse.move(500, 500);
  await page.waitForTimeout(100);
  assert.equal(await gaze(page), '', 'the choice has to outlive a reload');
  await openMenu(page);
  await eyesSwitch(page).click();
  await page.mouse.move(200, 600);
  await page.waitForFunction(() => document.querySelector('.brand-eye .eye-pupil').style.transform !== '');
});

test('the eye over a paused video stays awake when the eyes are still', async t => {
  const { page } = await openApp(t, '/');
  await page.evaluate(() => localStorage.setItem('omnivods:eyes', 'still'));
  await page.goto(new URL('/watch/youtube/video1?t=600', page.url()).href);
  await page.waitForFunction(() => window.fakePlayer);
  await page.evaluate(() => window.fakePlayer.pauseVideo());
  await page.locator('.dozing-eye').waitFor({ state: 'attached' });
  assert.equal(await page.locator('.dozing-eye').getAttribute('data-doing'), null);
});

test('the eye only shows the pause sign when a playing video was paused', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1');
  await page.waitForFunction(() => window.fakePlayer);
  const sign = page.locator('.dozing-eye [data-sign]');
  const setState = state => page.evaluate(to => window.fakePlayer.setState(to), state);
  // Ready, but not started.
  await setState(5);
  await sign.waitFor({ state: 'attached' });
  assert.equal(await sign.getAttribute('data-sign'), 'play');
  await setState(1);
  await sign.waitFor({ state: 'detached' });
  await setState(2);
  await sign.waitFor({ state: 'attached' });
  assert.equal(await sign.getAttribute('data-sign'), 'pause');
  await page.locator('.dozing-eye [data-sign="play"]').waitFor();
  // Jumping while paused loads for a moment, which takes the eye away.
  await setState(3);
  await sign.waitFor({ state: 'detached' });
  await setState(2);
  await sign.waitFor({ state: 'attached' });
  assert.equal(await sign.getAttribute('data-sign'), 'play');
});

test('a device that asks for less motion has no switch for the eyes', async t => {
  const { page } = await openApp(t, '/');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await openMenu(page);
  await page.getByRole('button', { name: 'Mint' }).waitFor();
  assert.equal(await eyesSwitch(page).count(), 0);
});

test('about ten chapters fit in the list, with every category in sight', async t => {
  const { page } = await openApp(t, '/');
  const topics = ['Opening the stream and reading news', 'Reacting to a long interview about the new housing policy and its critics', 'Budget debate'];
  const subjects = ['Politics', 'Debate', 'Call-in', 'Law', 'Gaming', 'History', 'Science', 'Music', 'Travel'];
  const chapters = Array.from({ length: 36 }, (_, i) => ({
    ...vods[0].chapters[0], id: i + 1, position: i + 1, startSec: i * 200, topic: topics[i % 3], subject: subjects[i % 9],
  }));
  await page.route('**/api/vods/yt%3Avideo1', route => route.fulfill({ json: { ...vods[0], chapters, chapterCount: 36 } }));
  await page.setViewportSize({ width: 1920, height: 950 });
  await page.goto(new URL('/watch/youtube/video1?t=10', page.url()).href);
  await page.getByRole('button', { name: 'Chapters (36)' }).click();
  await page.locator('.chapter-rows').waitFor();
  const visible = await page.locator('.chapter-rows').evaluate(list => {
    const box = list.getBoundingClientRect();
    return [...list.querySelectorAll('.chapter-row')].filter(row => row.getBoundingClientRect().bottom <= box.bottom).length;
  });
  assert.ok(visible >= 10, `only ${visible} chapters are visible`);

  const chips = page.locator('.chapter-chips');
  assert.ok(await chips.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight), 'all categories have to be in sight');
  await page.getByRole('button', { name: /^Travel/ }).click();
  assert.equal(await page.locator('.chapter-row').count(), 4);
});
