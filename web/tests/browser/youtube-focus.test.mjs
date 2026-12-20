import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

test('desktop YouTube shortcuts reach the embedded video', async t => {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);

  // Stand in for the extension inside a different origin. Never contact YouTube.
  await page.route('https://video.test/embed', route => route.fulfill({
    contentType: 'text/html',
    body: `<video></video><script>
      const video = document.querySelector('video');
      addEventListener('keydown', event => {
        if (event.key === 'd') video.playbackRate += 0.1;
        if (event.key === 's') video.playbackRate -= 0.1;
      });
    </script>`,
  }));
  await page.goto(server.resolvedUrls.local[0] + 'tests/browser/youtube.html');
  await page.waitForSelector('body[data-ready="true"]');
  const video = page.frameLocator('iframe').locator('video');
  async function checkShortcut(action, key, rate) {
    await page.keyboard.press(key);
    assert.equal(await video.evaluate(v => v.playbackRate), rate, action);
  }

  await checkShortcut('initial load', 'd', 1.1);
  await page.locator('#player').click();
  await checkShortcut('video click', 's', 1);
  await page.getByTitle('Play/Pause (Space)').click();
  await checkShortcut('control click', 'd', 1.1);
  await page.locator('[class~="group/bar"]').click();
  await checkShortcut('seekbar click', 's', 1);

  const search = page.getByRole('textbox');
  await search.focus();
  await page.evaluate(() => window.jumpToChapter());
  await page.keyboard.press('d');
  assert.equal(await search.inputValue(), 'd', 'seeking must preserve text input focus');
  await search.blur();
  await page.evaluate(() => window.jumpToChapter());
  await checkShortcut('chapter jump', 'd', 1.1);
});
