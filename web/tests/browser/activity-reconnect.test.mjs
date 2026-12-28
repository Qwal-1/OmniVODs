import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

test('a live heatmap reconnects after the server restarts', async t => {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  // Always the shortest wait: 3 seconds, then 6.
  await page.addInitScript(() => {
    Math.random = () => 0;
  });
  const connections = [];
  let reads = 0;
  await page.route(url => url.pathname.startsWith('/api/'), route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/chat-activity/events') {
      connections.push(Date.now());
      // The first connection drops, the next one finds the server still down.
      if (connections.length === 2) return route.fulfill({ status: 502 });
      if (connections.length > 3) return;
      return route.fulfill({ contentType: 'text/event-stream', body: 'data: refresh\n\n' });
    }
    if (pathname.endsWith('/chat-activity') && route.request().method() === 'GET') {
      reads++;
      return route.fulfill({
        json: { intervals: [], available: [], reactionsPending: [], pending: false, generate: false, automatic: false, covered: [] },
      });
    }
    return route.fulfill({ status: 404, json: { error: 'not found' } });
  });
  await page.route('https://**', route => route.abort());
  await page.goto(server.resolvedUrls.local[0] + 'tests/browser/activity.html');
  await page.getByText('ready').waitFor();

  await page.waitForTimeout(2500);
  assert.equal(connections.length, 1, 'reconnected too soon');
  const readsBefore = reads;
  assert.ok(readsBefore > 0);

  const deadline = Date.now() + 15_000;
  while ((connections.length < 3 || reads === readsBefore) && Date.now() < deadline) await page.waitForTimeout(100);
  assert.ok(connections.length >= 3, `only ${connections.length} connections`);
  assert.ok(connections[1] - connections[0] >= 2900, 'first wait too short');
  assert.ok(connections[2] - connections[1] >= 5900, 'second wait too short');
  assert.ok(reads > readsBefore, 'the heatmap was not loaded again');
});
