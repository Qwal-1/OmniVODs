import test from 'node:test';
import { openApp, user } from './app-page.mjs';

/** Waits until the video, the page and chat are all at this moment. */
async function waitForPosition(page, sec, label) {
  await page.waitForFunction(expected => window.fakePlayer?.position === expected, sec);
  await page.getByTitle(`Copy link at current timestamp (${label})`).waitFor();
  // Chat runs two seconds behind by default, so the newest line is the one before this moment.
  await page.waitForFunction(expected => {
    const lines = [...document.querySelectorAll('.msg-chat')];
    return lines.at(-1)?.textContent.includes(expected);
  }, `message at ${sec - 10}s`);
}

test('opening a VOD shows its title, chat and chapters', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  await page.getByRole('heading', { name: 'Budget debate night' }).waitFor();
  await waitForPosition(page, 600, '10:00');
  await page.getByRole('button', { name: 'Chapters (2)' }).click();
  await page.getByRole('link', { name: /Opening the budget/ }).waitFor();
  await page.getByRole('link', { name: /Audience questions/ }).waitFor();
});

test('clicking a chapter seeks there, and a guest resumes there after a reload', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1');
  await page.getByRole('button', { name: 'Chapters (2)' }).click();
  await page.waitForFunction(() => window.fakePlayer?.position === 0);
  await page.getByRole('link', { name: /Audience questions/ }).click();
  await waitForPosition(page, 3600, '1:00:00');

  await page.reload();
  await waitForPosition(page, 3600, '1:00:00');
});

test('a signed-in user resumes at the position saved on the server', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1', { account: user, watchedSec: 1800 });
  await waitForPosition(page, 1800, '30:00');
});
