import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

async function openPlayer(t, startSec, query = '') {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.clock.install();
  await page.goto(`${server.resolvedUrls.local[0]}tests/browser/youtube-live.html?t=${startSec}${query}`);
  await page.waitForFunction(() => window.reported);
  return page;
}

test('a live YouTube stream resumes without reporting the live position first', async t => {
  const page = await openPlayer(t, 600);
  await page.clock.runFor(5000);
  const reported = await page.evaluate(() => window.reported);
  assert.ok(reported.length > 0, 'expected progress after the resume seek');
  assert.ok(Math.max(...reported) < 620, `reported ${Math.max(...reported)}`);
  // An hour of stream, 10 minutes in.
  assert.match(await page.getByTitle('Jump to live').innerText(), /-49:/);
});

test('catch-up on YouTube ends at live and leaves the saved speed alone', async t => {
  const page = await openPlayer(t, 3520);
  await page.clock.runFor(4000);
  await page.getByRole('button', { name: 'Catch up' }).click();
  await page.getByRole('button', { name: '1.5x', exact: true }).first().click();
  await page.clock.runFor(100_000);
  await page.getByTitle('Watching live').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('omnivods:playback-rate')), null);
  assert.equal(await page.getByRole('button', { name: 'Catch up' }).count(), 0);
});

test('YouTube counts as live wherever its latency puts the viewer', async t => {
  const page = await openPlayer(t, 0);
  await page.clock.runFor(8000);
  await page.getByTitle('Watching live').waitFor();
});

test('YouTube still counts as live when it reports no seekable range', async t => {
  const page = await openPlayer(t, 0, '&seekable=0');
  await page.clock.runFor(8000);
  await page.getByTitle('Watching live').waitFor();
});
