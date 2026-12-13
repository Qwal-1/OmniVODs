import { useEffect, useState } from 'react';
import { MessageSquare, X } from 'lucide-react';
import { ChatDateTimePicker, defaultChatStartMs } from './ChatDateTimePicker';

export {
  formatLocalShortTz,
  formatLocalTimeZoneLabel,
  getChatMinMs,
  toDatetimeInZoneValue,
  toDatetimeLocalValue,
  toDatetimeUtcValue,
} from './ChatDateTimePicker';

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
  const [resolvedInitialMs] = useState<number>(() => initialMs ?? defaultChatStartMs());
  const [selectedMs, setSelectedMs] = useState<number | undefined>(resolvedInitialMs);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (selectedMs === undefined || !Number.isFinite(selectedMs)) {
      setErr('Please choose a valid date and time.');
      return;
    }
    if (selectedMs > Date.now() + 60_000) {
      setErr('Start time cannot be in the future.');
      return;
    }
    onSelect(selectedMs);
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
          <ChatDateTimePicker
            id="chat-only-datetime"
            label="Start Date & Time"
            initialMs={resolvedInitialMs}
            autoFocus
            showRetentionNote
            onChange={(ms) => {
              setSelectedMs(ms);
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
