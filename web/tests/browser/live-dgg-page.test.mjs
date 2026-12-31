import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from './app-page.mjs';

const dggLive = {
  streams: { kick: { live: true, platform: 'kick', id: 'destiny', status_text: 'Live now' } },
  embeds: [
    { platform: 'twitch', id: 'smaller', count: 3 },
    { platform: 'twitch', id: 'bigger', count: 40 },
  ],
};
const liveChat = [{ nick: 'viewer1', features: [], timestamp: Date.UTC(2024, 4, 10, 18), data: 'hello from live chat' }];

async function openLive(t) {
  const { page } = await openApp(t, '/live?tv=1', { dggLive, liveChat });
  await page.getByText('Destiny — Kick', { exact: true }).waitFor();
  return page;
}

/** Waits until this stream in the picker has the focus ring and no other has. */
async function waitForStream(page, label) {
  await page.waitForFunction(expected => {
    const ringed = [...document.querySelectorAll('button')].filter(el => el.classList.contains('ring-sky-200'));
    return ringed.length === 1 && ringed[0].textContent.includes(expected);
  }, label);
}

test('the remote picks a live stream, most watched first, and goes back to the library', async t => {
  const page = await openLive(t);
  for (const label of ['No Embed (Chat Only)', 'Destiny — Kick', 'bigger · Twitch', 'smaller · Twitch']) {
    await waitForStream(page, label);
    await page.keyboard.press('ArrowDown');
  }
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await waitForStream(page, 'bigger · Twitch');
  await page.keyboard.press('Enter');
  await page.waitForURL(url => url.searchParams.get('embed') === 'twitch/bigger');
  const src = new URL(await page.locator('iframe').getAttribute('src'));
  assert.equal(src.host, 'player.twitch.tv');
  assert.equal(src.searchParams.get('channel'), 'bigger');
  await page.getByText('hello from live chat').waitFor();

  await page.keyboard.press('Escape');
  await page.waitForURL(url => url.pathname === '/');
});

test('chat only shows live chat without a video', async t => {
  const page = await openLive(t);
  await waitForStream(page, 'No Embed (Chat Only)');
  await page.keyboard.press('Enter');
  await page.waitForURL(url => url.searchParams.get('embed') === 'none');
  await page.getByText('hello from live chat').waitFor();
  assert.equal(await page.locator('iframe').count(), 0);
});

test('a custom stream address is checked before it loads', async t => {
  const page = await openLive(t);
  const input = page.getByPlaceholder('#twitch/channel or URL');
  await input.fill('not a stream');
  await input.press('Enter');
  await page.getByText(/^Enter #platform\/slug/).waitFor();
  await input.fill('#kick/someone');
  await input.press('Enter');
  await page.waitForURL(url => url.searchParams.get('embed') === 'kick/someone');
  assert.match(await page.locator('iframe').getAttribute('src'), /^https:\/\/player\.kick\.com\/someone\?/);
});
