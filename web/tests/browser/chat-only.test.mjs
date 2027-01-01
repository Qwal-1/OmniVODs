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
  assert.equal(await moves(press('Back 1 minute')), -60);
  assert.equal(await moves(press('Forward 1 minute')), 60);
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

test('the replay speed of chat alone is kept apart from the speed of videos', async t => {
  const { page } = await openChat(t);
  const videoSpeed = () => page.evaluate(() => localStorage.getItem('omnivods:playback-rate'));
  await page.evaluate(() => localStorage.setItem('omnivods:playback-rate', '1.5'));
  await page.reload();
  await page.getByRole('button', { name: 'Replay speed 1x' }).click();
  await page.getByRole('group', { name: 'Replay speed' }).getByRole('button', { name: '4x' }).click();
  assert.equal(await videoSpeed(), '1.5');
  await page.reload();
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

test('the chat-only page has its controls above chat, with the window for the time and the chat settings', async t => {
  const { page } = await openChat(t);
  const bar = await page.locator('.chat-only-bar').boundingBox();
  const chat = await page.locator('.chat-surface').boundingBox();
  assert.ok(bar.y + bar.height <= chat.y + 1, JSON.stringify({ bar, chat }));
  assert.deepEqual(await page.locator('.chat-only-play button').evaluateAll(els => els.map(el => el.getAttribute('aria-label'))),
    ['Back 1 minute', 'Back 10 seconds', 'Play chat replay', 'Forward 10 seconds', 'Forward 1 minute']);
  await page.getByTitle('Jump to another date and time').click();
  await page.getByRole('dialog', { name: 'Jump to a date and time' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Chat settings', exact: true }).click();
  await page.getByText('Show timestamps').waitFor();
});

test('buttons on the bar place chat left, right, in the middle or over the whole width', async t => {
  const { page } = await openChat(t);
  const place = async title => {
    const button = page.getByRole('button', { name: title });
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    const { x, width } = await page.locator('main').boundingBox();
    return { left: x, right: 1280 - x - width };
  };
  const left = await place('Align chat left');
  assert.ok(left.left < 12 && left.right > 300, JSON.stringify(left));
  const right = await place('Align chat right');
  assert.ok(right.right < 12 && right.left > 300, JSON.stringify(right));
  const middle = await place('Center chat');
  assert.ok(Math.abs(middle.left - middle.right) < 2, JSON.stringify(middle));
  const full = await place('Full width');
  assert.ok(full.left < 12 && full.right < 12, JSON.stringify(full));
  await place('Align chat right');
  await page.reload();
  assert.equal(await page.getByRole('button', { name: 'Align chat right' }).getAttribute('aria-pressed'), 'true');
});

test('the top bar of the chat-only page can be hidden and brought back', async t => {
  const { page } = await openChat(t);
  const pane = page.locator('main');
  const header = page.locator('header');
  // The bar slides, so wait until it has come to rest.
  const box = () => pane.evaluate(async el => {
    await Promise.all(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished.catch(() => {})));
    const { top, height } = el.getBoundingClientRect();
    return { top, height };
  });
  const before = await box();
  const bar = await header.boundingBox();
  await page.getByRole('button', { name: 'Hide top bar' }).click();
  await header.waitFor({ state: 'hidden' });
  const after = await box();
  assert.equal(after.top, 4);
  assert.ok(after.height >= before.height + bar.height - 4, JSON.stringify({ before, after, bar }));

  await page.reload();
  await page.getByRole('button', { name: 'Show top bar' }).waitFor();
  assert.equal(await header.isVisible(), false);
  // The bar is less tall on a phone and on a phone held sideways.
  for (const size of [{ width: 300, height: 600 }, { width: 700, height: 800 }, { width: 740, height: 360 }]) {
    await page.setViewportSize(size);
    assert.deepEqual(await box(), { top: 0, height: size.height });
  }
  await page.setViewportSize({ width: 300, height: 600 });
  await page.getByRole('button', { name: 'Show top bar' }).click();
  await header.waitFor();
  await page.setViewportSize({ width: 1280, height: 800 });
  assert.deepEqual(await box(), before);

  // Without a time there is no bar with the button, so the top bar stays.
  await page.getByRole('button', { name: 'Hide top bar' }).click();
  await page.goto(new URL('/chat', page.url()).href);
  await page.getByRole('dialog', { name: 'Chat only' }).waitFor();
  assert.equal(await header.isVisible(), true);
});

test('hiding the top bar works without browser storage', async t => {
  const { page } = await openChat(t);
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('blocked'); }; });
  await page.getByRole('button', { name: 'Hide top bar' }).click();
  await page.locator('header').waitFor({ state: 'hidden' });
});

test('every control of the chat-only page fits in a narrow window or panel', async t => {
  const { page } = await openChat(t);
  const problems = [];
  const check = async what => problems.push(...(await page.evaluate(() => {
    const pane = document.querySelector('main').getBoundingClientRect();
    const boxes = [...document.querySelectorAll('.chat-only-bar :is(button, input), .watch-bar :is(button, a)')]
      .map(el => ({ name: el.title, inPane: Boolean(el.closest('main')), box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width);
    return boxes.flatMap(({ name, inPane, box }, i) => {
      const cut = box.left < (inPane ? pane.left : 0) || box.right > (inPane ? pane.right : innerWidth) + 0.5;
      const on = boxes.slice(i + 1).find(({ box: b }) =>
        box.left < b.right - 1 && b.left < box.right - 1 && box.top < b.bottom - 1 && b.top < box.bottom - 1);
      return [...(cut ? [`${name} is cut off`] : []), ...(on ? [`${name} is on ${on.name}`] : [])];
    });
  })).map(problem => `${what}: ${problem}`));
  for (const width of [240, 400, 600, 690, 768]) {
    await page.locator('main').evaluate((el, px) => el.style.setProperty('--chat-only-width', `${px}px`), width);
    await check(`panel of ${width}px`);
  }
  for (const width of [300, 340, 400]) {
    await page.setViewportSize({ width, height: 600 });
    await check(`window of ${width}px`);
  }
  assert.deepEqual(problems, []);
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

test('chat alone keeps its play button on a phone', async t => {
  const { page } = await openApp(t, `/chat?t=${START_MS + 600_000}`);
  await page.getByText('message at 590s').waitFor();
  const phone = await page.context().browser().newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
  const touch = await phone.newPage();
  await touch.route(url => url.pathname.startsWith('/api/'), route => route.fulfill({ status: 404, json: {} }));
  await touch.goto(page.url());
  await touch.locator('.chat-only-play .player-eye').waitFor();
});
