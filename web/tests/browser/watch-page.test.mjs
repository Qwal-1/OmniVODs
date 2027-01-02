import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, user, vods } from './app-page.mjs';

/** Waits until the video, the page and chat are all at this moment. */
async function waitForPosition(page, sec, label) {
  await page.waitForFunction(expected => window.fakePlayer?.position === expected, sec);
  await page.getByTitle(`Copy link at current timestamp (${label})`).waitFor();
  // Chat runs two seconds behind by default, so the newest line is the one before this moment.
  await page.waitForFunction(expected => {
    const lines = [...document.querySelectorAll('.msg-chat')];
    return lines.at(-1)?.textContent.includes(expected);
  }, `message at ${sec - 10}s`);
}

test('opening a VOD shows its title, chat and chapters', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  await page.getByRole('heading', { name: 'Budget debate night' }).waitFor();
  await waitForPosition(page, 600, '10:00');
  await page.getByRole('button', { name: 'Chapters (2)' }).click();
  await page.getByRole('link', { name: /Opening the budget/ }).waitFor();
  await page.getByRole('link', { name: /Audience questions/ }).waitFor();
});

test('the chapter lid opens over chat and closes again', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  await waitForPosition(page, 600, '10:00');
  const lid = page.getByRole('button', { name: 'Chapters (2)' });
  const list = page.getByPlaceholder('Find a chapter');
  await lid.click();
  await list.fill('audience');
  await page.getByRole('link', { name: /Opening the budget/ }).waitFor({ state: 'detached' });
  // The playing chapter is filtered away, so there is a way back to it.
  await page.getByRole('button', { name: 'Current chapter' }).click();
  await page.locator('a[aria-current]', { hasText: 'Opening the budget' }).waitFor();
  // The list moves on with playback.
  await page.evaluate(() => { window.fakePlayer.position = 3700; });
  await page.locator('a[aria-current]', { hasText: 'Audience questions' }).waitFor();
  await lid.click();
  await list.waitFor({ state: 'detached' });
});

test('the last chapter scrolls clear of the button to the current one', async t => {
  const { page } = await openApp(t, '/');
  const chapters = Array.from({ length: 26 }, (_, i) => ({
    ...vods[0].chapters[0], id: i + 1, position: i + 1, startSec: i * 270, topic: `Chapter number ${i + 1}`,
  }));
  await page.route('**/api/vods/yt%3Avideo1', route => route.fulfill({ json: { ...vods[0], chapters, chapterCount: 26 } }));
  await page.goto(new URL('/watch/youtube/video1?t=600', page.url()).href);
  await page.getByRole('button', { name: 'Chapters (26)' }).click();
  const rows = page.locator('.chapter-rows');
  const current = page.getByRole('button', { name: 'Current chapter' });
  for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(size);
    await rows.hover();
    const before = await rows.evaluate(el => el.scrollHeight);
    await page.mouse.wheel(0, 9000);
    await current.waitFor();
    await page.waitForFunction(() => {
      const el = document.querySelector('.chapter-rows');
      return el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
    });
    const last = await rows.locator('.chapter-row').last().boundingBox();
    const button = await current.boundingBox();
    assert.ok(last.y + last.height <= button.y, `covered by ${last.y + last.height - button.y}px at ${size.width}px`);
    // The button comes and goes without moving the list.
    assert.equal(await rows.evaluate(el => el.scrollHeight), before);
    await current.click();
    await current.waitFor({ state: 'detached' });
  }
});

test('the scrollbar of the chapter list stays inside its rounded corners', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  await page.getByRole('button', { name: 'Chapters (2)' }).click();
  const { radius, reach } = await page.locator('.chapter-rows').evaluate(el => {
    const style = getComputedStyle(el);
    const radius = parseFloat(style.borderRadius);
    // The scrollbar is inside the border, so this is from its corner to the middle of the rounded corner.
    return { radius, reach: Math.hypot(radius - parseFloat(style.borderRightWidth), radius - parseFloat(style.borderTopWidth)) };
  });
  assert.ok(reach <= radius, `${reach} of ${radius}`);
});

