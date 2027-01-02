export interface Chapter {
  id: number;
  vodId: string;
  startSec: number;
  lengthLabel: string;
  subject: string;
  topic: string;
  position: number;
}

export interface KickPart {
  uuid: string;
  startMs: number;
  durationSec: number;
  isLive?: boolean;
}

export interface KickVOD {
  uuid: string;
  slug: string;
  title: string;
  startMs: number;
  durationSec: number;
  thumbnailUrl: string;
  sourceUrl?: string;
  isLive?: boolean;
  parts?: KickPart[];
}

export interface VOD {
  id: string;
  source: 'youtube' | 'kick' | 'twitch' | 'rumble';
  externalId: string;
  title: string;
  date: string;
  durationSec: number;
  thumbnailUrl: string;
  playbackUrl?: string;
  sheetStartMs?: number;
  kickStartMs?: number;
  kickVodId?: string;
  kickVodIds?: string[];
  manualStartMs?: number;
  manualOffsetSec: number;
  watchedSec: number;
  completed?: boolean;
  lastWatchedAt?: string;
  sheetId?: string;
  sheetGid?: string;
  sheetRow?: number;
  sheetUrl?: string;
  fromYoutubeRss?: boolean;
  chapterCount: number;
  chatStartMs?: number;
  startTimeSource: 'manual' | 'kick' | 'sheet' | 'none';
}

export interface VODListItem extends VOD {
  matchedChapters?: Chapter[];
  lastChapter?: Chapter;
  linkedKick?: KickVOD;
  isLive?: boolean;
  viewCount?: number;
}

export interface VODDetail extends VOD {
  hasPersonalSync?: boolean;
  chapters: Chapter[];
  linkedKick?: KickVOD;
  isLive?: boolean;
  viewCount?: number;
}

export interface UserPreferences {
  heatmapVisible?: boolean;
  heatmapMarkers?: boolean;
  heatmapEmoteCount?: number;
  heatmapDotCount?: number;
  showTimestamps?: boolean;
  hideDggBadges?: boolean;
  highlightDestiny?: boolean;
  hideNsfw?: boolean;
  hideNsfl?: boolean;
  hideSpoilers?: boolean;
  /** Usernames, words and phrases, separated by commas. */
  chatHighlights?: string;
  ignoredUsers?: string;
  ignoredKeywords?: string;
  harshIgnore?: boolean;
  maxLines?: number;
  /** Percent of the sizes on destiny.gg. */
  chatFontSize?: number;
  chatEmoteSize?: number;
  chatOnlyFontSize?: number;
  chatOnlyEmoteSize?: number;
  chapterBarPos?: 'video' | 'sidebar';
  chatSide?: 'left' | 'right';
  chatWidth?: number;
  theme?: 'dark' | 'light';
  palette?: string;
  playerControls?: 'pill' | 'row';
  eyes?: 'moving' | 'still';
  corners?: 'round' | 'square';
}

export interface AuthUser {
  id: string;
  displayName: string;
  avatarUrl?: string;
  provider: 'dgg' | 'discord' | 'google' | string;
  isAdmin: boolean;
  preferences?: UserPreferences;
}

export interface UIDefaults {
  chatActivity?: boolean;
  chatDelaySec: number;
  chatMaxLines: number;
  chatShowTimestamps: boolean;
  chatHighlightDestiny: boolean;
  chatHideNsfw: boolean;
  chatHideNsfl: boolean;
  chapterBarPos: 'video' | 'sidebar';
}

export interface AuthMeResponse {
  user: AuthUser | null;
  providers: string[];
  siteContact?: string;
  siteContactUrl?: string;
  defaults?: UIDefaults;
}

