/** The Kick player's sound and quality, remembered in this browser. YouTube remembers its own. */
const VOLUME_KEY = 'omnivods:kick-volume';
const MUTED_KEY = 'omnivods:kick-muted';
const QUALITY_KEY = 'omnivods:kick-quality';

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

/** Null when nothing was saved. */
export function readKickVolume(): number | null {
  const volume = Number.parseFloat(read(VOLUME_KEY) ?? '');
  return volume > 0 && volume <= 1 ? volume : null;
}

/** Null when nothing was saved. */
export function readKickMuted(): boolean | null {
  const muted = read(MUTED_KEY);
  return muted === null ? null : muted === 'true';
}

/** Volume 0 is saved as muted only, so that unmuting the next video is audible. */
export function writeKickVolume(volume: number) {
  if (volume > 0) write(VOLUME_KEY, String(volume));
  writeKickMuted(volume === 0);
}

export function writeKickMuted(muted: boolean) {
  write(MUTED_KEY, String(muted));
}

/** Saves the height, because the same level number can be another quality in the next video. Null is Auto. */
export function writeKickQuality(height: number | null) {
  write(QUALITY_KEY, height ? String(height) : null);
}

/**
 * The level for the saved quality: the same height, otherwise the next one below, otherwise the lowest.
 * -1 is Auto. `levels` must be sorted from high to low.
 */
export function savedKickLevel(levels: { index: number; height: number }[]): number {
  const saved = Number.parseInt(read(QUALITY_KEY) ?? '', 10);
  if (!(saved > 0)) return -1;
  const withHeight = levels.filter((level) => level.height > 0);
  return (withHeight.find((level) => level.height <= saved) ?? withHeight.at(-1))?.index ?? -1;
}
