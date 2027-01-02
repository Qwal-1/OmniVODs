import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from './app-page.mjs';

const START_MS = Date.UTC(2024, 4, 10, 18);

/** Opens a VOD at 10:00 with a poll that ran from `fromSec` to `toSec`. */
async function openWithPoll(t, { fromSec, toSec, options, votes, query = '' }) {
  const { page } = await openApp(t, '/');
  const poll = {
    id: 'poll1', question: 'What should we play next?', options, votes, totalVotes: votes.reduce((a, b) => a + b, 0), weighted: false,
    startedBy: 'Bot', durationMs: (toSec - fromSec) * 1000, startMs: START_MS + fromSec * 1000, endMs: START_MS + toSec * 1000, completed: true,
  };
  await page.route('**/api/polls?*', route => route.fulfill({ json: { polls: [poll] } }));
  await page.goto(new URL(`/watch/youtube/video1?t=600${query}`, page.url()).href);
  const widget = page.locator('.poll-widget');
  await widget.waitFor();
  return { page, widget };
}

const background = locator => locator.evaluate(el => getComputedStyle(el).backgroundColor);
/** A theme variable as the browser writes colours. */
const themeColour = (page, name) => page.evaluate(variable => {
  const probe = document.querySelector('.poll-widget').appendChild(document.createElement('i'));
  probe.style.backgroundColor = `var(${variable})`;
  const colour = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return colour;
}, name);

test('a running poll has the colours of the theme', async t => {
  const { page, widget } = await openWithPoll(t, { fromSec: 500, toSec: 700, options: ['Chess', 'Factorio'], votes: [120, 80] });
  for (const palette of ['blue-violet', 'rose']) {
    await page.evaluate(id => { document.documentElement.dataset.palette = id; }, palette);
    assert.equal(await background(widget), await themeColour(page, '--lid-surface'), palette);
    assert.equal(await background(widget.locator('.poll-option').first()), await themeColour(page, '--lid-field'), palette);
    assert.equal(await background(widget.locator('.poll-time > div')), await themeColour(page, '--menu-accent'), palette);
  }
  assert.equal(await widget.locator('.poll-bar[data-state="open"]').count(), 2);
  assert.equal(await background(widget.locator('.poll-bar').first()), await themeColour(page, '--poll-open'));
});

test('a poll fills the width of chat and cuts the messages off without a gap', async t => {
  const { page, widget } = await openWithPoll(t, { fromSec: 500, toSec: 700, options: ['Chess', 'Factorio'], votes: [120, 80] });
  const gaps = () => widget.evaluate(el => {
    const [poll, body, messages] = [el, el.closest('.lid-body'), el.nextElementSibling].map(item => item.getBoundingClientRect());
    return [poll.top - body.top, poll.left - body.left, body.right - poll.right, messages.top - poll.bottom].map(Math.round);
  });
  for (const [width, height] of [[1280, 800], [390, 844], [844, 390]]) {
    await page.setViewportSize({ width, height });
    assert.deepEqual((await gaps()).map(Math.abs), [0, 0, 0, 0], `${width}x${height}`);
  }
});

test('an ended poll marks every winner', async t => {
  const { page, widget } = await openWithPoll(t, { fromSec: 400, toSec: 590, options: ['Chess', 'Factorio', 'Nothing'], votes: [90, 90, 20] });
  await widget.getByText('Poll ended').waitFor();
  const bars = widget.locator('.poll-bar');
  assert.deepEqual(await bars.evaluateAll(els => els.map(el => el.dataset.state)), ['won', 'won', 'lost']);
  // The bars fade from red.
  await page.waitForTimeout(900);
  assert.equal(await background(bars.first()), await themeColour(page, '--poll-won'));
  assert.notEqual(await background(bars.last()), await background(bars.first()));
});

test('nothing in a poll overlaps in a chat of 300px', async t => {
  for (const options of [
    ['Strawberry', 'Vanilla', 'Lemon', 'Chocolate'],
    ['A rather long answer that needs several lines', 'Chess', 'Averyveryverylongwordwithoutanyspaces', 'Factorio', 'No', 'Yes'],
  ]) {
    const { page, widget } = await openWithPoll(t, { fromSec: 400, toSec: 590, options, votes: options.map((_, i) => 289 - i) });
    await page.locator('.watch-side').evaluate(el => el.style.setProperty('--chat-width', '300px'));
    const problems = await widget.evaluate(root => [...root.querySelectorAll('.poll-option')].flatMap(option => {
      const box = el => el.getBoundingClientRect();
      const [text, count] = [option.querySelector('.poll-text'), option.querySelector('.poll-count')];
      const range = document.createRange();
      range.selectNodeContents(text);
      const outside = box(count).right > box(option).right || box(option).right > box(root).right;
      const beside = box(count).top < box(text).bottom;
      return (beside && range.getBoundingClientRect().right > box(count).left) || outside ? [option.textContent] : [];
    }));
    assert.deepEqual(problems, []);
  }
});

test('the bookmark of an unpinned chapter covers neither a poll nor the chat settings', async t => {
  const { page, widget } = await openWithPoll(t, { fromSec: 590, toSec: 650, options: ['Chess', 'Factorio'], votes: [3, 1] });
  await page.getByRole('button', { name: 'Unpin chapter from chat' }).click();
  await page.waitForFunction(() => document.querySelector('.chapter-lid').offsetHeight === 0);
  // The bookmark hangs over the corner of the poll, so everything in the poll has to stay clear of it.
  const covered = await widget.evaluate(root => {
    const overlaps = (a, b) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
    const bookmark = ['.lid-ribbon', '.lid-show'].map(name => document.querySelector(name).getBoundingClientRect());
    return [...root.querySelectorAll('.poll-meta, .poll-question, button, .poll-option, .poll-footer')]
      .filter(el => bookmark.some(box => overlaps(el.getBoundingClientRect(), box))).map(el => el.className);
  });
  assert.deepEqual(covered, []);
  await page.getByRole('button', { name: 'Chapters (2)', exact: true }).click();
  await page.getByRole('button', { name: 'Chat settings', exact: true }).click();
  await page.getByRole('button', { name: 'Close chat settings' }).click({ timeout: 3000 });
});

test('the video shows through a poll in the floating TV chat, but not through its bars', async t => {
  const { widget } = await openWithPoll(t, { fromSec: 500, toSec: 700, options: ['Chess', 'Factorio'], votes: [120, 80], query: '&tv=1' });
  assert.equal(await widget.evaluate(el => el.closest('.tv-chat-overlay') !== null), true);
  const clear = 'rgba(0, 0, 0, 0)';
  assert.equal(await background(widget), clear);
  assert.equal(await background(widget.locator('.poll-option').first()), clear);
  assert.equal(await background(widget.locator('.poll-track').first()), 'rgba(0, 0, 0, 0.5)');
  assert.equal(await background(widget.locator('.poll-bar').first()), 'rgb(240, 154, 159)');
});

test('a poll keeps its panel in the TV chat beside the video', async t => {
  const { page, widget } = await openWithPoll(t, { fromSec: 500, toSec: 700, options: ['Chess', 'Factorio'], votes: [120, 80], query: '&tv=1' });
  await page.evaluate(() => localStorage.setItem('omnivods:tv-chat-layout:v3', JSON.stringify({ mode: 'side' })));
  await page.reload();
  await widget.waitFor();
  assert.equal(await background(widget), await themeColour(page, '--lid-surface'));
  assert.equal(await background(widget.locator('.poll-option').first()), await themeColour(page, '--lid-field'));
});
