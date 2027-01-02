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

async function openChat(t, { launch, gapMs = 100 } = {}) {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch(launch);
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route(url => url.pathname.startsWith('/api/'), route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/chat') {
      const start = Number(url.searchParams.get('startMs'));
      const end = Number(url.searchParams.get('endMs'));
      return route.fulfill({
        json: {
          messages: messages.map((m, i) => ({ ...m, timestamp: START_MS + i * gapMs })).filter(m => m.timestamp >= start && m.timestamp <= end),
          complete: true,
        },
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

test('chat only follows again once its dragged scrollbar is let go', async t => {
  const { page } = await openChat(t, { launch: { ignoreDefaultArgs: ['--hide-scrollbars'] }, gapMs: 600 });
  const button = page.getByRole('button', { name: 'More messages below' });
  await page.mouse.move(150, 400);
  await page.mouse.wheel(0, -2500);
  await button.waitFor();
  await page.waitForTimeout(300);

  const bar = await page.evaluate(() => {
    const el = document.querySelector('.chat-scroller');
    const box = el.getBoundingClientRect();
    const seen = window.seen = { toggles: 0, ups: 0 };
    const isShown = () => document.body.textContent.includes('More messages below');
    let shown = isShown();
    new MutationObserver(() => {
      if (isShown() !== shown) seen.toggles++;
      shown = isShown();
    }).observe(document.body, { childList: true, subtree: true });
    let top = el.scrollTop;
    el.addEventListener('scroll', () => {
      if (el.scrollTop < top - 2) seen.ups++;
      top = el.scrollTop;
    });
    let sec = 1000;
    setInterval(() => window.setPlaybackTime(sec += 0.25), 250);
    const middle = (el.scrollTop + el.clientHeight / 2) / el.scrollHeight;
    return { x: (box.left + el.clientWidth + box.right) / 2, y: box.top + middle * el.clientHeight, end: box.bottom + 10 };
  });
  const seen = () => page.evaluate(() => window.seen);
  const drag = async (from, to) => {
    for (let i = 1; i <= 30; i++) {
      await page.mouse.move(bar.x, from + (to - from) * i / 30);
      await page.waitForTimeout(30);
    }
  };
  await page.mouse.move(bar.x, bar.y);
  await page.mouse.down();
  await drag(bar.y, bar.end);
  assert.deepEqual(await seen(), { toggles: 0, ups: 0 });
  await page.mouse.up();
  await button.waitFor({ state: 'detached' });
  const rest = () => page.evaluate(() => {
    const el = document.querySelector('.chat-scroller');
    return el.scrollHeight - el.scrollTop - el.clientHeight;
  });
  await page.waitForTimeout(1000);
  assert.ok(await rest() < 2, 'chat follows again');

  // Dragged up, it pauses at once and stays paused after that.
  const grip = bar.end - 30;
  await page.mouse.move(bar.x, grip);
  await page.mouse.down();
  await drag(grip, bar.y);
  await button.waitFor();
  await page.mouse.up();
  await page.waitForTimeout(700);
  assert.ok(await button.isVisible() && await rest() > 48, 'chat stays paused');
});
