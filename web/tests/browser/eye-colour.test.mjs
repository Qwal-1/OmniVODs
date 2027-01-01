// Every palette gives the eyes their own colour, which changes while they are shut.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, user } from './app-page.mjs';

const IRIS = {
  'Blue-violet': ['#1d8fe0', '#0f76c2'], Black: ['#8a93a6', '#6b7385'], Midnight: ['#4f6be8', '#3f55c4'], Sky: ['#27b7f0', '#0b93d6'],
  Peach: ['#f0844f', '#dd6a35'], Lilac: ['#9a6bf0', '#7d4bdb'], Mint: ['#22b48a', '#12976f'], Rose: ['#ec5c92', '#d43d77'],
};
const rgb = hex => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
const iris = (page, eye = '.brand-eye') => page.locator(`${eye} .fill-eye-iris`).first().evaluate(el => getComputedStyle(el).fill);
const button = (page, name) => page.getByRole('button', { name, exact: true });
const openMenu = page => page.getByRole('button', { name: 'Theme and colours' }).click();
const rests = page => page.waitForFunction(() => document.querySelector('.brand-eye').dataset.doing === 'nothing');

/** Notes the colour and the lid of an eye in every frame. */
const watch = (page, eye, lid) => page.evaluate(([eyeName, lidName]) => {
  window.frames_ = [];
  const note = () => {
    const el = document.querySelector(eyeName);
    if (el) {
      window.frames_.push([getComputedStyle(el.querySelector('.fill-eye-iris')).fill, parseFloat(el.querySelector(lidName).style.translate.split(' ')[1])]);
    }
    requestAnimationFrame(note);
  };
  note();
}, [eye, lid]);
/** The colours it had, and how far the lid was down at each change. */
const changes = page => page.evaluate(() => window.frames_.flatMap(([fill, lid], i, all) =>
  (i > 0 && all[i - 1][0] !== fill ? [{ fill, lid, before: all[i - 1][1] }] : [])));

test('every palette has its own eye colour, in the dark and the light theme', async t => {
  const { page } = await openApp(t, '/');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await openMenu(page);
  for (const [i, mode] of ['Dark', 'Light'].entries()) {
    await button(page, mode).click();
    for (const [name, colours] of Object.entries(IRIS)) {
      await button(page, name).click();
      // Reduced motion: at once, and the eye keeps still.
      assert.equal(await iris(page), rgb(colours[i]), `${name} ${mode}`);
    }
  }
  assert.equal(await page.locator('.brand-eye').getAttribute('data-doing'), null);
});

test('the dark parts of the light theme use the dark eye colour', async t => {
  const { page } = await openApp(t, '/');
  await page.evaluate(() => { localStorage.setItem('omnivods:theme', 'light'); localStorage.setItem('omnivods:palette', 'rose'); });
  await page.reload();
  await page.locator('.brand-eye').waitFor();
  const colours = await page.evaluate(() => ['night', ''].map(className => {
    const part = document.body.appendChild(Object.assign(document.createElement('div'), { className }));
    return getComputedStyle(part).getPropertyValue('--color-eye-iris');
  }));
  assert.deepEqual(colours, [IRIS.Rose[0], IRIS.Rose[1]]);
});

test('Android TV keeps its eye colour', async t => {
  const { page } = await openApp(t, '/');
  await page.evaluate(() => localStorage.setItem('omnivods:palette', 'peach'));
  await page.goto(new URL('/?tv=1', page.url()).href);
  await page.waitForFunction(() => document.documentElement.classList.contains('tv-mode') && document.documentElement.dataset.palette === 'peach');
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-eye-iris')), '#1d8fe0');
});

test('the logo changes its colour only while it is shut', async t => {
  const { page } = await openApp(t, '/');
  await openMenu(page);
  await watch(page, '.brand-eye', '.brand-lid');
  await button(page, 'Peach').click();
  await rests(page);
  const [change, ...more] = await changes(page);
  assert.deepEqual(more, []);
  assert.equal(change.fill, rgb(IRIS.Peach[0]));
  assert.ok(change.lid === 66 && change.before === 66, JSON.stringify(change));
  // The same one again does nothing.
  await button(page, 'Peach').click();
  assert.equal(await page.locator('.brand-eye').getAttribute('data-doing'), 'nothing');
});

test('quick clicks through the palettes end on the last one', async t => {
  const { page } = await openApp(t, '/');
  await openMenu(page);
  await watch(page, '.brand-eye', '.brand-lid');
  for (const name of ['Peach', 'Mint', 'Rose', 'Sky', 'Lilac']) {
    await button(page, name).click();
    await page.waitForTimeout(name === 'Rose' ? 300 : 60);
  }
  await rests(page);
  assert.equal(await iris(page), rgb(IRIS.Lilac[0]));
  const seen = await changes(page);
  assert.ok(seen.every(change => change.lid === 66 && change.before === 66), JSON.stringify(seen));
  // The light theme squints as before, in its own colour.
  await button(page, 'Light').click();
  await page.waitForFunction(() => document.querySelector('.brand-eye').dataset.doing === 'squint');
  assert.equal(await iris(page), rgb(IRIS.Lilac[1]));
});

test('an eye that has had enough stays shut and just changes its colour', async t => {
  const { page } = await openApp(t, '/');
  const logo = page.getByRole('link', { name: 'OmniVODs' }).first();
  for (let i = 0; i < 4; i++) await logo.click();
  await openMenu(page);
  await button(page, 'Mint').click();
  await page.waitForFunction(() => document.documentElement.dataset.palette === 'mint');
  assert.equal(await page.locator('.brand-eye').getAttribute('data-doing'), 'shut');
  assert.equal(await iris(page), rgb(IRIS.Mint[0]));
});

test('a look from the account changes the colour without a blink', async t => {
  const { page } = await openApp(t, '/', { account: { ...user, preferences: { palette: 'rose' } } });
  await page.waitForFunction(() => document.documentElement.dataset.palette === 'rose');
  assert.equal(await iris(page), rgb(IRIS.Rose[0]));
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.brand-eye').getAttribute('data-doing'), null);
});

test('the eye over a paused video changes its colour while it is shut too', async t => {
  const { page } = await openApp(t, '/watch/youtube/video1');
  await page.waitForFunction(() => window.fakePlayer);
  await page.evaluate(() => { window.fakePlayer.setState(1); window.fakePlayer.setState(2); });
  await page.locator('.dozing-eye[data-doing="awake"]').waitFor();
  await openMenu(page);
  await watch(page, '.dozing-eye', '.dozing-lid');
  await button(page, 'Rose').click();
  // It only shows for a moment, so look at what was noted.
  await page.waitForFunction(colour => window.frames_.some(([fill]) => fill === colour), rgb(IRIS.Rose[0]));
  await page.locator('.dozing-eye[data-doing="awake"]').waitFor();
  const [change, ...more] = await changes(page);
  assert.deepEqual(more, []);
  assert.equal(change.fill, rgb(IRIS.Rose[0]));
  assert.ok(change.lid === 66 && change.before === 66, JSON.stringify(change));
});