test('the whole lid opens the chapters, except its other buttons', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  await waitForPosition(page, 600, '10:00');
  const list = page.getByPlaceholder('Find a chapter');
  await page.locator('.lid-row').getByText('Politics').click();
  await list.waitFor();
  await page.getByTitle('Time left in this chapter').click();
  await list.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Next chapter' }).click();
  await waitForPosition(page, 3600, '1:00:00');
  assert.equal(await list.count(), 0);
  await page.getByRole('button', { name: 'Chapters (2)' }).press('Enter');
  await list.waitFor();
});

for (const [name, delayMs, offBySec] of [
  ['while YouTube still reports the old position', 1500, 0],
  ['when YouTube lands just before it', 0, -0.2],
]) {
  test(`the next chapter stays the current one ${name}`, async t => {
    const { page } = await openApp(t, '/watch/youtube/video1?t=600');
    await waitForPosition(page, 600, '10:00');
    await page.evaluate(([delay, offBy]) => {
      window.fakePlayer.playVideo();
      window.fakePlayer.seekTo = function (sec) { setTimeout(() => { this.position = sec + offBy; }, delay); };
      const lid = document.querySelector('.lid-title');
      window.chaptersShown = [];
      new MutationObserver(() => window.chaptersShown.push(lid.getAttribute('aria-label')))
        .observe(lid, { attributeFilter: ['aria-label'] });
    }, [delayMs, offBySec]);
    await page.getByRole('button', { name: 'Next chapter' }).click();
    await page.waitForFunction(() => window.fakePlayer.position > 3000);
    await page.waitForTimeout(600);
    assert.deepEqual(await page.evaluate(() => window.chaptersShown), ['Chapters (2), now: Audience questions']);
  });
}

test('the colour themes have their own button in the top bar', async t => {
  const { page } = await openApp(t, '/watch/youtube/video5');
  await page.setViewportSize({ width: 360, height: 740 });
  await page.getByRole('button', { name: 'Theme and colours' }).click();
  await page.getByRole('button', { name: 'Mint' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.palette === 'mint');
  await page.keyboard.press('Escape');
  // A phone keeps the other player in the menu, so the title has room.
  await page.getByRole('button', { name: 'More', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'Mint' }).count(), 0);
  await page.getByRole('button', { name: 'Switch to Kick' }).click();
  await page.waitForURL(/kick/);
});

test('clicking a name highlights that user in the theme colour, without a bar above chat', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  const chat = page.locator('.chat-surface');
  const row = chat.locator('[data-username="viewer5"]').last();
  const name = row.getByRole('button', { name: 'viewer5:' });
  const marked = chat.locator('.chat-mark');
  await name.waitFor();
  const top = await chat.evaluate(el => el.firstElementChild.className);

  const cleared = async clear => {
    await name.click();
    await marked.first().waitFor();
    assert.deepEqual(await marked.evaluateAll(rows => [...new Set(rows.map(el => el.dataset.username))]), ['viewer5']);
    assert.equal(await chat.evaluate(el => el.firstElementChild.className), top, 'nothing may appear above the messages');
    await clear();
    await marked.first().waitFor({ state: 'detached' });
  };
  await cleared(() => name.click());
  await cleared(() => page.keyboard.press('Escape'));
  await cleared(() => chat.locator('[data-username="viewer4"] .text').last().click());

  await name.click();
  const edge = () => row.evaluate(el => getComputedStyle(el).borderLeftColor);
  const before = await edge();
  await page.evaluate(() => { document.documentElement.dataset.palette = 'rose'; });
  assert.notEqual(await edge(), before);
});

