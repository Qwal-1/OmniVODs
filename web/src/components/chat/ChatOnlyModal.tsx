import { useState } from 'react';
import { ChatDateTimePicker, defaultChatStartMs } from './ChatDateTimePicker';
import { dialogBody, dialogButton, dialogIntro, dialogTitle } from '../library/dialogStyles';
import { LibraryDialog } from '../library/LibraryDialog';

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
  title = 'Chat only',
  subtitle = 'Replay DGG chat from any date and time, without a video.',
  submitLabel = 'Open chat',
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
    <LibraryDialog
      label={title}
      closeLabel="Close"
      width="max-w-xl"
      onClose={onClose}
      heading={
        <>
          <h2 className={dialogTitle}>{title}</h2>
          {subtitle && <p className={dialogIntro}>{subtitle}</p>}
        </>
      }
    >
      <form onSubmit={handleSubmit} className={`${dialogBody} space-y-5`}>
        <ChatDateTimePicker
          id="chat-only-datetime"
          label="Start at"
          initialMs={resolvedInitialMs}
          autoFocus
          showRetentionNote
          onChange={(ms) => {
            setSelectedMs(ms);
            setErr(null);
          }}
        />

        {err && <p className="text-red-700 dark:text-red-300">{err}</p>}

        <button type="submit" className={`${dialogButton} w-full`}>
          {submitLabel}
        </button>
      </form>
    </LibraryDialog>
  );
}
