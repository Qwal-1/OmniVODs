import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, user } from './app-page.mjs';

/**
 * Opens `path` with `stored` in the browser and an account that remembers what it is sent.
 * Without `preferences` nobody is signed in until `account.signedIn` is set.
 */
async function openWithAccount(t, { stored = {}, preferences, path = '/', beforeLoad } = {}) {
  // Not a page of the app: on a busy computer that could still be starting, and overwrite what is stored below.
  const { page } = await openApp(t, '/favicon.svg');
  const account = { signedIn: Boolean(preferences), preferences: { ...preferences }, saves: [], broken: false, answer: Promise.resolve() };
  await page.route('**/api/auth/me', async route => {
    await account.answer;
    await route.fulfill({ json: { user: account.signedIn ? { ...user, preferences: account.preferences } : null, providers: [] } });
  });
  await page.route('**/api/me/preferences', route => {
    const patch = route.request().postDataJSON();
    account.saves.push(patch);
    if (account.broken) return route.fulfill({ status: 500, json: { error: 'down' } });
    Object.assign(account.preferences, patch);
    return route.fulfill({ json: { preferences: account.preferences } });
  });
  await page.evaluate(values => {
    localStorage.clear();
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
  }, stored);
  await beforeLoad?.(account);
  await page.goto(new URL(path, page.url()).href);
  return { page, account };
}

const look = page => page.evaluate(() => [
  document.documentElement.classList.contains('dark') ? 'dark' : 'light', document.documentElement.dataset.palette,
].join(' '));
const waitForLook = (page, expected) => page.waitForFunction(([theme, palette]) =>
  document.documentElement.classList.contains('dark') === (theme === 'dark') && document.documentElement.dataset.palette === palette, expected.split(' '));
const inBrowser = (page, key) => page.evaluate(name => localStorage.getItem(name), key);
const pick = async (page, ...names) => {
  await page.getByRole('button', { name: 'Theme and colours' }).click();
  for (const name of names) {
    // As a person clicks: the colours of the last one may still be spreading over the button.
    const box = await page.getByRole('button', { name, exact: true }).boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(60);
  }
  await page.keyboard.press('Escape');
};
async function until(check, message) {
  for (let i = 0; i < 60; i += 1) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail(message);
}
/** Longer than the page waits before it saves. */
const settle = page => page.waitForTimeout(900);

test('a guest’s look stays in the browser', async t => {
  const { page, account } = await openWithAccount(t);
  await pick(page, 'Mint', 'Light');
  await settle(page);
  assert.deepEqual(account.saves, []);
  await page.reload();
  await waitForLook(page, 'light mint');
});

test('the look saved in the account wins on another device', async t => {
  const { page, account } = await openWithAccount(t, {
    stored: { 'omnivods:theme': 'dark', 'omnivods:palette': 'rose', 'omnivods.playerControls': 'pill' },
    preferences: { theme: 'light', palette: 'mint', playerControls: 'row', eyes: 'still' },
  });
  await waitForLook(page, 'light mint');
  await until(async () => await inBrowser(page, 'omnivods:palette') === 'mint', 'expected the browser to keep it');
  assert.equal(await inBrowser(page, 'omnivods:theme'), 'light');
  assert.equal(await inBrowser(page, 'omnivods.playerControls'), 'row');
  assert.equal(await inBrowser(page, 'omnivods:eyes'), 'still');
  await settle(page);
  assert.deepEqual(account.saves, []);
});

test('an account without a look gets the one chosen in this browser, but not the default', async t => {
  const chosen = await openWithAccount(t, { stored: { 'omnivods:theme': 'dark', 'omnivods:palette': 'midnight' }, preferences: { maxLines: 50 } });
  await until(() => chosen.account.saves.length > 0, 'expected the choice to be saved');
  assert.deepEqual(chosen.account.saves, [{ theme: 'dark', palette: 'midnight' }]);
  assert.equal(chosen.account.preferences.maxLines, 50);

  const untouched = await openWithAccount(t, { stored: { 'omnivods:theme': 'dark', 'omnivods:palette': 'blue-violet' }, preferences: { maxLines: 50 } });
  await untouched.page.getByRole('button', { name: 'Theme and colours' }).waitFor();
  await settle(untouched.page);
  assert.deepEqual(untouched.account.saves, []);
});

