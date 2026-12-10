export interface Chapter {
  id: number;
  vodId: string;
  startSec: number;
  lengthLabel: string;
  subject: string;
  topic: string;
  position: number;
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
  manualStartMs?: number;
  manualOffsetSec: number;
  watchedSec: number;
  lastWatchedAt?: string;
  sheetId?: string;
  sheetGid?: string;
  sheetRow?: number;
  sheetUrl?: string;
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
  showTimestamps?: boolean;
  highlightDestiny?: boolean;
  hideNsfw?: boolean;
  hideNsfl?: boolean;
  ignoredUsers?: string;
  ignoredKeywords?: string;
  harshIgnore?: boolean;
  maxLines?: number;
  chapterBarPos?: 'video' | 'sidebar';
  chatSide?: 'left' | 'right';
  chatWidth?: number;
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

async function fetchJSON<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'same-origin', ...init });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getMe() {
    return fetchJSON<AuthMeResponse>('/api/auth/me', { cache: 'no-store' });
  },

  logout() {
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

  mergeProgress(items: { vodId: string; watchedSec: number; updatedAtMs: number }[]) {
    return fetch('/api/user/progress/merge', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    }).then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    });
  },

  listVODs(
    params: {
      q?: string;
      source?: string;
      from?: string;
      to?: string;
      categories?: string[];
      hasChapters?: boolean;
      hasChat?: boolean;
      sort?: 'newest' | 'oldest' | 'longest';
      limit?: number;
      offset?: number;
    } = {}
  ) {
    const sp = new URLSearchParams();
    if (params.q) sp.set('q', params.q);
    if (params.source) sp.set('source', params.source);
    if (params.from) sp.set('from', params.from);
    if (params.to) sp.set('to', params.to);
    if (params.categories && params.categories.length > 0) sp.set('cat', params.categories.join(','));
    if (params.hasChapters) sp.set('chapters', '1');
    if (params.hasChat) sp.set('chat', '1');
    if (params.sort && params.sort !== 'newest') sp.set('sort', params.sort);
    if (params.limit) sp.set('limit', String(params.limit));
    if (params.offset) sp.set('offset', String(params.offset));
    return fetchJSON<{ items: VODListItem[]; total: number }>(`/api/vods?${sp.toString()}`);
  },

  getVOD(id: string, opts?: { refresh?: boolean }) {
    const qs = opts?.refresh ? '?refresh=1' : '';
    return fetchJSON<VODDetail>(`/api/vods/${encodeURIComponent(id)}${qs}`);
  },

  getVODChapters(id: string) {
    return fetchJSON<{ chapters: Chapter[] }>(`/api/vods/${encodeURIComponent(id)}/chapters`);
  },

  updateVODSync(
    id: string,
    payload: {
      manualOffsetSec?: number;
      manualStartMs?: number;
      clearManual?: boolean;
      scope?: 'user' | 'global';
    }
  ) {
    return fetchJSON<VODDetail>(`/api/vods/${encodeURIComponent(id)}/sync`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  updateVODProgress(id: string, watchedSec: number): Promise<boolean> {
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

  resolveCustomVOD(payload: { url: string; startMs?: number }) {
    return fetchJSON<VODDetail>('/api/vods/custom', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  getChat(startMs: number, endMs: number, limit = 5000, cursor?: string) {
    const sp = new URLSearchParams({
      startMs: String(Math.floor(startMs)),
      endMs: String(Math.floor(endMs)),
      limit: String(limit),
    });
    if (cursor) sp.set('cursor', cursor);
    return fetchJSON<{ messages: ChatMessage[]; nextCursor?: string }>(`/api/chat?${sp.toString()}`);
  },

  searchChat(params: { q: string; nick?: string; aroundMs?: number; date?: string }) {
    const sp = new URLSearchParams({ q: params.q });
    if (params.nick) sp.set('nick', params.nick);
    if (params.aroundMs && params.aroundMs > 0) sp.set('aroundMs', String(Math.floor(params.aroundMs)));
    if (params.date) sp.set('date', params.date);
    return fetchJSON<{ messages: ChatMessage[] }>(`/api/chat/search?${sp.toString()}`);
  },

  getEmotes() {
    return fetchJSON<DggEmote[]>('/api/dgg/emotes', { cache: 'no-cache' });
  },

  getFlairs() {
    return fetchJSON<DggFlair[]>('/api/dgg/flairs', { cache: 'no-cache' });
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

  triggerSync(target: SyncTarget = 'all') {
    return fetchJSON<{
      target: string;
      stats?: { sheetsVods: number; youtubeVods: number; kickVods: number; matched: number };
      backfill?: BackfillStatus;
      warning?: string;
    }>(`/api/sync?target=${encodeURIComponent(target)}`, { method: 'POST' });
  },

  getSyncStatus() {
    return fetchJSON<BackfillStatus>('/api/sync/status', { cache: 'no-store' });
  },

  getAdminStats() {
    return fetchJSON<AdminStatsResponse>('/api/admin/stats', { cache: 'no-store' });
  },
};
