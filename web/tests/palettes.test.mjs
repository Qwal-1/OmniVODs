import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DEFAULT_PALETTE, PALETTES, toPalette } from '../src/lib/palettes.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('every colour theme sets the same colours for light and dark', () => {
  const css = read('../src/palettes.css');
  const names = block => [...block.matchAll(/^  (--[\w-]+):/gm)].map(match => match[1]);
  const block = selector => {
    const start = css.indexOf(`\n${selector} {`);
    assert.ok(start >= 0, `${selector} is missing`);
    return css.slice(start, css.indexOf('\n}', start));
  };
  const expected = ['', '.dark'].map(mode => names(block(`html${mode}:not(.tv-mode)`)));
  for (const { id } of PALETTES.filter(palette => palette.id !== DEFAULT_PALETTE)) {
    ['', '.dark'].forEach((mode, i) => {
      assert.deepEqual(names(block(`html${mode}[data-palette='${id}']:not(.tv-mode)`)), expected[i], id + mode);
    });
  }
});

test('every colour theme has its own eye colours', () => {
  const css = read('../src/palettes.css');
  for (const name of ['--eye-iris', '--eye-lid', '--eye-iris-light', '--eye-lid-light']) {
    const colours = [...css.matchAll(new RegExp(`^  ${name}: (#[0-9a-f]{6});`, 'gm'))].map(match => match[1]);
    assert.equal(colours.length, PALETTES.length, name);
    assert.equal(new Set(colours).size, PALETTES.length, `${name}: ${colours}`);
  }
});

test('index.html knows the browser bar colour of every colour theme', () => {
  const html = read('../index.html');
  for (const { id, bar } of PALETTES) {
    assert.match(html, new RegExp(`'?${id}'?: \\['${bar.dark}', '${bar.light}'\\]`));
  }
});

test('an unknown colour theme falls back to the default', () => {
  assert.equal(toPalette('mint'), 'mint');
  assert.equal(toPalette('no-such-theme'), DEFAULT_PALETTE);
  assert.equal(toPalette(null), DEFAULT_PALETTE);
});
