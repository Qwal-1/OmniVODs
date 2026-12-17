import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, BarChart3, ChevronDown, ChevronRight, Clock, Database, Eye, Flame, HardDrive, RefreshCw, TrendingUp, Tv, Users, X } from 'lucide-react';
import { api, type AdminStatsResponse } from '../api/client';
import { buildVodPathFromId } from '../lib/customVodUrl';

function formatUptime(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function formatNum(n: number): string {
  return n.toLocaleString();
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

const PROVIDER_META: Record<string, { label: string; badge: string }> = {
  dgg: {
    label: 'Destiny.gg',
    badge: 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/30',
  },
  discord: {
    label: 'Discord',
    badge: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border-indigo-500/30',
  },
  google: {
    label: 'Google',
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  },
};

export function AdminStatsModal({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<AdminStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [topTab, setTopTab] = useState<'alltime' | '7d'>('alltime');
  const [graphMetric, setGraphMetric] = useState<'visitors' | 'watchers' | 'views' | 'signups' | 'requests'>('visitors');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const reqSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async (isRefresh = false) => {
    const seq = ++reqSeqRef.current;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminStats();
      if (!mountedRef.current || seq !== reqSeqRef.current) return;
      setData(res);
    } catch (e) {
      if (!mountedRef.current || seq !== reqSeqRef.current) return;
      setError(e instanceof Error ? e.message : 'Failed to load stats');
    } finally {
      if (mountedRef.current && seq === reqSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void load(false);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void load(true);
      }
    }, 15_000);
    return () => window.clearInterval(id);
  }, [load]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const oauthEntries = data ? Object.entries(data.db.oauthByProvider) : [];
  const totalOAuthLinks = oauthEntries.reduce((sum, [, cnt]) => sum + cnt, 0);
  const daily = data?.db.dailyStats ?? [];
  const chapterCoveragePct =
    data && data.db.youtubeVods > 0
      ? Math.round((data.db.vodsWithChapters / data.db.youtubeVods) * 100)
      : 0;
  const avgHoursPerUser =
    data && data.db.totalUsers > 0
      ? (data.db.totalHoursWatched / data.db.totalUsers).toFixed(1)
      : '0';
  const returnRatePct =
    data && data.db.allTimeTraffic.uniqueVisitorsAllTime > 0
      ? Math.round(
          (data.db.allTimeTraffic.returningVisitors / data.db.allTimeTraffic.uniqueVisitorsAllTime) * 100
        )
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 dark:bg-black/75 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-xl bg-white dark:bg-[#14161b] border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 shrink-0">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-sky-500" />
            <h2 className="font-semibold text-sm text-zinc-900 dark:text-white">Site Stats</h2>
            {data && (
              <span className="text-[11px] font-mono text-zinc-500 ml-1">
                uptime {formatUptime(data.live.uptimeSec)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 cursor-pointer disabled:opacity-60"
              title="Refresh stats"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-md text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              aria-label="Close stats"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          {loading && !data ? (
            <div className="space-y-5" aria-busy="true" aria-label="Loading stats">
              {/* Live Traffic cards skeleton */}
              <div className="space-y-2">
                <div className="h-3.5 w-40 rounded skeleton-shimmer" />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="rounded-lg border border-zinc-200 dark:border-zinc-800/80 p-3 space-y-2">
                      <div className="h-3 w-16 rounded skeleton-shimmer" />
                      <div className="h-6 w-12 rounded skeleton-shimmer" />
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="rounded-lg border border-zinc-200 dark:border-zinc-800/80 p-3 space-y-2">
                      <div className="h-3 w-24 rounded skeleton-shimmer" />
                      <div className="h-6 w-10 rounded skeleton-shimmer" />
                      <div className="h-2.5 w-20 rounded skeleton-shimmer" />
                    </div>
                  ))}
                </div>
              </div>

              {/* Overall Usage + Graph skeleton */}
              <div className="space-y-2.5">
                <div className="h-3.5 w-52 rounded skeleton-shimmer" />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="rounded-lg border border-zinc-200 dark:border-zinc-800/80 p-3 space-y-2">
                      <div className="h-3 w-20 rounded skeleton-shimmer" />
                      <div className="h-6 w-14 rounded skeleton-shimmer" />
                      <div className="h-2.5 w-24 rounded skeleton-shimmer" />
                    </div>
                  ))}
                </div>
                <div className="h-36 w-full rounded-lg skeleton-shimmer" />
              </div>

              {/* Storage Breakdown skeleton */}
              <div className="space-y-2">
                <div className="h-3.5 w-32 rounded skeleton-shimmer" />
                <div className="h-2.5 w-full rounded-full skeleton-shimmer" />
                <div className="space-y-1.5">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="h-8 w-full rounded-md skeleton-shimmer" />
                  ))}
                </div>
              </div>
            </div>
          ) : error && !data ? (
            <div className="py-8 text-center text-red-500">{error}</div>
          ) : data ? (
            <>
              {/* Live Traffic */}
              <section className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  <Activity className="w-3.5 h-3.5 text-emerald-500" />
                  Live Traffic (unique IPs, in-memory)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <StatCard
                    label="Active (5m)"
                    value={formatNum(data.live.active5m)}
                    accent="text-emerald-600 dark:text-emerald-400"
                  />
                  <StatCard
                    label="Watching (5m)"
                    value={formatNum(data.live.watching5m)}
                    accent="text-sky-600 dark:text-sky-400"
                  />
                  <StatCard label="Unique (1h)" value={formatNum(data.live.unique1h)} />
                  <StatCard label="Unique (24h)" value={formatNum(data.live.unique24h)} />
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  <StatCard
                    label="Peak Viewers (24h)"
                    value={formatNum(data.db.allTimeTraffic.peakWatching24h)}
                    sub={`${formatNum(data.db.allTimeTraffic.peakActive24h)} peak active`}
                  />
                  <StatCard
                    label="Peak Viewers (7d)"
                    value={formatNum(data.db.allTimeTraffic.peakWatching7d)}
                    sub={`${formatNum(data.db.allTimeTraffic.peakActive7d)} peak active`}
                  />
                  <StatCard
                    label="Peak Viewers (All-Time)"
                    value={formatNum(data.db.allTimeTraffic.peakWatchingAllTime)}
                    sub={`${formatNum(data.db.allTimeTraffic.peakActiveAllTime)} peak active`}
                    accent="text-amber-600 dark:text-amber-400"
                  />
                </div>
              </section>

              {/* Android TV App */}
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    <Tv className="w-3.5 h-3.5 text-sky-500" />
                    Android TV App
                  </div>
                  {data.tvRelease && (
                    <a
                      href={data.tvRelease.htmlUrl || 'https://github.com/Qwal-1/OmniVODs-TV/releases/latest'}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-sky-600 dark:text-sky-400 hover:underline"
                    >
                      Latest release: {data.tvRelease.tagName}
                    </a>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <StatCard
                    label="TV Active (5m)"
                    value={formatNum(data.live.tvActive5m ?? 0)}
                    sub={`${formatNum(data.live.tvUnique24h ?? 0)} unique 24h`}
                    accent="text-emerald-600 dark:text-emerald-400"
                  />
                  <StatCard
                    label="TV Unique (7d)"
                    value={formatNum(data.db.allTimeTraffic.tvVisitors7d ?? 0)}
                    sub={`${formatNum(data.db.allTimeTraffic.tvVisitors30d ?? 0)} in 30d`}
                  />
                  <StatCard
                    label="TV Unique (All-Time)"
                    value={formatNum(data.db.allTimeTraffic.tvVisitorsAllTime ?? 0)}
                    accent="text-sky-600 dark:text-sky-400"
                  />
                  <StatCard
                    label={data.tvRelease ? `APK Downloads (${data.tvRelease.tagName})` : 'Latest APK Downloads'}
                    value={data.tvRelease ? formatNum(data.tvRelease.downloads) : '—'}
                    sub="GitHub Releases"
                  />
                </div>
              </section>

              {/* All-Time Persistent Traffic */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    <TrendingUp className="w-3.5 h-3.5 text-violet-500" />
                    Overall Usage &amp; Unique Visitors (persisted)
                  </div>
                  {data.db.allTimeTraffic.daysTracked > 0 && (
                    <span className="text-[11px] font-mono text-zinc-500">
                      {data.db.allTimeTraffic.daysTracked}d tracked
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <StatCard
                    label="All-Time Unique"
                    value={formatNum(data.db.allTimeTraffic.uniqueVisitorsAllTime)}
                    sub={`${formatNum(data.db.allTimeTraffic.uniqueWatchersAllTime)} watched a VOD`}
                    accent="text-violet-600 dark:text-violet-400"
                  />
                  <StatCard
                    label="Returning Visitors"
                    value={formatNum(data.db.allTimeTraffic.returningVisitors)}
                    sub={`${returnRatePct}% came back >24h`}
                  />
                  <StatCard
                    label="Unique (7d / 30d)"
                    value={formatNum(data.db.allTimeTraffic.uniqueVisitors7d)}
                    sub={`${formatNum(data.db.allTimeTraffic.uniqueVisitors30d)} in 30d`}
                  />
                  <StatCard
                    label="Total VOD Views"
                    value={formatNum(data.db.allTimeTraffic.vodViews)}
                    sub={`${formatNum(data.db.allTimeTraffic.searchRequests)} searches · ${formatNum(data.db.allTimeTraffic.totalRequests)} reqs`}
                  />
                </div>

                {/* Interactive Usage Graph (up to 30 days, pure SVG) */}
                {daily.length > 0 && (
                  <UsageGraph
                    daily={daily}
                    metric={graphMetric}
                    onMetricChange={(m) => {
                      setGraphMetric(m);
                      setHoverIdx(null);
                    }}
                    hoverIdx={hoverIdx}
                    onHover={setHoverIdx}
                  />
                )}
              </section>

              {/* Accounts & OAuth */}
              <section className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  <Users className="w-3.5 h-3.5 text-sky-500" />
                  Accounts &amp; Watch History (All-Time)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <StatCard
                    label="OAuth Users"
                    value={formatNum(data.db.totalUsers)}
                    sub={`+${data.db.newUsers24h} 24h · +${data.db.newUsers7d} 7d · +${data.db.newUsers30d} 30d`}
                  />
                  <StatCard
                    label="Active Sessions"
                    value={formatNum(data.db.activeSessions24h)}
                    sub={`${formatNum(data.db.activeSessions7d)} 7d · ${formatNum(data.db.activeSessions30d)} 30d`}
                  />
                  <StatCard
                    label="Active Watchers"
                    value={formatNum(data.db.watchedUsers24h)}
                    sub={`${formatNum(data.db.watchedUsers7d)} 7d · ${formatNum(data.db.watchedUsers30d)} 30d`}
                  />
                  <StatCard
                    label="Hours Tracked"
                    value={`${formatNum(data.db.totalHoursWatched)}h`}
                    sub={`${formatNum(data.db.totalWatchRecords)} saves · ${avgHoursPerUser}h/user`}
                  />
                </div>

                {oauthEntries.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-[11px] text-zinc-500">Providers ({totalOAuthLinks}):</span>
                    {oauthEntries.map(([prov, cnt]) => {
                      const meta = PROVIDER_META[prov] ?? {
                        label: prov,
                        badge: 'bg-zinc-500/15 text-zinc-700 dark:text-zinc-300 border-zinc-500/30',
                      };
                      return (
                        <span
                          key={prov}
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium ${meta.badge}`}
                        >
                          {meta.label}
                          <span className="font-mono font-bold">{formatNum(cnt)}</span>
                        </span>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Watching Now & Top VODs (All-Time / 7d) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <section className="space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    <Eye className="w-3.5 h-3.5 text-emerald-500" />
                    Watching Now (10m)
                  </div>
                  {data.live.watchingNowVods.length === 0 ? (
                    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800/80 p-3 text-zinc-500">
                      No active VOD viewers in the last 10m.
                    </div>
                  ) : (
                    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800/80 divide-y divide-zinc-200 dark:divide-zinc-800/80 overflow-hidden">
                      {data.live.watchingNowVods.map((v) => (
                        <Link
                          key={v.vodId}
                          to={buildVodPathFromId(v.vodId)}
                          onClick={onClose}
                          className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="text-zinc-900 dark:text-zinc-100 truncate font-medium">{v.title}</div>
                            {v.date && <div className="text-[10px] text-zinc-500 font-mono">{v.date}</div>}
                          </div>
                          <span className="shrink-0 font-mono text-[11px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-semibold">
                            {v.viewers}
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}
                </section>

                <section className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      {topTab === 'alltime' ? (
                        <Flame className="w-3.5 h-3.5 text-orange-500" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 text-amber-500" />
                      )}
                      {topTab === 'alltime' ? 'Most Viewed (All-Time)' : 'Most Watched (7d)'}
                    </div>
                    <div className="inline-flex rounded-md border border-zinc-200 dark:border-zinc-700/80 overflow-hidden text-[10px]">
                      <button
                        type="button"
                        onClick={() => setTopTab('alltime')}
                        className={`px-2 py-0.5 cursor-pointer ${
                          topTab === 'alltime'
                            ? 'bg-sky-600 text-white font-semibold'
                            : 'bg-zinc-50 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400'
                        }`}
                      >
                        All-Time
                      </button>
                      <button
                        type="button"
                        onClick={() => setTopTab('7d')}
                        className={`px-2 py-0.5 cursor-pointer ${
                          topTab === '7d'
                            ? 'bg-sky-600 text-white font-semibold'
                            : 'bg-zinc-50 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400'
                        }`}
                      >
                        7d Users
                      </button>
                    </div>
                  </div>
                  {(topTab === 'alltime' ? data.db.topVodsAllTime : data.db.topVods7d).length === 0 ? (
                    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800/80 p-3 text-zinc-500">
                      {topTab === 'alltime'
                        ? 'No all-time VOD view counts recorded yet.'
                        : 'No logged-in watch history in the last 7d.'}
                    </div>
                  ) : (
                    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800/80 divide-y divide-zinc-200 dark:divide-zinc-800/80 overflow-hidden">
                      {(topTab === 'alltime' ? data.db.topVodsAllTime : data.db.topVods7d).map((v) => (
                        <Link
                          key={v.vodId}
                          to={buildVodPathFromId(v.vodId)}
                          onClick={onClose}
                          className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="text-zinc-900 dark:text-zinc-100 truncate font-medium">{v.title}</div>
                            {v.date && <div className="text-[10px] text-zinc-500 font-mono">{v.date}</div>}
                          </div>
                          <span className="shrink-0 font-mono text-[11px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold">
                            {formatNum(v.watchers)}
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              {/* Library & Storage */}
              <section className="space-y-2.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  <Database className="w-3.5 h-3.5 text-zinc-500" />
                  Library &amp; Storage
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <StatCard
                    label="Indexed VODs"
                    value={formatNum(data.db.totalVods)}
                    sub={`${formatNum(data.db.youtubeVods)} YT · ${formatNum(data.db.kickVods)} Kick`}
                  />
                  <StatCard
                    label="Chapters"
                    value={formatNum(data.db.totalChapters)}
                    sub={`${formatNum(data.db.vodsWithChapters)} VODs (${chapterCoveragePct}%)`}
                  />
                  <StatCard
                    label="Stream Archive"
                    value={`${formatNum(Math.round(data.db.totalLibraryHours))}h`}
                    sub={`${formatNum(data.db.cachedChatMessages)} chat msgs`}
                  />
                  <StatCard
                    label="Postgres Size"
                    value={formatBytes(data.db.dbSizeBytes)}
                    sub={`Chat ${formatBytes(data.db.chatTableSizeBytes)} · Heatmaps ${formatBytes(data.db.heatmapSizeBytes)}`}
                  />
                </div>
                {data.db.storageBreakdown && data.db.storageBreakdown.length > 0 && (
                  <StorageBreakdownPanel
                    categories={data.db.storageBreakdown}
                    totalBytes={data.db.dbSizeBytes}
                  />
                )}
              </section>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function StatCard({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: string }) {
  return (
    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800/80 bg-zinc-50/70 dark:bg-zinc-900/50 px-3 py-2.5">
      <div className="text-[11px] text-zinc-500 dark:text-zinc-400">{label}</div>
      <div className={`text-lg font-bold font-mono leading-tight mt-0.5 ${accent ?? 'text-zinc-900 dark:text-white'}`}>
        {value}
      </div>
      {sub && <div className="text-[10px] text-zinc-500 mt-0.5 truncate">{sub}</div>}
    </div>
  );
}

const STORAGE_CATEGORY_COLOR: Record<string, string> = {
  chat: 'bg-emerald-500',
  chapters: 'bg-amber-500',
  vods: 'bg-violet-500',
  users: 'bg-sky-500',
  watch_history: 'bg-rose-500',
  analytics: 'bg-indigo-500',
  other: 'bg-zinc-400 dark:bg-zinc-600',
};

function formatPct(part: number, total: number): string {
  if (!total || total <= 0 || !part || part <= 0) return '0%';
  const pct = (part / total) * 100;
  if (pct < 0.1) return '<0.1%';
  if (pct < 10) return `${pct.toFixed(1)}%`;
  return `${Math.round(pct)}%`;
}

function StorageBreakdownPanel({
  categories,
  totalBytes,
}: {
  categories: NonNullable<AdminStatsResponse['db']['storageBreakdown']>;
  totalBytes: number;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const denom = Math.max(
    totalBytes,
    categories.reduce((sum, c) => sum + c.totalBytes, 0),
    1
  );

  const expandableKeys = categories.filter((c) => (c.tables?.length ?? 0) > 0).map((c) => c.key);
  const allExpanded = expandableKeys.length > 0 && expandableKeys.every((k) => expanded[k]);

  const toggleAll = () => {
    if (allExpanded) {
      setExpanded({});
    } else {
      const next: Record<string, boolean> = {};
      for (const k of expandableKeys) next[k] = true;
      setExpanded(next);
    }
  };

  const toggleCategory = (key: string) => {
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800/80 bg-zinc-50/70 dark:bg-zinc-900/40 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
          <HardDrive className="w-3.5 h-3.5 text-zinc-500" />
          <span>Storage Breakdown</span>
          <span className="font-mono text-zinc-500">({formatBytes(totalBytes)})</span>
        </div>
        {expandableKeys.length > 0 && (
          <button
            type="button"
            onClick={toggleAll}
            className="text-[10px] text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
          >
            {allExpanded ? 'Collapse all' : 'Expand all'}
          </button>
        )}
      </div>

      {/* Stacked proportion bar */}
      <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-zinc-200 dark:bg-zinc-800">
        {categories.map((cat) => {
          if (cat.totalBytes <= 0) return null;
          const pct = (cat.totalBytes / denom) * 100;
          const color = STORAGE_CATEGORY_COLOR[cat.key] ?? STORAGE_CATEGORY_COLOR.other;
          return (
            <div
              key={cat.key}
              className={`${color} h-full transition-all`}
              style={{ width: `${Math.max(pct, 0.5)}%` }}
              title={`${cat.label}: ${formatBytes(cat.totalBytes)} (${formatPct(cat.totalBytes, denom)})`}
            />
          );
        })}
      </div>

      {/* Category rows */}
      <div className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80 rounded-md border border-zinc-200/80 dark:border-zinc-800/80 bg-white/70 dark:bg-zinc-950/40 overflow-hidden">
        {categories.map((cat) => {
          const color = STORAGE_CATEGORY_COLOR[cat.key] ?? STORAGE_CATEGORY_COLOR.other;
          const tables = cat.tables ?? [];
          const hasTables = tables.length > 0;
          const isOpen = !!expanded[cat.key];
          return (
            <div key={cat.key}>
              <button
                type="button"
                onClick={() => hasTables && toggleCategory(cat.key)}
                disabled={!hasTables}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left transition-colors ${
                  hasTables
                    ? 'hover:bg-zinc-100/80 dark:hover:bg-zinc-800/50 cursor-pointer'
                    : 'cursor-default'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-2.5 h-2.5 rounded-sm shrink-0 ${color}`} />
                  {hasTables &&
                    (isOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    ))}
                  <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                    {cat.label}
                  </span>
                  {cat.rows > 0 && (
                    <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                      {formatNum(cat.rows)} rows
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2.5 shrink-0 font-mono text-[11px]">
                  {cat.indexBytes > 0 && (
                    <span className="hidden sm:inline text-[10px] text-zinc-400 dark:text-zinc-500">
                      data {formatBytes(cat.tableBytes)} · idx {formatBytes(cat.indexBytes)}
                    </span>
                  )}
                  <span className="font-semibold text-zinc-900 dark:text-zinc-100 w-16 text-right">
                    {formatBytes(cat.totalBytes)}
                  </span>
                  <span className="text-zinc-500 w-10 text-right">
                    {formatPct(cat.totalBytes, denom)}
                  </span>
                </div>
              </button>

              {isOpen && hasTables && (
                <div className="bg-zinc-50/90 dark:bg-zinc-900/60 border-t border-zinc-200/70 dark:border-zinc-800/70 divide-y divide-zinc-200/50 dark:divide-zinc-800/50">
                  {tables.map((tbl) => (
                    <div
                      key={tbl.name}
                      className="flex items-center justify-between gap-2 pl-8 pr-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                        <span className="text-zinc-700 dark:text-zinc-300 truncate">{tbl.label}</span>
                        <span className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500">
                          {tbl.name}
                        </span>
                        {tbl.rows > 0 && (
                          <span className="text-[10px] font-mono text-zinc-500">
                            · {formatNum(tbl.rows)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0 font-mono text-[10px]">
                        {tbl.indexBytes > 0 && (
                          <span className="hidden sm:inline text-zinc-400 dark:text-zinc-500">
                            data {formatBytes(tbl.tableBytes)} · idx {formatBytes(tbl.indexBytes)}
                          </span>
                        )}
                        <span className="text-zinc-800 dark:text-zinc-200 w-16 text-right">
                          {formatBytes(tbl.totalBytes)}
                        </span>
                        <span className="text-zinc-500 w-10 text-right">
                          {formatPct(tbl.totalBytes, denom)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

type GraphMetric = 'visitors' | 'watchers' | 'views' | 'signups' | 'requests';

const GRAPH_METRICS: { key: GraphMetric; label: string; stroke: string; fill: string }[] = [
  { key: 'visitors', label: 'Visitors', stroke: '#0ea5e9', fill: 'rgba(14, 165, 233, 0.18)' },
  { key: 'watchers', label: 'Watchers', stroke: '#10b981', fill: 'rgba(16, 185, 129, 0.18)' },
  { key: 'views', label: 'VOD Views', stroke: '#8b5cf6', fill: 'rgba(139, 92, 246, 0.18)' },
  { key: 'signups', label: 'New Accounts', stroke: '#f59e0b', fill: 'rgba(245, 158, 11, 0.18)' },
  { key: 'requests', label: 'Requests', stroke: '#64748b', fill: 'rgba(100, 116, 139, 0.18)' },
];

function metricValue(d: AdminStatsResponse['db']['dailyStats'][number], metric: GraphMetric): number {
  switch (metric) {
    case 'visitors':
      return d.uniqueVisitors;
    case 'watchers':
      return d.uniqueWatchers;
    case 'views':
      return d.vodViews;
    case 'signups':
      return d.newUsers;
    case 'requests':
      return d.totalRequests;
  }
}

function UsageGraph({
  daily,
  metric,
  onMetricChange,
  hoverIdx,
  onHover,
}: {
  daily: AdminStatsResponse['db']['dailyStats'];
  metric: GraphMetric;
  onMetricChange: (m: GraphMetric) => void;
  hoverIdx: number | null;
  onHover: (idx: number | null) => void;
}) {
  const cfg = GRAPH_METRICS.find((m) => m.key === metric) ?? GRAPH_METRICS[0];
  const values = daily.map((d) => metricValue(d, metric));
  const maxVal = Math.max(1, ...values);
  const totalVal = values.reduce((a, b) => a + b, 0);

  const W = 600;
  const H = 120;
  const padX = 10;
  const padTop = 12;
  const padBottom = 10;
  const innerW = W - padX * 2;
  const innerH = H - padTop - padBottom;

  const pts = values.map((v, i) => {
    const x = values.length === 1 ? W / 2 : padX + (i / (values.length - 1)) * innerW;
    const y = padTop + innerH - (v / maxVal) * innerH;
    return { x, y, v };
  });

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath =
    pts.length > 0
      ? `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${(padTop + innerH).toFixed(1)} L${pts[0].x.toFixed(1)},${(padTop + innerH).toFixed(1)} Z`
      : '';

  const hovered = hoverIdx !== null ? daily[hoverIdx] : null;
  const hoveredPt = hoverIdx !== null ? pts[hoverIdx] : null;

  return (
    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800/80 bg-zinc-50/70 dark:bg-zinc-900/40 p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap rounded-md border border-zinc-200 dark:border-zinc-700/80 overflow-hidden text-[10px]">
          {GRAPH_METRICS.map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => onMetricChange(m.key)}
              className={`px-2 py-0.5 cursor-pointer transition-colors ${
                metric === m.key
                  ? 'bg-sky-600 text-white font-semibold'
                  : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <div className="text-[11px] font-mono text-zinc-500">
          {hovered ? (
            <span className="text-zinc-800 dark:text-zinc-200 font-semibold">
              {hovered.day}: {formatNum(metricValue(hovered, metric))} {cfg.label.toLowerCase()}
            </span>
          ) : (
            <span>
              {daily.length}d total {formatNum(totalVal)} · peak {formatNum(maxVal)}/d
            </span>
          )}
        </div>
      </div>

      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-28 overflow-visible"
          onMouseLeave={() => onHover(null)}
        >
          {/* Subtle horizontal gridlines */}
          {[0, 0.5, 1].map((frac) => {
            const y = padTop + innerH * (1 - frac);
            return (
              <line
                key={frac}
                x1={padX}
                x2={W - padX}
                y1={y}
                y2={y}
                stroke="currentColor"
                className="text-zinc-200 dark:text-zinc-800"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
            );
          })}

          {areaPath && <path d={areaPath} fill={cfg.fill} />}
          {linePath && <path d={linePath} fill="none" stroke={cfg.stroke} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}

          {hoveredPt && (
            <>
              <line
                x1={hoveredPt.x}
                x2={hoveredPt.x}
                y1={padTop}
                y2={padTop + innerH}
                stroke={cfg.stroke}
                strokeOpacity="0.45"
                strokeWidth="1"
              />
              <circle cx={hoveredPt.x} cy={hoveredPt.y} r="4" fill={cfg.stroke} stroke="#fff" strokeWidth="1.5" />
            </>
          )}

          {/* Invisible hover hit zones per day */}
          {pts.map((p, i) => {
            const step = pts.length > 1 ? innerW / (pts.length - 1) : innerW;
            return (
              <rect
                key={daily[i].day}
                x={Math.max(0, p.x - step / 2)}
                y={0}
                width={step}
                height={H}
                fill="transparent"
                onMouseEnter={() => onHover(i)}
              />
            );
          })}
        </svg>
        <div className="flex items-center justify-between text-[10px] font-mono text-zinc-500 px-1">
          <span>{daily[0]?.day.slice(5)}</span>
          {daily.length > 2 && <span>{daily[Math.floor(daily.length / 2)]?.day.slice(5)}</span>}
          <span>{daily[daily.length - 1]?.day.slice(5)}</span>
        </div>
      </div>
    </div>
  );
}
