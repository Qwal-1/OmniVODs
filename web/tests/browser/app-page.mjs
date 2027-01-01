// Opens real app pages against mock data, for the whole-page tests.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const START_MS = Date.UTC(2024, 4, 10, 18);

function makeVod(n, title, chapters = []) {
  return {
    id: `yt:video${n}`,
    source: 'youtube',
    externalId: `video${n}`,
    title,
    date: `2024-05-${10 - n}`,
    durationSec: 7200,
    thumbnailUrl: '',
    manualOffsetSec: 0,
    watchedSec: 0,
    chapterCount: chapters.length,
    chapters,
    sheetStartMs: START_MS,
    chatStartMs: START_MS,
    startTimeSource: 'sheet',
  };
}

function makeChapter(id, startSec, topic) {
  return { id, vodId: 'yt:video1', startSec, lengthLabel: '1:00:00', subject: 'Politics', topic, position: id };
}

export const vods = [
  makeVod(1, 'Budget debate night', [
    makeChapter(1, 0, 'Opening the budget'),
    makeChapter(2, 3600, 'Audience questions'),
  ]),
  makeVod(2, 'Chess with viewers'),
  makeVod(3, 'Factorio megabase'),
  makeVod(4, 'Morning news review'),
  { ...makeVod(5, 'Late night chess'), linkedKick: { uuid: 'kick5', slug: 'destiny', title: '', startMs: START_MS, durationSec: 7200 } },
];

export const user = { id: 'user1', displayName: 'Test user', provider: 'dgg', isAdmin: false, preferences: { showTimestamps: false } };

// One message every 10 seconds, so the visible lines show which moment chat is at.
const messages = Array.from({ length: 720 }, (_, i) => ({
  id: i + 1,
  timestamp: START_MS + i * 10_000,
  nick: `viewer${i % 20}`,
  flairs: '',
  text: `message at ${i * 10}s`,
}));

function listVods(params, listed) {
  const q = (params.get('q') ?? '').toLowerCase();
  const items = listed.filter(vod =>
    vod.title.toLowerCase().includes(q) && (params.get('chapters') !== '1' || vod.chapterCount > 0));
  return { items: items.map(({ chapters, ...item }) => item), total: items.length };
}

function respond(url, account, watchedSec, dggLive, listed) {
  const { pathname, searchParams } = url;
  if (pathname === '/api/auth/me') return { user: account, providers: [] };
  if (pathname === '/api/vods') return listVods(searchParams, listed);
  if (pathname === '/api/chat') {
    const start = Number(searchParams.get('startMs'));
    const end = Number(searchParams.get('endMs'));
    return { messages: messages.filter(m => m.timestamp >= start && m.timestamp <= end), complete: true };
  }
  if (pathname === '/api/polls') return { polls: [] };
  if (pathname === '/api/dgg/emotes' || pathname === '/api/dgg/flairs') return [];
  if (pathname === '/api/dgg/live') return { streams: {}, embeds: [], fetchedAt: '', ...dggLive };
  const vod = vods.find(item => pathname === `/api/vods/${encodeURIComponent(item.id)}`);
  return vod && { ...vod, watchedSec };
}

// Stands in for the YouTube embed. It stays at the last position it was sent to.
function installFakeYouTube() {
  window.YT = {
    Player: class {
      constructor(mount, { videoId, playerVars, events }) {
        this.videoId = videoId;
        this.position = playerVars.start ?? 0;
        this.state = 1;
        this.events = events;
        window.fakePlayer = this;
        const frame = document.createElement('iframe');
        frame.onload = () => events.onReady({ target: this });
        mount.replaceWith(frame);
      }
      getDuration() { return 7200; }
      getCurrentTime() { return this.position; }
      getPlayerState() { return this.state; }
      setState(state) {
        this.state = state;
        this.events.onStateChange({ target: this, data: state });
      }
      playVideo() { this.setState(1); }
      pauseVideo() { this.setState(2); }
      seekTo(sec) { this.position = sec; }
      destroy() {}
    },
  };
}

/**
 * `account` signs a user in. `watchedSec` is the position the server has saved for every VOD.
 * `listed` replaces the VODs on the homepage.
 * `device` adds to the browser's settings, such as a touch screen.
 * `dggLive` fills the live DGG feed, and `liveChat` lists the messages its chat stream sends.
 */
export async function openApp(t, path, { account = null, watchedSec = 0, dggLive = {}, liveChat = [], listed = vods, device = {} } = {}) {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  // The app's service worker would answer requests before the mocks below see them.
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', ...device });
  const page = await context.newPage();
  await page.addInitScript(installFakeYouTube);

  const listRequests = [];
  await page.route('https://**', route => route.abort());
  await page.route(url => url.pathname.startsWith('/api/'), route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/vods') listRequests.push(Object.fromEntries(url.searchParams));
    if (url.pathname === '/api/dgg/chat/stream') {
      const body = liveChat.map(message => `data: ${JSON.stringify(message)}\n\n`).join('');
      return route.fulfill({ contentType: 'text/event-stream', body });
    }
    const json = respond(url, account, watchedSec, dggLive, listed);
    return json ? route.fulfill({ json }) : route.fulfill({ status: 404, json: { error: 'not found' } });
  });
  await page.goto(new URL(path, server.resolvedUrls.local[0]).href);
  return { page, listRequests };
}
