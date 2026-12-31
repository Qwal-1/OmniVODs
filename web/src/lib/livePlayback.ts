// Viewers are kept a safe distance behind the newest video so playback never runs dry.
// That point is presented as "live" everywhere: the badge, the timeline and catch-up.

/** Anything closer than this to the live point still counts as watching live. */
export const LIVE_TOLERANCE_SEC = 15;

/** Kick refreshes a live playlist only every few chunks (about 37s), so this much has to stay buffered. */
export const KICK_LIVE_HOLD_SEC = 45;

const EDGE_HISTORY = 6;

/**
 * Turns a playlist that grows in steps into a live point that moves smoothly.
 * It only compares arrival times, so a wrong clock on the device doesn't matter.
 */
export class LiveEdgeTracker {
  private edge = 0;
  private offsets: number[] = [];
  private holdSec: number;
  /** Extra distance for a viewer who opened the stream just before a playlist refresh. */
  private slackSec = 0;

  constructor(holdSec: number) {
    this.holdSec = holdSec;
  }

  /** Pass the position of a viewer who is watching live, so a refresh can't leave them "behind". */
  observe(edgeSec: number, nowSec: number, liveViewerSec?: number) {
    if (!(edgeSec > 0) || edgeSec === this.edge) return;
    const before = this.line(nowSec);
    this.edge = edgeSec;
    this.offsets.push(edgeSec - nowSec);
    if (this.offsets.length > EDGE_HISTORY) this.offsets.shift();
    const after = this.line(nowSec);
    if (liveViewerSec !== undefined && before !== null && after !== null && after - before > 1) {
      this.slackSec = Math.max(0, after - liveViewerSec);
    }
  }

  /** The position shown as live, or null before the first playlist. */
  position(nowSec: number): number | null {
    const line = this.line(nowSec);
    if (line === null) return null;
    // Once a stream ends the playlist stops growing, so let playback reach the end.
    return Math.max(0, Math.min(this.edge, line - this.slackSec));
  }

  /** The viewer asked for live, so use the closest safe point again. */
  clearSlack() {
    this.slackSec = 0;
  }

  private line(nowSec: number): number | null {
    return this.offsets.length === 0 ? null : nowSec + Math.max(...this.offsets) - this.holdSec;
  }

  reset() {
    this.edge = 0;
    this.offsets = [];
    this.slackSec = 0;
  }
}

/**
 * Where a live YouTube stream ends right now. getDuration() can be about an hour too high there,
 * so this prefers the end of the seekable range. YouTube doesn't document that value, so
 * getDuration() stays as the fallback.
 */
export class YouTubeLiveEnd {
  private seekableEnd = 0;
  private seenAtMs = 0;

  /** True once YouTube has reported a seekable range. */
  get known(): boolean {
    return this.seekableEnd > 0;
  }

  read(seekableEnd: unknown, durationSec: number, nowMs: number): number {
    if (typeof seekableEnd === 'number' && Number.isFinite(seekableEnd) && seekableEnd > 0 && seekableEnd !== this.seekableEnd) {
      this.seekableEnd = seekableEnd;
      this.seenAtMs = nowMs;
    }
    // The stream keeps going while the player is paused and reports nothing new.
    return this.known ? this.seekableEnd + (nowMs - this.seenAtMs) / 1000 : durationSec;
  }

  reset() {
    this.seekableEnd = 0;
  }
}

/** Normal speed, then 1.5x, then 2x, then back to normal. */
export function nextCatchUpRate(current: number): number {
  if (current === 1.5) return 2;
  return current === 2 ? 1 : 1.5;
}

/** Where the viewer is on the timeline. While live, the duration is the point shown as live. */
export function timelinePosition(isLive: boolean, currentSec: number, durationSec: number) {
  const behindLiveSec = isLive && durationSec > 0 ? Math.max(0, durationSec - currentSec) : 0;
  const isAtLive = isLive && behindLiveSec <= LIVE_TOLERANCE_SEC;
  const playedPct = isAtLive ? 100 : durationSec > 0 ? Math.min(100, (currentSec / durationSec) * 100) : 0;
  return { behindLiveSec, isAtLive, playedPct };
}
