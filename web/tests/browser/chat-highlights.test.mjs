import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, user } from './app-page.mjs';

const START_MS = Date.UTC(2024, 4, 10, 18);
const LINES = [
  ['Anna', 'hello everyone'],
  ['Bert', '@anna hi there'],
  ['Cleo', 'the world  war documentary was good'],
  ['Dora', 'artist is not the word'],
  ['Destiny', 'let me read this'],
  ['Emil', 'nothing to see'],
  ['Finn', 'YEE'],
  ['Gwen', 'YEE'],
];

async function openChat(t, options) {
  const opened = await openApp(t, '/', options);
  const { page } = opened;
  await page.route(url => url.pathname === '/api/chat', route => route.fulfill({ json: {
    complete: true,
    messages: LINES.map(([nick, text], i) => ({ id: i + 1, timestamp: START_MS + 580_000 + i * 1000, nick, flairs: '', text })),
  } }));
  await page.route('**/api/dgg/emotes', route => route.fulfill({ json: [
    { prefix: 'YEE', image: [{ url: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', width: 28, height: 28 }] },
  ] }));
  await page.goto(new URL('/watch/youtube/video1?t=600', page.url()).href);
  await page.locator('[data-combo]').waitFor();
  return opened;
}

const markedRows = page => page.locator('.msg-chat.chat-mark').evaluateAll(rows => rows.map(el => el.dataset.username ?? 'combo'));
const markedWords = page => page.locator('.msg-chat .chat-mark-name').allInnerTexts();

test('the list in the chat settings highlights users, words and phrases, and is remembered', async t => {
  const { page } = await openChat(t);
  assert.deepEqual(await markedRows(page), ['destiny']);
  await page.getByRole('button', { name: 'Chat settings' }).click();
  const field = page.getByLabel('Highlight users or words');
  await field.fill('Anna, world war, art, yee');
  await page.locator('[data-combo].chat-mark').waitFor();
  assert.deepEqual(await markedRows(page), ['anna', 'bert', 'cleo', 'destiny', 'combo']);
  assert.equal((await markedWords(page)).join('').replace(/\s+/g, ' '), 'annaworld war');

  await page.waitForFunction(() => localStorage.getItem('omnivods:guest-prefs:v1')?.includes('world war'));
  await page.reload();
  await page.locator('[data-combo]').waitFor();
  assert.deepEqual(await markedRows(page), ['anna', 'bert', 'cleo', 'destiny', 'combo']);
});

test('a clicked name takes over from the list until it is clicked again', async t => {
  const { page } = await openChat(t, { account: { ...user, preferences: { chatHighlights: 'anna' } } });
  assert.deepEqual(await markedRows(page), ['anna', 'bert', 'destiny']);
  const name = page.getByRole('button', { name: 'Emil:' });
  await name.click();
  await page.locator('[data-username="emil"].chat-mark').waitFor();
  assert.deepEqual(await markedRows(page), ['emil']);
  await name.click();
  await page.locator('[data-username="emil"].chat-mark').waitFor({ state: 'detached' });
  assert.deepEqual(await markedRows(page), ['anna', 'bert', 'destiny']);
});
