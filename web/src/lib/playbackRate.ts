/** Videos and the chat-only page each remember their own speed. */
const STORAGE_KEYS = {
  video: 'omnivods:playback-rate',
  chat: 'omnivods:chat-replay-rate',
};

type SpeedOwner = keyof typeof STORAGE_KEYS;

export function readStoredPlaybackRate(owner: SpeedOwner): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS[owner]);
    if (!raw) return 1;
    const n = Number.parseFloat(raw);
    if (Number.isFinite(n) && n >= 0.25 && n <= 4) {
      return n;
    }
  } catch {
    // ignore
  }
  return 1;
}

export function writeStoredPlaybackRate(owner: SpeedOwner, rate: number) {
  if (!Number.isFinite(rate) || rate < 0.25 || rate > 4) return;
  try {
    window.localStorage.setItem(STORAGE_KEYS[owner], String(rate));
  } catch {
    // ignore
  }
}
