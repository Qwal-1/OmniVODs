// A clip is only a link: it names the VOD, the part to play and how it was made. Nothing is stored.
export const MIN_CLIP_SEC = 3;
export const MAX_CLIP_SEC = 600;
export const MAX_CLIP_TITLE = 100;
const DEFAULT_CLIP_SEC = 30;
/** After a jump back, YouTube can report the old moment for a while. */
export const SEEK_SETTLE_MS = 1500;

export interface ClipRange {
  start: number;
  end: number;
}

export interface Clip extends ClipRange {
  /** The id the API knows the VOD by, such as `yt:abc`. */
  vodId: string;
  /** Made with the Kick player, so it opens there while that recording exists. */
  preferKick: boolean;
  title: string;
  /** Set when the maker corrected the chat timing, so viewers see the same chat. */
  chatStartMs?: number;
}

export function clipPath(clip: Clip): string {
  const [source, ...rest] = clip.vodId.split(':');
  const params = new URLSearchParams({ t: `${clip.start}-${clip.end}` });
  if (clip.preferKick && source !== 'kick') params.set('player', 'kick');
  if (clip.chatStartMs !== undefined) params.set('chat', String(Math.round(clip.chatStartMs)));
  const title = clip.title.trim().slice(0, MAX_CLIP_TITLE);
  if (title) params.set('title', title);
  return `/clip/${source === 'kick' ? 'kick' : 'youtube'}/${encodeURIComponent(rest.join(':'))}?${params}`;
}

/** Reads a clip link. Returns null when it doesn't name a VOD and a usable part of it. */
export function parseClip(source: string | undefined, id: string | undefined, params: URLSearchParams): Clip | null {
  const times = /^(\d{1,6})-(\d{1,6})$/.exec(params.get('t') ?? '');
  if (!id || !times || (source !== 'youtube' && source !== 'kick')) return null;
  const start = Number(times[1]);
  const end = Math.min(Number(times[2]), start + MAX_CLIP_SEC);
  if (end - start < MIN_CLIP_SEC) return null;
  const chat = Number(params.get('chat') ?? NaN);
  return {
    vodId: `${source === 'kick' ? 'kick' : 'yt'}:${id}`,
    start,
    end,
    preferKick: source === 'kick' || params.get('player') === 'kick',
    title: (params.get('title') ?? '').trim().slice(0, MAX_CLIP_TITLE),
    chatStartMs: Number.isFinite(chat) && chat > 0 ? chat : undefined,
  };
}

/** The part before the current moment, because people clip something that just happened. */
export function defaultClipRange(currentSec: number, durationSec: number): ClipRange {
  const last = durationSec > 0 ? Math.floor(durationSec) : Infinity;
  const end = Math.min(last, Math.max(MIN_CLIP_SEC, Math.round(currentSec)));
  return { start: Math.max(0, end - DEFAULT_CLIP_SEC), end };
}

/** Moves one edge and keeps the clip inside the VOD and the length limits. The other edge stays put. */
export function moveClipEdge(range: ClipRange, edge: 'start' | 'end', sec: number, durationSec: number): ClipRange {
  const at = Math.round(sec);
  if (edge === 'start') {
    const start = Math.min(range.end - MIN_CLIP_SEC, Math.max(0, range.end - MAX_CLIP_SEC, at));
    return { start, end: range.end };
  }
  const last = durationSec > 0 ? Math.floor(durationSec) : Infinity;
  return { start: range.start, end: Math.max(range.start + MIN_CLIP_SEC, Math.min(last, range.start + MAX_CLIP_SEC, at)) };
}

/** "Set here" for a moment outside the clip: moves the whole clip there when the edge alone can't reach it. */
export function setClipEdge(range: ClipRange, edge: 'start' | 'end', sec: number, durationSec: number): ClipRange {
  const moved = moveClipEdge(range, edge, sec, durationSec);
  if (moved[edge] === Math.round(sec)) return moved;
  const length = range.end - range.start;
  const last = durationSec > 0 ? Math.floor(durationSec) : Infinity;
  const start = Math.max(0, Math.min(last - length, Math.round(edge === 'start' ? sec : sec - length)));
  return { start, end: start + length };
}

/** The stretch of the VOD that the trim bar shows, with the clip in the middle. */
export function trimView(range: ClipRange, spanSec: number, durationSec: number): ClipRange {
  const last = durationSec > 0 ? durationSec : Infinity;
  const span = Math.min(last, spanSec);
  const middle = (range.start + range.end) / 2;
  const start = Math.max(0, Math.min(last - span, middle - span / 2));
  return { start, end: start + span };
}
