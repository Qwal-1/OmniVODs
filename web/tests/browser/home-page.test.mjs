import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, vods } from './app-page.mjs';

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

test('the eye of a started VOD can clear its progress or mark it as watched', async t => {
  const { page } = await openApp(t, '/');
  const title = page.getByRole('link', { name: 'Chess with viewers' }).last();
  await title.waitFor();
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('omnivods:progress:v1') ?? '{}')['yt:video2']);
  const start = async () => {
    await page.evaluate(() => localStorage.setItem('omnivods:progress:v1',
      JSON.stringify({ 'yt:video2': { watchedSec: 600, updatedAtMs: Date.now() } })));
    await page.reload();
    await page.getByRole('button', { name: 'Change watch progress' }).click();
  };

  await start();
  await page.getByRole('menuitem', { name: 'Clear progress' }).click();
  await page.getByRole('button', { name: 'Change watch progress' }).waitFor({ state: 'detached' });
  assert.equal(await saved(), undefined);

  await start();
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Change watch progress' }).click();
  await page.getByRole('menuitem', { name: 'Mark as watched' }).click();
  await page.getByRole('button', { name: 'Watched, mark as not watched' }).waitFor();
  assert.equal((await saved()).completed, true);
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
  await page.getByRole('button', { name: 'Colours' }).click();
  const mint = page.getByRole('button', { name: 'Mint' });
  await mint.click();
  assert.equal(await palette(), 'mint');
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
