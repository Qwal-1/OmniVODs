import { useEffect, useMemo, useRef } from 'react';
import type { Chapter } from '../api/client';
import { findActiveChapterIndex } from '../components/chapters/ChapterPanel';

interface UseMediaSessionOptions {
  title?: string;
  date?: string;
  thumbnailUrl?: string;
  chapters: Chapter[];
  currentTimeSec: number;
  activeChapterIdx?: number;
  durationSec: number;
  isPlaying: boolean;
  playbackRate?: number;
  onPlay: () => void;
  onPause: () => void;
  onSeek: (seconds: number) => void;
  onEnterPictureInPicture?: () => void;
}

interface ChapterInformationInit {
  title: string;
  startTime: number;
  artwork?: MediaImage[];
}

type ExtendedMediaMetadataInit = MediaMetadataInit & {
  chapterInfo?: ChapterInformationInit[];
};

const DEFAULT_SEEK_OFFSET_SEC = 10;

function formatChapterLabel(chapter: Chapter | null): string {
  if (!chapter) return '';
  if (chapter.subject && chapter.topic) {
    return `${chapter.subject} — ${chapter.topic}`;
  }
  return chapter.topic || chapter.subject || '';
}

function safeSetActionHandler(
  action: MediaSessionAction,
  handler: MediaSessionActionHandler | null
) {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.setActionHandler(action, handler);
  } catch {
    // Unsupported action in this browser
  }
}