test('two users highlighted together have different colours and edges in every theme', async t => {
  const { page } = await openApp(t, '/');
  const start = Date.UTC(2024, 4, 10, 18);
  await page.route(url => url.pathname === '/api/chat', route => route.fulfill({ json: { complete: true, messages: [
    { id: 1, timestamp: start + 590_000, nick: 'Anna', flairs: '', text: 'hello' },
    { id: 2, timestamp: start + 595_000, nick: 'Bert', flairs: '', text: '@Anna hi there' },
  ] } }));
  await page.goto(new URL('/watch/youtube/video1?t=600', page.url()).href);
  await page.locator('[data-username="bert"]').getByRole('button', { name: 'Anna', exact: true }).click();
  await page.locator('.chat-mark').nth(1).waitFor();
  const looks = await page.evaluate(() => {
    const root = document.documentElement;
    const look = nick => {
      const style = getComputedStyle(document.querySelector(`[data-username="${nick}"]`));
      return [style.borderLeftColor, style.backgroundColor, style.borderLeftStyle];
    };
    return ['blue-violet', 'black', 'midnight', 'sky', 'peach', 'lilac', 'mint', 'rose'].flatMap(palette => [true, false].map(dark => {
      root.dataset.palette = palette;
      root.classList.toggle('dark', dark);
      return [palette, look('anna'), look('bert')];
    }));
  });
  for (const [palette, anna, bert] of looks) anna.forEach((value, i) => assert.notEqual(value, bert[i], palette));
});

test('the card of a user opens on a right-click and highlights that user', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  const name = page.locator('.chat-surface [data-username="viewer5"]').last().getByRole('button', { name: 'viewer5:' });
  const card = page.getByRole('dialog', { name: 'Recent messages from viewer5' });
  await name.click({ button: 'right' });
  await card.waitFor();
  const box = await card.boundingBox();
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1280 && box.y + box.height <= 800, JSON.stringify(box));
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'detached' });
  await name.click({ button: 'right' });
  await card.getByRole('button', { name: 'Highlight' }).click();
  await card.waitFor({ state: 'detached' });
  await page.locator('.chat-mark').first().waitFor();
});

test('the player fits its frame exactly, so nothing of the video is cut off', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  const frame = page.locator('.watch-video iframe');
  await frame.waitFor();
  for (const [width, height] of [[1920, 950], [1441, 903], [390, 844]]) {
    await page.setViewportSize({ width, height });
    const [inner, outer] = await frame.evaluate(el => [el, el.parentElement].map(item => item.getBoundingClientRect().toJSON()));
    for (const side of ['left', 'top', 'right', 'bottom']) {
      assert.ok(Math.abs(outer[side] - inner[side]) < 0.1, `${side} at ${width}`);
    }
  }
});

test('the bookmark on the chapter lid has the number of chapters, and rolls up while the list is open', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  const cloth = page.locator('.ribbon-cloth');
  await cloth.waitFor();
  assert.equal(await cloth.innerText(), '2');
  await cloth.locator('.ribbon-list').waitFor();
  assert.equal(await page.locator('.lid-ribbon').getAttribute('title'), '2 chapters');
  await page.getByRole('button', { name: 'Chapters (2), now: Opening the budget' }).waitFor();
  const rolled = amount => page.waitForFunction(
    expected => getComputedStyle(document.querySelector('.lid-ribbon')).getPropertyValue('--rolled') === expected, amount);
  await rolled('0');
  await cloth.click();
  await page.getByPlaceholder('Find a chapter').waitFor();
  await rolled('1');
  await page.locator('.lid-name').click();
  await rolled('0');
});

test('without chapters the lid is one line that still opens, and the list says why it is empty', async t => {
  const { page } = await openApp(t, '/watch/youtube/video2');
  const lid = page.getByRole('button', { name: 'No chapters yet' });
  await lid.waitFor();
  assert.equal(await page.locator('.lid-title').count(), 0);
  assert.equal(await page.locator('.ribbon-cloth').innerText(), '');
  const reason = page.getByText('They show up here once LWOD has them for this VOD.');
  await page.locator('.lid-ribbon').click();
  await reason.waitFor();
  assert.equal(await lid.getAttribute('aria-expanded'), 'true');
  await lid.click();
  await reason.waitFor({ state: 'detached' });
});

