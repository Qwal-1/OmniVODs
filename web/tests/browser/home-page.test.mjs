import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, user, vods } from './app-page.mjs';

const allTitles = vods.map(vod => vod.title);

/** Waits until the library shows exactly these VODs, in order. */
async function waitForTitles(page, titles) {
  await page.waitForFunction(expected => {
    const shown = [...document.querySelectorAll('main [data-tv-card]')].map(el => el.textContent);
    return JSON.stringify(shown) === JSON.stringify(expected);
  }, titles);
}

test('the library loads and links each VOD to its watch page', async t => {
  const { page } = await openApp(t, '/');
  await waitForTitles(page, allTitles);
  await page.getByText('Showing 1–5 of 5 VODs').waitFor();
  await page.getByRole('link', { name: 'Chess with viewers' }).last().click();
  await page.waitForURL('**/watch/youtube/video2');
  await page.getByRole('heading', { name: 'Chess with viewers' }).waitFor();
});

test('a search sends the typed words and shows the results', async t => {
  const { page, listRequests } = await openApp(t, '/');
  await waitForTitles(page, allTitles);
  await page.keyboard.press('/');
  await page.getByPlaceholder(/^Search VOD titles/).fill('chess');
  await waitForTitles(page, ['Chess with viewers', 'Late night chess']);
  assert.equal(listRequests.at(-1).q, 'chess');
  assert.equal(listRequests.at(-1).offset, undefined);
  await page.waitForURL(url => url.searchParams.get('q') === 'chess');

  await page.getByRole('button', { name: 'Clear search' }).click();
  await waitForTitles(page, allTitles);
});

test('a filter can be applied and cleared', async t => {
  const { page, listRequests } = await openApp(t, '/');
  await waitForTitles(page, allTitles);
  await page.getByTitle('Search and filter').click();
  const mustHave = page.getByRole('group', { name: 'Must have' });
  const chapters = mustHave.getByRole('button', { name: 'Chapters' });
  await chapters.click();
  await waitForTitles(page, ['Budget debate night']);
  assert.equal(listRequests.at(-1).chapters, '1');
  await page.waitForURL(url => url.searchParams.get('chapters') === '1');

  await page.getByRole('button', { name: 'Reset filters' }).click();
  await waitForTitles(page, allTitles);
  assert.equal(await chapters.getAttribute('aria-pressed'), 'false');
  await page.waitForURL(url => !url.searchParams.has('chapters'));

  // A closed panel still shows what is filtered, and lets you remove it.
  await chapters.click();
  await waitForTitles(page, ['Budget debate night']);
  await page.keyboard.press('Escape');
  await mustHave.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'With chapters' }).click();
  await waitForTitles(page, allTitles);
});

test('each half of a split picture opens its own player and shows its own picture', async t => {
  const { page } = await openApp(t, '/');
  const card = page.locator('.split-thumb');
  const box = await card.boundingBox();
  const kickSide = [box.x + box.width * 0.75, box.y + box.height * 0.55];
  const seam = value => page.waitForFunction(expected =>
    getComputedStyle(document.querySelector('.split-thumb')).getPropertyValue('--split-seam') === expected, value);

  await seam('7');
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.5);
  await seam('64');
  await page.mouse.move(...kickSide);
  await seam('-64');
  await page.mouse.move(box.x + box.width / 2, box.y - 40);
  await seam('7');

  await page.mouse.click(...kickSide);
  await page.waitForURL('**/watch/kick/kick5');
});

test('the eye of a started VOD marks it as watched, and a second click clears its progress', async t => {
  const { page } = await openApp(t, '/');
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('omnivods:progress:v1') ?? '{}')['yt:video2']);
  const card = page.locator('.vod-card').filter({ has: page.getByRole('link', { name: 'Chess with viewers' }) });
  await card.waitFor();
  await page.evaluate(() => localStorage.setItem('omnivods:progress:v1',
    JSON.stringify({ 'yt:video2': { watchedSec: 600, updatedAtMs: Date.now() } })));
  await page.reload();

  await card.getByTitle('In progress. Click to mark as watched').click();
  const watched = card.getByTitle('Watched. Click to mark as unwatched (clears progress)');
  await watched.waitFor();
  assert.equal(await page.getByRole('menu').count(), 0);
  assert.equal((await saved()).completed, true);

  await watched.click();
  await card.getByTitle('Not watched yet. Click to mark as watched').waitFor();
  assert.equal(await saved(), undefined);
});

