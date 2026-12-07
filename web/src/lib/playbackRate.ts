const LS_PLAYBACK_RATE = 'omnivods:playback-rate';

export function readStoredPlaybackRate(): number {
  try {
    const raw = window.localStorage.getItem(LS_PLAYBACK_RATE);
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

export function writeStoredPlaybackRate(rate: number) {
  if (!Number.isFinite(rate) || rate < 0.25 || rate > 4) return;
  try {
    window.localStorage.setItem(LS_PLAYBACK_RATE, String(rate));
  } catch {
    // ignore
  }
}
