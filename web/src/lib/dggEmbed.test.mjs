import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDggEmbedUrl, parseDggEmbedInput } from './dggEmbed.ts';

test('Linkers Live DGG embeds opt out of muted autoplay for recommendations and custom links', () => {
  for (const url of [
    buildDggEmbedUrl('linkers', 'example'),
    parseDggEmbedInput('#linkers/example').embedUrl,
    parseDggEmbedInput('https://linkers.ooo/streaming/embed/player/example?muted=1').embedUrl,
  ]) {
    const parsed = new URL(url);
    assert.equal(parsed.pathname, '/streaming/embed/player/example');
    assert.equal(parsed.searchParams.get('autoplay'), '1');
    assert.equal(parsed.searchParams.get('muted'), '0');
  }
});

test('TV embeds request audio using each player’s mute parameter', () => {
  for (const platform of ['kick', 'kick-vod', 'twitch', 'twitch-vod', 'twitch-clip']) {
    assert.equal(new URL(buildDggEmbedUrl(platform, 'example')).searchParams.get('muted'), 'false');
  }
  assert.equal(new URL(buildDggEmbedUrl('youtube', 'example')).searchParams.get('mute'), '0');
  assert.equal(new URL(buildDggEmbedUrl('vimeo', '123')).searchParams.get('muted'), '0');
});
