import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from './app-page.mjs';

const LINES = [
  ['Anna', 'is this nsfw or nsfl, or a spoiler?'],
  ['Bert', 'NSFW https://example.com/a'],
  ['Cleo', '#youtube/abc nsfl'],
  ['Dora', '(https://example.com/b) spoilers'],
  ['Emil', 'he ||dies|| at the end'],
  ['Finn', 'a || b https://example.com/c'],
];

test('the filters hide messages with a tagged link, and not those that only use the word', async t => {
  const { page } = await openApp(t, '/');
  const start = Date.UTC(2024, 4, 10, 18);
  await page.route(url => url.pathname === '/api/chat', route => route.fulfill({ json: {
    complete: true,
    messages: LINES.map(([nick, text], i) => ({ id: i + 1, timestamp: start + 580_000 + i * 1000, nick, flairs: '', text })),
  } }));
  await page.goto(new URL('/watch/youtube/video1?t=600', page.url()).href);
  const users = () => page.locator('.msg-chat').evaluateAll(rows => rows.map(el => el.dataset.username));
  await page.locator('[data-username="finn"]').waitFor();
  assert.equal((await users()).length, LINES.length);

  await page.getByRole('button', { name: 'Chat settings' }).click();
  for (const [name, hidden, left] of [
    ['Hide NSFW messages', 'bert', ['anna', 'cleo', 'dora', 'emil', 'finn']],
    ['Hide NSFL messages', 'cleo', ['anna', 'dora', 'emil', 'finn']],
    ['Hide spoilers', 'dora', ['anna', 'finn']],
  ]) {
    const label = page.locator('label', { has: page.getByRole('switch', { name, exact: true }) });
    assert.match(await label.getAttribute('title'), /links tagged (NSFW|NSFL|spoiler)/);
    await page.getByRole('switch', { name }).click();
    await page.locator(`[data-username="${hidden}"]`).waitFor({ state: 'detached', timeout: 5000 });
    assert.deepEqual(await users(), left, name);
  }

  await page.waitForFunction(() => localStorage.getItem('omnivods:guest-prefs:v1')?.includes('"hideSpoilers":true'));
  await page.reload();
  await page.locator('[data-username="finn"]').waitFor();
  assert.deepEqual(await users(), ['anna', 'finn']);
});
