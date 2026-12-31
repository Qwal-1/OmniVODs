import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, vods } from './app-page.mjs';

// Two hours: an hour, an hour less ten seconds, and a last chapter of ten seconds.
const vod = vods[0];
vod.chapters.push({ ...vod.chapters[0], id: 99, startSec: 7190, topic: 'Goodbye', position: 99 });

async function openPlayer(t, options = {}) {
  const { page } = await openApp(t, '/');
  if (options.reducedMotion) await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(new URL('/watch/youtube/video1?t=600', page.url()).href);
  const track = page.locator('.player-track');
  await track.waitFor({ state: 'attached' });
  await page.locator('.watch-video').hover();
  await page.waitForFunction(() => document.querySelector('.player-knob')?.style.left.startsWith('8.3'));
  const box = await track.boundingBox();
  const at = fraction => page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2);
  const read = () => page.evaluate(async () => {
    await Promise.all(document.getAnimations()
      .filter(a => a.effect.target?.closest('.player-timeline')).map(a => a.finished.catch(() => {})));
    const rect = el => el && (({ x, width, height, y }) => ({ x, width, height, middle: y + height / 2 }))(el.getBoundingClientRect());
    const lit = document.querySelector('.player-chapter');
    return {
      lit: rect(lit),
      played: rect(lit?.firstElementChild),
      line: rect(document.querySelector('.player-line')),
      timeline: rect(document.querySelector('.player-timeline')),
      parts: [...document.querySelector('.player-timeline').children].map(el => el.classList[0]).filter(name => name !== 'seek-preview'),
      controls: rect(document.querySelector('.player-controls')),
    };
  });
  return { page, box, at, read };
}

test('the chapter under the pointer only stands out on the line of the seek bar', async t => {
  const { page, box, at, read } = await openPlayer(t);
  await page.mouse.move(box.x + box.width / 2, box.y - 150);
  const rest = await read();
  assert.equal(rest.lit, null);

  await at(0.25);
  const first = await read();
  assert.deepEqual(first.parts, rest.parts, 'nothing is added beside the line');
  assert.deepEqual([first.timeline, first.controls], [rest.timeline, rest.controls], 'nothing moves');
  assert.deepEqual(first.line, rest.line, 'the rest of the line stays as it is');
  assert.equal(first.lit.height, rest.line.height * 2);
  assert.ok(Math.abs(first.lit.middle - rest.line.middle) < 0.6);
  assert.ok(Math.abs(first.lit.width - box.width / 2) < 3);
  // Ten minutes of the first hour have been played.
  assert.ok(Math.abs(first.played.width / first.lit.width - 1 / 6) < 0.01);

  await at(0.75);
  const second = await read();
  assert.ok(Math.abs(second.lit.x - box.x - box.width / 2) < 3);
  assert.equal(second.played.width, 0);
});

test('a very short chapter is still visible under the pointer', async t => {
  const { at, read, box } = await openPlayer(t);
  await at(0.9996);
  const { lit } = await read();
  assert.ok(box.width * (10 / 7200) < 5, 'the chapter itself would be a dot');
  assert.equal(lit.width, 10);
});

test('the chapter stands out without motion where the viewer wants none', async t => {
  const { page, at } = await openPlayer(t, { reducedMotion: true });
  await at(0.25);
  assert.equal(await page.locator('.player-chapter').evaluate(el => getComputedStyle(el).animationName), 'none');
});

test('the preview stays while the mouse drags away from the seek bar', async t => {
  const { page, box, at } = await openPlayer(t);
  const card = page.locator('.seek-card');
  const middle = box.y + box.height / 2;
  await at(0.25);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y - 200, { steps: 6 });
  await card.getByText('1:30:00').waitFor();
  assert.equal(await page.locator('.player-chapter').count(), 1);
  await page.mouse.up();
  await card.waitFor({ state: 'detached' });

  // Let go on the bar, the pointer is still there. Without a drag, leaving takes the preview away.
  await at(0.25);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, middle, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  assert.equal(await card.count(), 1);
  await page.mouse.move(box.x + box.width / 2, box.y - 200, { steps: 4 });
  await card.waitFor({ state: 'detached' });
});

const LONG = 'A debate about the budget that goes on for so long that its title takes several lines in the card over the seek bar';

