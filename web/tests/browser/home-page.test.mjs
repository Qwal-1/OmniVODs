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
  await page.getByTitle('Toggle advanced filters').click();
  await page.getByLabel('With chapters').check();
  await waitForTitles(page, ['Budget debate night']);
  assert.equal(listRequests.at(-1).chapters, '1');
  await page.waitForURL(url => url.searchParams.get('chapters') === '1');

  await page.getByRole('button', { name: 'Reset filters' }).click();
  await waitForTitles(page, allTitles);
  assert.equal(await page.getByLabel('With chapters').isChecked(), false);
  await page.waitForURL(url => !url.searchParams.has('chapters'));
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
