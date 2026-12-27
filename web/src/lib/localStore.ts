import type { VODDetail, VODListItem } from '../api/client';

const LS_PROGRESS_KEY = 'omnivods:progress:v1';
const LS_SYNC_KEY = 'omnivods:sync:v1';
const MAX_PROGRESS_ENTRIES = 500;
const MAX_SYNC_ENTRIES = 200;

export interface LocalProgressEntry {
  watchedSec: number;
  completed?: boolean;
  updatedAtMs: number;
}

export interface LocalSyncOverride {
  manualStartMs?: number;
  manualOffsetSec: number;
  updatedAtMs: number;
}

function readMap<T>(key: string): Record<string, T> {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, T>;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

function writeMap<T extends { updatedAtMs: number }>(key: string, data: Record<string, T>, maxEntries: number) {
  try {
    const entries = Object.entries(data);
    if (entries.length > maxEntries) {
      entries.sort((a, b) => (b[1].updatedAtMs || 0) - (a[1].updatedAtMs || 0));
      const trimmed = Object.fromEntries(entries.slice(0, maxEntries));
      window.localStorage.setItem(key, JSON.stringify(trimmed));
      return;
    }
    window.localStorage.setItem(key, JSON.stringify(data));
  } catch {
    // ignore quota errors
  }
}

export const localStore = {
  getAllProgress(): Record<string, LocalProgressEntry> {
    return readMap<LocalProgressEntry>(LS_PROGRESS_KEY);
  },

  getProgress(vodId: string): number {
    const map = readMap<LocalProgressEntry>(LS_PROGRESS_KEY);
    return map[vodId]?.watchedSec ?? 0;
  },

  getProgressEntry(vodId: string): LocalProgressEntry | null {
    const map = readMap<LocalProgressEntry>(LS_PROGRESS_KEY);
    return map[vodId] ?? null;
  },

  setProgress(vodId: string, watchedSec: number) {
    const sec = Math.floor(watchedSec);
    if (!vodId || sec < 3) return;
    const map = readMap<LocalProgressEntry>(LS_PROGRESS_KEY);
    map[vodId] = { watchedSec: sec, completed: false, updatedAtMs: Date.now() };
    writeMap(LS_PROGRESS_KEY, map, MAX_PROGRESS_ENTRIES);
  },

  setCompleted(vodId: string, completed: boolean) {
    if (!vodId) return;
    if (!completed) {
      this.clearVodProgress(vodId);
      return;
    }
    const map = readMap<LocalProgressEntry>(LS_PROGRESS_KEY);
    const existing = map[vodId];
    map[vodId] = {
      watchedSec: existing?.watchedSec ?? 0,
      completed: true,
      updatedAtMs: Date.now(),
    };
    writeMap(LS_PROGRESS_KEY, map, MAX_PROGRESS_ENTRIES);
  },

  clearVodProgress(vodId: string) {
    if (!vodId) return;
    try {
      const map = readMap<LocalProgressEntry>(LS_PROGRESS_KEY);
      if (!(vodId in map)) return;
      delete map[vodId];
      if (Object.keys(map).length === 0) {
        window.localStorage.removeItem(LS_PROGRESS_KEY);
      } else {
        writeMap(LS_PROGRESS_KEY, map, MAX_PROGRESS_ENTRIES);
      }
    } catch {
      // ignore
    }
  },

  clearProgress() {
    try {
      window.localStorage.removeItem(LS_PROGRESS_KEY);
    } catch {
      // ignore
    }
  },

  clearMergedProgress(uploaded: { vodId: string; watchedSec: number; completed?: boolean; updatedAtMs: number }[]) {
    try {
      const current = readMap<LocalProgressEntry>(LS_PROGRESS_KEY);
      for (const item of uploaded) {
        const entry = current[item.vodId];
        if (
          entry &&
          entry.updatedAtMs <= item.updatedAtMs &&
          entry.watchedSec === item.watchedSec &&
          Boolean(entry.completed) === Boolean(item.completed)
        ) {
          delete current[item.vodId];
        }
      }
      if (Object.keys(current).length === 0) {
        window.localStorage.removeItem(LS_PROGRESS_KEY);
      } else {
        writeMap(LS_PROGRESS_KEY, current, MAX_PROGRESS_ENTRIES);
      }
    } catch {
      // ignore
    }
  },

  getSyncOverride(vodId: string): LocalSyncOverride | null {
    const map = readMap<LocalSyncOverride>(LS_SYNC_KEY);
    return map[vodId] ?? null;
  },

  setSyncOverride(
    vodId: string,
    payload: { manualOffsetSec?: number; manualStartMs?: number; clearManual?: boolean },
    currentOffsetSec: number,
    currentManualStartMs?: number
  ): LocalSyncOverride | null {
    const map = readMap<LocalSyncOverride>(LS_SYNC_KEY);
    if (payload.clearManual && (payload.manualOffsetSec === undefined || payload.manualOffsetSec === 0)) {
      delete map[vodId];
      writeMap(LS_SYNC_KEY, map, MAX_SYNC_ENTRIES);
      return null;
    }
    const existing = map[vodId];
    const nextManualStartMs = payload.clearManual
      ? undefined
      : payload.manualStartMs !== undefined
        ? payload.manualStartMs
        : (existing?.manualStartMs ?? currentManualStartMs);
    const nextOffsetSec =
      payload.manualOffsetSec !== undefined
        ? payload.manualOffsetSec
        : (existing?.manualOffsetSec ?? currentOffsetSec);
    const next: LocalSyncOverride = {
      manualStartMs: nextManualStartMs,
      manualOffsetSec: nextOffsetSec,
      updatedAtMs: Date.now(),
    };
    map[vodId] = next;
    writeMap(LS_SYNC_KEY, map, MAX_SYNC_ENTRIES);
    return next;
  },

  // A stream first listed from Kick can later be represented by a YouTube entry with a new id.
  // Move the position over; the most recently watched one wins.
  adoptKickProgress(...items: Pick<VODListItem, 'id' | 'kickVodId'>[]) {
    const map = readMap<LocalProgressEntry>(LS_PROGRESS_KEY);
    let changed = false;
    for (const item of items) {
      const kickId = `kick:${item.kickVodId}`;
      const entry = item.kickVodId && item.id !== kickId ? map[kickId] : undefined;
      if (!entry || item.id.startsWith('kick:')) continue;
      if (!map[item.id] || entry.updatedAtMs > map[item.id].updatedAtMs) map[item.id] = entry;
      delete map[kickId];
      changed = true;
    }
    if (changed) writeMap(LS_PROGRESS_KEY, map, MAX_PROGRESS_ENTRIES);
  },

  applyGuestProgressToList(items: VODListItem[]): VODListItem[] {
    this.adoptKickProgress(...items);
    const map = readMap<LocalProgressEntry>(LS_PROGRESS_KEY);
    return items.map((item) => {
      const local = map[item.id];
      if (!local) return item;
      return {
        ...item,
        watchedSec: local.watchedSec,
        completed: Boolean(local.completed),
        lastWatchedAt: new Date(local.updatedAtMs).toISOString(),
      };
    });
  },

  applyGuestStateToDetail(detail: VODDetail): VODDetail {
    this.adoptKickProgress(detail);
    const entry = this.getProgressEntry(detail.id);
    const sync = this.getSyncOverride(detail.id);

    let next: VODDetail = {
      ...detail,
      watchedSec: entry?.watchedSec || detail.watchedSec,
      completed: entry ? Boolean(entry.completed) : detail.completed,
    };

    if (sync) {
      const nextManualStart = sync.manualStartMs ?? detail.manualStartMs;
      const nextOffset = sync.manualOffsetSec;
      const base = nextManualStart ?? detail.kickStartMs ?? detail.sheetStartMs;
      const startTimeSource: VODDetail['startTimeSource'] =
        nextManualStart !== undefined
          ? 'manual'
          : detail.kickStartMs !== undefined
            ? 'kick'
            : detail.sheetStartMs !== undefined
              ? 'sheet'
              : 'none';
      next = {
        ...next,
        manualStartMs: nextManualStart,
        manualOffsetSec: nextOffset,
        chatStartMs: base !== undefined ? base - nextOffset * 1000 : undefined,
        startTimeSource,
        hasPersonalSync: true,
      };
    }

    return next;
  },
};
