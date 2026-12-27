import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const MASTER = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360,CODECS="avc1.42e01e,mp4a.40.2"\nlevel.m3u8\n';

async function openPlayer(t, handleMaster) {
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
  await page.goto(server.resolvedUrls.local[0] + 'tests/browser/kick.html');
  await page.getByText('Loading Kick stream…').waitFor();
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

test('a Kick manifest that keeps failing ends in an error', async t => {
  const page = await openPlayer(t, route => route.fulfill({ status: 502, body: 'upstream error' }));
  const error = page.getByText('Playback error: manifestLoadError');
  assert.ok(await advanceUntil(page, () => error.isVisible()), 'expected a playback error');
  assert.equal(await page.getByText('Loading Kick stream…').count(), 0);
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
  healthy = true;
  assert.ok(await advanceUntil(page, () => levelRequested), 'expected playback to continue after recovery');
});