export function useMediaSession({
  title,
  date,
  thumbnailUrl,
  chapters,
  currentTimeSec,
  activeChapterIdx: activeChapterIdxProp,
  durationSec,
  isPlaying,
  playbackRate = 1,
  onPlay,
  onPause,
  onSeek,
  onEnterPictureInPicture,
}: UseMediaSessionOptions) {
  const activeChapterIdx = useMemo(
    () =>
      activeChapterIdxProp !== undefined
        ? activeChapterIdxProp
        : chapters.length > 0
          ? findActiveChapterIndex(chapters, currentTimeSec)
          : -1,
    [activeChapterIdxProp, chapters, currentTimeSec]
  );
  const activeChapter = activeChapterIdx >= 0 ? chapters[activeChapterIdx] : null;
  const activeChapterLabel = formatChapterLabel(activeChapter);

  const chapterInfo = useMemo<ChapterInformationInit[]>(() => {
    if (chapters.length === 0) return [];
    return [...chapters]
      .filter((ch) => Number.isFinite(ch.startSec) && ch.startSec >= 0)
      .sort((a, b) => a.startSec - b.startSec)
      .map((ch) => ({
        title: formatChapterLabel(ch) || 'Chapter',
        startTime: ch.startSec,
      }));
  }, [chapters]);

  const stateRef = useRef({
    currentTimeSec,
    durationSec,
    chapters,
    activeChapterIdx,
    onPlay,
    onPause,
    onSeek,
    onEnterPictureInPicture,
  });
  stateRef.current = {
    currentTimeSec,
    durationSec,
    chapters,
    activeChapterIdx,
    onPlay,
    onPause,
    onSeek,
    onEnterPictureInPicture,
  };

  // Update lock-screen / notification metadata only when text or artwork changes
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !title) return;
    if (typeof MediaMetadata === 'undefined') return;

    const artist = activeChapterLabel || (date ? `Destiny · ${date}` : 'Destiny');
    const album = date ? `OmniVODs · ${date}` : 'OmniVODs';
    const artwork: MediaImage[] = [];

    if (thumbnailUrl) {
      const isYtHq = /\/hqdefault\.jpg(\?|$)/i.test(thumbnailUrl);
      artwork.push(
        isYtHq
          ? { src: thumbnailUrl, sizes: '480x360', type: 'image/jpeg' }
          : { src: thumbnailUrl }
      );
    } else {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      artwork.push(
        { src: `${origin}/icons/icon-192.png`, sizes: '192x192', type: 'image/png' },
        { src: `${origin}/icons/icon-512.png`, sizes: '512x512', type: 'image/png' }
      );
    }

    const baseMetadata: ExtendedMediaMetadataInit = {
      title,
      artist,
      album,
      artwork,
    };

    try {
      navigator.mediaSession.metadata = new MediaMetadata(
        chapterInfo.length > 0 ? { ...baseMetadata, chapterInfo } : baseMetadata
      );
    } catch {
      try {
        navigator.mediaSession.metadata = new MediaMetadata(baseMetadata);
      } catch {
        // Ignore metadata errors on restricted browsers
      }
    }
  }, [title, date, thumbnailUrl, activeChapterLabel, chapterInfo]);

  // Keep playbackState in sync
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !title) return;
    try {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {
      // ignore
    }
  }, [isPlaying, title]);

  // Keep native scrubber / position state in sync (updated once per whole second or on state/duration change)
  const roundedSec = Math.floor(Math.max(0, currentTimeSec));
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !title) return;
    if (typeof navigator.mediaSession.setPositionState !== 'function') return;
    if (!Number.isFinite(durationSec) || durationSec <= 0) return;

    const safeRate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
    const clampedPosition = Math.min(Math.max(0, currentTimeSec), durationSec);
    try {
      navigator.mediaSession.setPositionState({
        duration: durationSec,
        playbackRate: safeRate,
        position: clampedPosition,
      });
    } catch {
      // Ignore invalid position state errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roundedSec, durationSec, playbackRate, isPlaying, title]);

  // Register action handlers once per VOD.
  // Android 13+ Chrome only displays previoustrack/nexttrack (not seekbackward/seekforward)
  // in the media notification, so bind them to ±10s as well.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !title) return;

    const seekRelative = (deltaSec: number) => {
      const max = stateRef.current.durationSec > 0 ? stateRef.current.durationSec : Infinity;
      const next = Math.min(max, Math.max(0, stateRef.current.currentTimeSec + deltaSec));
      stateRef.current.onSeek(next);
    };

    safeSetActionHandler('play', () => {
      stateRef.current.onPlay();
    });
    safeSetActionHandler('pause', () => {
      stateRef.current.onPause();
    });
    safeSetActionHandler('seekbackward', (details) => {
      seekRelative(-(details.seekOffset || DEFAULT_SEEK_OFFSET_SEC));
    });
    safeSetActionHandler('seekforward', (details) => {
      seekRelative(details.seekOffset || DEFAULT_SEEK_OFFSET_SEC);
    });
    safeSetActionHandler('previoustrack', () => {
      seekRelative(-DEFAULT_SEEK_OFFSET_SEC);
    });
    safeSetActionHandler('nexttrack', () => {
      seekRelative(DEFAULT_SEEK_OFFSET_SEC);
    });
    safeSetActionHandler('seekto', (details) => {
      if (details.seekTime === undefined || !Number.isFinite(details.seekTime)) return;
      const max = stateRef.current.durationSec > 0 ? stateRef.current.durationSec : Infinity;
      const next = Math.min(max, Math.max(0, details.seekTime));
      stateRef.current.onSeek(next);
    });
    if (onEnterPictureInPicture) {
      safeSetActionHandler('enterpictureinpicture' as MediaSessionAction, () => {
        stateRef.current.onEnterPictureInPicture?.();
      });
    } else {
      safeSetActionHandler('enterpictureinpicture' as MediaSessionAction, null);
    }

    return () => {
      safeSetActionHandler('play', null);
      safeSetActionHandler('pause', null);
      safeSetActionHandler('seekbackward', null);
      safeSetActionHandler('seekforward', null);
      safeSetActionHandler('seekto', null);
      safeSetActionHandler('previoustrack', null);
      safeSetActionHandler('nexttrack', null);
      safeSetActionHandler('enterpictureinpicture' as MediaSessionAction, null);
    };
  }, [title, Boolean(onEnterPictureInPicture)]);

  // Clear metadata & playback state when leaving the watch page
  useEffect(() => {
    return () => {
      if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
      try {
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = 'none';
      } catch {
        // ignore
      }
    };
  }, []);
}
