// Every list that scrolls has the same scrollbar, and it stays inside the rounded corners around it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, user, vods } from './app-page.mjs';

const chapters = Array.from({ length: 60 }, (_, i) => ({
  id: i + 1, vodId: 'yt:video1', startSec: i * 100, lengthLabel: '1:40', subject: 'Politics', topic: `Chapter ${i + 1}`, position: i + 1,
}));
const long = { ...vods[0], chapters, chapterCount: chapters.length };

/** How far the scrollbar of `selector` sticks out of a rounded corner around it, and its look. */
const scrollbar = (page, selector) => page.locator(selector).evaluate(el => {
  const style = getComputedStyle(el);
  const box = el.getBoundingClientRect();
  const px = value => parseFloat(value) || 0;
  // The scrollbar is inside the border.
  const bar = { right: box.right - px(style.borderRightWidth), top: box.top + px(style.borderTopWidth), bottom: box.bottom - px(style.borderBottomWidth) };
  let out = 0;
  for (let around = el; around; around = around.parentElement) {
    const { borderTopRightRadius, borderBottomRightRadius, overflowY } = getComputedStyle(around);
    if (around !== el && overflowY === 'visible') continue;
    const edge = around.getBoundingClientRect();
    for (const [radius, gap] of [[px(borderTopRightRadius), bar.top - edge.top], [px(borderBottomRightRadius), edge.bottom - bar.bottom]]) {
      const [x, y] = [radius - (edge.right - bar.right), radius - gap];
      if (x > 0 && y > 0) out = Math.max(out, Math.hypot(x, y) - radius);
      out = Math.max(out, -gap, bar.right - edge.right);
    }
  }
  const part = name => getComputedStyle(el, `::-webkit-scrollbar${name}`);
  return { out: Math.max(0, Math.round(out * 10) / 10), scrolls: style.overflowY, width: part('').width, track: part('-track').backgroundColor, thumb: part('-thumb').backgroundColor };
});

test('every list has the same scrollbar, inside its container', async t => {
  const { page } = await openApp(t, '/', { account: user, listed: [long] });
  await page.route('**/api/vods/yt%3Avideo1', route => route.fulfill({ json: long }));
  page.setDefaultTimeout(8000);
  const looks = {};
  const look = async (name, selector) => {
    await page.locator(selector).waitFor();
    // The windows and menus grow into place.
    await page.waitForTimeout(500);
    looks[name] = await scrollbar(page, selector);
  };

  await page.getByTitle('Preview chapters').first().click();
  await look('chapter preview', '.library-dialog .overflow-y-auto');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Custom VOD' }).first().click();
  await look('library window', '.library-dialog .overflow-y-auto');
  await page.keyboard.press('Escape');

  await page.goto(new URL('/watch/youtube/video1?t=600', page.url()).href);
  await page.locator('.msg-user').first().waitFor();
  await look('chat', '.chat-scroller');
  await page.getByRole('button', { name: 'Chat settings' }).click();
  await look('chat settings', '.chat-settings-body');
  await page.getByRole('button', { name: 'Close chat settings' }).click();
  await page.getByTitle(/right-click for recent messages/).last().click({ button: 'right' });
  await look('user card', '.user-card-messages');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Chapters (60)' }).click();
  await look('chapter list', '.chapter-rows');
  await page.getByRole('button', { name: 'Theme and colours' }).click();
  await look('theme menu', '.theme-menu');

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Player settings' }).click();
  await look('player menu', '.player-menu');

  const { width, track, thumb } = looks.chat;
  assert.equal(width, '8px');
  for (const [name, found] of Object.entries(looks)) {
    assert.deepEqual(found, { out: 0, scrolls: 'auto', width, track, thumb }, name);
  }
});
