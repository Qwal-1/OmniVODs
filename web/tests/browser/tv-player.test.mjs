import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from './app-page.mjs';

const chatLine = (page, sec) => page.locator('.msg-chat').filter({ hasText: `message at ${sec}s` });

async function openPlayer(t) {
  const { page } = await openApp(t, '/watch/youtube/video1?tv=1&t=600');
  await page.waitForFunction(() => window.fakePlayer?.videoId === 'video1');
  // Chat runs two seconds behind by default, so the newest line is the one before this moment.
  await chatLine(page, 590).waitFor();
  return page;
}

const waitForPosition = (page, sec) => page.waitForFunction(expected => window.fakePlayer.position === expected, sec);

/** Waits until this button in the control bar has the focus ring and no other has. */
async function waitForButton(page, label) {
  await page.waitForFunction(expected => {
    const ringed = [...document.querySelectorAll('button[aria-label]')]
      .filter(el => el.classList.contains('ring-sky-200'));
    return ringed.length === 1 && ringed[0].getAttribute('aria-label').startsWith(expected);
  }, label);
}

test('TV arrow keys skip through the video and the seek bar moves 15 seconds', async t => {
  const page = await openPlayer(t);
  // Quick presses add up to one jump.
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await page.getByText('+30s', { exact: true }).waitFor();
  await waitForPosition(page, 630);

  await page.keyboard.press('ArrowUp');
  await page.getByText('10:30 / 2:00:00').waitFor();
  await page.keyboard.press('ArrowRight');
  await waitForPosition(page, 645);
});

test('the TV play key pauses without opening the control bar', async t => {
  const page = await openPlayer(t);
  await page.evaluate(() => { window.fakePlayer.pauseVideo = () => { window.paused = true; }; });
  // The page needs a moment to notice that the video plays, and only the bar shows it.
  await page.keyboard.press('Enter');
  await waitForButton(page, 'Pause');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Library' }).waitFor({ state: 'detached' });

  await page.keyboard.press('Space');
  await page.waitForFunction(() => window.paused);
  await page.getByRole('button', { name: 'Library' }).waitFor({ state: 'detached' });
});

test('the TV control bar jumps to a chapter, switches chat and goes back', async t => {
  const page = await openPlayer(t);
  await page.keyboard.press('Enter');
  for (const label of ['Pause', 'Prev Chapter', 'Next Chapter']) {
    await waitForButton(page, label);
    await page.keyboard.press('ArrowRight');
  }
  await waitForButton(page, 'Chapters');
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Chapters (2)' }).waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await waitForPosition(page, 3600);
  await chatLine(page, 3590).waitFor();

  // The bar closed after the jump. It opens again on the same button.
  await page.keyboard.press('Enter');
  await waitForButton(page, 'Chapters');
  await page.keyboard.press('ArrowRight');
  await waitForButton(page, 'Chat: Overlay');
  await page.keyboard.press('Enter');
  await waitForButton(page, 'Chat: Off');
  await chatLine(page, 3590).waitFor({ state: 'hidden' });
  await page.keyboard.press('Enter');
  await waitForButton(page, 'Chat: Side');
  await chatLine(page, 3590).waitFor();

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Library' }).waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await page.waitForURL(url => url.pathname === '/');
});

/** Sends keys the way the Android app does. Between them the page has no time to draw. */
const sendKeys = (page, keys) => page.evaluate(list => {
  for (const [action, held] of list) window.__omnivodsTvKey(action, held);
}, keys);

/** Notes every place the player is sent to. */
const recordSeeks = page => page.evaluate(() => {
  window.seeks = [];
  const seekTo = window.fakePlayer.seekTo.bind(window.fakePlayer);
  window.fakePlayer.seekTo = sec => { window.seeks.push(sec); seekTo(sec); };
});

test('the first TV skip moves the video at once and quick ones after it move it together', async t => {
  const page = await openPlayer(t);
  await recordSeeks(page);
  await sendKeys(page, [['right', false]]);
  assert.deepEqual(await page.evaluate(() => window.seeks), [610]);
  await sendKeys(page, [['right', false], ['right', false], ['right', false]]);
  await waitForPosition(page, 640);
  assert.deepEqual(await page.evaluate(() => window.seeks), [610, 640]);
});

test('quick presses on the TV seek bar all count, and holding gets faster', async t => {
  const page = await openPlayer(t);
  await page.keyboard.press('ArrowUp');
  await page.getByText('10:00 / 2:00:00').waitFor();
  await sendKeys(page, Array(4).fill(['right', false]));
  await waitForPosition(page, 660);

  await page.getByText('+60s', { exact: true }).waitFor({ state: 'detached' });
  await sendKeys(page, [['right', false], ...Array(20).fill(['right', true])]);
  // 15 seconds for the press and the first 7 repeats, then 30 seconds for each of the other 13.
  await waitForPosition(page, 660 + 8 * 15 + 13 * 30);
});

test('two quick TV play presses pause and play, and a held OK presses once', async t => {
  const page = await openPlayer(t);
  await page.keyboard.press('Enter');
  await waitForButton(page, 'Pause');
  await page.evaluate(() => {
    window.calls = [];
    window.fakePlayer.pauseVideo = () => { window.calls.push('pause'); };
    window.fakePlayer.playVideo = () => { window.calls.push('play'); };
  });
  await sendKeys(page, [['play_pause', false], ['play_pause', false]]);
  assert.deepEqual(await page.evaluate(() => window.calls), ['pause', 'play']);
  await sendKeys(page, [['select', false], ['select', true], ['select', true]]);
  assert.deepEqual(await page.evaluate(() => window.calls), ['pause', 'play', 'pause']);
  // The button doesn't wait for the player's report.
  await waitForButton(page, 'Play');
});

test('the video shows through the floating TV chat', async t => {
  const page = await openPlayer(t);
  // Every background from the message up to the overlay, together.
  const backgrounds = await chatLine(page, 590).evaluate(el => {
    const found = [];
    for (let node = el; ; node = node.parentElement) {
      const { backgroundColor } = getComputedStyle(node);
      if (backgroundColor !== 'rgba(0, 0, 0, 0)') found.push(backgroundColor);
      if (node.matches('.tv-chat-overlay')) return found;
    }
  });
  assert.deepEqual(backgrounds, ['rgba(0, 0, 0, 0.25)']);
});
