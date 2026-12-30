import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

async function openPlayer(t, options) {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage(options);
  page.setDefaultTimeout(8000);
  await page.goto(server.resolvedUrls.local[0] + 'tests/browser/skip.html');
  await page.waitForSelector('body[data-ready="true"]');
  await page.evaluate(() => { window.seeks.length = 0; window.reported.length = 0; });
  return page;
}

/** Presses a button several times in one go and returns the seeks made before any timer ran. */
function press(page, label, times) {
  return page.evaluate(([label, times]) => {
    const button = [...document.querySelectorAll(`button[aria-label="${label}"]`)]
      .find(b => b.checkVisibility());
    for (let i = 0; i < times; i++) button.click();
    return [...window.seeks];
  }, [label, times]);
}

test('desktop skip buttons seek on every press', async t => {
  const page = await openPlayer(t, { viewport: { width: 1280, height: 800 } });
  assert.deepEqual(await press(page, 'Forward 10 seconds', 3), [610, 620, 630]);
  await page.waitForTimeout(1000);
  const reported = await page.evaluate(() => window.reported);
  assert.ok(!reported.includes(600), 'the old position must not come back while seeking');
  assert.equal(reported.at(-1), 630);

  await page.evaluate(() => { window.seeks.length = 0; });
  assert.deepEqual(await press(page, 'Back 10 seconds', 1), [620]);
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('l');
  assert.deepEqual(await page.evaluate(() => window.seeks), [620, 630]);

  // A jump elsewhere replaces the skip target.
  await page.evaluate(() => window.jumpToChapter(3000));
  await page.waitForTimeout(1000);
  await page.evaluate(() => { window.seeks.length = 0; });
  assert.deepEqual(await press(page, 'Forward 10 seconds', 1), [3010]);
});

test('mobile skip buttons add up until the presses stop', async t => {
  const page = await openPlayer(t, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  assert.deepEqual(await press(page, 'Forward 10 seconds', 3), []);
  await page.getByText('+30s').first().waitFor();
  await page.waitForFunction(() => window.seeks.length > 0);
  await page.waitForTimeout(700);
  assert.deepEqual(await page.evaluate(() => window.seeks), [630]);
});
