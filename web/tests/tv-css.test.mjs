import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { build } from 'vite';

// Android TV WebViews only read the unprefixed property, and a CSS minifier can drop it.
test('the production CSS turns off backdrop blur in TV mode', async () => {
  const { output } = await build({
    configFile: false,
    logLevel: 'silent',
    build: { write: false, rollupOptions: { input: fileURLToPath(new URL('../src/tv.css', import.meta.url)) } },
  });
  const css = output.filter((file) => file.fileName.endsWith('.css')).map((file) => String(file.source)).join('');
  assert.match(css, /html\.tv-mode \*\{[^}]*(?<!-webkit-)backdrop-filter:none!important/);
});
