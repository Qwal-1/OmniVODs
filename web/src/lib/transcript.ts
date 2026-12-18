export type Cue = { start: number; end: number; text: string };

type CaptionEvent = {
  tStartMs: number;
  dDurationMs?: number;
  segs?: { utf8?: string }[];
};

export function parseTranscript(data: { events?: CaptionEvent[] }): Cue[] {
  const cues: Cue[] = [];
  for (const event of data.events ?? []) {
    const text = event.segs?.map(s => s.utf8).join('').replace(/\s+/g, ' ').trim();
    if (!text || !Number.isFinite(event.tStartMs) || event.tStartMs < 0) continue;
    const start = event.tStartMs / 1000;
    cues.push({ start, end: start + (event.dDurationMs ?? 5000) / 1000, text });
  }
  return cues.sort((a, b) => a.start - b.start);
}

export function activeCue(cues: Cue[], time: number) {
  let lo = 0, hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid].start <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo && time < cues[lo - 1].end ? lo - 1 : -1;
}