test('a second click on the eye is saved after the first one', async t => {
  const { page } = await openApp(t, '/', { account: user });
  const log = [];
  await page.route('**/api/vods/*/progress', async route => {
    const { completed } = route.request().postDataJSON();
    log.push(`start ${completed}`);
    if (completed) await new Promise(resolve => setTimeout(resolve, 300));
    log.push(`end ${completed}`);
    await route.fulfill({ json: {} });
  });
  const eye = page.locator('.vod-card').filter({ has: page.getByRole('link', { name: 'Chess with viewers' }) })
    .getByRole('button', { name: /^Mark as (un)?watched/ });
  const saved = page.waitForResponse(response => response.request().postDataJSON()?.completed === false);
  await eye.dblclick();
  await saved;
  assert.deepEqual(log, ['start true', 'end true', 'start false', 'end false']);
});

test('the watched eye closes and opens in steps, and not at all with reduced motion', async t => {
  const { page } = await openApp(t, '/');
  const eye = page.locator('.vod-card').filter({ has: page.getByRole('link', { name: 'Chess with viewers' }) })
    .getByRole('button', { name: /^Mark as (un)?watched/ });
  await eye.waitFor();
  const picture = () => eye.locator('svg').evaluate(svg => svg.innerHTML.replace(/eye-[\w-]*?r[\w-]*/g, ''));
  // Clicks the eye and returns how many different pictures it moved through before it came to rest.
  const click = () => eye.evaluate(async button => {
    const seen = new Set();
    button.click();
    for (const start = performance.now(); performance.now() - start < 700;) {
      await new Promise(requestAnimationFrame);
      const moving = button.querySelector('svg[data-blinking]');
      if (moving) seen.add(moving.querySelector('path').getAttribute('d'));
    }
    return button.querySelector('svg[data-blinking]') ? -1 : seen.size;
  });

  const open = await picture();
  assert.ok(await click() > 3);
  const shut = await picture();
  assert.notEqual(shut, open);
  assert.ok(await click() > 3);
  assert.equal(await picture(), open);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await click(), 0);
  assert.equal(await picture(), shut);
});

test('an example from the cheat sheet becomes the search', async t => {
  const { page } = await openApp(t, '/');
  await waitForTitles(page, allTitles);
  await page.getByTitle('Search and filter').click();
  await page.getByTitle('Search syntax cheat sheet').click();
  const sheet = page.getByRole('dialog', { name: 'Search cheat sheet' });
  await sheet.waitFor();
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  // Escape closes only the cheat sheet, not the search behind it.
  await page.getByTitle('Search syntax cheat sheet').click();
  await sheet.getByRole('button', { name: 'cat:debate trump' }).click();
  await sheet.waitFor({ state: 'detached' });
  assert.equal(await page.getByLabel('Search', { exact: true }).inputValue(), 'cat:debate trump');
});

test('a colour theme applies at once and survives a reload', async t => {
  const { page } = await openApp(t, '/');
  await waitForTitles(page, allTitles);
  const highlight = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--highlight'));
  const palette = () => page.evaluate(() => document.documentElement.dataset.palette);
  const before = await highlight();
  assert.equal(await palette(), 'blue-violet');
  await page.getByRole('button', { name: 'Theme and colours' }).click();
  const mint = page.getByRole('button', { name: 'Mint' });
  await mint.click();
  await page.waitForFunction(() => document.documentElement.dataset.palette === 'mint');
  assert.notEqual(await highlight(), before);
  // The panel stays open to compare, and Escape closes it.
  assert.equal(await mint.getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.waitForFunction(() => !document.documentElement.classList.contains('dark'));
  await page.keyboard.press('Escape');
  await mint.waitFor({ state: 'detached' });

  await page.reload();
  await waitForTitles(page, allTitles);
  assert.equal(await palette(), 'mint');
  await page.evaluate(() => localStorage.setItem('omnivods:palette', 'no-such-theme'));
  await page.reload();
  await waitForTitles(page, allTitles);
  assert.equal(await palette(), 'blue-violet');
});

test('an empty search names what was searched for and can be cleared', async t => {
  const { page } = await openApp(t, '/?q=zebra');
  await page.getByText('No VODs found for “zebra”.').waitFor();
  await page.locator('.library-empty').getByRole('button', { name: 'Clear search' }).click();
  await waitForTitles(page, allTitles);
  await page.waitForURL(url => !url.searchParams.has('q'));
});

test('the header fits on a phone while a search is active', async t => {
  const { page } = await openApp(t, '/');
  await page.setViewportSize({ width: 360, height: 740 });
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: null, providers: ['dgg'] } }));
  await page.goto(new URL('/?q=chess', page.url()).href);
  await waitForTitles(page, ['Chess with viewers', 'Late night chess']);
  const box = await page.getByRole('button', { name: 'Sign in' }).boundingBox({ timeout: 5000 });
  assert.ok(box.x + box.width <= 360, `the button ends at ${box.x + box.width}`);
});

