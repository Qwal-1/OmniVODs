import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from './app-page.mjs';

const heading = page => page.getByRole('heading', { level: 1 });

test('an unknown address shows an error page that leads back to the library', async t => {
  const { page } = await openApp(t, '/no/such/page');
  await page.getByRole('heading', { name: "This page doesn't exist" }).waitFor();
  await page.getByRole('link', { name: 'Back to the library' }).click();
  await page.getByText('Budget debate night').first().waitFor();
});

test('a missing VOD is explained without the raw answer of the server', async t => {
  const { page } = await openApp(t, '/watch/youtube/nothere');
  await page.getByRole('heading', { name: "This VOD doesn't exist" }).waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(), /[{}]|not found|404/);
  assert.equal(await page.getByRole('button', { name: 'Try again' }).count(), 0);
});

test('a VOD that could not be loaded can be tried again', async t => {
  const { page } = await openApp(t, '/');
  let broken = true;
  await page.route('**/api/vods/yt*video1', route => (broken ? route.fulfill({ status: 403, json: { error: 'secret reason' } }) : route.fallback()));
  await page.goto(new URL('/watch/youtube/video1', page.url()).href);
  await page.getByRole('heading', { name: 'Something went wrong' }).waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(), /secret reason/);
  broken = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('heading', { name: 'Budget debate night' }).waitFor();
});

test('a page that breaks shows an error page', async t => {
  const { page } = await openApp(t, '/');
  await page.route('**/api/vods/yt*video1', route => route.fulfill({ json: { id: 'yt:video1', source: 'youtube', externalId: 'video1', chapters: 5 } }));
  await page.goto(new URL('/watch/youtube/video1', page.url()).href);
  await page.getByRole('heading', { name: 'Something went wrong' }).waitFor();
  assert.equal(await heading(page).count(), 1);
});

/** Opens a VOD whose chat answers with `answer()` until that returns nothing. */
async function openWithChatError(t, answer) {
  const { page } = await openApp(t, '/');
  const requests = [];
  await page.route(url => url.pathname === '/api/chat', route => {
    requests.push(Date.now());
    const failure = answer();
    return failure ? route.fulfill(failure) : route.fallback();
  });
  await page.goto(new URL('/watch/youtube/video1?t=600', page.url()).href);
  return { page, requests, notice: page.locator('.chat-notice') };
}

test('chat that could not be loaded says so and loads after trying again', async t => {
  let broken = true;
  const { page, notice } = await openWithChatError(t, () => broken && { status: 502, json: { error: 'upstream exploded' } });
  await notice.getByText("Chat couldn't be loaded").waitFor();
  assert.doesNotMatch(await notice.innerText(), /upstream|[{}]/);
  broken = false;
  await notice.getByRole('button', { name: 'Try again' }).click();
  await page.locator('.msg-user').first().waitFor();
  assert.equal(await notice.count(), 0);
});

test('chat waits as long as a busy server asks, then loads by itself', async t => {
  let busy = true;
  const { page, requests, notice } = await openWithChatError(t, () => busy && { status: 429, headers: { 'Retry-After': '6' }, json: { error: 'rate limit exceeded' } });
  await notice.getByText('Too many requests').waitFor();
  const button = notice.getByRole('button', { name: /^Try again in \d+ s$/ });
  await button.waitFor();
  assert.ok(await button.isDisabled());
  busy = false;
  const before = requests.length;
  await page.waitForTimeout(2500);
  assert.equal(requests.length, before, 'nothing may be asked for during the wait');
  await page.locator('.msg-user').first().waitFor({ timeout: 15_000 });
});
