import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

async function openPlayer(t, query = '') {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(8000);
  await page.goto(`${server.resolvedUrls.local[0]}tests/browser/shared-controls.html?player=youtube${query}`);
  await page.waitForSelector('body[data-ready="true"]');
  return page;
}

const media = page => page.evaluate(() => window.media);
const players = (page, count) => page.waitForFunction(n => window.media.created.length === n && document.body.dataset.players === String(n), count);

async function openYouTubeMenu(page) {
  await page.getByTitle('Video quality').click();
  await page.getByRole('button', { name: "Choose in YouTube's menu" }).click();
  await players(page, 2);
}

test('YouTube shows its own controls while a quality is picked, and ours come back', async t => {
  const page = await openPlayer(t);
  const button = page.getByTitle('Video quality');
  assert.equal(await button.innerText(), 'Auto');
  await page.evaluate(() => window.media.setQuality('hd720'));
  await page.getByLabel('Video quality 720p').waitFor();
  assert.equal(await button.innerText(), '720p');
  await page.getByTitle('Playback speed').click();
  await page.getByRole('button', { name: '1.5x', exact: true }).click();
  await page.getByTitle('Subtitles').click();
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await page.evaluate(() => Object.assign(window.media, { time: 1234, volume: 0.4, muted: true }));
  await page.waitForFunction(() => window.media.reported.at(-1) === 1234);

  await openYouTubeMenu(page);
  const picking = await media(page);
  assert.equal(picking.created[0].controls, 0);
  assert.equal(picking.created[1].controls, 1);
  assert.equal(picking.created[1].start, 1234);
  assert.equal(await page.getByTitle('Player settings').count(), 0, 'two sets of controls must never show');
  const frame = await page.locator('iframe').boundingBox();
  const guide = await page.locator('.quality-guide').boundingBox();
  assert.ok(guide.y >= frame.y + frame.height - 1, 'the guide must not cover YouTube');
  assert.equal(await page.getByRole('button', { name: 'Back to OmniVODs player' }).count(), 1, 'one way back');
  assert.equal(
    await page.evaluate(() => document.elementFromPoint(480, 250).tagName), 'IFRAME', "clicks must reach YouTube's controls");

  await page.evaluate(() => { window.media.time = 1300; window.media.setQuality('hd1080'); });
  await page.waitForFunction(() => window.media.reported.at(-1) === 1300);
  await page.getByRole('button', { name: 'Back to OmniVODs player' }).click();
  await players(page, 3);
  const after = await media(page);
  assert.equal(after.created[2].controls, 0);
  assert.equal(after.created[2].autoplay, 1);
  assert.equal(after.time, 1300);
  assert.equal(after.rate, 1.5);
  assert.equal(after.volume, 0.4);
  assert.equal(after.muted, true);
  assert.equal(after.track, 'en');
  assert.ok(!after.reported.slice(after.reported.indexOf(1300)).includes(600), 'chat must not jump to the first position');
  await page.evaluate(() => window.media.setQuality('hd1080'));
  await page.getByLabel('Video quality 1080p').waitFor();
});

test('a video paused in YouTube\'s controls stays paused', async t => {
  const page = await openPlayer(t);
  await openYouTubeMenu(page);
  await page.evaluate(() => { window.media.paused = true; });
  await page.getByRole('button', { name: 'Back to OmniVODs player' }).click();
  await players(page, 3);
  assert.equal((await media(page)).created[2].autoplay, 0);
});

test('a live stream stays live, and stays behind when it was behind', async t => {
  const page = await openPlayer(t, '&live');
  await page.waitForFunction(() => window.media.reported.length > 0);
  await openYouTubeMenu(page);
  assert.equal((await media(page)).created[1].start, 600);
  await page.evaluate(() => { window.media.time = 7200; });
  await page.waitForFunction(() => window.media.reported.at(-1) === 7200);
  await page.getByRole('button', { name: 'Back to OmniVODs player' }).click();
  await players(page, 3);
  assert.equal((await media(page)).created[2].start, undefined);
});

