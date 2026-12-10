import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarClock, MessageSquare, X } from 'lucide-react';

// Polecat's DGG chat log archive begins on 2025-12-05 (and retains ~367 days of logs).
const POLECAT_EARLIEST_MS = Date.UTC(2025, 11, 5);
const POLECAT_RETENTION_MS = 367 * 24 * 60 * 60 * 1000;

const LS_CHAT_ONLY_INPUT_TZ = 'omnivods:chat-only-input-tz';
const LS_CHAT_ONLY_CUSTOM_TZ = 'omnivods:chat-only-custom-tz';
const DESTINY_TIMEZONE = 'America/New_York';

type InputTimezone = 'local' | 'utc' | 'destiny' | 'custom';

interface CuratedTimezone {
  tz: string;
  name: string;
  abbrHint?: string;
}

const CURATED_TIMEZONES: CuratedTimezone[] = [
  { tz: 'Pacific/Honolulu', name: 'Hawaii', abbrHint: 'HST' },
  { tz: 'America/Anchorage', name: 'Alaska', abbrHint: 'AKST/AKDT' },
  { tz: 'America/Los_Angeles', name: 'Pacific Time (Los Angeles)', abbrHint: 'PST/PDT' },
  { tz: 'America/Denver', name: 'Mountain Time (Denver)', abbrHint: 'MST/MDT' },
  { tz: 'America/Phoenix', name: 'Arizona (no DST)', abbrHint: 'MST' },
  { tz: 'America/Chicago', name: 'Central Time (Chicago)', abbrHint: 'CST/CDT' },
  { tz: 'America/New_York', name: 'Eastern Time (New York)', abbrHint: 'EST/EDT' },
  { tz: 'America/Halifax', name: 'Atlantic Time (Halifax)', abbrHint: 'AST/ADT' },
  { tz: 'America/Sao_Paulo', name: 'São Paulo / Buenos Aires' },
  { tz: 'Europe/London', name: 'London / UK', abbrHint: 'GMT/BST' },
  { tz: 'Europe/Berlin', name: 'Central Europe (Berlin, Paris)', abbrHint: 'CET/CEST' },
  { tz: 'Europe/Athens', name: 'Eastern Europe (Athens, Helsinki)', abbrHint: 'EET/EEST' },
  { tz: 'Europe/Istanbul', name: 'Istanbul / Moscow' },
  { tz: 'Asia/Dubai', name: 'Dubai' },
  { tz: 'Asia/Karachi', name: 'Karachi / Islamabad' },
  { tz: 'Asia/Kolkata', name: 'India (Mumbai, Delhi)', abbrHint: 'IST' },
  { tz: 'Asia/Dhaka', name: 'Dhaka' },
  { tz: 'Asia/Bangkok', name: 'Bangkok / Jakarta' },
  { tz: 'Asia/Singapore', name: 'Singapore / Beijing / Perth' },
  { tz: 'Asia/Tokyo', name: 'Tokyo / Seoul', abbrHint: 'JST/KST' },
  { tz: 'Australia/Adelaide', name: 'Adelaide', abbrHint: 'ACST/ACDT' },
  { tz: 'Australia/Sydney', name: 'Sydney / Melbourne', abbrHint: 'AEST/AEDT' },
  { tz: 'Pacific/Auckland', name: 'Auckland / New Zealand', abbrHint: 'NZST/NZDT' },
];

function getZoneOffsetMs(epochMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(epochMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const zonedAsUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second')
  );
  // Floor epochMs to whole seconds to match the formatted parts precision
  return zonedAsUtc - Math.floor(epochMs / 1000) * 1000;
}

function formatUtcOffsetLabel(offsetMs: number): string {
  const totalMin = Math.round(offsetMs / 60_000);
  const sign = totalMin >= 0 ? '+' : '-';
  const absMin = Math.abs(totalMin);
  const hh = Math.floor(absMin / 60);
  const mm = absMin % 60;
  return mm > 0 ? `UTC${sign}${hh}:${String(mm).padStart(2, '0')}` : `UTC${sign}${hh}`;
}

