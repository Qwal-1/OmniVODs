import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, BarChart3, Clock, Database, Eye, RefreshCw, Users, X } from 'lucide-react';
import { api, type AdminStatsResponse } from '../api/client';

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

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminStats();
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load stats');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
    const id = window.setInterval(() => void load(true), 15_000);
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

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 dark:bg-black/75 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-xl bg-white dark:bg-[#14161b] border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden"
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
            <div className="py-12 text-center text-zinc-500">Loading stats...</div>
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
              </section>

              {/* Users & OAuth */}
              <section className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  <Users className="w-3.5 h-3.5 text-sky-500" />
                  Accounts &amp; OAuth
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <StatCard
                    label="OAuth Users"
                    value={formatNum(data.db.totalUsers)}
                    sub={`+${data.db.newUsers24h} 24h · +${data.db.newUsers7d} 7d`}
                  />
                  <StatCard
                    label="Active Sessions"
                    value={formatNum(data.db.activeSessions15m)}
                    sub={`${formatNum(data.db.activeSessions24h)} in 24h`}
                  />
                  <StatCard
                    label="Watched (24h)"
                    value={formatNum(data.db.watchedUsers24h)}
                    sub="logged-in users"
                  />
                  <StatCard
                    label="Hours Tracked"
                    value={`${formatNum(data.db.totalHoursWatched)}h`}
                    sub={`${formatNum(data.db.totalWatchRecords)} VOD saves`}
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

              {/* Currently Watching & Top 7d */}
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
                          to={`/watch/${encodeURIComponent(v.vodId)}`}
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
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    <Clock className="w-3.5 h-3.5 text-amber-500" />
                    Most Watched (7d, logged-in)
                  </div>
                  {data.db.topVods7d.length === 0 ? (
                    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800/80 p-3 text-zinc-500">
                      No logged-in watch history in the last 7d.
                    </div>
                  ) : (
                    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800/80 divide-y divide-zinc-200 dark:divide-zinc-800/80 overflow-hidden">
                      {data.db.topVods7d.map((v) => (
                        <Link
                          key={v.vodId}
                          to={`/watch/${encodeURIComponent(v.vodId)}`}
                          onClick={onClose}
                          className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="text-zinc-900 dark:text-zinc-100 truncate font-medium">{v.title}</div>
                            {v.date && <div className="text-[10px] text-zinc-500 font-mono">{v.date}</div>}
                          </div>
                          <span className="shrink-0 font-mono text-[11px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-600 dark:text-sky-400 font-semibold">
                            {v.watchers}
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              {/* Library & Server */}
              <section className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  <Database className="w-3.5 h-3.5 text-zinc-400" />
                  Library &amp; Requests (since restart)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <StatCard
                    label="VODs Indexed"
                    value={formatNum(data.db.totalVods)}
                    sub={`${data.db.youtubeVods} YT · ${data.db.kickVods} Kick`}
                  />
                  <StatCard label="Chapters" value={formatNum(data.db.totalChapters)} />
                  <StatCard label="Cached Chat" value={formatNum(data.db.cachedChatMessages)} sub="messages" />
                  <StatCard
                    label="API Requests"
                    value={formatNum(data.live.totalRequests)}
                    sub={`${formatNum(data.live.chatRequests)} chat · ${formatNum(data.live.kickRequests)} kick`}
                  />
                </div>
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
    <div className="rounded-lg bg-zinc-50 dark:bg-[#0e1015] border border-zinc-200 dark:border-zinc-800/80 px-3 py-2.5">
      <div className="text-[11px] text-zinc-500 dark:text-zinc-400">{label}</div>
      <div className={`text-lg font-bold font-mono mt-0.5 ${accent ?? 'text-zinc-900 dark:text-white'}`}>{value}</div>
      {sub && <div className="text-[10px] text-zinc-500 mt-0.5 truncate">{sub}</div>}
    </div>
  );
}