test('unknown values in the account change nothing', async t => {
  const { page, account } = await openWithAccount(t, { stored: { 'omnivods:palette': 'rose' }, preferences: { theme: 'system', palette: 'from-the-future' } });
  await page.getByRole('button', { name: 'Theme and colours' }).waitFor();
  await settle(page);
  assert.equal(await look(page), 'dark rose');
  assert.deepEqual(account.saves, []);
});

test('changes while signed in are saved once, with the last choice', async t => {
  const { page, account } = await openWithAccount(t, { preferences: { theme: 'dark', palette: 'rose' }, stored: { 'omnivods:palette': 'rose' } });
  await waitForLook(page, 'dark rose');
  await page.getByRole('button', { name: 'Test user' }).first().waitFor();
  await pick(page, 'Mint', 'Sky', 'Light');
  await waitForLook(page, 'light sky');
  await until(() => account.saves.length > 0, 'expected a save');
  await settle(page);
  assert.deepEqual(account.saves, [{ theme: 'light', palette: 'sky' }]);
  assert.equal(await inBrowser(page, 'omnivods:look-unsaved'), null);
});

test('a change made before the account has loaded is kept', async t => {
  let arrive;
  const { page, account } = await openWithAccount(t, {
    preferences: { theme: 'light', palette: 'mint' },
    beforeLoad: slow => { slow.answer = new Promise(resolve => { arrive = resolve; }); },
  });
  await pick(page, 'Peach');
  arrive();
  await until(() => account.saves.length > 0, 'expected a save');
  assert.equal(account.preferences.palette, 'peach');
  // What the viewer did not touch still comes from the account.
  await waitForLook(page, 'light peach');
});

test('a look that could not be saved stays and is saved on the next visit', async t => {
  const { page, account } = await openWithAccount(t, { preferences: { theme: 'dark', palette: 'rose' }, beforeLoad: down => { down.broken = true; } });
  await waitForLook(page, 'dark rose');
  await pick(page, 'Mint');
  await until(() => account.saves.length > 0, 'expected an attempt');
  await settle(page);
  assert.equal(await look(page), 'dark mint');
  assert.equal(await page.getByRole('alert').count(), 0);
  account.broken = false;
  await page.reload();
  await until(() => account.preferences.palette === 'mint', 'expected the save to be repeated');
  assert.equal(await look(page), 'dark mint');
});

test('signing out keeps the look, and signing in brings back the one of the account', async t => {
  const { page, account } = await openWithAccount(t, { preferences: { theme: 'dark', palette: 'rose' } });
  await waitForLook(page, 'dark rose');
  account.signedIn = false;
  await page.reload();
  await page.getByRole('button', { name: 'Sign in' }).or(page.getByRole('button', { name: 'Theme and colours' })).first().waitFor();
  assert.equal(await look(page), 'dark rose');
  await pick(page, 'Sky');
  await settle(page);
  account.signedIn = true;
  await page.reload();
  await waitForLook(page, 'dark rose');
  assert.deepEqual(account.saves, []);
});

test('the style of the controls is saved to the account', async t => {
  const { page, account } = await openWithAccount(t, { preferences: { maxLines: 50 }, path: '/watch/youtube/video1?t=600' });
  await page.getByTitle('Player settings').click();
  await page.locator('.player-layout').click();
  await until(() => account.saves.length > 0, 'expected a save');
  assert.deepEqual(account.saves, [{ playerControls: 'pill' }]);
});

test('the settings of a guest still move to an account that only has a look', async t => {
  const { page, account } = await openWithAccount(t, {
    stored: { 'omnivods:guest-prefs:v1': JSON.stringify({ hideNsfw: true }) },
    preferences: { theme: 'light', palette: 'mint' },
  });
  await waitForLook(page, 'light mint');
  await until(() => account.saves.length > 0, 'expected the settings to move');
  assert.deepEqual(account.preferences, { theme: 'light', palette: 'mint', hideNsfw: true });
});

test('Android TV ignores the look of the account and never saves one', async t => {
  const { page, account } = await openWithAccount(t, { stored: { 'omnivods:palette': 'rose' }, preferences: { theme: 'light', palette: 'mint' }, path: '/?tv=1' });
  await page.locator('html.tv-mode.dark').waitFor();
  await settle(page);
  assert.equal(await look(page), 'dark rose');
  assert.deepEqual(account.saves, []);
});
