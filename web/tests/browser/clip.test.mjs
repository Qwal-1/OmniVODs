import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from './app-page.mjs';

const position = (page, sec) => page.waitForFunction(expected => window.fakePlayer?.position === expected, sec);
const jump = (page, sec) => page.evaluate(to => { window.fakePlayer.position = to; }, sec);
const lastChatLine = (page, text) => page.waitForFunction(expected => {
  const lines = [...document.querySelectorAll('dialog .msg-chat')];
  return lines.at(-1)?.textContent.includes(expected);
}, text);

test('a clip is made in the editor and opens as a clip', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  await position(page, 600);
  await page.evaluate(() => { window.mainPlayer = window.fakePlayer; });
  await page.waitForTimeout(500); // Until the page has noticed that the video plays.
  await page.getByRole('button', { name: 'Clip', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Create a clip' });
  await editor.getByText('0:30 long').waitFor();
  // The editor has its own player. The one behind it stops and no longer hears the keyboard.
  await page.waitForFunction(() => window.fakePlayer !== window.mainPlayer && window.fakePlayer.position === 570);
  assert.equal(await page.evaluate(() => window.mainPlayer.state), 2);
  await editor.focus();
  await page.keyboard.press('k');
  assert.deepEqual(await page.evaluate(() => [window.mainPlayer.state, window.fakePlayer.state]), [2, 2]);
  await page.keyboard.press('k');

  await editor.getByRole('slider', { name: 'Clip start' }).press('ArrowLeft');
  await position(page, 569);
  const end = await editor.getByRole('slider', { name: 'Clip end' }).boundingBox();
  const bar = await editor.getByTestId('trim-bar').boundingBox();
  await page.mouse.move(end.x + 2, end.y + 20);
  await page.mouse.down();
  await page.mouse.move(end.x + (bar.width * 20) / 180, end.y + 20, { steps: 4 });
  await page.mouse.up();
  await editor.getByText('0:51 long').waitFor();
  await lastChatLine(page, 'message at 610s');

  // Playback repeats the clip.
  await page.waitForTimeout(1600);
  await jump(page, 620);
  await position(page, 569);

  await editor.getByLabel('Clip title').fill('Budget & chaos');
  await editor.getByRole('button', { name: 'Copy clip link' }).click();
  const link = await editor.getByRole('link', { name: 'Open clip' }).getAttribute('href');
  assert.equal(link, '/clip/youtube/video1?t=569-620&title=Budget+%26+chaos');

  await page.keyboard.press('Escape');
  await editor.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.mainPlayer.state), 1);

  await page.goto(new URL(link, page.url()).href);
  const clip = page.getByRole('dialog', { name: 'Clip: Budget & chaos' });
  await clip.getByText('0:51').first().waitFor();
  await position(page, 569);
});

test('a clip stops at its end, can be replayed and leads to the full VOD', async t => {
  const { page } = await openApp(t, '/clip/youtube/video1?t=600-640');
  const clip = page.getByRole('dialog', { name: 'Clip: Budget debate night' });
  await position(page, 600);
  await lastChatLine(page, 'message at 590s');
  await clip.focus();
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.fakePlayer.position), 600, 'skipping back stays in the clip');

  await jump(page, 641);
  await clip.getByRole('button', { name: 'Replay clip' }).click();
  await position(page, 600);
  await clip.getByRole('button', { name: 'Replay clip' }).waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.fakePlayer.state), 1);

  await page.waitForTimeout(1600);
  await jump(page, 641);
  await clip.getByRole('button', { name: 'Keep watching from here' }).click();
  await page.getByRole('button', { name: 'Clip', exact: true }).waitFor();
  await position(page, 640);
});

test('watching a clip keeps the saved position in the VOD', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=1800');
  await position(page, 1800);
  await jump(page, 1810);
  await page.waitForFunction(() => Object.values(localStorage).some(value => value.includes('1810')));
  const saved = await page.evaluate(() => JSON.stringify(localStorage));
  await page.goto(new URL('/clip/youtube/video1?t=600-640', page.url()).href);
  await position(page, 600);
  await jump(page, 620);
  await lastChatLine(page, 'message at 610s');
  await page.waitForTimeout(1200);
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage)), saved);
});

test('a Kick clip plays on YouTube once the Kick recording is gone', async t => {
  const { page } = await openApp(t, '/clip/youtube/video5?t=600-640&player=kick');
  await page.getByText('The Kick recording isn’t available, so this plays from YouTube.').waitFor();
  await position(page, 600);
});

test('a damaged clip link says so', async t => {
  const { page } = await openApp(t, '/clip/youtube/video1?t=600');
  await page.getByText('This clip link is incomplete or damaged').waitFor();
});
