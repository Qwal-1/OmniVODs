export function formatHMS(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds)) return '0:00';
  const sec = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatClock(epochMs: number): string {
  const d = new Date(epochMs);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

export function formatClockUTC(epochMs: number): string {
  const d = new Date(epochMs);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function subjectColor(subject: string): string {
  const s = subject.toLowerCase();
  if (s.includes('convo') || s.includes('talking') || s.includes('debate')) {
    return 'bg-blue-500/15 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 border-blue-500/30';
  }
  if (s.includes('watch')) {
    return 'bg-purple-500/15 dark:bg-purple-500/20 text-purple-700 dark:text-purple-300 border-purple-500/30';
  }
  if (s.includes('afk')) {
    return 'bg-zinc-500/15 dark:bg-zinc-600/25 text-zinc-600 dark:text-zinc-400 border-zinc-400/40 dark:border-zinc-600/40';
  }
  if (s.includes('slop') || s.includes('drama')) {
    return 'bg-amber-500/15 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/30';
  }
  if (s.includes('chat') || s.includes('link')) {
    return 'bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  }
  return 'bg-sky-500/15 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300 border-sky-500/30';
}

/** Like formatDuration, but as short as possible: `1h 5m`. */
export function formatDurationShort(totalSeconds: number): string {
  return formatDuration(totalSeconds).replace(' h', 'h').replace(' min', 'm');
}

/** The dot of a category on the dark card over the seek bar. The same groups as in subjectColor. */
export function subjectDot(subject: string): string {
  const s = subject.toLowerCase();
  if (s.includes('convo') || s.includes('talking') || s.includes('debate')) return '#9fd0ff';
  if (s.includes('watch')) return '#e3b5f5';
  if (s.includes('afk')) return '#c3c8d4';
  if (s.includes('slop') || s.includes('drama')) return '#ffd08a';
  if (s.includes('chat') || s.includes('link')) return '#9fe0c4';
  return '#b9c3ff';
}

/** Reads `1:02:03`, `2:03` or plain seconds. Returns null for anything else. */
export function parseHMS(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+(:\d{1,2}){0,2}$/.test(trimmed)) return null;
  return trimmed.split(':').reduce((sec, part) => sec * 60 + Number(part), 0);
}

/** "2026-12-31" as "Thu 31 Dec 2026". Anything else comes back unchanged. */
export function formatDay(isoDate: string): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? new Date(`${isoDate}T00:00:00Z`) : null;
  if (!day || Number.isNaN(day.getTime())) return isoDate;
  const part = (options: Intl.DateTimeFormatOptions) => day.toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' });
  return `${part({ weekday: 'short' })} ${part({ day: 'numeric' })} ${part({ month: 'short' })} ${part({ year: 'numeric' })}`;
}

/** Rounded to minutes, such as "2 h 28 min". */
export function formatDuration(totalSeconds: number): string {
  const minutes = Math.max(1, Math.round(totalSeconds / 60));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours > 0 && `${hours} h`, rest > 0 && `${rest} min`].filter(Boolean).join(' ');
}