test('the time left always shows, and gives up its last word before the category gets shorter', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600', { device: { viewport: { width: 1920, height: 1080 } } });
  await page.locator('.lid-left').waitFor();
  const chat = page.locator('.watch-side');
  assert.equal(await chat.evaluate(el => el.clientWidth), 300, 'the default width at 1080p');
  await page.evaluate(() => {
    document.querySelector('.lid-about .chapter-tag > span').textContent = 'Clicking Links';
    document.querySelector('.lid-left > span').lastChild.textContent = '1h 45m';
  });
  const measure = () => page.evaluate(() => {
    const [tag, left, time, buttons, name, ribbon] = ['.lid-about .chapter-tag', '.lid-left', '.lid-left > span', '.lid-buttons', '.lid-name', '.lid-ribbon']
      .map(s => document.querySelector(s).getBoundingClientRect());
    const word = document.createRange();
    word.selectNode(document.querySelector('.lid-left').lastChild);
    const text = document.querySelector('.lid-about .chapter-tag > span');
    return {
      time: time.left >= tag.right && time.width > 30 && time.right <= Math.min(left.right, buttons.left) + 0.5 && time.bottom <= left.bottom + 0.5,
      word: word.getBoundingClientRect().top < left.bottom,
      category: text.scrollWidth <= text.clientWidth,
      name: name.right <= ribbon.left,
    };
  });
  for (const [width, word, category] of [[180, false, true], [210, true, true], [240, false, false], [300, false, false], [330, false, true], [370, true, true], [430, true, true], [560, true, true]]) {
    await chat.evaluate((el, px) => el.style.setProperty('--chat-width', `${px}px`), width);
    assert.deepEqual(await measure(), { time: true, word, category, name: true }, `chat of ${width}px`);
  }
});

test('the current chapter can be unpinned from chat, and always shows above the list', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  const unpin = page.getByRole('button', { name: 'Unpin chapter from chat' });
  const pin = page.getByRole('button', { name: 'Pin chapter above chat' });
  const bookmark = page.getByRole('button', { name: 'Chapters (2)', exact: true });
  const title = page.getByRole('button', { name: 'Chapters (2), now: Opening the budget' });
  const search = page.getByPlaceholder('Find a chapter');
  const height = expected => page.waitForFunction(
    full => (document.querySelector('.chapter-lid').offsetHeight > 0) === full, expected);
  await page.getByRole('button', { name: 'Chat settings' }).click();
  await page.getByText('Chat Settings', { exact: true }).waitFor();
  const spot = await unpin.boundingBox();
  await unpin.click();
  await height(false);
  assert.equal(await page.getByText('Chat Settings', { exact: true }).count(), 0);
  assert.ok(await title.evaluate(el => Boolean(el.closest('[inert]'))), 'nothing in the hidden bar can be reached');
  await page.reload();
  await bookmark.waitFor();
  await height(false);
  await bookmark.click();
  await search.waitFor();
  await page.waitForFunction(() => document.querySelector('.lid-fold').offsetHeight > 40);
  const inList = await pin.boundingBox();
  assert.ok(Math.abs(inList.x - spot.x) < 1 && Math.abs(inList.width - spot.width) < 1, 'the pin is in the same spot');
  await title.click();
  await height(false);
  await bookmark.click();
  await pin.click();
  await unpin.click();
  await pin.click();
  assert.ok(await search.isVisible(), 'the pin leaves the list open');
  await title.click();
  await search.waitFor({ state: 'detached' });
  await height(true);
});

test('on a phone held sideways the chapter name is one line, and the chat settings move chat', async t => {
  const device = { viewport: { width: 802, height: 284 }, hasTouch: true, isMobile: true };
  const { page } = await openApp(t, '/watch/youtube/video1?t=600', { device });
  await page.locator('.lid-name > span').evaluate(el => { el.textContent = 'A very long name of a chapter that needs several lines'; });
  assert.ok(await page.locator('.chapter-lid').evaluate(el => el.offsetHeight) <= 52);
  const [name, buttons, ribbon] = await Promise.all(['.lid-name', '.lid-buttons', '.lid-ribbon'].map(s => page.locator(s).boundingBox()));
  assert.ok(name.x + name.width <= ribbon.x && buttons.x + buttons.width <= ribbon.x);
  await page.locator('.lid-about .chapter-tag > span').evaluate(el => { el.textContent = 'Clicking Links'; });
  await page.locator('.lid-left > span').evaluate(el => { el.lastChild.textContent = '1h 45m'; });
  const [left, tag] = await Promise.all(['.lid-left', '.lid-about .chapter-tag'].map(s => page.locator(s).boundingBox()));
  assert.ok(tag.width > 30 && left.x >= tag.x + tag.width && left.x + left.width <= buttons.x, 'the category gets shorter, not the time left');
  await page.getByRole('button', { name: 'Chat settings' }).click();
  await page.getByRole('switch', { name: 'Chat on the left' }).click();
  await page.waitForFunction(() => document.querySelector('.watch-side').getBoundingClientRect().x === 0);
});

