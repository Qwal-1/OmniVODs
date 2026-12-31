import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from './app-page.mjs';

const position = (page, sec) => page.waitForFunction(expected => window.fakePlayer?.position === expected, sec);
const jump = (page, sec) => page.evaluate(to => { window.fakePlayer.position = to; }, sec);
const lastChatLine = (page, text) => page.waitForFunction(expected => {
  const lines = [...document.querySelectorAll('dialog .msg-chat')];
  return lines.at(-1)?.textContent.includes(expected);
}, text);

test('a clip is made in the editor and opens as a clip', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=600');
  await position(page, 600);
  await page.evaluate(() => { window.mainPlayer = window.fakePlayer; });
  await page.waitForTimeout(500); // Until the page has noticed that the video plays.
  await page.getByRole('button', { name: 'Clip', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Create a clip' });
  await editor.getByText('0:30 long').waitFor();
  // The editor has its own player. The one behind it stops and no longer hears the keyboard.
  await page.waitForFunction(() => window.fakePlayer !== window.mainPlayer && window.fakePlayer.position === 570);
  assert.equal(await page.evaluate(() => window.mainPlayer.state), 2);
  await editor.focus();
  await page.keyboard.press('k');
  assert.deepEqual(await page.evaluate(() => [window.mainPlayer.state, window.fakePlayer.state]), [2, 2]);
  await page.keyboard.press('k');

  await editor.getByRole('slider', { name: 'Clip start' }).press('ArrowLeft');
  await position(page, 569);
  const end = await editor.getByRole('slider', { name: 'Clip end' }).boundingBox();
  const bar = await editor.getByTestId('trim-bar').boundingBox();
  await page.mouse.move(end.x + 2, end.y + 20);
  await page.mouse.down();
  await page.mouse.move(end.x + (bar.width * 20) / 180, end.y + 20, { steps: 4 });
  await page.mouse.up();
  await editor.getByText('0:51 long').waitFor();
  await lastChatLine(page, 'message at 610s');

  // Dragging the selection moves the clip. Clicking in it plays from there.
  const selection = editor.getByTestId('clip-selection');
  const grab = async () => {
    const box = await selection.boundingBox();
    return { x: box.x + box.width / 2, y: box.y + 20 };
  };
  let from = await grab();
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - (bar.width * 60) / 180, from.y, { steps: 4 });
  await page.mouse.up();
  const part = (edge, unit) => editor.getByRole('spinbutton', { name: `${edge} ${unit}` });
  const time = async edge => (await editor.getByRole('group', { name: edge, exact: true })
    .getByRole('spinbutton').evaluateAll(inputs => inputs.map(input => input.value))).join(':');
  assert.equal(await time('Start'), '00:08:29');
  assert.equal(await time('End'), '00:09:20');
  await position(page, 509);
  await page.evaluate(() => window.fakePlayer.pauseVideo());
  from = await grab();
  await page.mouse.click(from.x, from.y);
  await page.waitForFunction(() => Math.abs(window.fakePlayer.position - 534.5) < 1 && window.fakePlayer.state === 1);
  assert.equal(await time('Start'), '00:08:29');

  // Typing goes on to the next part. A start past the end takes the clip along.
  await part('Start', 'hours').click();
  await page.keyboard.type('010929');
  assert.equal(await time('End'), '00:09:20', 'nothing moves while typing');
  await page.keyboard.press('Enter');
  assert.equal(await time('Start'), '01:09:29');
  assert.equal(await time('End'), '01:10:20');
  await part('Start', 'minutes').fill('5');
  await part('Start', 'minutes').press('Escape');
  assert.equal(await time('Start'), '01:09:29');

  // The arrows change one part by one, and carry over.
  await part('Start', 'hours').press('ArrowDown');
  assert.equal(await time('Start'), '00:09:29');
  assert.equal(await time('End'), '00:10:20');
  for (let i = 0; i < 31; i++) await part('Start', 'seconds').press('ArrowUp');
  assert.equal(await time('Start'), '00:10:00');
  const seconds = await part('Start', 'seconds').boundingBox();
  await page.mouse.click(seconds.x + seconds.width - 9, seconds.y + seconds.height * 0.7);
  assert.equal(await time('Start'), '00:09:59', 'the browser’s down arrow');
  await part('Start', 'minutes').click();
  await page.keyboard.type('0929');
  await part('End', 'seconds').click();
  await editor.getByText('0:51 long').waitFor();
  await position(page, 569);

  // Playback repeats the clip.
  await page.waitForTimeout(1600);
  await jump(page, 620);
  await position(page, 569);

  await editor.getByLabel('Clip title').fill('Budget & chaos');
  await editor.getByRole('button', { name: 'Copy clip link' }).click();
  const link = await editor.getByRole('link', { name: 'Open clip' }).getAttribute('href');
  assert.equal(link, '/clip/youtube/video1?t=569-620&title=Budget+%26+chaos');
  // The picture blinks once, and lets the mouse through.
  assert.equal(await editor.locator('.clip-shutter').evaluate(el => getComputedStyle(el).pointerEvents), 'none');

  await page.keyboard.press('Escape');
  await editor.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.mainPlayer.state), 1);

  await page.goto(new URL(link, page.url()).href);
  const clip = page.getByRole('dialog', { name: 'Clip: Budget & chaos' });
  await clip.getByText('0:51').first().waitFor();
  await position(page, 569);
});

