import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const manifest = heights => ['#EXTM3U', ...heights.flatMap(height => [
  `#EXT-X-STREAM-INF:BANDWIDTH=${height * 5000},RESOLUTION=${Math.round(height * 16 / 9)}x${height},CODECS="avc1.42e01e,mp4a.40.2"`,
  `${height}.m3u8`,
])].join('\n');

test('kick: the next video keeps the volume, mute and quality', async t => {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(8000);

  let heights;
  let requested;
  // Only the list of qualities is answered. The player then asks for the one it wants to play.
  await page.route('**/kick-test/**', route => {
    const name = route.request().url().split('/').pop();
    if (name === 'master.m3u8') return route.fulfill({ contentType: 'application/vnd.apple.mpegurl', body: manifest(heights) });
    requested.push(name);
  });
  const quality = page.getByRole('button', { name: /^Video quality/ });
  const openVideo = async (...available) => {
    heights = available;
    requested = [];
    await page.goto(`${server.resolvedUrls.local[0]}tests/browser/kick.html`);
    await quality.waitFor();
    await page.mouse.move(300, 200);
    await page.mouse.move(310, 210);
  };
  const shows = label => page.getByLabel(`Video quality ${label}`, { exact: true }).waitFor();
  const sound = () => page.evaluate(() => {
    const { volume, muted } = document.querySelector('video');
    return { volume, muted };
  });
  const setVolume = value => page.locator('.player-controls input[type="range"]').evaluate((input, next) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, String(value));
  const chooseQuality = async name => {
    await quality.click();
    await page.getByRole('button', { name, exact: true }).click();
  };

  await openVideo(1080, 720, 360);
  assert.deepEqual(await sound(), { volume: 1, muted: false });
  assert.equal(await quality.textContent(), 'Auto');
  await setVolume(0.3);
  await chooseQuality('720p');
  await shows('720p');

  // The levels stand in another order here, so their numbers mean other qualities.
  await openVideo(360, 480, 720, 1080);
  await shows('720p');
  assert.deepEqual(await sound(), { volume: 0.3, muted: false });
  assert.equal(requested.at(-1), '720.m3u8');

  // Without that quality the next one below plays, and the choice stays saved.
  await openVideo(1080, 480, 360);
  await shows('480p');
  await openVideo(1080);
  await shows('1080p');
  await openVideo(1080, 720);
  await shows('720p');

  await page.keyboard.press('m');
  await openVideo(1080, 720);
  assert.deepEqual(await sound(), { volume: 0.3, muted: true });
  await page.keyboard.press('m');
  await setVolume(0);
  await openVideo(1080, 720);
  assert.deepEqual(await sound(), { volume: 0.3, muted: true }, 'unmuting must be audible');

  await chooseQuality('Auto');
  await openVideo(1080, 720);
  assert.equal(await quality.textContent(), 'Auto');
});
