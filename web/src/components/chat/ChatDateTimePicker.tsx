import { useMemo, useRef, useState } from 'react';
import { CalendarClock, X } from 'lucide-react';
import { formatDay } from '../../lib/format';
import { dialogChoice, dialogField, dialogNote, dialogRoundButton } from '../library/dialogStyles';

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

export function defaultChatStartMs(): number {
  const oneHourAgo = Date.now() - 60 * 60 * 1000;
  return Math.floor(oneHourAgo / 60_000) * 60_000;
}

interface ChatDateTimePickerProps {
  id: string;
  label?: string;
  initialMs?: number;
  optional?: boolean;
  isOverrideActive?: boolean;
  autoFocus?: boolean;
  showRetentionNote?: boolean;
  onChange: (epochMs: number | undefined, isEmpty: boolean, source: 'input' | 'tz' | 'clear') => void;
}

export function ChatDateTimePicker({
  id,
  label = 'Start at',
  initialMs,
  optional = false,
  isOverrideActive,
  autoFocus = false,
  showRetentionNote = false,
  onChange,
}: ChatDateTimePickerProps) {
  const [inputTz, setInputTz] = useState<InputTimezone>(() => readStoredInputTz());
  const [customTz, setCustomTz] = useState<string>(() => readStoredCustomTz());
  const [dateTimeValue, setDateTimeValue] = useState<string>(() => {
    if (initialMs !== undefined) {
      return formatDatetimeForMode(initialMs, readStoredInputTz(), readStoredCustomTz());
    }
    return '';
  });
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

  const parsedMs = useMemo(
    () => parseDatetimeValue(dateTimeValue, inputTz, customTz),
    [dateTimeValue, inputTz, customTz]
  );

  const notifyChange = (
    nextRaw: string,
    nextTz: InputTimezone,
    nextCustomTz: string,
    source: 'input' | 'tz' | 'clear'
  ) => {
    const trimmed = nextRaw.trim();
    if (!trimmed) {
      onChange(undefined, true, source);
      return;
    }
    const ms = parseDatetimeValue(trimmed, nextTz, nextCustomTz);
    onChange(Number.isFinite(ms) ? ms : undefined, false, source);
  };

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
      const nextRaw = formatDatetimeForMode(currentMs, nextTz, customTz);
      setDateTimeValue(nextRaw);
      notifyChange(nextRaw, nextTz, customTz, 'tz');
    }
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
      const nextRaw = formatDatetimeForMode(currentMs, 'custom', nextCustomTz);
      setDateTimeValue(nextRaw);
      notifyChange(nextRaw, 'custom', nextCustomTz, 'tz');
    }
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

  const hasValue = dateTimeValue.trim().length > 0;
  const showActiveOverride = isOverrideActive ?? hasValue;

  const zones: [mode: InputTimezone, name: string, title: string][] = [
    ['local', 'My time', `Your local time zone (${tzLabel})`],
    ['utc', 'UTC', 'UTC'],
    ['destiny', "Destiny's time", `Miami, EST/EDT, ${destinyOffsetLabel}`],
    ['custom', 'Other', 'Choose a time zone'],
  ];
  const valid = Number.isFinite(parsedMs);

  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block font-bold">
        {label} {optional && <span className="font-normal text-zinc-500 dark:text-zinc-400">(optional)</span>}
      </label>

      <div className="flex items-center gap-2">
        <input
          ref={inputRef}
          id={id}
          type="datetime-local"
          step="1"
          required={!optional}
          autoFocus={autoFocus}
          min={minInputValue}
          value={dateTimeValue}
          onChange={(e) => {
            const nextVal = e.target.value;
            setDateTimeValue(nextVal);
            notifyChange(nextVal, inputTz, customTz, 'input');
          }}
          className={`${dialogField} flex-1 min-w-0 tabular-nums cursor-pointer [&::-webkit-calendar-picker-indicator]:w-0 [&::-webkit-calendar-picker-indicator]:m-0 [&::-webkit-calendar-picker-indicator]:p-0 [&::-webkit-calendar-picker-indicator]:opacity-0 ${
            optional && !showActiveOverride ? 'text-zinc-500 dark:text-zinc-400' : ''
          }`}
        />
        {optional && showActiveOverride && (
          <button
            type="button"
            onClick={() => {
              const resetVal =
                initialMs !== undefined ? formatDatetimeForMode(initialMs, inputTz, customTz) : '';
              setDateTimeValue(resetVal);
              onChange(undefined, true, 'clear');
            }}
            title="Find the start automatically again"
            aria-label="Find the start automatically again"
            className={dialogRoundButton}
          >
            <X className="w-[18px] h-[18px]" />
          </button>
        )}
        <button
          type="button"
          onClick={openNativePicker}
          title="Pick a date and time"
          aria-label="Pick a date and time"
          className={dialogRoundButton}
        >
          <CalendarClock className="w-[18px] h-[18px]" />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Time zone">
        {zones.map(([mode, name, title]) => (
          <button
            key={mode}
            type="button"
            onClick={() => handleToggleTz(mode)}
            aria-pressed={inputTz === mode}
            title={title}
            className={dialogChoice(inputTz === mode)}
          >
            {name}
          </button>
        ))}
      </div>

      {inputTz === 'custom' && (
        <select
          value={customTz}
          onChange={(e) => handleCustomTzChange(e.target.value)}
          aria-label="Other time zone"
          className={`${dialogField} cursor-pointer dark:[&>option]:bg-menu`}
        >
          {timezoneOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      )}

      {(!optional || showActiveOverride) && valid && (
        <p className={`${dialogNote} tabular-nums`}>
          That is{' '}
          {[
            inputTz !== 'local' && `${toDatetimeLocalValue(parsedMs).replace('T', ' ')} ${formatLocalShortTz(parsedMs)} for you`,
            inputTz !== 'utc' && `${toDatetimeUtcValue(parsedMs).replace('T', ' ')} UTC`,
          ]
            .filter(Boolean)
            .join(' and ')}
          .
        </p>
      )}

      {showRetentionNote && (
        <p className={dialogNote}>Chat goes back to {formatDay(new Date(minMs).toISOString().slice(0, 10))}.</p>
      )}
    </div>
  );
}
