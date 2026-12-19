// One signed-in position per tab, separate from guest history and its login merge.
const key = 'omnivods:playback-checkpoint:v1';

export function saveCheckpoint(userId: string, vodId: string, sec: number, now: number) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ userId, vodId, sec: Math.floor(sec), at: now }));
  } catch {
    // Server saves continue even if browser storage is disabled.
  }
}

export function resumePosition(userId: string, vod: {
  id: string; watchedSec: number; lastWatchedAt?: string; completed?: boolean;
}) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (saved?.userId === userId && saved.vodId === vod.id && !vod.completed &&
        Number.isSafeInteger(saved.sec) && saved.sec >= 3 &&
        Number.isFinite(saved.at) && saved.at <= Date.now() &&
        (!vod.lastWatchedAt || saved.at > Date.parse(vod.lastWatchedAt))) {
      return saved.sec;
    }
  } catch {
    // Missing or invalid storage falls back to the server position.
  }
  return vod.watchedSec;
}

export function clearCheckpoint(userId: string, vodId: string) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (saved?.userId === userId && saved.vodId === vodId) sessionStorage.removeItem(key);
  } catch {
    // Server progress can still be reset if tab storage is unavailable.
  }
}