test('the chapter lid is a calm curve at every size and can be straight', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  const edge = page.locator('.lid-edge');
  await edge.waitFor({ state: 'attached' });
  const depth = () => edge.evaluate(el => el.getBoundingClientRect().height);
  const chat = page.locator('.watch-side');
  for (const width of [300, 400, 560]) {
    await chat.evaluate((el, px) => el.style.setProperty('--chat-width', px), `${width}px`);
    assert.ok(await depth() >= 7 && await depth() <= 8, `${await depth()} at a chat of ${width}`);
  }
  await chat.evaluate(el => el.style.setProperty('--chat-width', '240px'));
  assert.equal(await depth(), 5, 'flatter on a very narrow chat');
  for (const width of [360, 430]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await depth() >= 6 && await depth() <= 8, `${await depth()} at ${width}`);
  }
  await page.evaluate(() => document.querySelector('.watch-side').style.setProperty('--lid-depth', '0px'));
  assert.ok(await depth() > 0 && await depth() < 1, 'without a height the line would not be drawn');
});

/** Opens the VOD with a heatmap, which the server can switch off. */
async function openWithHeatmap(t, size) {
  const { page } = await openApp(t, '/');
  const start = Date.UTC(2024, 4, 10, 18);
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: null, providers: [], defaults: { chatActivity: true } } }));
  await page.route('**/chat-activity?*', route => route.fulfill({ json: {
    intervals: Array.from({ length: 480 }, (_, i) => ({ start: start + i * 15_000, messages: 5 + i % 40, selected: 0, top: [] })),
    available: [], reactionsPending: [], pending: false, generate: false, automatic: false, covered: [start],
  } }));
  await page.setViewportSize(size);
  await page.goto(new URL('/watch/youtube/video1?t=600', page.url()).href);
  return page;
}

test('the heatmap settings are in the settings menu', async t => {
  const page = await openWithHeatmap(t, { width: 1280, height: 800 });
  await page.locator('.activity-plot').waitFor();
  assert.equal(await page.getByTitle('Heatmap').count(), 0, 'the bar must not have a button for it');
  await page.getByTitle('Player settings').click();
  await page.getByTitle('Heatmap').click();
  await page.locator('.activity-settings').getByRole('switch').first().click();
  await page.locator('.activity-plot').waitFor({ state: 'detached' });
  // Escape goes back to the menu first.
  await page.keyboard.press('Escape');
  await page.getByLabel('Heatmap Off').waitFor();
});

test('on an upright phone the heatmap grows along with the large buttons', async t => {
  const page = await openWithHeatmap(t, { width: 390, height: 844 });
  const height = expected => page.waitForFunction(
    px => document.querySelector('.activity-plot')?.getBoundingClientRect().height === px, expected, { timeout: 8000 });
  const below = () => page.locator('.chapter-lid').evaluate(el => el.getBoundingClientRect().top);
  await height(38);
  const paused = await below();
  await page.evaluate(() => window.fakePlayer.playVideo());
  await height(8);
  assert.equal(await below(), paused, 'the page must not move');
  await page.evaluate(() => window.fakePlayer.pauseVideo());
  await height(38);
});

test('a button on the chapter lid moves chat to the other side, and the menu does not repeat it', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600', { device: { viewport: { width: 1600, height: 700 } } });
  await waitForPosition(page, 600, '10:00');
  const chatLeft = () => page.locator('aside').evaluate(el => el.getBoundingClientRect().left);
  assert.ok(await chatLeft() > 100);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('link', { name: 'LWOD sheet' }).waitFor();
  assert.equal(await page.locator('.watch-menu').getByText('Move chat').count(), 0);
  await page.keyboard.press('Escape');
  await page.locator('.watch-menu').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Move chat to left side' }).click();
  assert.ok(await chatLeft() < 100);
});

