import { useEffect, useRef, useState } from 'react';
import { api, type VODDetail } from '../api/client';
import { ChatDateTimePicker } from './chat/ChatDateTimePicker';
import { dialogBody, dialogButton, dialogField, dialogIntro, dialogNote, dialogTitle } from './library/dialogStyles';
import { LibraryDialog } from './library/LibraryDialog';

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
    <LibraryDialog
      label="Watch a custom VOD"
      closeLabel="Close"
      width="max-w-xl"
      onClose={onClose}
      heading={
        <>
          <h2 className={dialogTitle}>Watch a custom VOD</h2>
          <p className={dialogIntro}>Any video from YouTube, Kick, Twitch or Rumble, or an .m3u8 link, with DGG chat next to it.</p>
        </>
      }
    >
      <form onSubmit={handleSubmit} className={`${dialogBody} space-y-5`}>
        <div className="space-y-2">
          <label htmlFor="custom-vod-url" className="block font-bold">
            Video link
          </label>
          <input
            id="custom-vod-url"
            required
            autoFocus
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://youtu.be/…"
            className={dialogField}
          />
          <p className={dialogNote}>
            Chat syncs by itself for YouTube livestreams, Kick and Twitch. For Rumble, set the stream start below, or sync by chat message in the player.
          </p>
        </div>

        <ChatDateTimePicker
          id="custom-vod-datetime"
          label="Stream start"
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

        {err && <p className="text-red-700 dark:text-red-300">{err}</p>}

        <button type="submit" disabled={submitting} className={`${dialogButton} w-full`}>
          {submitting ? 'Opening…' : 'Open player'}
        </button>
      </form>
    </LibraryDialog>
  );
}
