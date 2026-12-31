import test from 'node:test';
import { openApp } from './app-page.mjs';

/** Waits until the focus ring is on this VOD and no other. */
async function waitForFocus(page, title) {
  await page.waitForFunction(expected => {
    const ringed = [...document.querySelectorAll('main .grid > button')]
      .filter(el => getComputedStyle(el).boxShadow !== 'none');
    return ringed.length === 1 && ringed[0].textContent.includes(expected);
  }, title);
}

/** Waits until the focus ring is on this left menu item and no other. */
async function waitForMenuFocus(page, label) {
  await page.waitForFunction(expected => {
    const ringed = [...document.querySelectorAll('aside nav button')]
      .filter(el => getComputedStyle(el).boxShadow !== 'none');
    return ringed.length === 1 && ringed[0].textContent.includes(expected);
  }, label);
}

/** Does what the Android TV app does when it finds an update, which adds "Update App" at the top. */
async function announceUpdate(page) {
  await page.evaluate(() => window.__omnivodsTvUpdate({ available: true }));
  await page.getByRole('button', { name: 'Update App' }).waitFor();
}

test('arrow keys move the focus on TV and Enter opens the focused VOD', async t => {
  const { page } = await openApp(t, '/?tv=1');
  await waitForFocus(page, 'Budget debate night');
  await page.keyboard.press('ArrowRight');
  await waitForFocus(page, 'Chess with viewers');
  await page.keyboard.press('ArrowDown');
  await waitForFocus(page, 'Late night chess');
  await page.keyboard.press('ArrowLeft');
  await waitForFocus(page, 'Morning news review');
  await page.keyboard.press('ArrowUp');
  await waitForFocus(page, 'Budget debate night');

  await page.keyboard.press('ArrowRight');
  await waitForFocus(page, 'Chess with viewers');
  await page.keyboard.press('Enter');
  await page.waitForURL('**/watch/youtube/video2');
  await page.waitForFunction(() => window.fakePlayer?.videoId === 'video2');
  // The title is in the control bar, which opens on a key press.
  await page.keyboard.press('ArrowDown');
  await page.getByText('Chess with viewers').filter({ visible: true }).waitFor();
});

test('/live redirects to the library outside TV mode', async t => {
  const { page } = await openApp(t, '/live');
  await page.waitForURL(url => url.pathname === '/');
  await page.getByPlaceholder(/^Search VOD titles/).waitFor();
});

test('the left menu keeps its place when an app update appears', async t => {
  const { page } = await openApp(t, '/?tv=1');
  await waitForFocus(page, 'Budget debate night');
  await page.keyboard.press('ArrowLeft');
  await waitForMenuFocus(page, 'Library');
  await announceUpdate(page);
  await waitForMenuFocus(page, 'Library');
  await page.keyboard.press('ArrowUp');
  await waitForMenuFocus(page, 'Update App');
});

test('View Results highlights Library when an update appears and no VODs match', async t => {
  const { page } = await openApp(t, '/?tv=1');
  await waitForFocus(page, 'Budget debate night');
  await page.route(url => url.pathname === '/api/vods', route => route.fulfill({ json: { items: [], total: 0 } }));
  await page.keyboard.press('ArrowLeft');
  for (const label of ['Live DGG', 'Search', 'Filters']) {
    await page.keyboard.press('ArrowDown');
    await waitForMenuFocus(page, label);
  }
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Filter Library' }).waitFor();
  await page.keyboard.press('ArrowRight');
  const filtered = page.waitForResponse(res => res.url().includes('cat=debate'));
  await page.keyboard.press('Enter');
  await (await filtered).finished();
  await announceUpdate(page);

  await page.keyboard.press('ArrowLeft');
  for (let row = 0; row < 4; row++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await waitForMenuFocus(page, 'Library');
});
