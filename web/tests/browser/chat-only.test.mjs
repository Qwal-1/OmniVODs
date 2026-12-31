import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from './app-page.mjs';

const START_MS = Date.UTC(2024, 4, 10, 18);
const HOUR = 3600_000;

/** Opens the page paused at a moment. Its clock runs, so every check starts from a standstill. */
async function openChat(t) {
  const { page } = await openApp(t, `/chat?t=${START_MS + 600_000}`);
  await page.getByText('message at 590s').waitFor();
  await page.getByRole('button', { name: 'Pause chat replay' }).click();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const playhead = async () => {
    await page.getByRole('button', { name: 'Copy link to current chat timestamp' }).click();
    return Number(new URL(await page.evaluate(() => navigator.clipboard.readText())).searchParams.get('t'));
  };
  /** How many seconds an action moves the playhead. */
  const moves = async action => {
    const before = await playhead();
    await action();
    return Math.round((await playhead() - before) / 1000);
  };
  return { page, playhead, moves };
}

test('chat alone can be paused, skipped through and sped up', async t => {
  const { page, moves } = await openChat(t);
  const press = name => () => page.getByRole('button', { name, exact: true }).click();
  assert.equal(await moves(press('Back 10 seconds')), -10);
  assert.equal(await moves(press('Forward 10 seconds')), 10);
  assert.equal(await moves(press('Back 5 minutes')), -300);
  assert.equal(await moves(press('Forward 30 seconds')), 30);
  await page.locator('body').click({ position: { x: 5, y: 400 } });
  assert.equal(await moves(() => page.keyboard.press('ArrowLeft')), -10);
  assert.equal(await moves(() => page.keyboard.press('Shift+ArrowRight')), 60);
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'Pause chat replay' }).waitFor();
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'Play chat replay' }).waitFor();

  await page.getByRole('button', { name: 'Replay speed 1x' }).click();
  await page.getByRole('group', { name: 'Replay speed' }).getByRole('button', { name: '4x' }).click();
  await page.getByRole('button', { name: 'Replay speed 4x' }).waitFor();
});

test('the line of the chat-only page moves within the day once it is let go', async t => {
  const { page, playhead } = await openChat(t);
  const requests = [];
  page.on('request', request => { if (request.url().includes('/api/chat')) requests.push(request.url()); });
  const day = await page.evaluate(ms => new Date(ms).setHours(0, 0, 0, 0), START_MS);
  const line = page.getByRole('slider', { name: 'Time of day' });
  const box = await line.boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 4, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, y, { steps: 5 });
  assert.equal(requests.length, 0, 'nothing loads while dragging');
  await page.mouse.up();
  assert.ok(Math.abs(await playhead() - day - 12 * HOUR) < 5 * 60_000);
});

test('the chat-only page opens its time window, chat settings and further skips', async t => {
  const { page, moves } = await openChat(t);
  await page.getByTitle('Jump to another date and time').click();
  await page.getByRole('dialog', { name: 'Jump to a date and time' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Chat settings', exact: true }).click();
  await page.getByText('Show timestamps').waitFor();
  await page.keyboard.press('Escape');

  for (const [title, side] of [['Align chat left', 'left'], ['Align chat right', 'right'], ['Full width', 'full']]) {
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: title }).click();
    await page.keyboard.press('Escape');
    const box = await page.locator('main').boundingBox();
    if (side !== 'right') assert.ok(box.x < 12, `${side} starts at ${box.x}`);
    if (side !== 'left') assert.ok(box.x + box.width > 1268, `${side} ends at ${box.x + box.width}`);
  }

  // As narrow as a popup. The bar has no room for the further skips, so the menu has them.
  for (const width of [300, 400]) {
    await page.setViewportSize({ width, height: 600 });
    assert.equal(await moves(async () => {
      await page.getByRole('button', { name: 'More', exact: true }).click();
      await page.getByRole('button', { name: 'Back 5 minutes' }).click();
      await page.keyboard.press('Escape');
    }), -300);
    const cutOff = await page.locator('.chat-only-bar button, .watch-bar button').evaluateAll(els => els
      .filter(el => el.getBoundingClientRect().width && (el.getBoundingClientRect().right > innerWidth + 0.5 || el.getBoundingClientRect().left < 0))
      .map(el => el.title));
    assert.deepEqual(cutOff, [], `at ${width}px`);
  }
});

test('dragging the edge of the chat-only page resizes chat, and a double-click resets it', async t => {
  const { page } = await openChat(t);
  const main = page.locator('main');
  const { width } = await main.boundingBox();
  const grip = await page.getByRole('separator').last().boundingBox();
  const at = [grip.x + grip.width / 2, grip.y + grip.height / 2];
  await page.mouse.move(...at);
  await page.mouse.down();
  await page.mouse.move(at[0] - 100, at[1], { steps: 4 });
  await page.mouse.up();
  assert.ok(Math.abs((await main.boundingBox()).width - (width - 200)) < 14);
  await page.getByRole('separator').last().dblclick();
  assert.equal((await main.boundingBox()).width, width);
});

test('without a time the chat-only page asks for one', async t => {
  const { page } = await openApp(t, '/chat');
  await page.getByRole('dialog', { name: 'Chat only' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Choose date and time' }).click();
  await page.getByRole('dialog', { name: 'Chat only' }).waitFor();
});
