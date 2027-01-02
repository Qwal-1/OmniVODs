import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from './app-page.mjs';

const START_MS = Date.UTC(2024, 4, 10, 18);
const texts = ['hello there OMG', 'OMG OMG OMG OMG OMG OMG', 'a longer message that wraps in a narrow chat panel', ...Array(40).fill('hi OMG again'), 'OMG', 'OMG'];
// One emote the way destiny.gg's stylesheet has them: fixed pixel sizes, with an offset inside messages.
const emoteCss = `.emote.OMG { background: linear-gradient(#f80, #08f); height: 32px; width: 32px; }
  .msg-chat .emote.OMG { margin-top: -32px; top: 8px; }`;

async function openChat(t, path = '/watch/youtube/video1?t=600', options) {
  const { page } = await openApp(t, '/', options);
  await page.route('**/emotes/emotes.css', route => route.fulfill({ contentType: 'text/css', body: emoteCss }));
  await page.route('**/api/dgg/emotes', route => route.fulfill({ json: [{ prefix: 'OMG', image: [{ url: '/x.png' }] }] }));
  await page.route('**/api/chat?*', route => route.fulfill({
    json: { complete: true, messages: texts.map((text, i) => ({ id: i + 1, timestamp: START_MS + 590_000 + i, nick: `v${i}`, flairs: '', text })) },
  }));
  await page.goto(new URL(path, page.url()).href);
  await page.locator('.msg-user .emote').first().waitFor();
  return page;
}

/** What the viewer sees, so with the zoom. */
const sizes = page => page.evaluate(() => {
  const zoom = el => el.currentCSSZoom;
  const text = document.querySelector('.msg-user');
  const scroller = document.querySelector('.chat-scroller');
  const box = selector => Math.round(document.querySelector(selector).getBoundingClientRect().height);
  return {
    text: parseFloat(getComputedStyle(text).fontSize) * zoom(text),
    emote: box('.msg-user .emote'),
    comboEmote: box('.msg-emote .emote'),
    sideways: scroller.scrollWidth - scroller.clientWidth,
    fromEnd: Math.round(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight),
  };
});

/** How far the middle of an emote is below the middle of the word before it, and how far it reaches into the message above. */
const placement = page => page.evaluate(() => {
  const emote = [...document.querySelectorAll('.msg-user')].find(row => row.textContent.includes('hi OMG')).querySelector('.emote');
  const word = document.createRange();
  word.selectNodeContents(emote.previousSibling.previousSibling);
  const middle = ({ top, bottom }) => (top + bottom) / 2;
  const box = emote.getBoundingClientRect();
  const above = emote.closest('.msg-user').previousElementSibling.getBoundingClientRect();
  return { low: middle(box) - middle(word.getBoundingClientRect()), into: above.bottom - box.top };
});

test('text and emotes start at the size of destiny.gg and have separate settings that are kept', async t => {
  const page = await openChat(t);
  assert.deepEqual(await sizes(page), { text: 14, emote: 32, comboEmote: 32, sideways: 0, fromEnd: 0 });

  const openSettings = () => page.getByRole('button', { name: 'Chat settings' }).click();
  const font = page.getByRole('slider', { name: 'Font size' });
  const emote = page.getByRole('slider', { name: 'Emote size' });
  await openSettings();
  assert.deepEqual([await font.inputValue(), await emote.inputValue()], ['100', '100']);
  await font.fill('150');
  await page.waitForTimeout(500);
  assert.deepEqual(await sizes(page), { text: 21, emote: 32, comboEmote: 32, sideways: 0, fromEnd: 0 });
  await emote.fill('200');
  await page.waitForTimeout(500);
  const big = { text: 21, emote: 64, comboEmote: 64, sideways: 0, fromEnd: 0 };
  assert.deepEqual(await sizes(page), big);

  await page.reload();
  await page.locator('.msg-user .emote').first().waitFor();
  assert.deepEqual(await sizes(page), big);

  await openSettings();
  await page.getByRole('button', { name: 'Reset emote size' }).click();
  assert.deepEqual([await font.inputValue(), await emote.inputValue()], ['150', '100']);
  await page.getByRole('button', { name: 'Reset font size' }).click();
  assert.equal((await sizes(page)).text, 14);
  const lines = page.getByRole('slider', { name: 'Visible chat lines' });
  await lines.fill('50');
  await page.getByRole('button', { name: 'Reset visible chat lines' }).click();
  assert.equal(await lines.inputValue(), '180');
});

