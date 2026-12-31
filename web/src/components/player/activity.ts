export const hour = 3600000;
export type Gap = { atVideoSec: number; extraMs: number };
export type Reaction = { name: string; count: number };
export type Interval = {
  start: number;
  messages: number;
  selected: number;
  top: Reaction[];
  leader?: Reaction;
};
export type Bin = Interval & { sec: number; end: number; value: number; reactions: boolean };

export function mapBins(
  rows: Interval[],
  origin: number,
  duration: number,
  gaps: Gap[],
  pending: number[],
  filtered: boolean
) {
  const bins: Bin[] = [];
  let from = 0,
    shift = 0;
  for (const gap of [...gaps, { atVideoSec: duration, extraMs: 0 }]) {
    const until = Math.min(duration, gap.atVideoSec);
    for (const row of rows) {
      const t = (row.start - origin - shift) / 1000;
      if (t >= until || t + 15 <= from) continue;
      const reactions = !pending.includes(Math.floor(row.start / hour) * hour);
      bins.push({
        ...row,
        reactions,
        sec: Math.max(from, t),
        end: Math.min(until, t + 15),
        value: filtered ? (reactions ? row.selected : -1) : row.messages,
      });
    }
    from = until;
    shift = gap.extraMs;
  }
  return bins;
}

export function columns(bins: Bin[], width: number, duration: number) {
  const result = new Array<Bin | undefined>(width);
  for (const bin of bins) {
    for (let i = Math.floor((width * bin.sec) / duration); i < (width * bin.end) / duration; i++) {
      if (!result[i] || bin.value > result[i]!.value) result[i] = bin;
    }
  }
  return result;
}

export function markerX(sec: number, width: number, duration: number) {
  return Math.max(16, Math.min(width - 16, (sec / duration) * width));
}

export function peaks(
  bins: Bin[],
  width: number,
  duration: number,
  emoteCount: number,
  dotCount: number
) {
  const candidates = bins.filter((b, i) => {
    if ((b.leader?.count ?? 0) < 3 || b.value <= 0) return false;
    const before = bins[i - 1],
      after = bins[i + 1];
    if (
      !before ||
      !after ||
      before.start !== b.start - 15000 ||
      after.start !== b.start + 15000 ||
      before.value < 0 ||
      after.value < 0 ||
      before.value >= b.value ||
      after.value > b.value
    )
      return false;
    const values = bins
      .slice(Math.max(0, i - 10), i + 11)
      .filter((x) => x !== b && x.value >= 0 && Math.abs(x.start - b.start) <= 150000)
      .map((x) => x.value)
      .sort((a, b) => a - b);
    const mid = Math.floor(values.length / 2);
    return b.value >= values[mid] + values[values.length - 1 - mid];
  });

  const chosen: { bin: Bin; dot: boolean }[] = [];
  const ranked = candidates.sort((a, b) => b.value - a.value || a.sec - b.sec);
  // Reserve space for emotes first, then fill the remaining gaps with dots.
  for (const dot of [false, true]) {
    let left = dot ? dotCount : emoteCount;
    for (const bin of ranked) {
      if (!left) break;
      const fits = chosen.every((p) => {
        // Compact layouts can use the full control width without desktop gutters.
        const compact = width < 600;
        const spacing = p.dot && dot ? 24 : p.dot || dot ? (compact ? 30 : 42) : (compact ? 36 : 60);
        return Math.abs(markerX(p.bin.sec, width, duration) - markerX(bin.sec, width, duration)) >= spacing;
      });
      if (fits) {
        chosen.push({ bin, dot });
        left--;
      }
    }
  }
  return chosen.sort((a, b) => a.bin.sec - b.bin.sec);
}
// Build the rounded silhouette from the busiest bin in each pixel. Smooth
// each covered span separately so a peak never bleeds across missing chat.
export function wave(bins: Bin[], width: number, duration: number) {
  const bars = columns(bins, width, duration);
  const max = bars.reduce((m, b) => Math.max(m, b?.value ?? 0), 1);
  const heights = Array<number>(width).fill(0);
  const radius = Math.max(2, Math.round(14 * Math.min(1, width / 850)));
  const kernel = Array.from({ length: radius + 1 }, (_, i) => (1 - (i / (radius + 1)) ** 2) ** 3);
  let path = '';
  const covered = (x: number) => (bars[x]?.value ?? -1) >= 0;
  for (let start = 0; start < width;) {
    if (!covered(start)) {
      start++;
      continue;
    }
    let end = start;
    while (end < width && covered(end)) end++;
    for (let x = start; x < end; x++) {
      for (let j = Math.max(start, x - radius); j <= Math.min(end - 1, x + radius); j++) {
        heights[x] = Math.max(heights[x], (bars[j]!.value / max) * kernel[Math.abs(j - x)]);
      }
    }
    const raw = heights.slice(start, end);
    for (let x = start; x < end; x++) {
      let total = 0;
      for (let j = Math.max(start, x - 2); j <= Math.min(end - 1, x + 2); j++) total += raw[j - start];
      heights[x] = Math.max(heights[x] * 0.94, total / 5);
      if (heights[x] > 0) {
        if (x === start || !heights[x - 1]) path += 'M' + x + ' 100';
        path += 'L' + x + ' ' + (100 - 100 * heights[x]).toFixed(2);
        if (x === end - 1 || !heights[x + 1]) path += 'L' + (x + 1) + ' 100';
      }
    }
    start = end;
  }
  return { bars, heights, path };
}

/** The width of a bar and the gap after it. */
export const BAR_STEP = 3;

/** One bar every few pixels, in the same units as `wave`, so short bursts of chat stay visible. */
export function bars(bins: Bin[], width: number, duration: number) {
  const filled = columns(bins, width, duration);
  const raw: number[] = [];
  for (let x = 0; x + BAR_STEP <= width; x += BAR_STEP) {
    const values = filled.slice(x, x + BAR_STEP).filter((bin) => bin && bin.value >= 0).map((bin) => bin!.value);
    // The busiest moment counts most, but one busy moment in a quiet stretch stays below a busy stretch.
    raw.push(values.length ? 0.6 * Math.max(...values) + 0.4 * (values.reduce((a, b) => a + b, 0) / values.length) : -1);
  }
  const max = Math.max(1, ...raw);
  const heights = raw.map((value) => Math.max(0, value / max));
  let path = '';
  raw.forEach((value, i) => {
    if (value < 0) return;
    const half = 2 + 46 * heights[i];
    path += `M${i * BAR_STEP + 1} ${(50 - half).toFixed(1)}V${(50 + half).toFixed(1)}`;
  });
  return { filled, heights, path };
}
