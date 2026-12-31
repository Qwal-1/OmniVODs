import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, vods } from './app-page.mjs';

const doing = (page, what) => page.waitForFunction(expected =>
  document.querySelector('.brand-eye').dataset.doing === expected, what);
const lookX = page => page.evaluate(() =>
  Number(/translate\((-?[\d.]+)px/.exec(document.querySelector('.brand-eye .eye-pupil').style.transform)?.[1]));

test('the logo squints when the light theme is turned on, and only then', async t => {
  const { page } = await openApp(t, '/');
  await page.getByTitle('Theme and colours').click();
  const choose = name => page.getByRole('button', { name, exact: true }).click();
  await choose('Dark');
  assert.equal(await page.locator('.brand-eye').getAttribute('data-doing'), null);
  await choose('Light');
  await doing(page, 'squint');
  await doing(page, 'nothing');
  await choose('Light');
  await choose('Dark');
  assert.equal(await page.locator('.brand-eye').getAttribute('data-doing'), 'nothing');
});

test('the logo reads along with the search', async t => {
  const { page } = await openApp(t, '/');
  await page.locator('.vod-card').first().waitFor();
  await page.keyboard.press('/');
  const search = page.getByPlaceholder(/^Search VOD titles/);
  await search.pressSequentially('a');
  const start = await lookX(page);
  await search.pressSequentially(' long search for something');
  const end = await lookX(page);
  assert.ok(start < -15 && end > start + 15, `${start} to ${end}`);
  // Nobody types, so it looks up again.
  await page.waitForFunction(() => document.querySelector('.brand-eye .eye-pupil').style.transform === 'translate(0px, 0px)');
});

test('the logo blinks now and then', async t => {
  const { page } = await openApp(t, '/');
  await page.clock.install();
  await page.reload();
  await page.locator('.brand-eye').waitFor();
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    window.seen = [];
    new MutationObserver(() => window.seen.push(document.querySelector('.brand-eye').dataset.doing))
      .observe(document.querySelector('.brand-eye'), { attributeFilter: ['data-doing'] });
  });
  await page.clock.runFor(31_000);
  assert.ok((await page.evaluate(() => window.seen)).includes('blink'));
});

test('the logo tears up in the last seconds of a VOD, and the big eye blinks when it is over', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1?t=7100');
  await page.waitForFunction(() => window.fakePlayer?.position === 7100);
  await page.evaluate(() => window.fakePlayer.setState(1));
  await page.waitForTimeout(700);
  assert.equal(await page.locator('.brand-eye').getAttribute('data-doing'), null);
  await page.evaluate(() => { window.fakePlayer.position = 7192; });
  await doing(page, 'cry');
  await page.evaluate(() => { window.fakePlayer.position = 7200; window.fakePlayer.setState(0); });
  await doing(page, 'dry');
  await page.locator('.dozing-eye[data-doing="end"]').waitFor();
  await page.locator('.dozing-eye[data-doing="awake"]').waitFor();
});

test('a stream that goes live while the homepage is open wakes up', async t => {
  const listed = [...vods];
  const { page, listRequests } = await openApp(t, '/', { listed });
  await page.clock.install();
  await page.reload();
  await page.locator('.vod-card').first().waitFor();
  const before = listRequests.length;
  listed.unshift({ ...vods[1], id: 'yt:live', externalId: 'live', title: 'New stream', isLive: true });
  await page.clock.runFor(61_000);
  await page.getByRole('link', { name: 'New stream' }).last().waitFor();
  assert.ok(listRequests.length > before);
  assert.equal(await page.locator('.card-wake').count(), 1);
  // The same stream under another id doesn't wake up again.
  listed[0] = { ...listed[0], id: 'yt:live2', title: 'Renamed stream' };
  await page.clock.runFor(61_000);
  await page.getByRole('link', { name: 'Renamed stream' }).last().waitFor();
  assert.equal(await page.locator('.card-wake').count(), 0);
});

test('a stream that is live already just shows its picture', async t => {
  const { page } = await openApp(t, '/', { listed: [{ ...vods[1], isLive: true }] });
  await page.locator('.vod-card').waitFor();
  assert.equal(await page.locator('.card-wake').count(), 0);
});

test('reduced motion keeps the logo still', async t => {
  const { page } = await openApp(t, '/');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await page.locator('.vod-card').first().waitFor();
  await page.keyboard.press('/');
  await page.getByPlaceholder(/^Search VOD titles/).pressSequentially('chess');
  await page.getByTitle('Theme and colours').click();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  assert.equal(await page.locator('.brand-eye').getAttribute('data-doing'), null);
  assert.ok(Number.isNaN(await lookX(page)));
});