test('a live card says in one line where to watch the stream', async t => {
  const live = { ...vods[4], isLive: true };
  const { page } = await openApp(t, '/', { listed: [
    live,
    { ...live, id: 'kick:only', source: 'kick', externalId: 'only', title: 'Kick only', linkedKick: undefined },
    vods[1],
  ] });
  const lines = page.locator('.watch-live-line');
  await lines.first().waitFor();
  assert.deepEqual(await lines.allInnerTexts(), ['Live on destiny.gg, YouTube and Kick', 'Live on destiny.gg and Kick']);
  const links = line => line.getByRole('link').evaluateAll(all => all.map(a => [a.getAttribute('aria-label'), a.href, a.target]));
  const dgg = ['Watch live on destiny.gg (opens in a new tab)', 'https://www.destiny.gg/bigscreen', '_blank'];
  const kick = ['Watch live on Kick (opens in a new tab)', 'https://kick.com/destiny', '_blank'];
  assert.deepEqual(await links(lines.nth(0)), [dgg, ['Watch live on YouTube (opens in a new tab)', 'https://youtu.be/video5', '_blank'], kick]);
  assert.deepEqual(await links(lines.nth(1)), [dgg, kick]);
  assert.equal(await page.getByText('LIVE', { exact: true }).count(), 2);
  assert.equal(await page.getByText('Watch live:').count(), 0);
});

test('the view counter sits on the picture, for admins only', async t => {
  const views = { viewCount: 1234567 };
  const listed = [
    { ...vods[0], ...views },
    { ...vods[4], ...views, isLive: true },
    { ...vods[4], ...views, id: 'kick:only', source: 'kick', externalId: 'only', linkedKick: undefined, isLive: true },
  ];
  const { page } = await openApp(t, '/', { account: { ...user, isAdmin: true }, listed });
  const counters = page.locator('[data-view-count]');
  await counters.first().waitFor();
  assert.equal(await counters.count(), 3);
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 });
    const cards = await page.locator('.vod-card').evaluateAll(all => all.map(card => {
      const box = el => el.getBoundingClientRect().toJSON();
      return {
        picture: box(card.querySelector('.aspect-video')),
        counter: box(card.querySelector('[data-view-count]')),
        others: [...card.querySelectorAll('.aspect-video [role="img"], .live-badge')].map(box),
      };
    }));
    for (const { picture, counter, others } of cards) {
      assert.ok(counter.top >= picture.top && counter.right <= picture.right && counter.bottom <= picture.bottom);
      assert.ok(others.length > 0);
      for (const other of others) {
        assert.ok(other.right <= counter.left || other.top >= counter.bottom, 'the counter covers a logo or the live badge');
      }
    }
  }

  // Clicking the counter still opens the VOD.
  const box = await counters.first().boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForURL('**/watch/youtube/video1');

  await page.route('**/api/auth/me', route => route.fulfill({ json: { user, providers: [] } }));
  await page.goto(new URL('/', page.url()).href);
  await page.locator('.vod-card').first().waitFor();
  assert.equal(await counters.count(), 0);
});

test('page numbers are links that keep the search, and a click stays on the page', async t => {
  const listed = Array.from({ length: 130 }, (_, i) => ({ ...vods[1], id: `yt:many${i}`, externalId: `many${i}` }));
  const { page, listRequests } = await openApp(t, '/?q=chess', { listed });
  const pages = page.getByRole('navigation', { name: 'VOD pagination' });
  const second = pages.getByRole('link', { name: '2', exact: true });
  await second.waitFor();
  assert.equal(await second.getAttribute('href'), '/?q=chess&page=2');

  await page.evaluate(() => { window.samePage = true; });
  await second.click();
  await page.waitForURL('**/?q=chess&page=2');
  assert.equal(listRequests.at(-1).offset, '30');
  assert.equal(await second.getAttribute('aria-current'), 'page');
  assert.equal(await pages.getByRole('link', { name: '1', exact: true }).getAttribute('href'), '/?q=chess');
  assert.equal(await page.evaluate(() => window.samePage), true);
});
