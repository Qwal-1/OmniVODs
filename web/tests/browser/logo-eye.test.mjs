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

// How far the pupil is turned, and how far it should be for the text cursor. The place of the text cursor
// comes from a copy of the field's text in a plain element, so not from the way the app measures it.
const gaze = page => page.evaluate(() => {
  const input = document.querySelector('input[aria-label="Search"]');
  const style = getComputedStyle(input);
  const copy = document.createElement('span');
  copy.style.cssText = `position: fixed; top: 0; left: 0; visibility: hidden; white-space: pre; font: ${style.font}`;
  const at = input.selectionDirection === 'backward' ? input.selectionStart : input.selectionEnd;
  copy.textContent = input.value.slice(0, at);
  document.body.append(copy);
  const width = copy.getBoundingClientRect().width;
  copy.remove();
  const field = input.getBoundingClientRect();
  const left = field.left + parseFloat(style.paddingLeft);
  const right = field.right - parseFloat(style.paddingRight);
  const eye = document.querySelector('.brand-eye').getBoundingClientRect();
  const dx = Math.min(right, Math.max(left, left + width - input.scrollLeft)) - (eye.left + eye.width / 2);
  const dy = field.top + field.height / 2 - (eye.top + eye.height / 2);
  const turned = /translate\((-?[\d.]+)px, (-?[\d.]+)px/.exec(document.querySelector('.brand-eye .eye-pupil').style.transform);
  // The eye is wider than it is high, so it turns up to 24 sideways and 13 up or down.
  const x = turned ? turned[1] / 24 : 0;
  const y = turned ? turned[2] / 13 : 0;
  const off = Math.abs(Math.atan2(y, x) - Math.atan2(dy, dx)) * 180 / Math.PI;
  return { x, y, dx, dy, off: Math.min(off, 360 - off), far: Math.hypot(x, y), scrolled: input.scrollLeft };
});

async function looksAtTextCursor(page, what) {
  let seen;
  // The eye turns in the frame after the last key.
  await page.waitForTimeout(100);
  for (let tries = 0; tries < 20; tries++) {
    seen = await gaze(page);
    if (seen.off < 4 && Math.abs(seen.far - Math.min(1, Math.hypot(seen.dx, seen.dy) / 150)) < 0.05) return seen;
    await page.waitForTimeout(50);
  }
  assert.fail(`${what}: ${JSON.stringify(seen)}`);
}

for (const width of [1280, 800, 390]) {
  test(`the logo looks at the text cursor in the search, ${width} pixels wide`, async t => {
    const { page } = await openApp(t, '/');
    await page.setViewportSize({ width, height: 800 });
    await page.locator('.vod-card').first().waitFor();
    await page.keyboard.press('/');
    const search = page.getByPlaceholder(/^Search VOD titles/);
    const start = await looksAtTextCursor(page, 'empty');
    await search.pressSequentially('long search for');
    const end = await looksAtTextCursor(page, 'typing');
    assert.ok(end.x > start.x + 0.1, `${start.x} to ${end.x}`);
    await page.keyboard.press('Home');
    await looksAtTextCursor(page, 'Home');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await looksAtTextCursor(page, 'arrow keys');
    await page.keyboard.press('End');
    await looksAtTextCursor(page, 'End');
    await page.keyboard.press('Shift+Home');
    await looksAtTextCursor(page, 'selecting backwards');
    await search.click({ position: { x: 90, y: 20 } });
    await looksAtTextCursor(page, 'click');
    await search.fill('a search that is much longer than the field it is typed in '.repeat(3));
    await page.keyboard.press('End');
    assert.ok((await looksAtTextCursor(page, 'long text')).scrolled > 0);
    await page.keyboard.press('Home');
    assert.equal((await looksAtTextCursor(page, 'Home in long text')).scrolled, 0);
  });
}

test('the logo stays with the text cursor until the mouse moves or the search is left', async t => {
  const { page } = await openApp(t, '/');
  await page.locator('.vod-card').first().waitFor();
  await page.keyboard.press('/');
  const search = page.getByPlaceholder(/^Search VOD titles/);
  await search.pressSequentially('chess');
  const typed = await looksAtTextCursor(page, 'typing');
  // Too soon after typing.
  await page.mouse.move(1200, 30);
  await page.waitForTimeout(100);
  assert.equal((await gaze(page)).x, typed.x);
  await page.waitForTimeout(1800);
  assert.equal((await gaze(page)).x, typed.x);
  await page.mouse.move(1210, 30);
  await page.waitForFunction(() => document.querySelector('.brand-eye .eye-pupil').style.transform.startsWith('translate(24px'));
  await search.pressSequentially('s');
  await looksAtTextCursor(page, 'typing again');
  await search.blur();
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