/** Adds thumbnails, one 160x90 tile a minute, and a heatmap with a peak at half an hour. */
async function openWithPreview(t, { width = 1280, height = 800, tile = [160, 90], picture = true, heatmap = true } = {}) {
  const [w, h] = tile;
  const { page } = await openApp(t, '/');
  await page.setViewportSize({ width, height });
  await page.route('https://pictures.test/**', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 10}" height="${h * 12}"><rect width="100%" height="100%" fill="#8ac"/></svg>`,
  }));
  if (picture) {
    await page.route('**/storyboard**', route => route.fulfill({ json: {
      urlTemplate: 'https://pictures.test/{index}.svg', tileWidth: w, tileHeight: h, cols: 10, rows: 12, count: 120, intervalSec: 60,
    } }));
  }
  if (heatmap) {
    await page.route('**/api/auth/me', route => route.fulfill({ json: { user: null, providers: [], chatActivity: true, defaults: { chatActivity: true } } }));
    await page.route('**/chat-activity?*', route => {
      const from = Number(new URL(route.request().url()).searchParams.get('from'));
      const intervals = Array.from({ length: 480 }, (_, i) => ({
        start: vod.sheetStartMs + i * 15_000, messages: i === 120 ? 90 : 10, selected: i === 120 ? 12 : 1,
        top: [{ name: 'LUL', count: 5 }], leader: { name: 'LUL', count: i === 120 ? 40 : 1 },
      }));
      return route.fulfill({ json: { intervals, available: ['LUL'], reactionsPending: [], pending: false, generate: false, automatic: false, covered: [from] } });
    });
  }
  await page.goto(new URL('/watch/youtube/video1?t=600', page.url()).href);
  await page.locator('.player-track').waitFor({ state: 'attached' });
  await page.locator('.watch-video').hover({ force: true });
  if (heatmap) await page.locator('.activity-plot').waitFor({ state: 'attached', timeout: 8000 });
  const box = await page.locator('.player-track').boundingBox();
  const at = async fraction => {
    await page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2);
    await page.mouse.move(box.x + box.width * fraction + 1, box.y + box.height / 2);
    await page.locator('.seek-card').waitFor();
  };
  return { page, box, at, card: page.locator('.seek-card') };
}

const inside = (inner, outer) =>
  inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 &&
  inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;

test('the card has the picture, the full title, the category and the time, and nothing else', async t => {
  vod.chapters[0].topic = LONG;
  t.after(() => { vod.chapters[0].topic = 'Opening the budget'; });
  const { page, at, card } = await openWithPreview(t);
  await at(0.4);
  await page.locator('.seek-thumbnail').waitFor();
  assert.match(await card.innerText(), new RegExp(`^${LONG}\\s+Politics\\s+48:\\d\\d$`));
  const [title, picture] = await Promise.all(['.seek-title', '.seek-thumbnail'].map(part => page.locator(part).evaluate(el => (
    { cut: el.scrollHeight > el.clientHeight + 1, width: el.offsetWidth, height: el.offsetHeight, bottom: el.getBoundingClientRect().bottom, top: el.getBoundingClientRect().top }))));
  assert.equal(title.cut, false);
  assert.ok(title.height > 50, 'the title takes several lines');
  assert.ok(picture.bottom < title.top);
  assert.ok(Math.abs(picture.width / picture.height - 16 / 9) < 0.02, JSON.stringify(picture));
  // The number of messages is still there for screen readers.
  assert.match(await page.locator('.player-timeline [role="status"]').textContent(), /10 messages \/ 15s.*LUL ×5/);

  await page.locator('.activity-marker').hover();
  await card.getByText(/^Plays from 29:4\d$/).waitFor();
});

test('without a chapter or picture the card shrinks to the time', async t => {
  const chapters = vod.chapters.splice(0);
  t.after(() => vod.chapters.push(...chapters));
  const { at, card, page } = await openWithPreview(t, { picture: false, heatmap: false });
  await at(0.4);
  assert.match(await card.innerText(), /^48:\d\d$/);
  assert.ok((await card.boundingBox()).width < 110);
  assert.equal(await page.locator('.seek-thumbnail').count(), 0);
});

for (const [name, options] of Object.entries({
  'a wide window': {},
  'a small desktop player': { width: 1024, height: 520 },
  'a phone': { width: 360, height: 740 },
  'a phone on its side': { width: 844, height: 390 },
  'an upright video': { tile: [90, 160] },
})) {
  test(`the card stays inside the player in ${name}`, async t => {
    vod.chapters[0].topic = LONG;
    t.after(() => { vod.chapters[0].topic = 'Opening the budget'; });
    const { page, at, card } = await openWithPreview(t, options);
    const video = await page.locator('.watch-video').boundingBox();
    const line = await page.locator('.player-line').boundingBox();
    // Upright, the bar is below the video and the card reaches from there over it.
    const player = { ...video, height: Math.max(video.height, line.y - video.y) };
    for (const fraction of [0.001, 0.25, 0.5, 0.995]) {
      await at(fraction);
      await page.waitForTimeout(80);
      const box = await card.boundingBox();
      assert.ok(inside(box, player), `at ${fraction}: ${JSON.stringify({ box, player })}`);
    }
  });
}

