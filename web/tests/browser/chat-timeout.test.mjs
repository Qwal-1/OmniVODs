import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const START_MS = 1790000000000;

test('chat recovers from a request that never gets an answer', async t => {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  // Shorten the 30 second limit.
  await page.addInitScript(() => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = ms => timeout(ms / 20);
  });
  let lost = 0;
  await page.route(url => url.pathname.startsWith('/api/'), route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/chat') {
      const start = Number(url.searchParams.get('startMs'));
      // The first request for each slice after the jump back is lost.
      if (start < START_MS + 3_000_000 && lost < 2) {
        lost++;
        return;
      }
      const messages = Array.from({ length: 300 }, (_, i) => ({
        id: start + i * 1000,
        timestamp: start + i * 1000,
        nick: 'user',
        flairs: '',
        text: 'hello',
      }));
      return route.fulfill({ json: { messages, complete: true } });
    }
    if (url.pathname === '/api/polls') return route.fulfill({ json: { polls: [] } });
    return route.fulfill({ status: 404, json: { error: 'not found' } });
  });
  await page.route('https://**', route => route.abort());
  await page.goto(server.resolvedUrls.local[0] + 'tests/browser/chat.html?at=5000');
  await page.locator('.msg-chat').first().waitFor();

  await page.evaluate(() => window.setPlaybackTime(1000));
  await page.waitForFunction(() => !document.querySelector('.msg-chat'));
  await page.locator('.msg-chat').first().waitFor({ timeout: 15_000 });
  await page.getByText(/Buffering|Loading/).waitFor({ state: 'detached', timeout: 15_000 });
  assert.equal(lost, 2);
});