export interface AdminStatsResponse {
  live: {
    active5m: number;
    watching5m: number;
    unique1h: number;
    unique24h: number;
    tvActive5m?: number;
    tvUnique24h?: number;
    totalRequests: number;
    chatRequests: number;
    kickRequests: number;
    uptimeSec: number;
    watchingNowVods: { vodId: string; title: string; date: string; viewers: number }[];
  };
  db: {
    totalUsers: number;
    newUsers24h: number;
    newUsers7d: number;
    newUsers30d: number;
    activeSessions15m: number;
    activeSessions24h: number;
    activeSessions7d: number;
    activeSessions30d: number;
    oauthByProvider: Record<string, number>;
    watchedUsers24h: number;
    watchedUsers7d: number;
    watchedUsers30d: number;
    totalWatchRecords: number;
    totalHoursWatched: number;
    topVods7d: { vodId: string; title: string; date: string; watchers: number }[];
    topVodsAllTime: { vodId: string; title: string; date: string; watchers: number }[];
    allTimeTraffic: {
      daysTracked: number;
      uniqueVisitorsAllTime: number;
      uniqueWatchersAllTime: number;
      returningVisitors: number;
      uniqueVisitors7d: number;
      uniqueVisitors30d: number;
      tvVisitorsAllTime?: number;
      tvVisitors7d?: number;
      tvVisitors30d?: number;
      uniqueVisitors: number;
      uniqueWatchers: number;
      vodViews: number;
      totalRequests: number;
      chatRequests: number;
      kickRequests: number;
      searchRequests: number;
      peakWatching24h: number;
      peakWatching7d: number;
      peakWatchingAllTime: number;
      peakActive24h: number;
      peakActive7d: number;
      peakActiveAllTime: number;
    };
    dailyStats: {
      day: string;
      uniqueVisitors: number;
      uniqueWatchers: number;
      vodViews: number;
      newUsers: number;
      totalRequests: number;
      chatRequests: number;
      kickRequests: number;
      searchRequests: number;
    }[];
    totalVods: number;
    youtubeVods: number;
    kickVods: number;
    vodsWithChapters: number;
    totalLibraryHours: number;
    totalChapters: number;
    cachedChatMessages: number;
    dbSizeBytes: number;
    chatTableSizeBytes: number;
    heatmapSizeBytes: number;
    storageBreakdown?: {
      key: string;
      label: string;
      totalBytes: number;
      tableBytes: number;
      indexBytes: number;
      rows: number;
      tables?: {
        name: string;
        label: string;
        rows: number;
        totalBytes: number;
        tableBytes: number;
        indexBytes: number;
      }[];
    }[];
  };
  tvRelease?: {
    tagName: string;
    downloads: number;
    htmlUrl: string;
    publishedAt?: string;
  } | null;
  generatedAt: string;
}

export interface BackfillStatus {
  running: boolean;
  target?: string;
  phase?: string;
  progress: number;
  total: number;
  youtubeVods: number;
  sheetsVods: number;
  matched: number;
  skipped: number;
  errors: number;
  startedAt?: string;
  finishedAt?: string;
  lastError?: string;
}

export type SyncTarget =
  | 'all'
  | 'sheets'
  | 'youtube'
  | 'youtube_live'
  | 'kick'
  | 'assets'
  | 'backfill_omnibased'
  | 'backfill_lwod'
  | 'backfill_all';

export interface StoryboardSpec {
  urlTemplate: string;
  tileWidth: number;
  tileHeight: number;
  cols: number;
  rows: number;
  count: number;
  intervalSec: number;
}

export interface KickStoryboardSpec extends Omit<StoryboardSpec, 'urlTemplate'> {
  sheets: string[];
}

export interface ChatMessage {
  id: number;
  timestamp: number;
  nick: string;
  flairs: string;
  text: string;
}

export interface DggPoll {
  id: string;
  question: string;
  options: string[];
  votes: number[];
  totalVotes: number;
  weighted: boolean;
  startedBy: string;
  durationMs: number;
  startMs: number;
  endMs: number;
  completed: boolean;
}

export interface DggEmote {
  prefix: string;
  image: { url: string; width: number; height: number }[];
}

export interface DggFlair {
  label: string;
  name: string;
  priority: number;
  color: string;
  hidden?: boolean;
  image?: { url: string; width: number; height: number }[];
}

const CLIENT_CACHE_TTL_MS = 30_000;
const CLIENT_CACHE_MAX = 64;

interface CacheEntry<T> {
  data: T;
  storedAt: number;
}