test('the button that moves chat is in the chat settings instead where the chapter lid is narrow', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600', { device: { viewport: { width: 1920, height: 1080 } } });
  const button = page.getByRole('button', { name: 'Move chat to left side' });
  const choice = page.getByRole('switch', { name: 'Chat on the left' });
  await page.getByRole('button', { name: 'Chat settings' }).click();
  await choice.waitFor();
  assert.equal(await button.count(), 0);
  const width = px => page.locator('.watch-side').evaluate((el, value) => el.style.setProperty('--chat-width', value), `${px}px`);
  await width(402);
  await button.waitFor();
  assert.equal(await choice.isVisible(), false, 'never both');
  await width(401);
  await button.waitFor({ state: 'detached' });
  await choice.click();
  await page.waitForFunction(() => document.querySelector('.watch-side').getBoundingClientRect().x < 20);
});

test('clicking a chapter seeks there, and a guest resumes there after a reload', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1');
  await page.getByRole('button', { name: 'Chapters (2)' }).click();
  await page.waitForFunction(() => window.fakePlayer?.position === 0);
  await page.getByRole('link', { name: /Audience questions/ }).click();
  await waitForPosition(page, 3600, '1:00:00');

  await page.reload();
  await waitForPosition(page, 3600, '1:00:00');
});

test('a signed-in user resumes at the position saved on the server', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1', { account: user, watchedSec: 1800 });
  await waitForPosition(page, 1800, '30:00');
});

test('an accidental jump can be undone', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  await waitForPosition(page, 600, '10:00');
  await page.evaluate(() => { window.fakePlayer.position = 4200; });
  await page.getByText('Jumped +1h').waitFor();
  await page.getByRole('button', { name: 'Accident? Undo' }).click();
  await waitForPosition(page, 600, '10:00');
  await page.getByText('Jumped +1h').waitFor({ state: 'detached' });
});

test('an accidental jump is not saved right away', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  await waitForPosition(page, 600, '10:00');
  // A short move is saved at once.
  await page.evaluate(() => { window.fakePlayer.position = 620; });
  await waitForPosition(page, 620, '10:20');
  await page.evaluate(() => { window.fakePlayer.position = 4220; });
  await page.getByText('Jumped +1h').waitFor();
  await page.goto(page.url().replace('?t=600', ''));
  await waitForPosition(page, 620, '10:20');
});

test('dragging the chat border resizes chat, and a double-click resets it', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  await waitForPosition(page, 600, '10:00');
  const border = page.getByRole('separator', { name: 'Resize chat panel' });
  const chatWidth = expected => page.waitForFunction(
    width => Math.abs(document.querySelector('aside')?.getBoundingClientRect().width - width) <= 5, expected);
  const initial = await page.locator('aside').evaluate(el => el.getBoundingClientRect().width);

  const box = await border.boundingBox();
  await page.mouse.move(box.x + 3, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x - 147, box.y + 200, { steps: 5 });
  await page.mouse.up();
  await chatWidth(initial + 150);
  await page.reload();
  await chatWidth(initial + 150);
  await border.dblclick();
  await chatWidth(initial);
});

test('refreshing after opening a chapter link returns to where playback got to', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  await waitForPosition(page, 600, '10:00');
  await page.evaluate(() => { window.fakePlayer.position = 620; });
  await waitForPosition(page, 620, '10:20');
  await page.waitForURL(url => !url.searchParams.has('t'));
  await page.reload();
  await waitForPosition(page, 620, '10:20');
});

