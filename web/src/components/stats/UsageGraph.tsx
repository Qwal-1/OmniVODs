import { useState } from 'react';
import type { AdminStatsResponse } from '../../api/client';
import { formatDay } from '../../lib/format';
import { dialogChoice } from '../library/dialogStyles';
import { formatNum } from './statsFormat';

type Day = AdminStatsResponse['db']['dailyStats'][number];

const METRICS = {
  visitors: { label: 'Visitors', of: (d: Day) => d.uniqueVisitors },
  watchers: { label: 'Watchers', of: (d: Day) => d.uniqueWatchers },
  views: { label: 'VOD views', of: (d: Day) => d.vodViews },
  signups: { label: 'New accounts', of: (d: Day) => d.newUsers },
  requests: { label: 'Requests', of: (d: Day) => d.totalRequests },
};
type Metric = keyof typeof METRICS;

/** One bar per day, up to 30 days. */
export function UsageGraph({ daily }: { daily: Day[] }) {
  const [metric, setMetric] = useState<Metric>('visitors');
  const [hovered, setHovered] = useState<number | null>(null);
  const { label, of } = METRICS[metric];
  const values = daily.map(of);
  const max = Math.max(1, ...values);
  const total = values.reduce((sum, value) => sum + value, 0);
  const day = hovered === null ? undefined : daily[hovered];
  const middle = daily[Math.floor(daily.length / 2)];

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="What the graph shows">
        {(Object.keys(METRICS) as Metric[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={metric === key}
            onClick={() => setMetric(key)}
            className={dialogChoice(metric === key)}
          >
            {METRICS[key].label}
          </button>
        ))}
      </div>
      <p className="mt-3 tabular-nums">
        {day ? (
          <>
            <strong>{formatNum(of(day))}</strong> on {formatDay(day.day)}
          </>
        ) : (
          <>
            <strong>{formatNum(total)}</strong> in {daily.length} days, at most {formatNum(max)} in a day
          </>
        )}
      </p>
      <div
        role="img"
        aria-label={`${label} per day, ${formatNum(total)} in ${daily.length} days, at most ${formatNum(max)} in a day`}
        className="mt-2 flex h-32 border-b border-current/20"
        onPointerLeave={() => setHovered(null)}
      >
        {values.map((value, i) => (
          <div
            key={daily[i].day}
            onPointerEnter={() => setHovered(i)}
            onPointerDown={() => setHovered(i)}
            className="flex-1 min-w-0 flex items-end justify-center px-px"
          >
            <div
              className={`w-full max-w-6 rounded-t bg-go transition-opacity ${
                hovered === null || hovered === i ? '' : 'opacity-45'
              }`}
              style={{ height: value > 0 ? `max(2px, ${(value / max) * 100}%)` : 0 }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-sm text-zinc-500 dark:text-zinc-400">
        <span>{formatDay(daily[0].day)}</span>
        {daily.length > 2 && <span className="max-sm:hidden">{formatDay(middle.day)}</span>}
        {daily.length > 1 && <span>{formatDay(daily[daily.length - 1].day)}</span>}
      </div>
    </div>
  );
}