export function toDatetimeInZoneValue(epochMs: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(epochMs));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`;
}

function parseDatetimeInZone(raw: string, timeZone: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(raw.trim());
  if (!m) return NaN;
  const wallAsUtc = Date.UTC(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    m[6] ? Number(m[6]) : 0
  );
  try {
    const guess1 = wallAsUtc - getZoneOffsetMs(wallAsUtc, timeZone);
    return wallAsUtc - getZoneOffsetMs(guess1, timeZone);
  } catch {
    return NaN;
  }
}

function readStoredInputTz(): InputTimezone {
  try {
    const raw = window.localStorage.getItem(LS_CHAT_ONLY_INPUT_TZ);
    if (raw === 'utc' || raw === 'local' || raw === 'destiny' || raw === 'custom') return raw;
  } catch {
    // ignore
  }
  return 'local';
}

function readStoredCustomTz(): string {
  try {
    const raw = window.localStorage.getItem(LS_CHAT_ONLY_CUSTOM_TZ);
    if (raw && CURATED_TIMEZONES.some((entry) => entry.tz === raw)) {
      return raw;
    }
  } catch {
    // ignore
  }
  return 'America/New_York';
}

export function getChatMinMs(): number {
  return Math.max(POLECAT_EARLIEST_MS, Date.now() - POLECAT_RETENTION_MS);
}

export function toDatetimeLocalValue(epochMs: number): string {
  const d = new Date(epochMs);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const sec = String(d.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${min}:${sec}`;
}

export function toDatetimeUtcValue(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 19);
}

function formatDatetimeForMode(epochMs: number, mode: InputTimezone, customTz: string): string {
  if (mode === 'utc') return toDatetimeUtcValue(epochMs);
  if (mode === 'destiny') {
    try {
      return toDatetimeInZoneValue(epochMs, DESTINY_TIMEZONE);
    } catch {
      return toDatetimeLocalValue(epochMs);
    }
  }
  if (mode === 'custom') {
    try {
      return toDatetimeInZoneValue(epochMs, customTz);
    } catch {
      return toDatetimeLocalValue(epochMs);
    }
  }
  return toDatetimeLocalValue(epochMs);
}

function parseDatetimeValue(raw: string, tz: InputTimezone, customTz: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return NaN;
  if (tz === 'utc') {
    return Date.parse(`${trimmed}Z`);
  }
  if (tz === 'destiny') {
    return parseDatetimeInZone(trimmed, DESTINY_TIMEZONE);
  }
  if (tz === 'custom') {
    return parseDatetimeInZone(trimmed, customTz);
  }
  return new Date(trimmed).getTime();
}

export function formatLocalTimeZoneLabel(): string {
  const offsetMin = -new Date().getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMin);
  const hh = Math.floor(absMin / 60);
  const mm = absMin % 60;
  const utcOffset = mm > 0 ? `UTC${sign}${hh}:${String(mm).padStart(2, '0')}` : `UTC${sign}${hh}`;
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) return `${tz} (${utcOffset})`;
  } catch {
    // ignore
  }
  return utcOffset;
}

export function formatLocalShortTz(epochMs: number): string {
  try {
    const parts = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(new Date(epochMs));
    const tzPart = parts.find((p) => p.type === 'timeZoneName')?.value;
    if (tzPart) return tzPart;
  } catch {
    // ignore
  }
  const offsetMin = -new Date(epochMs).getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMin);
  const hh = Math.floor(absMin / 60);
  const mm = absMin % 60;
  return mm > 0 ? `UTC${sign}${hh}:${String(mm).padStart(2, '0')}` : `UTC${sign}${hh}`;
}

function defaultStartMs(): number {
  const oneHourAgo = Date.now() - 60 * 60 * 1000;
  // Round down to the nearest minute for a clean initial value
  return Math.floor(oneHourAgo / 60_000) * 60_000;
}

