import { useEffect, useRef, useState } from 'react';
import { Tv, X } from 'lucide-react';
import { api, type VODDetail } from '../api/client';
import { ChatDateTimePicker } from './chat/ChatDateTimePicker';

export function CustomVODModal({
  onClose,
  onResolved,
}: {
  onClose: () => void;
  onResolved: (vod: VODDetail, rawUrl: string, startMs?: number) => void;
}) {
  const [url, setUrl] = useState('');
  const [defaultNowMs] = useState<number>(() => Math.floor(Date.now() / 60_000) * 60_000);
  const [startMs, setStartMs] = useState<number | undefined>(undefined);
  const [overrideActive, setOverrideActive] = useState(false);
  const [startIsEmpty, setStartIsEmpty] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (overrideActive && !startIsEmpty && startMs === undefined) {
      setErr('Please choose a valid start date and time, or reset it.');
      return;
    }
    const effectiveStartMs = overrideActive ? startMs : undefined;
    if (effectiveStartMs !== undefined && effectiveStartMs > Date.now() + 60_000) {
      setErr('Start time cannot be in the future.');
      return;
    }

    setSubmitting(true);
    try {
      const trimmedUrl = url.trim();
      const vod = await api.resolveCustomVOD({
        url: trimmedUrl,
        startMs: effectiveStartMs,
      });
      if (!mountedRef.current) return;
      onResolved(vod, trimmedUrl, effectiveStartMs);
    } catch (error) {
      if (!mountedRef.current) return;
      setErr(error instanceof Error ? error.message : 'Failed to open URL');
    } finally {
      if (mountedRef.current) {
        setSubmitting(false);
      }
    }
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
            <Tv className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <h2 className="font-semibold text-zinc-900 dark:text-white">Watch Custom VOD</h2>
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

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <div>
            <label htmlFor="custom-vod-url" className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
              Video URL (YouTube, Kick, Twitch, Rumble, or .m3u8)
            </label>
            <input
              id="custom-vod-url"
              required
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://youtu.be/... or twitch.tv/videos/... or rumble.com/..."
              className="w-full bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-sky-500"
            />
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1">
              Chat syncs automatically for YouTube livestream VODs, Kick, and Twitch. For Rumble, use Sync by chat message or set Stream Start below.
            </p>
          </div>

          <ChatDateTimePicker
            id="custom-vod-datetime"
            label="Stream Start"
            initialMs={defaultNowMs}
            optional
            isOverrideActive={overrideActive}
            onChange={(ms, isEmpty, source) => {
              if (source === 'clear' || isEmpty) {
                setOverrideActive(false);
                setStartMs(undefined);
                setStartIsEmpty(true);
              } else if (source === 'input') {
                setOverrideActive(true);
                setStartMs(ms);
                setStartIsEmpty(false);
              } else if (overrideActive) {
                setStartMs(ms);
              }
              setErr(null);
            }}
          />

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
              disabled={submitting}
              className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'Loading...' : 'Open Player'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
