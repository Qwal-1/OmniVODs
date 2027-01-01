// The eye of the logo on its way between the homepage and the watch page.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, vods } from './app-page.mjs';

/** Opens the app with flights that stand still until `at` moves them. */
async function openHeld(t, path, { width = 1280, reducedMotion, ...options } = {}) {
  const { page } = await openApp(t, path, options);
  await page.setViewportSize({ width, height: 800 });
  await page.addInitScript(() => {
    window.flights = 0;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      if (this.matches('.flying-eye')) window.flights++;
      if (this.closest('.flying-eye')) animation.pause();
      return animation;
    };
  });
  if (reducedMotion) await page.emulateMedia({ reducedMotion });
  await page.reload();
  await page.locator('.brand-eye').first().waitFor({ state: 'attached' });
  return page;
}

const card = page => page.locator('.vod-card a[href="/watch/youtube/video1"]').first();
const watchLogo = page => page.locator('.watch-bar a').first();
const flying = (page, to) => page.waitForFunction(where => document.documentElement.dataset.logoFlies === where, to);
const landed = page => page.waitForFunction(() => !document.documentElement.dataset.logoFlies);
const at = (page, t) => page.evaluate(part => {
  for (const animation of document.querySelector('.flying-eye').getAnimations({ subtree: true })) {
    animation.currentTime = part * animation.effect.getTiming().duration;
  }
}, t);
const finish = page => page.evaluate(() => {
  document.querySelector('.flying-eye').getAnimations({ subtree: true }).forEach(animation => animation.finish());
});
/** The middle and the size of the drawing, which keeps its shape in a box of another shape. */
const eye = (page, selector) => page.locator(selector).evaluate(el => {
  const box = el.getBoundingClientRect();
  return [box.left + box.width / 2, box.top + box.height / 2, Math.min(box.width / 140, box.height / 100) * 100];
});
const near = (a, b, what) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) < 0.6, `${what}: ${a} and ${b}`));
const visible = (page, selector) => page.locator(selector).evaluate(el => getComputedStyle(el).visibility === 'visible' && el.getBoundingClientRect().width > 0);

for (const width of [1280, 1920, 390]) {
  test(`the eye flies from one logo to the other, ${width} pixels wide`, async t => {
    const page = await openHeld(t, '/', { width });
    await card(page).waitFor();
    for (const [to, link] of [['watch', card(page)], ['home', watchLogo(page)]]) {
      const start = await eye(page, '.brand-eye');
      await link.click();
      await flying(page, to);
      await page.locator(to === 'watch' ? '.watch-bar h1' : '.vod-card >> nth=0').waitFor();
      await at(page, 0);
      near(await eye(page, '.flying-eye svg'), start, `start to ${to}`);
      assert.equal(await visible(page, '.brand-eye'), false);
      await at(page, 0.99999);
      near(await eye(page, '.flying-eye svg'), await eye(page, '.brand-eye'), `end at ${to}`);
      await finish(page);
      await landed(page);
      assert.equal(await visible(page, '.brand-eye'), true);
      assert.equal(await page.locator('.flying-eye').isVisible(), false);
    }
  });
}

test('back and forward fly too, and a change of mind halfway starts from there', async t => {
  const page = await openHeld(t, '/');
  await card(page).click();
  await flying(page, 'watch');
  await finish(page);
  await landed(page);
  await page.goBack();
  await flying(page, 'home');
  await card(page).waitFor();
  await at(page, 0.3);
  const halfway = await eye(page, '.flying-eye svg');
  await page.goForward();
  await flying(page, 'watch');
  await at(page, 0);
  near(await eye(page, '.flying-eye svg'), halfway, 'halfway');
  await page.locator('.watch-bar').waitFor();
  await finish(page);
  await landed(page);
  assert.equal(await visible(page, '.brand-eye'), true);
});

test('the watch page opens and can be used while the eye still flies', async t => {
  const page = await openHeld(t, '/');
  await card(page).click();
  await flying(page, 'watch');
  await page.waitForFunction(() => window.fakePlayer?.state === 1);
  await at(page, 0.99999);
  await watchLogo(page).click();
  await page.waitForFunction(() => location.pathname === '/');
});

test('the watch page shows the eye without the name', async t => {
  const page = await openHeld(t, '/watch/youtube/video1');
  await watchLogo(page).waitFor();
  assert.equal(await watchLogo(page).innerText(), '');
  assert.equal(await page.getByRole('link', { name: 'OmniVODs library' }).count(), 1);
});

test('nothing flies on a direct load, in a new tab or from other pages', async t => {
  const page = await openHeld(t, '/watch/youtube/video1');
  await page.locator('.watch-bar').waitFor();
  assert.equal(await page.evaluate(() => window.flights), 0);
  await page.goto(new URL('/', page.url()).href);
  await card(page).click({ modifiers: ['ControlOrMeta'] });
  await page.goto(new URL('/chat', page.url()).href);
  // The page opens with a window over it.
  await page.getByRole('link', { name: 'OmniVODs' }).first().evaluate(link => link.click());
  await card(page).waitFor();
  assert.equal(await page.evaluate(() => window.flights), 0);
});

test('nothing flies with reduced motion', async t => {
  const page = await openHeld(t, '/', { reducedMotion: 'reduce' });
  await card(page).click();
  await watchLogo(page).click();
  await card(page).waitFor();
  assert.equal(await page.evaluate(() => window.flights), 0);
  assert.equal(await visible(page, '.brand-eye'), true);
});

test('theater mode has no logo to fly to', async t => {
  const page = await openHeld(t, '/');
  await page.evaluate(() => localStorage.setItem('omnivods.theaterMode', 'true'));
  await card(page).click();
  await page.locator('.watch-bar[data-theater]').waitFor();
  assert.equal(await page.evaluate(() => window.flights), 0);
  assert.equal(await visible(page, '.brand-eye'), true);
  await page.goBack();
  await card(page).waitFor();
  assert.equal(await visible(page, '.brand-eye'), true);
});

test('the eye is gone when the VOD turns out not to exist', async t => {
  const page = await openHeld(t, '/', { listed: [{ ...vods[0], id: 'yt:gone', externalId: 'gone' }] });
  await page.locator('.vod-card a[href="/watch/youtube/gone"]').first().click();
  await page.getByText("This VOD doesn't exist").waitFor();
  await landed(page);
  assert.equal(await page.locator('.flying-eye').isVisible(), false);
});