test("YouTube's player can be kept, is remembered, and leads back to ours", async t => {
  const page = await openPlayer(t);
  const size = await page.locator('iframe').boundingBox();
  await page.evaluate(() => { window.media.paused = true; window.media.time = 1234; });
  await page.waitForFunction(() => window.media.reported.at(-1) === 1234);
  await page.getByTitle('Video quality').click();
  await page.getByRole('button', { name: "Use YouTube's player" }).click();
  await players(page, 2);
  let now = await media(page);
  assert.equal(now.created[1].controls, 1);
  assert.equal(now.created[1].fs, 1);
  assert.deepEqual(await page.locator('iframe').boundingBox(), size, 'the video keeps its size');
  assert.equal(now.created[1].start, 1234);
  assert.equal(now.created[1].autoplay, 0, 'a paused video stays paused');
  assert.equal(await page.getByTitle('Player settings').count(), 0);

  await page.evaluate(() => { window.media.track = 'en'; window.media.apiChange(); });
  assert.equal((await media(page)).track, 'en', "subtitles turned on in YouTube's menu stay on");

  await page.reload();
  await page.waitForSelector('body[data-ready="true"]');
  assert.equal((await media(page)).created[0].controls, 1);
  await page.evaluate(() => window.media.fail());
  await page.getByRole('button', { name: 'Try again' }).waitFor();
  await page.getByRole('button', { name: 'Back to OmniVODs player' }).click();
  await players(page, 2);
  now = await media(page);
  assert.equal(now.created[1].controls, 0);
  await page.getByTitle('Player settings').waitFor();
  await page.reload();
  await page.waitForSelector('body[data-ready="true"]');
  assert.equal((await media(page)).created[0].controls, 0);
});

test("YouTube's player works without localStorage, for as long as the page is open", async t => {
  const page = await openPlayer(t);
  await page.evaluate(() => {
    for (const name of ['getItem', 'setItem']) Storage.prototype[name] = () => { throw new Error('blocked'); };
  });
  await page.getByTitle('Video quality').click();
  await page.getByRole('button', { name: "Use YouTube's player" }).click();
  await players(page, 2);
  await page.getByRole('button', { name: 'Back to OmniVODs player' }).click();
  await players(page, 3);
  assert.equal((await media(page)).created[2].controls, 0);
});

test("a clip keeps our player, and its range while a quality is picked", async t => {
  const page = await openPlayer(t);
  await page.evaluate(() => localStorage.setItem('omnivods.youtubeControls', 'youtube'));
  await page.goto(`${page.url()}&range=600-660`);
  await page.waitForSelector('body[data-ready="true"]');
  assert.equal((await media(page)).created[0].controls, 0);
  await page.evaluate(() => { window.media.time = 630; });
  await page.waitForFunction(() => window.media.reported.at(-1) === 630);
  const times = await page.locator('.player-time').innerText();
  await page.getByTitle('Video quality').click();
  assert.equal(await page.getByRole('button', { name: "Use YouTube's player" }).count(), 0);
  await page.getByRole('button', { name: "Choose in YouTube's menu" }).click();
  await players(page, 2);
  assert.equal(await page.getByRole('button', { name: "Keep YouTube's player" }).count(), 0);
  assert.equal((await media(page)).created[1].start, 630);
  await page.getByRole('button', { name: 'Back to OmniVODs player' }).click();
  await players(page, 3);
  assert.equal((await media(page)).created[2].start, 630);
  assert.equal(await page.locator('.player-time').innerText(), times, 'the clip is still shown as the whole video');
});

test("our full screen ends first, because it covers the way back", async t => {
  const page = await openPlayer(t);
  await page.evaluate(() => document.getElementById('player').requestFullscreen());
  await page.waitForFunction(() => document.fullscreenElement);
  await page.getByTitle('Video quality').click();
  await page.getByRole('button', { name: "Use YouTube's player" }).click();
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.getByRole('button', { name: 'Back to OmniVODs player' }).click({ trial: true });
});

test('the guide stays in our full screen', async t => {
  const page = await openPlayer(t);
  await page.getByTitle('Full screen').or(page.getByTitle(/^Fullscreen/)).first().click();
  await page.waitForFunction(() => document.fullscreenElement);
  await openYouTubeMenu(page);
  assert.ok(await page.evaluate(() => document.fullscreenElement?.querySelector('.quality-guide')));
  await page.getByRole('button', { name: 'Back to OmniVODs player' }).click();
  await players(page, 3);
});

test("YouTube's player can be kept after picking a quality, without loading again", async t => {
  const page = await openPlayer(t);
  await openYouTubeMenu(page);
  assert.equal((await media(page)).created[1].fs, 1, "YouTube's full screen button must be there once it is kept");
  await page.getByRole('button', { name: "Keep YouTube's player" }).click();
  await page.locator('.quality-guide').waitFor({ state: 'detached' });
  assert.equal((await media(page)).created.length, 2);
  assert.equal(await page.evaluate(() => localStorage.getItem('omnivods.youtubeControls')), 'youtube');

  await page.evaluate(() => { window.media.time = 1300; });
  await page.waitForFunction(() => window.media.reported.at(-1) === 1300);
  await page.getByRole('button', { name: 'Back to OmniVODs player' }).click();
  await players(page, 3);
  assert.equal((await media(page)).time, 1300);
});