export function ChatOnlyModal({
  initialMs,
  title = 'Chat Replay',
  subtitle = 'Replay DGG chat logs from a specific date and time.',
  submitLabel = 'Open Chat Replay',
  onClose,
  onSelect,
}: {
  initialMs?: number;
  title?: string;
  subtitle?: string | null;
  submitLabel?: string;
  onClose: () => void;
  onSelect: (startMs: number) => void;
}) {
  const [inputTz, setInputTz] = useState<InputTimezone>(() => readStoredInputTz());
  const [customTz, setCustomTz] = useState<string>(() => readStoredCustomTz());
  const [dateTimeValue, setDateTimeValue] = useState<string>(() => {
    const start = initialMs ?? defaultStartMs();
    return formatDatetimeForMode(start, readStoredInputTz(), readStoredCustomTz());
  });
  const [err, setErr] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const minMs = useMemo(() => getChatMinMs(), []);
  const minInputValue = useMemo(
    () => formatDatetimeForMode(minMs, inputTz, customTz).slice(0, 16),
    [minMs, inputTz, customTz]
  );
  const tzLabel = useMemo(() => formatLocalTimeZoneLabel(), []);
  const destinyOffsetLabel = useMemo(() => {
    try {
      return formatUtcOffsetLabel(getZoneOffsetMs(Date.now(), DESTINY_TIMEZONE));
    } catch {
      return 'UTC-5';
    }
  }, []);
  const timezoneOptions = useMemo(() => {
    const now = Date.now();
    return CURATED_TIMEZONES.map((entry) => {
      let offsetMs = 0;
      try {
        offsetMs = getZoneOffsetMs(now, entry.tz);
      } catch {
        // ignore
      }
      const offsetLabel = formatUtcOffsetLabel(offsetMs);
      const suffix = entry.abbrHint ? ` · ${entry.abbrHint}` : '';
      return {
        value: entry.tz,
        offsetMs,
        shortName: entry.name,
        label: `${offsetLabel} — ${entry.name}${suffix}`,
      };
    }).sort((a, b) => a.offsetMs - b.offsetMs || a.shortName.localeCompare(b.shortName));
  }, []);

  const selectedCustomOption = useMemo(
    () => timezoneOptions.find((o) => o.value === customTz),
    [timezoneOptions, customTz]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const parsedMs = useMemo(
    () => parseDatetimeValue(dateTimeValue, inputTz, customTz),
    [dateTimeValue, inputTz, customTz]
  );

  const handleToggleTz = (nextTz: InputTimezone) => {
    if (nextTz === inputTz) return;
    const currentMs = parseDatetimeValue(dateTimeValue, inputTz, customTz);
    setInputTz(nextTz);
    try {
      window.localStorage.setItem(LS_CHAT_ONLY_INPUT_TZ, nextTz);
    } catch {
      // ignore
    }
    if (Number.isFinite(currentMs)) {
      setDateTimeValue(formatDatetimeForMode(currentMs, nextTz, customTz));
    }
    setErr(null);
  };

  const handleCustomTzChange = (nextCustomTz: string) => {
    const currentMs = parseDatetimeValue(dateTimeValue, inputTz, customTz);
    setCustomTz(nextCustomTz);
    try {
      window.localStorage.setItem(LS_CHAT_ONLY_CUSTOM_TZ, nextCustomTz);
    } catch {
      // ignore
    }
    if (inputTz === 'custom' && Number.isFinite(currentMs)) {
      setDateTimeValue(formatDatetimeForMode(currentMs, 'custom', nextCustomTz));
    }
    setErr(null);
  };

  const openNativePicker = () => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    if (typeof el.showPicker === 'function') {
      try {
        el.showPicker();
      } catch {
        // Some browsers throw if showPicker is blocked; focus is already set.
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!Number.isFinite(parsedMs)) {
      setErr('Please choose a valid date and time.');
      return;
    }
    if (parsedMs > Date.now() + 60_000) {
      setErr('Start time cannot be in the future.');
      return;
    }
    onSelect(parsedMs);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 dark:bg-black/75 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl bg-white dark:bg-[#14161b] border border-zinc-200 dark:border-zinc-800 p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <h2 className="font-semibold text-zinc-900 dark:text-white">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {subtitle && (
          <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
            {subtitle}
          </p>
        )}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="chat-only-datetime" className="min-w-0 truncate font-medium text-zinc-700 dark:text-zinc-300">
                Start Date &amp; Time{' '}
                <span className="font-normal text-zinc-500 dark:text-zinc-400">
                  (
                  {inputTz === 'utc'
                    ? 'UTC'
                    : inputTz === 'destiny'
                      ? `Destiny Time · ${destinyOffsetLabel}`
                      : inputTz === 'custom'
                        ? (selectedCustomOption?.shortName ?? customTz)
                        : 'your local time'}
                  )
                </span>
              </label>
              <div
                className="inline-flex items-center rounded-md border border-zinc-300 dark:border-zinc-700/80 bg-zinc-100 dark:bg-zinc-800/90 p-0.5 text-[11px] font-medium shrink-0"
                role="group"
                aria-label="Input timezone"
              >
                <button
                  type="button"
                  onClick={() => handleToggleTz('local')}
                  aria-pressed={inputTz === 'local'}
                  title={`Select time in your local timezone (${tzLabel})`}
                  className={`px-2 py-0.5 rounded-sm cursor-pointer transition-colors ${
                    inputTz === 'local'
                      ? 'bg-white dark:bg-zinc-700 text-sky-600 dark:text-sky-400 shadow-xs'
                      : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  Local
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleTz('utc')}
                  aria-pressed={inputTz === 'utc'}
                  title="Select time in UTC"
                  className={`px-2 py-0.5 rounded-sm cursor-pointer transition-colors ${
                    inputTz === 'utc'
                      ? 'bg-white dark:bg-zinc-700 text-sky-600 dark:text-sky-400 shadow-xs'
                      : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  UTC
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleTz('destiny')}
                  aria-pressed={inputTz === 'destiny'}
                  title={`Destiny Time (Miami · EST/EDT · ${destinyOffsetLabel})`}
                  className={`px-2 py-0.5 rounded-sm cursor-pointer transition-colors ${
                    inputTz === 'destiny'
                      ? 'bg-white dark:bg-zinc-700 text-sky-600 dark:text-sky-400 shadow-xs'
                      : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  DT
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleTz('custom')}
                  aria-pressed={inputTz === 'custom'}
                  title="Select a specific timezone"
                  className={`px-2 py-0.5 rounded-sm cursor-pointer transition-colors ${
                    inputTz === 'custom'
                      ? 'bg-white dark:bg-zinc-700 text-sky-600 dark:text-sky-400 shadow-xs'
                      : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  Custom
                </button>
              </div>
            </div>

            {inputTz === 'custom' && (
              <select
                value={customTz}
                onChange={(e) => handleCustomTzChange(e.target.value)}
                aria-label="Custom timezone"
                className="w-full bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-sky-500 cursor-pointer"
              >
                {timezoneOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            )}

            <div className="flex items-center gap-2">
              <input
                ref={inputRef}
                id="chat-only-datetime"
                type="datetime-local"
                step="1"
                required
                autoFocus
                min={minInputValue}
                value={dateTimeValue}
                onChange={(e) => {
                  setDateTimeValue(e.target.value);
                  setErr(null);
                }}
                className="flex-1 min-w-0 bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-sm font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-sky-500 cursor-pointer"
              />
              <button
                type="button"
                onClick={openNativePicker}
                title="Open date & time picker"
                aria-label="Open date & time picker"
                className="inline-flex items-center justify-center p-2.5 rounded-lg bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:border-zinc-700 dark:text-zinc-200 cursor-pointer transition-colors shrink-0"
              >
                <CalendarClock className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1 pt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
              {inputTz !== 'utc' && (
                <div className="flex items-center justify-between gap-2">
                  <span>UTC</span>
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    {Number.isFinite(parsedMs)
                      ? `${new Date(parsedMs).toISOString().replace('T', ' ').slice(0, 19)} UTC`
                      : '—'}
                  </span>
                </div>
              )}
              {inputTz !== 'local' && (
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate">Local ({tzLabel})</span>
                  <span className="font-mono text-zinc-700 dark:text-zinc-300 shrink-0">
                    {Number.isFinite(parsedMs)
                      ? `${toDatetimeLocalValue(parsedMs).replace('T', ' ')} ${formatLocalShortTz(parsedMs)}`
                      : '—'}
                  </span>
                </div>
              )}
            </div>

            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 pt-0.5">
              Chat logs are available from{' '}
              <span className="font-mono">{new Date(minMs).toISOString().slice(0, 10)}</span>.
            </p>
          </div>

          {err && <p className="text-red-600 dark:text-red-400">{err}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-zinc-200 hover:bg-zinc-300 text-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:text-zinc-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium cursor-pointer"
            >
              {submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