const listVodCache = new Map<string, CacheEntry<{ items: VODListItem[]; total: number }>>();
const vodDetailCache = new Map<string, CacheEntry<VODDetail>>();

function setBoundedCache<T>(map: Map<string, CacheEntry<T>>, key: string, data: T): void {
  if (map.size >= CLIENT_CACHE_MAX && !map.has(key)) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, { data, storedAt: Date.now() });
}

function getFreshCache<T>(map: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() - entry.storedAt > CLIENT_CACHE_TTL_MS) {
    map.delete(key);
    return null;
  }
  return entry.data;
}

export function invalidateVodCaches(): void {
  listVodCache.clear();
  vodDetailCache.clear();
}

export type WatchStatusFilter = 'all' | 'unwatched' | 'in_progress' | 'watched';

export interface ListVODsQueryParams {
  q?: string;
  source?: string;
  from?: string;
  to?: string;
  categories?: string[];
  hasChapters?: boolean;
  hasChat?: boolean;
  watch?: WatchStatusFilter;
  sort?: 'newest' | 'oldest' | 'longest';
  limit?: number;
  offset?: number;
}

export interface GuestProgressItem {
  vodId: string;
  watchedSec: number;
  completed?: boolean;
}

function buildListVODsURL(params: ListVODsQueryParams): string {
  const sp = new URLSearchParams();
  if (params.q) sp.set('q', params.q);
  if (params.source) sp.set('source', params.source);
  if (params.from) sp.set('from', params.from);
  if (params.to) sp.set('to', params.to);
  if (params.categories && params.categories.length > 0) sp.set('cat', params.categories.join(','));
  if (params.hasChapters) sp.set('chapters', '1');
  if (params.hasChat) sp.set('chat', '1');
  if (params.watch && params.watch !== 'all') sp.set('watch', params.watch);
  if (params.sort && params.sort !== 'newest') sp.set('sort', params.sort);
  if (params.limit) sp.set('limit', String(params.limit));
  if (params.offset) sp.set('offset', String(params.offset));
  return `/api/vods?${sp.toString()}`;
}

/** An answer other than OK. The message is the server's reason, without the JSON around it. */
export class ApiError extends Error {
  constructor(readonly status: number, body: string, readonly retryAfterSec = 0) {
    let reason = body;
    try {
      reason = (JSON.parse(body) as { error?: string }).error || body;
    } catch {
      // Not JSON.
    }
    super(reason || `HTTP ${status}`);
  }
}

async function toApiError(res: Response): Promise<ApiError> {
  return new ApiError(res.status, await res.text().catch(() => ''), Number(res.headers.get('Retry-After')) || 0);
}

async function fetchJSON<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'same-origin', ...init });
  if (!res.ok) throw await toApiError(res);
  return res.json() as Promise<T>;
}

const RETRY_DELAYS_MS = [500, 1000, 2000, 4000];

/** Rides out a server restart or a short outage, which would otherwise look like a signed-out visitor. */
async function fetchJSONWithRetry<T>(url: string, init?: RequestInit): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { credentials: 'same-origin', ...init }).catch((e: unknown) => {
      if (init?.signal?.aborted || attempt >= RETRY_DELAYS_MS.length) throw e;
      return null;
    });
    if (res?.ok) return res.json() as Promise<T>;
    if (res && ((res.status < 500 && res.status !== 429) || attempt >= RETRY_DELAYS_MS.length)) {
      throw await toApiError(res);
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    init?.signal?.throwIfAborted();
  }
}