test('emotes stay level with the text and off the message above at every mix of sizes', async t => {
  const page = await openChat(t);
  await page.getByRole('button', { name: 'Chat settings' }).click();
  for (const [font, emote] of [[100, 100], [100, 105], [100, 200], [80, 200], [200, 200], [105, 100], [200, 100], [200, 80], [50, 300], [300, 300], [300, 50]]) {
    await page.getByRole('slider', { name: 'Font size' }).fill(`${font}`);
    await page.getByRole('slider', { name: 'Emote size' }).fill(`${emote}`);
    const { low, into } = await placement(page);
    const scale = font / 100;
    assert.ok(Math.abs(low / scale) < 3.5, `${font}/${emote}: ${low / scale} below the word`);
    assert.ok(into / scale <= 1, `${font}/${emote}: ${into / scale} into the message above`);
  }
});

test('large emotes that wrap do not cover each other', async t => {
  const page = await openChat(t);
  await page.getByRole('button', { name: 'Chat settings' }).click();
  for (const [font, emote] of [[150, 150], [300, 300], [100, 300], [50, 300]]) {
    await page.getByRole('slider', { name: 'Font size' }).fill(`${font}`);
    await page.getByRole('slider', { name: 'Emote size' }).fill(`${emote}`);
    const { lines, overlap } = await page.evaluate(() => {
      const row = [...document.querySelectorAll('.msg-user')].find(el => el.querySelectorAll('.emote').length === 6);
      const boxes = [...row.querySelectorAll('.emote')].map(el => el.getBoundingClientRect());
      const tops = [...new Set(boxes.map(box => Math.round(box.top)))];
      return { lines: tops.length, overlap: Math.max(...tops.slice(1).map((top, i) => tops[i] + boxes[0].height - top)) };
    });
    assert.ok(lines > 1, `${font}/${emote} wraps`);
    assert.ok(overlap <= 1, `${font}/${emote}: ${overlap}px`);
  }
});

test('a wide chat has larger text, like on destiny.gg', async t => {
  const page = await openChat(t, `/chat?t=${START_MS + 600_000}`);
  const widths = [];
  for (const width of [699, 701, 1299, 1301]) {
    await page.evaluate(px => {
      const scroller = document.querySelector('.chat-scroller');
      scroller.style.cssText = `position: fixed; inset: 0 auto 0 0; width: ${px}px`;
    }, width);
    widths.push((await sizes(page)).text);
  }
  assert.deepEqual(widths, [14, 15, 15, 17]);
});

test('Chat only and the watch page keep separate sizes', async t => {
  const page = await openChat(t);
  const go = async path => {
    await page.goto(new URL(path, page.url()).href);
    await page.locator('.msg-user .emote').first().waitFor();
    await page.getByRole('button', { name: 'Chat settings' }).click();
  };
  const size = name => page.getByRole('slider', { name });
  const both = async () => [await size('Font size').inputValue(), await size('Emote size').inputValue()];
  const watch = '/watch/youtube/video1?t=600';
  const chatOnly = `/chat?t=${START_MS + 600_000}`;
  await go(watch);
  await size('Font size').fill('150');
  await size('Emote size').fill('200');
  await page.waitForTimeout(500);
  await go(chatOnly);
  assert.deepEqual(await both(), ['100', '100']);
  await size('Font size').fill('75');
  await page.waitForTimeout(500);
  await go(watch);
  assert.deepEqual(await both(), ['150', '200']);
  await go(chatOnly);
  assert.deepEqual(await both(), ['75', '100']);
});

