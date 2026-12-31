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
