import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from './app-page.mjs';

const START_MS = Date.UTC(2024, 4, 10, 18);
const lines = [
  ['plain', '', 'look https://example.com/plain'],
  ['work', '', 'NSFW https://example.com/nsfw'],
  ['life', '', 'nsfl https://example.com/nsfl'],
  ['plot', '', 'spoilers https://example.com/spoiler'],
  ['short', '', '#kick/destiny'],
  ['yellow', 'sub', 'a light name'],
];

async function openWithLines(t, query = '') {
  const { page } = await openApp(t, '/');
  await page.route('**/api/chat?*', route => route.fulfill({
    json: { complete: true, messages: lines.map(([nick, flairs, text], i) => ({ id: i + 1, timestamp: START_MS + 590_000 + i, nick, flairs, text })) },
  }));
  await page.route('**/api/dgg/flairs', route => route.fulfill({
    json: [{ name: 'sub', label: 'Subscriber', hidden: false, color: '#FCE205', priority: 1, image: [] }],
  }));
  await page.goto(new URL(`/watch/youtube/video1?t=600${query}`, page.url()).href);
  await page.locator('.externallink').first().waitFor();
  return page;
}

/** The colours of an element on what is painted behind it, and their contrast. */
const contrast = (locator, part = 'color') => locator.evaluate((el, part) => {
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const over = (colour, fresh) => {
    if (fresh) canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = colour;
    canvas.fillRect(0, 0, 1, 1);
    return [...canvas.getImageData(0, 0, 1, 1).data];
  };
  const luminance = ([r, g, b]) => [r, g, b]
    .map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  // The page's fade is a gradient, so take the end that is hardest to read on.
  const fade = getComputedStyle(document.querySelector('.watch-framed')).backgroundImage.match(/rgba?\([^)]+\)/g);
  const chain = [];
  for (let node = el; node && !node.classList.contains('watch-framed'); node = node.parentElement) {
    chain.unshift(getComputedStyle(node).backgroundColor);
  }
  return Math.min(...fade.map(stop => {
    over(stop, true);
    let back;
    for (const colour of chain) back = over(colour);
    const [a, b] = [luminance(back), luminance(over(getComputedStyle(el).getPropertyValue(part)))];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }));
}, part);

test('a tagged link has only round dots below it, and no badge', async t => {
  const page = await openWithLines(t);
  const links = await page.locator('.msg-chat .externallink').evaluateAll(els => els.map(el => {
    const style = getComputedStyle(el);
    const height = () => el.closest('.msg-chat').getBoundingClientRect().height;
    const tall = height();
    const tag = el.dataset.tag;
    delete el.dataset.tag;
    const plain = height();
    if (tag) el.dataset.tag = tag;
    return {
      text: el.textContent, title: el.title, colour: style.color, badges: el.children.length, grows: tall - plain,
      dots: style.backgroundImage, repeat: style.backgroundRepeat, dotColour: style.getPropertyValue('--tag'),
      line: style.textDecorationLine, border: style.borderBottomWidth, background: style.backgroundColor,
    };
  }));
  const [plain, nsfw, nsfl, spoiler, short] = links;
  assert.equal(plain.dots, 'none');
  assert.equal(short.text, '#kick/destiny');
  for (const [link, title] of [[nsfw, /NSFW/], [nsfl, /NSFL/], [spoiler, /Spoiler/]]) {
    assert.match(link.title, title);
    assert.match(link.text, /^https:/);
    assert.match(link.dots, /^radial-gradient/);
    assert.deepEqual([link.repeat, link.line, link.border, link.badges, link.grows], ['repeat-x', 'none', '0px', 0, 0]);
    assert.equal(link.background, 'rgba(0, 0, 0, 0)');
  }
  assert.equal(new Set([nsfw, nsfl, spoiler].map(link => link.dotColour)).size, 3);
  assert.equal(new Set(links.map(link => link.colour)).size, 1);
});

test('names, links and highlighted names are readable in every theme', async t => {
  const page = await openWithLines(t);
  const name = page.locator('[data-username="yellow"] .chat-nick');
  assert.equal(await name.evaluate(el => getComputedStyle(el).color), 'rgb(252, 226, 5)', 'DGG’s own colour on dark themes');
  const problems = [];
  const check = async what => {
    for (const mode of ['dark', 'light']) {
      for (const palette of ['', 'black', 'midnight', 'sky', 'peach', 'lilac', 'mint', 'rose']) {
        await page.evaluate(([dark, id]) => {
          document.documentElement.classList.toggle('dark', dark);
          if (id) document.documentElement.dataset.palette = id;
          else delete document.documentElement.dataset.palette;
        }, [mode === 'dark', palette]);
        for (const [part, locator] of Object.entries(what)) {
          const ratio = await contrast(locator);
          if (ratio < 4.5) problems.push(`${mode} ${palette || 'blue-violet'} ${part} ${ratio.toFixed(2)}`);
        }
        for (const tagged of await page.locator('.externallink[data-tag]').all()) {
          const ratio = await contrast(tagged, '--tag');
          if (ratio < 4.5) problems.push(`${mode} ${palette || 'blue-violet'} dots ${await tagged.getAttribute('data-tag')} ${ratio.toFixed(2)}`);
        }
      }
    }
  };
  await check({ name, link: page.locator('.externallink').first() });
  await name.click();
  await page.locator('.chat-mark').waitFor();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
  await check({ 'highlighted name': name });
  assert.deepEqual(problems, []);
});

test('links keep their labels on Android TV', async t => {
  const page = await openWithLines(t, '&tv=1');
  assert.deepEqual(await page.locator('.externallink > span').allTextContents(), ['NSFW', 'NSFL', 'SPOILER']);
});
