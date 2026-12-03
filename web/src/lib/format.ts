export function formatHMS(totalSeconds: number): string {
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
    return 'bg-blue-500/20 text-blue-300 border-blue-500/30';
  }
  if (s.includes('watch')) {
    return 'bg-purple-500/20 text-purple-300 border-purple-500/30';
  }
  if (s.includes('afk')) {
    return 'bg-zinc-600/25 text-zinc-400 border-zinc-600/40';
  }
  if (s.includes('slop') || s.includes('drama')) {
    return 'bg-amber-500/20 text-amber-300 border-amber-500/30';
  }
  if (s.includes('chat') || s.includes('link')) {
    return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30';
  }
  return 'bg-sky-500/20 text-sky-300 border-sky-500/30';
}
