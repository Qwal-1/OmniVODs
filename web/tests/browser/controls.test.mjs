import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

for (const player of ['youtube', 'kick']) {
  test(`${player} controls stay up while the mouse rests on them`, async t => {
    const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
    t.after(() => server.close());
    await server.listen();
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(8000);
    // Never answered, so the Kick player keeps loading instead of showing an error.
    await page.route('**/kick-test/**', () => {});
    await page.goto(server.resolvedUrls.local[0] + `tests/browser/controls.html?player=${player}`);
    const bar = page.locator('.activity-overlay');
    await bar.waitFor();
    if (player === 'kick') await page.locator('video').dispatchEvent('play');

    const hidden = page.locator('.activity-overlay[data-visible="false"]');
    const isHidden = async () => await hidden.count() === 1;
    const box = await bar.boundingBox();
    const onBar = [box.x + box.width / 2, box.y + box.height - 20];

    const cursor = () => page.evaluate(() => getComputedStyle(document.elementFromPoint(400, 100)).cursor);

    // Resting on the video still hides them, along with the mouse pointer.
    await page.mouse.move(400, 100);
    assert.equal(await isHidden(), false);
    assert.equal(await cursor(), 'pointer');
    await hidden.waitFor({ state: 'attached' });
    assert.equal(await cursor(), 'none');
    // The parts fade, not the panel. A fading parent would switch off the blur behind the buttons until it is done.
    await page.waitForFunction(() => {
      const bar = document.querySelector('.activity-overlay');
      return getComputedStyle(bar.querySelector('.player-controls'), '::before').opacity === '0';
    });
    assert.equal(await bar.evaluate(el => getComputedStyle(el).opacity), '1');

    // One move is enough, even though the controls were hidden when it happened.
    await page.mouse.move(...onBar);
    await page.waitForTimeout(3500);
    assert.equal(await isHidden(), false, 'controls must stay while hovered');

    // Going back to the video starts the countdown again.
    await page.mouse.move(400, 100);
    await page.waitForTimeout(500);
    assert.equal(await isHidden(), false);
    assert.equal(await cursor(), 'pointer', 'the mouse pointer must come back with the controls');
    await hidden.waitFor({ state: 'attached' });

    // Leaving the player hides them at once.
    await page.mouse.move(...onBar);
    await page.waitForTimeout(300);
    assert.equal(await isHidden(), false);
    await page.mouse.move(1200, 700);
    await page.waitForTimeout(300);
    assert.equal(await isHidden(), true);
  });
}
