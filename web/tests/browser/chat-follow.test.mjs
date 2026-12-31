import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from './app-page.mjs';

const START_MS = Date.UTC(2024, 4, 10, 18);
const messages = Array.from({ length: 80 }, (_, i) => ({
  id: i + 1,
  timestamp: START_MS + 500_000 + i * 1000,
  nick: `user${i}`,
  flairs: '',
  text: `message ${i} ${'that takes more lines in a narrow window '.repeat(1 + (i % 4))}`,
}));

/** Opens chat at a standstill, so that only the size changes. */
async function openChat(t, path) {
  const { page } = await openApp(t, '/');
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.route('**/api/chat?*', route => route.fulfill({ json: { complete: true, messages } }));
  await page.goto(new URL(path, page.url()).href);
  await list(page).getByText('message 79 ').waitFor();
  const pause = page.getByRole('button', { name: 'Pause chat replay' });
  if (path.startsWith('/chat')) await pause.click();
  await page.waitForTimeout(300);
  return page;
}

// A clip has the watch page behind it, so the last chat is the one in front.
const list = page => page.locator('.dgg-scroll', { has: page.locator('.msg-chat') }).last();
const toBottom = page => list(page).evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight);
const topMessage = page => list(page).evaluate(el => {
  const top = el.getBoundingClientRect().top;
  const first = [...el.querySelectorAll('.msg-chat')].find(row => row.getBoundingClientRect().bottom > top + 1);
  return Number(first.textContent.match(/message (\d+)/)[1]);
});
const settle = page => page.waitForTimeout(250);

for (const [name, path] of [['chat-only page', `/chat?t=${START_MS + 600_000}`], ['player page', '/watch/youtube/video1?t=600'], ['clip page', '/clip/youtube/video1?t=600-640']]) {
  test(`chat keeps following the newest message when the ${name} changes size`, async t => {
    const page = await openChat(t, path);
    const problems = [];
    for (const [width, height] of [[600, 800], [320, 800], [320, 500], [700, 360], [1000, 800], [320, 800], [1000, 800]]) {
      await page.setViewportSize({ width, height });
      await settle(page);
      const rest = await toBottom(page);
      if (rest > 2 || await page.getByText('More messages below').count()) problems.push(`${width}x${height}: ${rest}px from the newest message`);
    }
    assert.deepEqual(problems, []);
  });

  test(`chat that was scrolled up stays put when the ${name} changes size`, async t => {
    const page = await openChat(t, path);
    await list(page).hover();
    await page.mouse.wheel(0, -700);
    await page.getByText('More messages below').waitFor();
    await settle(page);
    const before = await topMessage(page);
    for (const width of [600, 320, 1000]) {
      await page.setViewportSize({ width, height: 800 });
      await settle(page);
      const now = await topMessage(page);
      assert.ok(Math.abs(now - before) <= 2, `at ${width}px message ${now} is on top instead of ${before}`);
      assert.equal(await page.getByText('More messages below').count(), 1, `at ${width}px`);
    }
  });
}

test('chat keeps following when its panel is moved, dragged or given the place of the top bar', async t => {
  const page = await openChat(t, `/chat?t=${START_MS + 600_000}`);
  const problems = [];
  const check = async what => {
    await settle(page);
    const rest = await toBottom(page);
    if (rest > 2 || await page.getByText('More messages below').count()) problems.push(`${what}: ${rest}px`);
  };
  for (const name of ['Full width', 'Align chat left', 'Hide top bar', 'Show top bar']) {
    await page.getByRole('button', { name }).click();
    await check(name);
  }
  const grip = await page.getByRole('separator').last().boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x - 400, grip.y, { steps: 8 });
  await check('dragged narrow');
  await page.mouse.move(grip.x + 100, grip.y, { steps: 8 });
  await page.mouse.up();
  await check('dragged wide');
  assert.deepEqual(problems, []);
});

test('scrolling up while the size changes still pauses chat', async t => {
  const page = await openChat(t, `/chat?t=${START_MS + 600_000}`);
  await list(page).hover();
  await Promise.all([page.mouse.wheel(0, -900), page.setViewportSize({ width: 700, height: 800 })]);
  await settle(page);
  await page.getByText('More messages below').waitFor();
  assert.ok(await toBottom(page) > 48);
});
