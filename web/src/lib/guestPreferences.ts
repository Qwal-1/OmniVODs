import type { UserPreferences } from '../api/client';
import { clampChatSize } from './chatSize.ts';

// Versioned guest-only storage key. Intentionally ignores legacy unscoped keys
// (omnivods:chat-*, omnivods:chapter-bar-pos) written by older versions so
// account A's settings on a shared browser are never migrated into account B.
export const GUEST_PREFS_STORAGE_KEY = 'omnivods:guest-prefs:v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function sanitizePreferences(raw: unknown): UserPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const rec = raw as Record<string, unknown>;
  const out: UserPreferences = {};
  if (typeof rec.heatmapVisible === 'boolean') out.heatmapVisible = rec.heatmapVisible;
  if (typeof rec.heatmapMarkers === 'boolean') out.heatmapMarkers = rec.heatmapMarkers;
  for (const [key, max] of [['heatmapEmoteCount', 10], ['heatmapDotCount', 15]] as const) {
    const count = rec[key];
    if (typeof count === 'number' && Number.isInteger(count) && count >= 0 && count <= max) out[key] = count;
  }
  if (typeof rec.hideDggBadges === 'boolean') out.hideDggBadges = rec.hideDggBadges;
  if (typeof rec.showTimestamps === 'boolean') out.showTimestamps = rec.showTimestamps;
  if (typeof rec.highlightDestiny === 'boolean') out.highlightDestiny = rec.highlightDestiny;
  if (typeof rec.hideNsfw === 'boolean') out.hideNsfw = rec.hideNsfw;
  if (typeof rec.hideNsfl === 'boolean') out.hideNsfl = rec.hideNsfl;
  if (typeof rec.hideSpoilers === 'boolean') out.hideSpoilers = rec.hideSpoilers;
  if (typeof rec.chatHighlights === 'string') out.chatHighlights = rec.chatHighlights;
  if (typeof rec.ignoredUsers === 'string') out.ignoredUsers = rec.ignoredUsers;
  if (typeof rec.ignoredKeywords === 'string') out.ignoredKeywords = rec.ignoredKeywords;
  if (typeof rec.harshIgnore === 'boolean') out.harshIgnore = rec.harshIgnore;
  if (typeof rec.maxLines === 'number' && Number.isFinite(rec.maxLines)) out.maxLines = rec.maxLines;
  for (const key of ['chatFontSize', 'chatEmoteSize', 'chatOnlyFontSize', 'chatOnlyEmoteSize'] as const) {
    const size = rec[key];
    if (typeof size === 'number' && Number.isFinite(size)) out[key] = clampChatSize(size);
  }
  if (rec.chapterBarPos === 'video' || rec.chapterBarPos === 'sidebar') {
    out.chapterBarPos = rec.chapterBarPos;
  }
  if (rec.chatSide === 'left' || rec.chatSide === 'right') {
    out.chatSide = rec.chatSide;
  }
  if (typeof rec.chatWidth === 'number' && Number.isFinite(rec.chatWidth)) {
    const n = Math.round(rec.chatWidth);
    out.chatWidth = n <= 0 ? 0 : Math.min(1600, Math.max(180, n));
  }
  return out;
}

export function readGuestPreferences(storage: StorageLike | null = defaultStorage()): UserPreferences {
  if (!storage) return {};
  try {
    const raw = storage.getItem(GUEST_PREFS_STORAGE_KEY);
    if (!raw) return {};
    return sanitizePreferences(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function writeGuestPreferences(
  patch: Partial<UserPreferences>,
  storage: StorageLike | null = defaultStorage()
): UserPreferences {
  const next = sanitizePreferences({ ...readGuestPreferences(storage), ...patch });
  if (!storage) return next;
  try {
    storage.setItem(GUEST_PREFS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota/privacy errors
  }
  return next;
}

export function clearGuestPreferences(storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(GUEST_PREFS_STORAGE_KEY);
  } catch {
    // ignore
  }
}