test('a clip stops at its end, can be replayed and leads to the full VOD', async t => {
  const { page } = await openApp(t, '/clip/youtube/video1?t=600-640');
  const clip = page.getByRole('dialog', { name: 'Clip: Budget debate night' });
  await position(page, 600);
  await lastChatLine(page, 'message at 590s');
  await clip.focus();
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.fakePlayer.position), 600, 'skipping back stays in the clip');

  await jump(page, 641);
  await clip.getByRole('button', { name: 'Replay clip' }).click();
  await position(page, 600);
  await clip.getByRole('button', { name: 'Replay clip' }).waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.fakePlayer.state), 1);

  await page.waitForTimeout(1600);
  await jump(page, 641);
  await clip.getByRole('button', { name: 'Keep watching from here' }).click();
  await page.getByRole('button', { name: 'Clip', exact: true }).waitFor();
  await position(page, 640);
});

test('watching a clip keeps the saved position in the VOD', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=1800');
  await position(page, 1800);
  await jump(page, 1810);
  await page.waitForFunction(() => Object.values(localStorage).some(value => value.includes('1810')));
  const saved = await page.evaluate(() => JSON.stringify(localStorage));
  await page.goto(new URL('/clip/youtube/video1?t=600-640', page.url()).href);
  await position(page, 600);
  await jump(page, 620);
  await lastChatLine(page, 'message at 610s');
  await page.waitForTimeout(1200);
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage)), saved);
});

test('a Kick clip plays on YouTube once the Kick recording is gone', async t => {
  const { page } = await openApp(t, '/clip/kick/video5?t=600-640');
  await page.getByText('The Kick recording isn’t available, so this plays from YouTube.').waitFor();
  await position(page, 600);
});

test('a damaged clip link says so', async t => {
  const { page } = await openApp(t, '/clip/youtube/video1?t=600');
  await page.getByText('This clip link is incomplete or damaged').waitFor();
});

test('a clip uses the viewer’s chat settings, but not their chat timing', async t => {
  const { page } = await openApp(t, '/');
  await page.context().addCookies([{ name: 'session', value: 'viewer', url: page.url() }]);
  await page.evaluate(() => localStorage.setItem('omnivods:guest-prefs:v1', JSON.stringify({
    chatSide: 'left', chatWidth: 300, showTimestamps: true, ignoredUsers: 'viewer18',
  })));
  const [request] = await Promise.all([
    page.waitForRequest(r => r.url().includes('/api/vods/yt')),
    page.goto(new URL('/clip/youtube/video1?t=600-640', page.url()).href),
  ]);
  // The server adds the viewer's own timing to a VOD only when it knows who asks.
  assert.equal((await request.allHeaders()).cookie, undefined);
  const chat = page.getByRole('dialog').getByRole('complementary', { name: 'Chat replay' });
  await lastChatLine(page, 'message at 590s');
  const box = await chat.boundingBox();
  const dialog = await page.getByRole('dialog').boundingBox();
  assert.ok(Math.abs(box.x - dialog.x) < 3 && Math.abs(box.width - 300) < 2, JSON.stringify({ box, dialog }));
  assert.equal(await chat.getByText('message at 580s').count(), 0);
});
