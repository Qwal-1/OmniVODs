import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, type AdminStatsResponse } from '../api/client';
import { buildVodPathFromId } from '../lib/customVodUrl';
import { formatDay } from '../lib/format';
import { dialogBody, dialogChoice, dialogIconButton, dialogIntro, dialogNote, dialogTitle } from './library/dialogStyles';
import { LibraryDialog } from './library/LibraryDialog';
import { StorageBreakdown } from './stats/StorageBreakdown';
import { formatNum, formatPct, formatUptime } from './stats/statsFormat';
import { UsageGraph } from './stats/UsageGraph';

const PROVIDERS: Record<string, string> = { dgg: 'Destiny.gg', discord: 'Discord', google: 'Google' };

export function AdminStatsModal({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<AdminStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [topTab, setTopTab] = useState<'alltime' | '7d'>('alltime');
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

  const live = data?.live;
  const db = data?.db;
  const traffic = db?.allTimeTraffic;

  return (
    <LibraryDialog
      label="Site stats"
      closeLabel="Close stats"
      width="max-w-4xl"
      onClose={onClose}
      actions={
        <button
          type="button"
          onClick={() => void load(true)}
          disabled={refreshing}
          title="Refresh"
          aria-label="Refresh"
          className={dialogIconButton}
        >
          <RefreshCw className={`w-5 h-5 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      }
      heading={
        <>
          <h2 className={dialogTitle}>Site stats</h2>
          <p className={dialogIntro}>{live ? `Running for ${formatUptime(live.uptimeSec)}` : 'Loading'}</p>
        </>
      }
    >
      <div className={`${dialogBody} space-y-9`}>
        {!data || !live || !db || !traffic ? (
          loading ? (
            <div className="space-y-5" aria-busy="true" aria-label="Loading stats">
              <div className="h-16 w-2/3 rounded-xl skeleton-shimmer" />
              <div className="h-44 rounded-xl skeleton-shimmer" />
              <div className="h-56 rounded-xl skeleton-shimmer" />
            </div>
          ) : (
            <p className="py-8 text-center text-red-700 dark:text-red-300">{error}</p>
          )
        ) : (
          <>
            <section>
              <div className="flex flex-wrap gap-x-10 gap-y-4">
                <Big value={live.active5m} label="here now" />
                <Big value={live.watching5m} label="watching now" />
                <Big value={live.tvActive5m ?? 0} label="on Android TV now" />
                <Big value={live.unique1h} label="in the last hour" />
              </div>
              <div className="mt-4">
                <VodList
                  empty="Nobody watched a VOD in the last 10 minutes."
                  unit="watching"
                  vods={live.watchingNowVods.map((vod) => ({ ...vod, count: vod.viewers }))}
                  onClose={onClose}
                />
              </div>
            </section>

            {db.dailyStats.length > 0 && (
              <Section title="Day by day">
                <UsageGraph daily={db.dailyStats} />
              </Section>
            )}

            <Section title="Over time">
              <PeriodTable
                rows={[
                  ['Visitors', live.unique24h, traffic.uniqueVisitors7d, traffic.uniqueVisitors30d, traffic.uniqueVisitorsAllTime],
                  ['Android TV visitors', live.tvUnique24h ?? 0, traffic.tvVisitors7d ?? 0, traffic.tvVisitors30d ?? 0, traffic.tvVisitorsAllTime ?? 0],
                  ['Most here at once', traffic.peakActive24h, traffic.peakActive7d, null, traffic.peakActiveAllTime],
                  ['Most watching at once', traffic.peakWatching24h, traffic.peakWatching7d, null, traffic.peakWatchingAllTime],
                  ['New accounts', db.newUsers24h, db.newUsers7d, db.newUsers30d, db.totalUsers],
                  ['Active sign-ins', db.activeSessions24h, db.activeSessions7d, db.activeSessions30d, null],
                  ['Signed-in watchers', db.watchedUsers24h, db.watchedUsers7d, db.watchedUsers30d, null],
                ]}
              />
              <p className={`${dialogNote} mt-2`}>
                Visitors are counted by IP address. The 24-hour visitor numbers start again when the server restarts.
                {traffic.daysTracked > 0 && ` All time covers ${formatNum(traffic.daysTracked)} days.`}
              </p>
            </Section>

            <Section title="In total">
              <Facts
                facts={[
                  ['Visitors who watched a VOD', formatNum(traffic.uniqueWatchersAllTime)],
                  [
                    'Came back after a day',
                    formatNum(traffic.returningVisitors),
                    `${formatPct(traffic.returningVisitors, traffic.uniqueVisitorsAllTime)} of visitors`,
                  ],
                  ['VOD views', formatNum(traffic.vodViews)],
                  ['Searches', formatNum(traffic.searchRequests)],
                  ['Requests', formatNum(traffic.totalRequests)],
                  [
                    'Hours watched',
                    formatNum(db.totalHoursWatched),
                    `${db.totalUsers > 0 ? (db.totalHoursWatched / db.totalUsers).toFixed(1) : 0} per account`,
                  ],
                  ['Saved watch positions', formatNum(db.totalWatchRecords)],
                  ...Object.entries(db.oauthByProvider).map(
                    ([provider, count]): Fact => [`Sign-ins with ${PROVIDERS[provider] ?? provider}`, formatNum(count)]
                  ),
                  [
                    'Android TV downloads',
                    data.tvRelease ? formatNum(data.tvRelease.downloads) : 'Unknown',
                    data.tvRelease && (
                      <a
                        href={data.tvRelease.htmlUrl || 'https://github.com/Qwal-1/OmniVODs-TV/releases/latest'}
                        target="_blank"
                        rel="noreferrer"
                        className="underline underline-offset-2 hover:text-zinc-900 dark:hover:text-white"
                      >
                        of {data.tvRelease.tagName}
                      </a>
                    ),
                  ],
                ]}
              />
            </Section>

            <Section
              title="Most watched VODs"
              side={
                <div className="flex gap-1.5" role="group" aria-label="Period">
                  <button type="button" aria-pressed={topTab === 'alltime'} onClick={() => setTopTab('alltime')} className={dialogChoice(topTab === 'alltime')}>
                    All time
                  </button>
                  <button
                    type="button"
                    aria-pressed={topTab === '7d'}
                    onClick={() => setTopTab('7d')}
                    title="By signed-in watchers"
                    className={dialogChoice(topTab === '7d')}
                  >
                    7 days
                  </button>
                </div>
              }
            >
              <VodList
                empty={topTab === 'alltime' ? 'No VOD views yet.' : 'No signed-in watchers in the last 7 days.'}
                unit={topTab === 'alltime' ? 'views' : 'watchers'}
                vods={(topTab === 'alltime' ? db.topVodsAllTime : db.topVods7d).map((vod) => ({ ...vod, count: vod.watchers }))}
                onClose={onClose}
              />
            </Section>

            <Section title="Library">
              <Facts
                facts={[
                  ['VODs', formatNum(db.totalVods), `${formatNum(db.youtubeVods)} YouTube, ${formatNum(db.kickVods)} Kick`],
                  ['Hours of video', formatNum(Math.round(db.totalLibraryHours))],
                  ['Chapters', formatNum(db.totalChapters)],
                  ['VODs with chapters', formatNum(db.vodsWithChapters), `${formatPct(db.vodsWithChapters, db.youtubeVods)} of YouTube`],
                  ['Saved chat messages', formatNum(db.cachedChatMessages)],
                ]}
              />
              <div className="mt-5">
                <StorageBreakdown categories={db.storageBreakdown ?? []} totalBytes={db.dbSizeBytes} />
              </div>
            </Section>
          </>
        )}
      </div>
    </LibraryDialog>
  );
}

function Section({ title, side, children }: { title: string; side?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xl font-bold">{title}</h3>
        {side}
      </div>
      {children}
    </section>
  );
}

function Big({ value, label }: { value: number; label: string }) {
  return (
    <div>
      <div className="text-5xl max-sm:text-4xl font-bold leading-none">{formatNum(value)}</div>
      <div className="mt-1 text-zinc-500 dark:text-zinc-400">{label}</div>
    </div>
  );
}

type PeriodRow = [label: string, day: number, week: number, month: number | null, all: number | null];

function PeriodTable({ rows }: { rows: PeriodRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full tabular-nums max-sm:text-sm">
        <thead className="text-zinc-500 dark:text-zinc-400">
          <tr>
            <td />
            {['24 h', '7 days', '30 days', 'All time'].map((period) => (
              <th key={period} scope="col" className="pl-3 pb-1 text-right font-normal whitespace-nowrap">
                {period}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, ...values]) => (
            <tr key={label}>
              <th scope="row" className="py-1.5 text-left font-normal leading-snug">
                {label}
              </th>
              {values.map((value, i) => (
                <td key={i} className="py-1.5 pl-3 text-right font-semibold">
                  {value !== null && formatNum(value)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Fact = [label: string, value: string, extra?: ReactNode];

function Facts({ facts }: { facts: Fact[] }) {
  return (
    <dl className="grid sm:grid-cols-2 gap-x-10 gap-y-2.5">
      {facts.map(([label, value, extra]) => (
        <div key={label} className="flex items-baseline justify-between gap-3">
          <dt>{label}</dt>
          <dd className="text-right">
            {extra && <span className="mr-2 text-sm text-zinc-500 dark:text-zinc-400">{extra}</span>}
            <span className="font-semibold tabular-nums">{value}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function VodList({
  vods,
  unit,
  empty,
  onClose,
}: {
  vods: { vodId: string; title: string; date: string; count: number }[];
  unit: string;
  empty: string;
  onClose: () => void;
}) {
  if (vods.length === 0) return <p className="text-zinc-500 dark:text-zinc-400">{empty}</p>;
  return (
    <div className="-mx-3">
      {vods.map((vod) => (
        <Link
          key={vod.vodId}
          to={buildVodPathFromId(vod.vodId)}
          onClick={onClose}
          className="flex items-baseline gap-3 px-3 py-2 rounded-xl hover:bg-white/60 dark:hover:bg-white/10 transition-colors"
        >
          <span className="min-w-0 flex-1 truncate font-semibold">{vod.title}</span>
          {vod.date && <span className="max-sm:hidden shrink-0 text-sm text-zinc-500 dark:text-zinc-400">{formatDay(vod.date)}</span>}
          <span className="shrink-0 min-w-24 max-sm:min-w-0 text-right tabular-nums">
            <strong>{formatNum(vod.count)}</strong> <span className="text-sm text-zinc-500 dark:text-zinc-400">{unit}</span>
          </span>
        </Link>
      ))}
    </div>
  );
}