test('a slow sign-in check does not reset a guest to the start', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1');
  await page.waitForFunction(() => window.fakePlayer?.position === 0);
  await page.evaluate(() => { window.fakePlayer.position = 50; });
  await waitForPosition(page, 50, '0:50');

  let finishSignInCheck;
  const signInCheck = new Promise(resolve => { finishSignInCheck = resolve; });
  await page.route('**/api/auth/me', async route => {
    await signInCheck;
    await route.fulfill({ json: { user: null, providers: [] } });
  });
  await page.reload();
  // Playback runs for a few seconds before the check finishes.
  await page.waitForFunction(() => window.fakePlayer);
  await page.evaluate(() => { window.fakePlayer.position += 10; });
  await page.getByTitle(/^Copy link at current timestamp \((0:10|1:00)\)$/).waitFor();
  finishSignInCheck();
  await page.waitForFunction(() => {
    const saved = JSON.parse(localStorage.getItem('omnivods:progress:v1'))['yt:video1'].watchedSec;
    return saved !== 50;
  });
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('omnivods:progress:v1'))['yt:video1'].watchedSec);
  assert.equal(saved, 60);
});

test('a signed-in user resumes after the server briefly fails', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1', { account: user, watchedSec: 1800 });
  await waitForPosition(page, 1800, '30:00');
  await page.evaluate(() => sessionStorage.clear());
  let down = true;
  const failed = new Set();
  await page.route(/\/api\/(auth\/me|vods\/[^/]+)$/, route => {
    if (!down) return route.fallback();
    failed.add(route.request().url());
    return route.fulfill({ status: 503, json: { error: 'could not check the session' } });
  });
  await page.reload();
  // The server comes back once both the sign-in check and the VOD request have failed.
  while (failed.size < 2) await page.waitForTimeout(50);
  await page.waitForTimeout(100);
  down = false;
  await waitForPosition(page, 1800, '30:00');
});

test('failed saves are not repeated several times a second while paused', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1', { account: user, watchedSec: 1800 });
  await waitForPosition(page, 1800, '30:00');
  let saves = 0;
  await page.route('**/api/vods/*/progress', route => {
    saves += 1;
    return route.fulfill({ status: 503, json: {} });
  });
  await page.evaluate(() => {
    window.fakePlayer.getPlayerState = () => 2;
    window.fakePlayer.position = 1820;
  });
  await waitForPosition(page, 1820, '30:20');
  await page.waitForTimeout(2000);
  assert.ok(saves >= 1 && saves <= 2, `expected one or two saves, got ${saves}`);
});

test('chat leaves the video as wide as it needs to be as tall as chat', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  await page.setViewportSize({ width: 1920, height: 950 });
  await waitForPosition(page, 600, '10:00');
  const box = selector => page.locator(selector).evaluate(el => el.getBoundingClientRect().toJSON());
  const [video, chat] = [await box('.watch-video'), await box('.watch-side')];
  assert.ok(Math.abs(video.top - chat.top) <= 1 && Math.abs(video.height - chat.height) <= 1, `${video.height} and ${chat.height}`);

  // A width the viewer drags wins.
  const grip = await page.getByRole('separator', { name: 'Resize chat panel' }).boundingBox();
  await page.mouse.move(grip.x + 3, grip.y + 200);
  await page.mouse.down();
  await page.mouse.move(grip.x - 97, grip.y + 200, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction(width => Math.abs(document.querySelector('aside').getBoundingClientRect().width - width) <= 5, chat.width + 100);
});

test('joining a live stream is not taken for an accidental jump', async t => {
  const { page } = await openApp(t, '/');
  await page.route('**/api/vods/yt%3Avideo2', route => route.fulfill({ json: { ...vods[1], isLive: true } }));
  await page.goto(new URL('/watch/youtube/video2', page.url()).href);
  await page.locator('.live-badge').waitFor();
  await page.waitForFunction(() => window.fakePlayer?.position === 0 && document.querySelector('.player-live-label'));
  await page.waitForTimeout(1000);
  await page.evaluate(() => { window.fakePlayer.position = 4000; });
  await page.waitForTimeout(1500);
  assert.equal(await page.getByRole('button', { name: 'Accident? Undo' }).count(), 0);
  // A real jump still gets the way back.
  await page.evaluate(() => { window.fakePlayer.position = 1000; });
  await page.getByRole('button', { name: 'Accident? Undo' }).waitFor();
});