test('a finger on a size slider shows chat too', async t => {
  const page = await openChat(t, undefined, { device: { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } } });
  await page.getByRole('button', { name: 'Chat settings' }).click();
  const box = await page.getByRole('slider', { name: 'Emote size' }).boundingBox();
  const touch = await page.context().newCDPSession(page);
  const send = (type, x) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: box.y + box.height / 2 }] });
  const lines = page.getByRole('slider', { name: 'Visible chat lines' });
  await send('touchStart', box.x + box.width * 0.2);
  for (const part of [0.3, 0.4, 0.5]) await send('touchMove', box.x + box.width * part);
  await lines.waitFor({ state: 'hidden' });
  assert.ok((await sizes(page)).emote > 32);
  await send('touchEnd');
  await lines.waitFor();
});

test('Android TV keeps its own text size', async t => {
  const account = { id: 'user1', displayName: 'Test user', provider: 'dgg', isAdmin: false, preferences: { chatFontSize: 200, chatEmoteSize: 200 } };
  const page = await openChat(t, '/watch/youtube/video1?t=600&tv=1', { account });
  const { text, emote } = await sizes(page);
  assert.ok(text < 20, `${text}`);
  assert.equal(emote, 32);
});

test('only the slider stays over the chat while a size is dragged', async t => {
  const page = await openChat(t);
  await page.getByRole('button', { name: 'Chat settings' }).click();
  const slider = name => page.getByLabel(name, { exact: true });
  const title = page.getByText('Chat Settings', { exact: true });
  const grab = async name => {
    const box = await slider(name).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    return box;
  };
  for (const [name, other] of [['Font size', 'Emote size'], ['Emote size', 'Font size']]) {
    const box = await grab(name);
    await page.mouse.move(box.x + box.width * 0.9, box.y + 200);
    await title.waitFor({ state: 'hidden' });
    assert.equal(await slider(name).isVisible(), true);
    assert.equal(await slider(other).isVisible(), false);
    const size = await sizes(page);
    assert.ok(name === 'Font size' ? size.text > 28 : size.emote > 64, `${name} changes during the drag`);
    await page.mouse.up();
    await title.waitFor();
    assert.equal(await slider(other).isVisible(), true);
  }
  await grab('Visible chat lines');
  await page.waitForTimeout(100);
  assert.equal(await title.isVisible(), true);
  await page.mouse.up();
});

test('the settings scroll inside the rounded corners of their menu, and the last one can be reached', async t => {
  const page = await openChat(t);
  await page.getByRole('button', { name: 'Chat settings' }).click();
  const read = () => page.evaluate(() => {
    const menu = document.querySelector('.chat-settings');
    const scroller = [menu, ...menu.querySelectorAll('*')].find(el => el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY === 'auto');
    const outer = menu.getBoundingClientRect();
    const inner = scroller.getBoundingClientRect();
    const radius = parseFloat(getComputedStyle(menu).borderRadius);
    // How far a corner of the scrollbar is from the middle of the menu's rounded corner.
    const reach = gap => Math.hypot(radius - (outer.right - inner.right), Math.max(0, radius - gap));
    return { radius, top: reach(inner.top - outer.top), bottom: reach(outer.bottom - inner.bottom) };
  });
  const { radius, top, bottom } = await read();
  assert.ok(top <= radius && bottom <= radius, `corners at ${top} and ${bottom} of ${radius}`);

  const last = page.getByRole('button', { name: 'Set custom UTC start' });
  await page.getByRole('slider', { name: 'Font size' }).hover();
  await page.mouse.wheel(0, 5000);
  await page.waitForTimeout(300);
  const fade = await page.evaluate(() => {
    const scroller = document.querySelector('.chat-settings-body');
    return scroller.getBoundingClientRect().bottom - parseFloat(getComputedStyle(scroller, '::after').height);
  });
  const box = await last.boundingBox();
  assert.ok(box.y + box.height <= fade + 1, 'the last setting is clear of the fade');
  assert.equal(await page.getByRole('button', { name: 'Close chat settings' }).isVisible(), true);
});