export const api = {
  getMe() {
    return fetchJSONWithRetry<AuthMeResponse>('/api/auth/me', { cache: 'no-store' });
  },

  logout() {
    invalidateVodCaches();
    return fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    }).then(() => undefined);
  },

  async updatePreferences(patch: UserPreferences): Promise<UserPreferences | null> {
    const res = await fetch('/api/me/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(patch),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { preferences?: UserPreferences };
    return data.preferences ?? null;
  },

  mergeProgress(items: { vodId: string; watchedSec: number; completed?: boolean; updatedAtMs: number }[]) {
    invalidateVodCaches();
    return fetch('/api/user/progress/merge', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    }).then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    });
  },

  peekListVODs(params: ListVODsQueryParams = {}) {
    return getFreshCache(listVodCache, buildListVODsURL(params));
  },

  async listVODs(params: ListVODsQueryParams = {}, opts?: { signal?: AbortSignal }) {
    const url = buildListVODsURL(params);
    const data = await fetchJSON<{ items: VODListItem[]; total: number }>(url, { signal: opts?.signal });
    setBoundedCache(listVodCache, url, data);
    return data;
  },

  queryVODs(
    params: ListVODsQueryParams & { guestProgress?: GuestProgressItem[] },
    opts?: { signal?: AbortSignal }
  ) {
    return fetchJSON<{ items: VODListItem[]; total: number }>('/api/vods/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        q: params.q || '',
        source: params.source || '',
        from: params.from || '',
        to: params.to || '',
        categories: params.categories ?? [],
        hasChapters: Boolean(params.hasChapters),
        hasChat: Boolean(params.hasChat),
        watch: params.watch && params.watch !== 'all' ? params.watch : '',
        sort: params.sort && params.sort !== 'newest' ? params.sort : '',
        limit: params.limit ?? 30,
        offset: params.offset ?? 0,
        guestProgress: params.guestProgress ?? [],
      }),
      signal: opts?.signal,
    });
  },

  async getVOD(id: string, opts?: { refresh?: boolean; anonymous?: boolean; signal?: AbortSignal }) {
    const qs = opts?.refresh ? '?refresh=1' : '';
    const url = `/api/vods/${encodeURIComponent(id)}${qs}`;
    const credentials = opts?.anonymous ? 'omit' : 'same-origin';
    const data = await fetchJSONWithRetry<VODDetail>(url, { signal: opts?.signal, credentials });
    if (!opts?.refresh && !opts?.anonymous) {
      setBoundedCache(vodDetailCache, url, data);
    }
    return data;
  },

  getVODChapters(id: string, opts?: { signal?: AbortSignal }) {
    return fetchJSON<{ chapters: Chapter[] }>(`/api/vods/${encodeURIComponent(id)}/chapters`, {
      signal: opts?.signal,
    });
  },

  async updateVODSync(
    id: string,
    payload: {
      manualOffsetSec?: number;
      manualStartMs?: number;
      clearManual?: boolean;
      scope?: 'user' | 'global';
    }
  ) {
    const data = await fetchJSON<VODDetail>(`/api/vods/${encodeURIComponent(id)}/sync`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    invalidateVodCaches();
    return data;
  },

  updateVODProgress(id: string, watchedSec: number): Promise<boolean> {
    invalidateVodCaches();
    return fetch(`/api/vods/${encodeURIComponent(id)}/progress`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        watchedSec: Math.floor(watchedSec),
      }),
    })
      .then((res) => res.ok)
      .catch(() => false);
  },

  setVODCompleted(id: string, completed: boolean): Promise<boolean> {
    invalidateVodCaches();
    return fetch(`/api/vods/${encodeURIComponent(id)}/progress`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ completed }),
    })
      .then((res) => res.ok)
      .catch(() => false);
  },

  clearVODProgress(id: string): Promise<boolean> {
    invalidateVodCaches();
    return fetch(`/api/vods/${encodeURIComponent(id)}/progress`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clear: true }),
    })
      .then((res) => res.ok)
      .catch(() => false);
  },

  resolveCustomVOD(payload: { url: string; startMs?: number }) {
    return fetchJSON<VODDetail>('/api/vods/custom', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  getChat(startMs: number, endMs: number, limit = 5000, cursor?: string, signal?: AbortSignal) {
    const sp = new URLSearchParams({
      startMs: String(Math.floor(startMs)),
      endMs: String(Math.floor(endMs)),
      limit: String(limit),
    });
    if (cursor) sp.set('cursor', cursor);
    return fetchJSON<{ messages: ChatMessage[]; nextCursor?: string; complete?: boolean }>(`/api/chat?${sp.toString()}`, {
      signal,
    });
  },

  getPolls(startMs: number, endMs: number, signal?: AbortSignal) {
    const sp = new URLSearchParams({
      startMs: String(Math.floor(startMs)),
      endMs: String(Math.floor(endMs)),
    });
    return fetchJSON<{ polls: DggPoll[] }>(`/api/polls?${sp.toString()}`, { signal });
  },

  searchChat(params: { q: string; nick?: string; aroundMs?: number; date?: string }) {
    const sp = new URLSearchParams({ q: params.q });
    if (params.nick) sp.set('nick', params.nick);
    if (params.aroundMs && params.aroundMs > 0) sp.set('aroundMs', String(Math.floor(params.aroundMs)));
    if (params.date) sp.set('date', params.date);
    return fetchJSON<{ messages: ChatMessage[] }>(`/api/chat/search?${sp.toString()}`);
  },

  getRecentUserChat(nick: string, beforeMs: number, limit = 8, signal?: AbortSignal) {
    const sp = new URLSearchParams({
      nick,
      beforeMs: String(Math.floor(beforeMs)),
      limit: String(limit),
    });
    return fetchJSON<{ messages: ChatMessage[] }>(`/api/chat/user-recent?${sp.toString()}`, { signal });
  },

  getEmotes(opts?: { bust?: number }) {
    const qs = opts?.bust ? `?v=${opts.bust}` : '';
    return fetchJSON<DggEmote[]>(`/api/dgg/emotes${qs}`, opts?.bust ? { cache: 'no-cache' } : undefined);
  },

  getFlairs(opts?: { bust?: number }) {
    const qs = opts?.bust ? `?v=${opts.bust}` : '';
    return fetchJSON<DggFlair[]>(`/api/dgg/flairs${qs}`, opts?.bust ? { cache: 'no-cache' } : undefined);
  },

  getKickPlayback(uuid: string) {
    return fetchJSON<{
      playbackUrl: string;
      thumbnailTemplate?: string;
      durationSec?: number;
    }>(`/api/kick/${encodeURIComponent(uuid)}/playback`);
  },

  getKickStoryboard(uuid: string) {
    return fetchJSON<KickStoryboardSpec>(`/api/kick/${encodeURIComponent(uuid)}/storyboard`);
  },

  getYouTubeStoryboard(videoId: string) {
    return fetchJSON<StoryboardSpec>(`/api/youtube/${encodeURIComponent(videoId)}/storyboard`);
  },

  async triggerSync(target: SyncTarget = 'all') {
    const res = await fetchJSON<{
      target: string;
      stats?: { sheetsVods: number; youtubeVods: number; kickVods: number; matched: number };
      backfill?: BackfillStatus;
      warning?: string;
    }>(`/api/sync?target=${encodeURIComponent(target)}`, { method: 'POST' });
    invalidateVodCaches();
    return res;
  },

  getSyncStatus() {
    return fetchJSON<BackfillStatus>('/api/sync/status', { cache: 'no-store' });
  },

  getAdminStats() {
    return fetchJSON<AdminStatsResponse>('/api/admin/stats', { cache: 'no-store' });
  },

  startDeviceLogin() {
    return fetchJSON<{
      deviceCode: string;
      userCode: string;
      verificationUrl: string;
      expiresIn: number;
      interval: number;
    }>('/api/auth/device/start', { method: 'POST', cache: 'no-store' });
  },

  approveDeviceLogin(userCode: string) {
    return fetchJSON<{ status: string }>('/api/auth/device/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userCode }),
      cache: 'no-store',
    });
  },

  pollDeviceLogin(deviceCode: string) {
    return fetchJSON<{ status: 'pending' | 'approved' | 'expired'; user?: AuthUser }>(
      '/api/auth/device/poll',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceCode }),
        cache: 'no-store',
      }
    );
  },

  getDggLive() {
    return fetchJSON<{
      streams: Record<
        string,
        {
          live: boolean;
          platform: string;
          id?: string;
          status_text?: string;
          preview?: string;
          viewers?: number | null;
          started_at?: string;
        }
      >;
      embeds: {
        link: string;
        platform: string;
        channel: string;
        count: number;
        title?: string;
      }[];
      fetchedAt: string;
    }>('/api/dgg/live', { cache: 'no-store' });
  },
};