test('the text of the card is readable over a white picture on a light theme', async t => {
  const { page, at } = await openWithPreview(t);
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
  await at(0.4);
  const ratios = await page.evaluate(() => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const paint = colour => { canvas.fillStyle = colour; canvas.fillRect(0, 0, 1, 1); return [...canvas.getImageData(0, 0, 1, 1).data]; };
    const light = rgb => rgb.slice(0, 3).map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    paint('#fff');
    const back = light(paint(getComputedStyle(document.querySelector('.seek-card')).backgroundColor));
    return ['.seek-title', '.seek-subject', '.seek-meta b'].map(part =>
      (light(paint(getComputedStyle(document.querySelector(part)).color)) + 0.05) / (back + 0.05));
  });
  assert.ok(ratios.every(ratio => ratio >= 4.5), ratios.join(', '));
});

/** Counts how often something under the still mouse is added, removed or changes its size, apart from the text. */
function watchHover(page, ms) {
  return page.evaluate(ms => new Promise(resolve => {
    const lit = document.querySelector('.player-chapter');
    const height = document.querySelector('.seek-card').offsetHeight;
    const time = document.querySelector('.seek-card b').textContent;
    const seen = { newHighlights: 0, jumps: 0 };
    let last = lit;
    const start = performance.now();
    const look = () => {
      const now = document.querySelector('.player-chapter');
      if (now !== last) seen.newHighlights += 1;
      last = now;
      if (document.querySelector('.seek-card')?.offsetHeight !== height) seen.jumps += 1;
      if (performance.now() - start < ms) requestAnimationFrame(look);
      else resolve({ ...seen, moved: document.querySelector('.seek-card b').textContent !== time });
    };
    look();
  }), ms);
}

test('the highlighted chapter does not start over while a live stream gets longer', async t => {
  const { page } = await openApp(t, '/');
  await page.route('**/api/vods/yt%3Avideo1', route => route.fulfill({ json: { ...vod, isLive: true } }));
  await page.goto(new URL('/watch/youtube/video1', page.url()).href);
  await page.locator('.player-live-label').waitFor({ state: 'attached' });
  await page.evaluate(() => {
    const opened = Date.now();
    // Faster than life, so the time under the mouse changes within the test.
    window.fakePlayer.getDuration = () => 7200 + (Date.now() - opened) / 100;
    // Like the real embed, it plays near the end of the stream.
    window.fakePlayer.getCurrentTime = () => window.fakePlayer.getDuration() - 20;
  });
  await page.locator('.watch-video').hover();
  const box = await page.locator('.player-track').boundingBox();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2);
  await page.locator('.player-chapter').waitFor();
  await page.waitForTimeout(500);
  assert.deepEqual(await watchHover(page, 5000), { newHighlights: 0, jumps: 0, moved: true });
});

test('trying a missing picture again does not make the card jump', async t => {
  const { page, at } = await openWithPreview(t, { heatmap: false });
  let requests = 0;
  let missing = true;
  await page.route('https://pictures.test/**', async route => {
    requests += 1;
    await new Promise(resolve => setTimeout(resolve, 300));
    return missing ? route.fulfill({ status: 404, body: '' }) : route.fallback();
  });
  await page.reload();
  await page.locator('.player-track').waitFor({ state: 'attached' });
  await page.locator('.watch-video').hover({ force: true });
  await at(0.75);
  await page.locator('.seek-thumbnail').waitFor({ state: 'detached' });
  const before = requests;
  const later = ms => page.evaluate(ms => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + ms;
    // A moment later in the video, as while a live stream gets longer.
    const track = document.querySelector('.player-track');
    const { left, width, top } = track.getBoundingClientRect();
    track.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: left + width * 0.752, clientY: top + 2 }));
  }, ms);
  const watching = watchHover(page, 1500);
  await later(31_000);
  assert.equal((await watching).jumps, 0);
  assert.equal(requests, before + 1, 'the picture is tried again');

  // Once there is a picture, it appears.
  missing = false;
  await later(31_000);
  await page.locator('.seek-thumbnail').waitFor();
});
