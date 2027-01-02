import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const LEVELS = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=1920x1080,CODECS="avc1.42e01e,mp4a.40.2"
1080.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360,CODECS="avc1.42e01e,mp4a.40.2"
360.m3u8
`;

async function openPlayer(t, player, query = '', options = { viewport: { width: 1280, height: 800 } }) {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage(options);
  page.setDefaultTimeout(8000);
  // Never answered, so only the stand-in decides what the Kick player sees.
  // With `levels` it does learn which qualities there are.
  await page.route('**/kick-test/**', route => {
    if (query.includes('levels') && route.request().url().endsWith('master.m3u8')) {
      return route.fulfill({ contentType: 'application/vnd.apple.mpegurl', body: LEVELS });
    }
  });
  await page.goto(`${server.resolvedUrls.local[0]}tests/browser/shared-controls.html?player=${player}${query}`);
  if (!query.includes('slow')) await page.waitForSelector('body[data-ready="true"]');
  return page;
}

const media = page => page.evaluate(() => window.media);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 20, `${actual} is not near ${expected}`);

// Both players must behave the same, so every check runs on both.
for (const player of ['youtube', 'kick']) {
  test(`${player}: the seek bar previews, jumps and drags`, async t => {
    const page = await openPlayer(t, player);
    const box = await page.locator('[class~="group/bar"]').boundingBox();
    const at = part => [box.x + box.width * part, box.y + box.height / 2];

    await page.mouse.move(...at(0.5));
    await page.getByText('Main topic').waitFor();
    assert.deepEqual((await media(page)).seeks, [], 'hovering must not seek');

    await page.mouse.down();
    near((await media(page)).time, 3600);
    await page.mouse.move(...at(0.75));
    near((await media(page)).time, 5400);
    // The drag goes on outside the bar and stops at the end of the video.
    await page.mouse.move(box.x + box.width + 100, box.y - 200);
    assert.equal((await media(page)).time, 7200);
    await page.mouse.move(...at(0.25));
    await page.mouse.up();
    const { time, reported, seeks } = await media(page);
    near(time, 1800);
    assert.ok(reported.includes(time), 'the new position must be reported');
    await page.mouse.move(...at(0.9));
    assert.equal((await media(page)).seeks.length, seeks.length, 'releasing must end the drag');
  });

  test(`${player}: the speed menu changes and saves the speed`, async t => {
    const page = await openPlayer(t, player);
    await page.getByTitle('Playback speed').click();
    await page.getByRole('button', { name: '1.5x', exact: true }).click();
    assert.equal((await media(page)).rate, 1.5);
    assert.equal(await page.getByRole('button', { name: '1x (Normal)' }).count(), 0, 'the menu must close');
    await page.getByLabel('Playback speed 1.5x').waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('omnivods:playback-rate')), '1.5');
  });

  test(`${player}: a narrow player keeps the speed in the settings menu`, async t => {
    const page = await openPlayer(t, player);
    const speed = page.getByRole('button', { name: /^Playback speed/ });
    await page.getByTitle('Player settings').click();
    assert.equal(await speed.count(), 1, 'the menu must not repeat a button on the bar');
    await page.getByTitle('Player settings').click();
    await page.evaluate(() => { document.getElementById('player').style.width = '480px'; });
    await speed.waitFor({ state: 'hidden' });
    // The mouse was left outside the smaller player, which hides the controls.
    await page.mouse.move(100, 60);
    await page.mouse.move(110, 70);
    await page.getByTitle('Player settings').click();
    await speed.click();
    await page.getByRole('button', { name: '1.5x', exact: true }).click();
    assert.equal((await media(page)).rate, 1.5);
  });

  test(`${player}: a changed speed has a button on a phone until it is normal again`, async t => {
    const page = await openPlayer(t, player, '', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const button = page.locator('.player-controls [data-setting="speed"] > button');
    const choose = async name => {
      await page.getByRole('button', { name, exact: true }).tap();
      await page.locator('.player-menu').waitFor({ state: 'detached' });
    };
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => { document.getElementById('player').style.width = '100%'; });
      await button.waitFor({ state: 'hidden' });
      await page.getByTitle('Player settings').tap();
      await page.locator('.player-menu').getByRole('button', { name: 'Playback speed 1x' }).tap();
      await choose('1.5x');
      await button.waitFor();
      assert.equal(await button.textContent(), '1.5x');
      // Nothing sticks out or overlaps.
      const boxes = await page.locator('.player-controls').evaluate(bar => {
        const parts = [...bar.querySelectorAll('button, .player-time')].filter(el => el.checkVisibility({ visibilityProperty: true }));
        return [bar, ...parts].map(el => { const { left, right } = el.getBoundingClientRect(); return { left, right }; });
      });
      const [bar, ...parts] = boxes;
      parts.sort((a, b) => a.left - b.left);
      assert.ok(parts[0].left >= bar.left - 1 && parts.at(-1).right <= bar.right + 1, JSON.stringify(boxes));
      parts.slice(1).forEach((part, i) => assert.ok(part.left >= parts[i].right - 1, JSON.stringify(boxes)));

      await button.tap();
      await choose('1x (Normal)');
      await button.waitFor({ state: 'hidden' });
    }
  });

  test(`${player}: the choice between one pill and a thin row is remembered`, async t => {
    const page = await openPlayer(t, player);
    const panel = page.locator('.player-panel');
    assert.equal(await panel.getAttribute('data-layout'), 'row');
    await page.getByTitle('Player settings').click();
    await page.getByTitle('Switch between one pill and a thin row').click();
    await page.locator('.player-panel[data-layout="pill"]').waitFor();
    await page.reload();
    await page.locator('.player-panel[data-layout="pill"]').waitFor();
  });

  for (const [name, viewport] of [['upright', { width: 390, height: 844 }], ['sideways', { width: 844, height: 390 }]]) {
    test(`${player}: a phone held ${name} only has the large play eye, and a tap reaches it`, async t => {
      const page = await openPlayer(t, player, '', { viewport, hasTouch: true, isMobile: true });
      await page.evaluate(() => Object.assign(document.getElementById('player').style, { width: '100vw', height: '100vh' }));
      assert.equal(await page.locator('.player-eye').isVisible(), false);
      const pause = page.getByRole('button', { name: 'Pause video' });
      await pause.waitFor({ state: 'hidden' });
      await page.touchscreen.tap(viewport.width / 4, 40);
      await pause.tap();
      assert.equal((await media(page)).paused, true);
      await page.getByRole('button', { name: 'Play video' }).first().tap();
      assert.equal((await media(page)).paused, false);
    });
  }

  for (const layout of ['row', 'pill']) {
    for (const [width, height] of [[360, 740], [390, 844], [844, 390]]) {
      test(`${player}: the ${layout} has a plain play button at the bottom left of a phone, ${width} wide`, async t => {
        const page = await openPlayer(t, player, '', { viewport: { width, height }, hasTouch: true, isMobile: true });
        await page.evaluate(style => localStorage.setItem('omnivods.playerControls', style), layout);
        await page.reload();
        await page.waitForSelector('body[data-ready="true"]');
        await page.evaluate(() => Object.assign(document.getElementById('player').style, { width: '100vw', height: '100vh' }));
        const panel = page.locator(`.player-panel[data-layout="${layout}"]`);
        const button = name => panel.getByRole('button', { name, exact: true });
        // Held sideways, the bar comes with a tap on the video.
        if (width > height) {
          await panel.and(page.locator('[data-visible="false"]')).waitFor({ state: 'attached' });
          await page.touchscreen.tap(width / 4, 40);
        }
        await button('Pause').tap();
        assert.equal((await media(page)).paused, true);
        await button('Play').waitFor();
        assert.equal(await button('Play').locator('.play-lid').count(), 0, 'it must not be an eye');
        const box = await button('Play').boundingBox();
        assert.ok(box.x < 30 && box.width >= 40 && box.height >= 40, JSON.stringify(box));
        const edges = await panel.locator('.player-controls button:visible').evaluateAll(all => all.map(el => el.getBoundingClientRect()).map(r => [r.left, r.right]));
        edges.sort((a, b) => a[0] - b[0]);
        assert.equal(edges[0][0], box.x, 'it has to be the first button');
        edges.forEach(([, right], i) => assert.ok(right <= (edges[i + 1]?.[0] ?? width) + 0.5, `${JSON.stringify(edges)}`));
        await button('Play').tap();
        assert.equal((await media(page)).paused, false);
      });
    }
  }

  test(`${player}: a mouse keeps the eye in the bar and gets no plain play button`, async t => {
    const page = await openPlayer(t, player);
    await page.locator('.player-eye').waitFor();
    assert.equal(await page.locator('.player-play').isVisible(), false);
  });

  test(`${player}: keyboard shortcuts work outside text fields`, async t => {
    const page = await openPlayer(t, player);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('l');
    await page.keyboard.press('j');
    await page.keyboard.press('ArrowLeft');
    assert.deepEqual((await media(page)).seeks, [605, 615, 605, 600]);
    await page.keyboard.press('k');
    assert.equal((await media(page)).paused, true);
    await page.keyboard.press(' ');
    assert.equal((await media(page)).paused, false);
    await page.keyboard.press('m');
    assert.equal((await media(page)).muted, true);
    await page.keyboard.press('Control+m');
    assert.equal((await media(page)).muted, true, 'browser shortcuts must be left alone');

    await page.evaluate(() => document.body.append(document.createElement('textarea')));
    await page.locator('textarea').focus();
    await page.keyboard.press('m');
    assert.equal((await media(page)).muted, true, 'typing must not control the player');
  });

  test(`${player}: a range is shown and controlled as if it were the whole video`, async t => {
    const page = await openPlayer(t, player, '&range=590-630');
    await page.getByText('0:10 / 0:40').waitFor();
    const box = await page.locator('[class~="group/bar"]').boundingBox();
    const click = async part => {
      await page.mouse.click(box.x + box.width * part, box.y + box.height / 2);
      await page.evaluate(() => document.activeElement?.blur());
      return (await media(page)).time;
    };
    const middle = await click(0.5);
    assert.ok(Math.abs(middle - 610) < 1, `${middle} is not the middle of the range`);
    // Skipping stops at the ends of the range.
    assert.ok(await click(0.05) > 590);
    await page.keyboard.press('ArrowLeft');
    assert.equal((await media(page)).time, 590);
    assert.ok(await click(0.95) < 630);
    await page.keyboard.press('ArrowRight');
    assert.equal((await media(page)).time, 630);
  });

  test(`${player}: volume slider and mute button agree`, async t => {
    const page = await openPlayer(t, player);
    const slider = page.locator('input[type="range"]').last();
    await slider.focus();
    await slider.press('Home');
    assert.equal((await media(page)).muted, true);
    await slider.press('End');
    const { muted, volume } = await media(page);
    assert.deepEqual([muted, volume], [false, 1]);
    await page.getByTitle('Mute (M)').click();
    assert.equal((await media(page)).muted, true);
    assert.equal(await slider.inputValue(), '0');
  });

  test(`${player}: the volume icon has fewer sound waves when it is quieter`, async t => {
    const page = await openPlayer(t, player);
    const slider = page.locator('input[type="range"]').last();
    const mute = page.getByTitle('Mute (M)');
    // Each sound wave is one arc. The cross of the muted icon has none.
    const waves = async () => (await mute.locator('path').last().getAttribute('d')).match(/a/g)?.length ?? 0;
    const press = async (key, times = 1) => {
      for (let i = 0; i < times; i++) await slider.press(key);
    };
    await press('End');
    assert.equal(await waves(), 2);
    await press('ArrowLeft', 10);
    assert.deepEqual([(await media(page)).volume, await waves()], [0.5, 2]);
    await press('ArrowLeft');
    assert.deepEqual([(await media(page)).volume, await waves()], [0.45, 1]);
    await mute.click();
    assert.equal(await waves(), 0);
    await mute.click();
    assert.equal(await waves(), 1);
    await press('Home');
    assert.equal(await waves(), 0);
  });

  test(`${player}: live streams can catch up and jump to live`, async t => {
    const page = await openPlayer(t, player, '&live');
    await page.getByTitle('Jump to live').waitFor();
    await page.getByRole('button', { name: 'Catch up' }).click();
    assert.equal((await media(page)).rate, 1.5);
    await page.getByTitle('Catching up at 1.5x until live. Click for 2x').click();
    assert.equal((await media(page)).rate, 2);
    assert.equal(await page.evaluate(() => localStorage.getItem('omnivods:playback-rate')), null);

    await page.getByTitle('Jump to live').click();
    await page.getByTitle('Watching live').waitFor();
    const { rate, time } = await media(page);
    assert.equal(rate, 1, 'reaching live must end catch-up');
    near(time, 7200);
  });

  test(`${player}: a paused video shows the play eye, and a click on it plays`, async t => {
    const page = await openPlayer(t, player);
    const eye = page.getByLabel('Play video').and(page.locator(':visible'));
    assert.equal(await eye.count(), 0);
    await page.mouse.click(200, 100);
    assert.equal((await media(page)).paused, true);
    await eye.click();
    assert.equal((await media(page)).paused, false);
    await eye.waitFor({ state: 'detached' });
  });

  test(`${player}: the eye in the bar blinks between play and pause`, async t => {
    const page = await openPlayer(t, player);
    const eye = page.locator('.player-eye');
    // It also blinks when the video starts.
    await eye.locator('[data-lid="open"]').waitFor({ state: 'attached' });
    // Notes the lid and the sign each time one of them changes, starting with what was there before.
    await eye.evaluate(button => {
      const look = () => [button.querySelector('.play-lid').dataset.lid, button.querySelector('[data-sign]').dataset.sign].join(' ');
      window.looks = [look()];
      new MutationObserver(() => {
        if (look() !== window.looks.at(-1)) window.looks.push(look());
      }).observe(button, { subtree: true, attributes: true });
    });
    await eye.click();
    await eye.locator('[data-sign="play"]').waitFor();
    await eye.click();
    await eye.locator('[data-sign="pause"]').waitFor();
    assert.deepEqual(await page.evaluate(() => window.looks), ['open pause', 'shut pause', 'hanging play', 'shut play', 'open pause']);
  });

  test(`${player}: the eye over a paused video shows the pause sign first, and blinks into the play sign`, async t => {
    const page = await openPlayer(t, player);
    const eye = page.locator('.dozing-eye');
    const sign = () => eye.locator('[data-sign]').getAttribute('data-sign');
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1000);
    // Notes how far the lid is down each time the sign changes.
    await page.evaluate(() => {
      window.signs = [];
      new MutationObserver(() => {
        const now = document.querySelector('.dozing-eye [data-sign]')?.dataset.sign;
        if (!now || now === window.signs.at(-1)?.[0]) return;
        window.signs.push([now, parseFloat(document.querySelector('.dozing-lid').style.translate.split(' ')[1])]);
      }).observe(document.getElementById('player'), { subtree: true, childList: true, attributes: true, attributeFilter: ['data-sign'] });
    });
    await page.mouse.click(780, 270);
    await eye.waitFor();
    await page.clock.runFor(800);
    assert.equal(await sign(), 'pause');
    // A hand that is still on the mouse must not skip the sign.
    await page.mouse.move(782, 272);
    assert.equal(await eye.getAttribute('data-doing'), 'pause');
    await page.clock.runFor(700);
    assert.equal(await sign(), 'play');
    assert.equal(await eye.getAttribute('data-doing'), 'awake');
    const signs = await page.evaluate(() => window.signs);
    assert.deepEqual(signs.map(([name]) => name), ['pause', 'play']);
    assert.equal(signs[1][1], 66, 'the lid has to cover the change');
  });

  test(`${player}: the eye over a paused video dozes off, looks at the chat and wakes up`, async t => {
    const page = await openPlayer(t, player);
    // A stand-in for the chat, left of the player.
    await page.evaluate(() => {
      document.getElementById('player').style.marginLeft = '300px';
      const chat = Object.assign(document.createElement('div'), { className: 'watch-side' });
      chat.style.cssText = 'position:fixed;left:0;top:0;width:290px;height:540px';
      document.body.append(chat);
    });
    const eye = page.locator('.dozing-eye');
    const doing = () => eye.getAttribute('data-doing');
    const irisX = () => eye.locator('.dozing-iris').evaluate(iris => parseFloat(iris.style.translate));
    await page.clock.install();
    await page.mouse.move(500, 100);
    // The pointer is where the eye appears, and must not hold it open until it moves.
    await page.mouse.click(780, 270);
    await eye.waitFor();
    assert.equal(await doing(), 'land');
    await page.clock.runFor(1500);
    assert.equal(await doing(), 'awake');
    await page.clock.runFor(16_500);
    assert.equal(await doing(), 'doze');
    // About 20 seconds after the pause.
    await page.clock.runFor(4000);
    assert.equal(await doing(), 'sleep');
    for (let i = 0; i < 70 && await doing() === 'sleep'; i++) await page.clock.runFor(1000);
    assert.equal(await doing(), 'glance');
    await page.clock.runFor(1500);
    assert.ok(await irisX() < -10, `${await irisX()} does not look left at the chat`);
    await page.clock.runFor(8000);
    assert.equal(await doing(), 'sleep', 'it must fall asleep again');

    await page.mouse.move(520, 120);
    assert.equal(await doing(), 'wake');
    await page.clock.runFor(1500);
    assert.equal(await doing(), 'awake');
    await page.mouse.move(780, 270);
    assert.equal(await doing(), 'open');
    await page.mouse.move(500, 100);
    assert.equal(await doing(), 'close');
    // Playing never waits for the eye.
    await page.mouse.click(500, 100);
    assert.equal((await media(page)).paused, false);
    assert.equal(await eye.count(), 0);
  });

  test(`${player}: the eye over a paused video stays still for people who prefer less motion`, async t => {
    const page = await openPlayer(t, player, '', { viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    const lid = () => page.locator('.dozing-lid').evaluate(el => el.style.translate);
    await page.clock.install();
    await page.mouse.click(200, 100);
    await page.locator('.dozing-eye').waitFor();
    const before = await lid();
    assert.equal(await page.locator('.dozing-eye [data-sign]').getAttribute('data-sign'), 'pause');
    await page.clock.runFor(120_000);
    assert.equal(await lid(), before);
    assert.equal(await page.locator('.dozing-eye').getAttribute('data-doing'), null);
    assert.equal(await page.locator('.dozing-eye [data-sign]').getAttribute('data-sign'), 'play');
  });

  test(`${player}: the loading screen goes when the video starts`, async t => {
    const page = await openPlayer(t, player, '&slow');
    const loading = page.getByText(player === 'kick' ? 'Loading Kick…' : 'Loading YouTube…');
    await loading.waitFor();
    await page.evaluate(() => window.startVideo());
    // Well before the time limit that ends it when nothing starts.
    await loading.waitFor({ state: 'detached', timeout: 1500 });
  });

  test(`${player}: touch shows the large buttons`, async t => {
    const page = await openPlayer(t, player, '', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
    await page.touchscreen.tap(200, 100);
    const pause = page.getByLabel('Pause video');
    await pause.tap();
    assert.equal((await media(page)).paused, true);
    await page.getByLabel('Play video').first().tap();
    assert.equal((await media(page)).paused, false);
    // Starting the video clears the picture, sooner than the 3 seconds after which they hide by themselves.
    await pause.waitFor({ state: 'detached', timeout: 1000 });
    await page.touchscreen.tap(200, 100);
    await pause.waitFor();
    // Skipping keeps them up.
    await page.getByLabel('Forward 10 seconds').first().tap();
    await page.waitForTimeout(1000);
    assert.equal(await pause.count(), 1);
    await page.touchscreen.tap(200, 100);
    // Sooner than the 3 seconds after which they hide by themselves.
    await pause.waitFor({ state: 'detached', timeout: 1500 });
  });
}

test('kick: quality has a button on the bar and is not in the menu', async t => {
  const page = await openPlayer(t, 'kick', '&levels');
  const button = page.getByRole('button', { name: /^Video quality/ });
  await button.waitFor();
  assert.equal(await button.textContent(), 'Auto');
  await page.getByTitle('Player settings').click();
  assert.equal(await button.count(), 1, 'the menu must not repeat it');
  await page.keyboard.press('Escape');
  await button.click();
  await page.getByRole('button', { name: '360p' }).click();
  await page.getByLabel('Video quality 360p').waitFor();
  assert.equal(await button.textContent(), '360p');
});

test('kick: audio only has its own play button on a phone', async t => {
  const page = await openPlayer(t, 'kick', '', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await page.evaluate(() => Object.assign(document.getElementById('player').style, { width: '100vw', height: '100vh' }));
  await page.getByTitle('Player settings').tap();
  await page.locator('.player-menu').getByText('Audio only').first().tap();
  await page.locator('.audio-only-play').waitFor();
  assert.equal(await page.locator('.player-eye').isVisible(), false);
});
