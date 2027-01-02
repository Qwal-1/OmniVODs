// "I hate rounded corners" in the colour menu.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, user } from './app-page.mjs';

const cornersSwitch = page => page.getByRole('switch', { name: 'I hate rounded corners' });
const radius = (page, selector) => page.locator(selector).first().evaluate(el => getComputedStyle(el).borderTopLeftRadius);

test('the switch makes corners square, keeps circles round and outlives a reload', async t => {
  const { page } = await openApp(t, '/');
  await page.getByRole('button', { name: 'Theme and colours' }).click();
  assert.equal(await cornersSwitch(page).getAttribute('aria-checked'), 'false');
  assert.notEqual(await radius(page, '.watch-menu'), '0px');
  await cornersSwitch(page).click();
  assert.equal(await cornersSwitch(page).getAttribute('aria-checked'), 'true');
  assert.equal(await radius(page, '.watch-menu'), '0px');
  assert.equal(await radius(page, '.palette-swatches button'), '50%');

  await page.reload();
  await page.getByRole('button', { name: 'Theme and colours' }).click();
  assert.equal(await radius(page, '.watch-menu'), '0px');
  await cornersSwitch(page).click();
  assert.notEqual(await radius(page, '.watch-menu'), '0px');
});

test('square corners are saved to the account and come from it', async t => {
  const { page } = await openApp(t, '/');
  const preferences = { corners: 'square' };
  const saves = [];
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: { ...user, preferences }, providers: [] } }));
  await page.route('**/api/me/preferences', route => {
    saves.push(route.request().postDataJSON());
    Object.assign(preferences, saves.at(-1));
    return route.fulfill({ json: { preferences } });
  });
  await page.reload();
  await page.locator('html[data-corners=square]').waitFor();
  await page.getByRole('button', { name: 'Theme and colours' }).click();
  const saved = page.waitForResponse('**/api/me/preferences');
  await cornersSwitch(page).click();
  await saved;
  assert.deepEqual(saves, [{ corners: 'round' }]);
});

test('Android TV keeps its round corners', async t => {
  const { page } = await openApp(t, '/');
  await page.evaluate(() => localStorage.setItem('omnivods:corners', 'square'));
  await page.goto(new URL('/?tv=1', page.url()).href);
  await page.locator('html.tv-mode').waitFor();
  await page.locator('.rounded-full').first().waitFor({ state: 'attached' });
  assert.notEqual(await radius(page, '.rounded-full'), '0px');
});
