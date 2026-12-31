import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { openApp } from './app-page.mjs';

const MASTER = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360,CODECS="avc1.42e01e,mp4a.40.2"\nlevel.m3u8\n';

async function openPlayer(t, handleMaster, query = '') {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  // Skip real waits: retries back off for several seconds.
  await page.clock.install();
  await page.route('**/kick-test/**', route => route.fulfill({ status: 502, body: 'upstream error' }));
  await page.route('**/kick-test/master.m3u8', handleMaster);
  await page.goto(server.resolvedUrls.local[0] + 'tests/browser/kick.html' + query);
  await page.getByText('Loading Kick…').waitFor();
  return page;
}

async function advanceUntil(page, done) {
  for (let i = 0; i < 60; i++) {
    if (await done()) return true;
    await page.clock.runFor(1000);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return false;
}

const broken = route => route.fulfill({ status: 502, body: 'upstream error' });

test('a Kick manifest that keeps failing ends in a plain message', async t => {
  const page = await openPlayer(t, broken);
  const warnings = [];
  page.on('console', message => warnings.push(message.text()));
  const alert = page.getByRole('alert');
  assert.ok(await advanceUntil(page, () => alert.isVisible()), 'expected a message');
  assert.match(await alert.innerText(), /The Kick recording couldn't be loaded\s+Check your connection, or try again in a moment\.\s+Try again$/);
  assert.equal(await page.getByText('Loading Kick…').count(), 0);
  assert.ok(warnings.some(text => text.includes('manifestLoadError')), 'the code belongs in the console');
});

test('"Try again" loads the Kick recording at the same moment', async t => {
  let healthy = false;
  const page = await openPlayer(t, route => healthy
    ? route.fulfill({ contentType: 'application/vnd.apple.mpegurl', body: MASTER })
    : broken(route), '?t=600');
  const button = page.getByRole('button', { name: 'Try again' });
  assert.ok(await advanceUntil(page, () => button.isVisible()), 'expected a message');
  const time = () => page.locator('video').evaluate(video => video.currentTime);
  assert.equal(await time(), 600);
  healthy = true;
  await button.focus();
  const level = page.waitForRequest('**/level.m3u8');
  await page.keyboard.press('Enter');
  await level;
  assert.equal(await page.getByRole('alert').count(), 0);
  assert.equal(await time(), 600);
  assert.equal(await page.evaluate(() => document.activeElement.className), 'player-eye');
});

test('a video that never loads in any quality ends in a message', async t => {
  const levels = ['1080', '360'].map(height =>
    `#EXT-X-STREAM-INF:BANDWIDTH=${height}000,RESOLUTION=640x${height},CODECS="avc1.42e01e,mp4a.40.2"\n${height}.m3u8\n`).join('');
  const page = await openPlayer(t, route => route.fulfill({ contentType: 'application/vnd.apple.mpegurl', body: `#EXTM3U\n${levels}` }));
  // The playlists are fine, but every part of the video is refused.
  await page.route(/kick-test\/\d+\.m3u8/, route => route.fulfill({
    contentType: 'application/vnd.apple.mpegurl',
    body: '#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\npart.ts\n#EXT-X-ENDLIST\n',
  }));
  await page.route('**/kick-test/part.ts', route => route.fulfill({ status: 403, body: '' }));
  const alert = page.getByRole('alert');
  await page.clock.runFor(10_000);
  assert.equal(await alert.count(), 0, 'a short failure is not worth a message');
  assert.ok(await advanceUntil(page, () => alert.isVisible()), 'expected a message');
});

test('a Kick recording that was removed says so at once', async t => {
  let requests = 0;
  const page = await openPlayer(t, route => {
    requests += 1;
    return route.fulfill({ status: 404, body: '{}' });
  });
  await page.clock.runFor(500);
  await page.getByText('This Kick recording is no longer available').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Try again' }).count(), 0);
  assert.equal(requests, 1);
});

test('a Kick stream that was removed is not called a recording', async t => {
  const page = await openPlayer(t, route => route.fulfill({ status: 404, body: '{}' }), '?live');
  await page.clock.runFor(500);
  await page.getByText('This Kick stream is no longer available').waitFor();
});

test('a missing Kick recording can be watched on YouTube from the same moment', async t => {
  const { page } = await openApp(t, '/watch/youtube/video5?t=600');
  await page.waitForFunction(() => window.fakePlayer?.position === 600);
  await page.getByRole('button', { name: 'Switch to Kick' }).click();
  await page.getByText('This Kick recording is no longer available').waitFor();
  await page.evaluate(() => { window.fakePlayer = null; });
  await page.getByRole('button', { name: 'Watch on YouTube instead' }).click();
  await page.waitForFunction(() => window.fakePlayer?.position === 600);
  await page.waitForURL('**/watch/youtube/video5**');
});

test('the TV remote reaches the buttons of the message about a missing Kick recording', async t => {
  const { page } = await openApp(t, '/watch/youtube/video5?tv=1&t=600');
  await page.waitForFunction(() => window.fakePlayer?.position === 600);
  await page.evaluate(() => window.fakePlayer.events.onError({ target: window.fakePlayer, data: 150 }));
  await page.getByRole('button', { name: /Continue with Kick/ }).waitFor();
  await page.keyboard.press('Enter');
  await page.getByText('This Kick recording is no longer available').waitFor();
  await page.locator('[data-focused]', { hasText: 'Watch on YouTube instead' }).waitFor();
  await page.evaluate(() => { window.fakePlayer = null; });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.fakePlayer?.position === 600);
});

test('a YouTube video that fails shows a plain message without its code', async t => {
  const { page } = await openApp(t, '/watch/youtube/video5?t=600');
  await page.waitForFunction(() => window.fakePlayer?.position === 600);
  await page.evaluate(() => window.fakePlayer.events.onError({ target: window.fakePlayer, data: 153 }));
  const alert = page.getByRole('alert');
  await alert.waitFor();
  assert.match(await alert.innerText(), /The YouTube video couldn't be loaded/);
  assert.doesNotMatch(await alert.innerText(), /153|error/i);
  await page.getByRole('button', { name: 'Watch on Kick instead' }).waitFor();
  // All of it fits over the small video of a phone.
  await page.setViewportSize({ width: 360, height: 740 });
  const [notice, content] = await Promise.all(['.player-notice', '.player-notice-content'].map(part => page.locator(part).boundingBox()));
  assert.ok(content.y >= notice.y && content.y + content.height <= notice.y + notice.height, JSON.stringify({ notice, content }));
  await page.getByRole('button', { name: 'Try again' }).click();
  await alert.waitFor({ state: 'detached' });
});

test('a Kick manifest that recovers is loaded again', async t => {
  let healthy = false;
  let levelRequested = false;
  let failures = 0;
  const page = await openPlayer(t, route => {
    if (healthy) return route.fulfill({ contentType: 'application/vnd.apple.mpegurl', body: MASTER });
    failures += 1;
    return route.fulfill({ status: 502, body: 'upstream error' });
  });
  page.on('request', request => {
    if (request.url().endsWith('/level.m3u8')) levelRequested = true;
  });
  // hls.js makes one retry of its own, so the third request comes from the player.
  assert.ok(await advanceUntil(page, () => failures >= 3), 'expected the player to retry');
  assert.equal(await page.getByRole('alert').count(), 0, 'a retry is not worth a message');
  healthy = true;
  assert.ok(await advanceUntil(page, () => levelRequested), 'expected playback to continue after recovery');
});
