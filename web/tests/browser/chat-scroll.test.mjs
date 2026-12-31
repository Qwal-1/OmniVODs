import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const START_MS = 1790000000000;
const messages = Array.from({ length: 13_000 }, (_, i) => ({
  id: i + 1,
  timestamp: START_MS + i * 100,
  nick: `user${i % 50}`,
  flairs: '',
  text: 'some words to wrap '.repeat(1 + (i % 7)).trim(),
}));

async function openChat(t) {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route(url => url.pathname.startsWith('/api/'), route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/chat') {
      const start = Number(url.searchParams.get('startMs'));
      const end = Number(url.searchParams.get('endMs'));
      return route.fulfill({
        json: { messages: messages.filter(m => m.timestamp >= start && m.timestamp <= end), complete: true },
      });
    }
    if (url.pathname === '/api/polls') return route.fulfill({ json: { polls: [] } });
    return route.fulfill({ status: 404, json: { error: 'not found' } });
  });
  await page.route('https://**', route => route.abort());
  await page.goto(server.resolvedUrls.local[0] + 'tests/browser/chat.html');
  await page.locator('.msg-chat').first().waitFor();
  const rows = page.locator('.msg-chat');
  // The first slice can show a single line before the rest arrives.
  await page.waitForFunction(() => document.querySelectorAll('.msg-chat').length > 100);
  return { page, rows };
}

test('chat stays still while scrolled up and trims again at the bottom', async t => {
  const { page, rows } = await openChat(t);
  const initialRows = await rows.count();

  await page.mouse.move(150, 400);
  await page.mouse.wheel(0, -1200);
  await page.getByRole('button', { name: 'More messages below' }).waitFor();
  // Let the wheel scroll finish before measuring.
  await page.waitForTimeout(300);

  const positions = await page.evaluate(async () => {
    const row = [...document.querySelectorAll('.msg-chat')].find(el => el.getBoundingClientRect().top > 200);
    const tops = [row.getBoundingClientRect().top];
    for (let sec = 1001; sec <= 1020; sec++) {
      window.setPlaybackTime(sec);
      await new Promise(resolve => setTimeout(resolve, 50));
      tops.push(row.getBoundingClientRect().top);
    }
    return tops;
  });
  assert.deepEqual([...new Set(positions)], [positions[0]]);
  assert.ok((await rows.count()) > initialRows, 'expected new messages below');

  // A long pause stops growing instead of trimming the lines being read.
  await page.evaluate(async () => {
    for (let sec = 1022; sec <= 1110; sec += 2) {
      window.setPlaybackTime(sec);
      // Let each step render, since skipped steps would look like a seek.
      await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 10)));
    }
  });
  await page.waitForTimeout(300);
  const longPauseRows = await rows.count();
  assert.ok(longPauseRows > initialRows && longPauseRows < 1000, `unexpected row count ${longPauseRows}`);

  await page.getByRole('button', { name: 'More messages below' }).click();
  await page.waitForFunction(count => document.querySelectorAll('.msg-chat').length === count, initialRows);
});

test('scrolling up right as a new message arrives still pauses chat', async t => {
  const { page } = await openChat(t);
  await page.evaluate(() => new Promise(resolve => {
    const row = document.querySelector('.msg-chat');
    const scroller = row.closest('.dgg-scroll');
    // Runs right after chat adds the message and jumps to the bottom, before the browser reports that jump.
    new MutationObserver((_, observer) => {
      observer.disconnect();
      scroller.scrollTop -= 600;
      resolve();
    }).observe(scroller, { childList: true, subtree: true });
    window.setPlaybackTime(1001);
  }));
  await page.getByRole('button', { name: 'More messages below' }).waitFor({ timeout: 5000 });
});
