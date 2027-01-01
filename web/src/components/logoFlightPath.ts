/** How the eye of the logo gets from its place on one page to its place on the other: it stretches a little on the way and settles softly. */

/** An eye somewhere in the window. */
export interface Pose {
  /** Its middle. */
  x: number;
  y: number;
  /** How many pixels one unit of its drawing takes. */
  size: number;
  /** How far it is stretched. */
  wide: number;
  tall: number;
  /** The lids, like in brandEye.ts: -60 and 45 are open. */
  lid: number;
  low: number;
  /** Where the pupil looks, away from the middle. */
  lookX: number;
  lookY: number;
}
export type Place = Pick<Pose, 'x' | 'y' | 'size'>;

export const FLIGHT_MS = 520;
/** The part of the time in which it moves. In the rest it settles. */
const MOVING = 0.65;
/** The part in which it lets go of what it did before, like looking at the mouse. */
const LETTING_GO = 0.15;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => {
  const inside = Math.max(0, Math.min(1, t));
  return inside * inside * (3 - 2 * inside);
};

/** Where the eye is at `t`, which goes from 0 to 1. */
export function poseAt(from: Pose, to: Place, t: number): Pose {
  const way = Math.min(1, t / MOVING);
  const moved = smooth(way);
  const stretch = Math.sin(Math.PI * way);
  const rest = Math.max(0, (t - MOVING) / (1 - MOVING));
  const wobble = Math.sin(2 * Math.PI * rest) * (1 - rest) * 0.07;
  // It looks ahead, and straight again in the last quarter of the way.
  const far = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const ahead = 1 - smooth((way - 0.75) / 0.25);
  const gone = smooth(t / LETTING_GO);
  return {
    x: mix(from.x, to.x, moved),
    y: mix(from.y, to.y, moved),
    size: mix(from.size, to.size, moved),
    wide: mix(from.wide, 1 + 0.16 * stretch - wobble, gone),
    tall: mix(from.tall, 1 - 0.12 * stretch + wobble, gone),
    lid: mix(from.lid, -60, gone),
    low: mix(from.low, 45, gone),
    lookX: mix(from.lookX, ((to.x - from.x) / far) * 24 * ahead, gone),
    lookY: mix(from.lookY, ((to.y - from.y) / far) * 4 * ahead, gone),
  };
}

/** The whole way, for the Web Animations API. `unit` is how many pixels one unit of the drawing takes unscaled. */
export function keyframes(from: Pose, to: Place, unit: number) {
  const poses = Array.from({ length: 41 }, (_, i) => poseAt(from, to, i / 40));
  return {
    eye: poses.map(({ x, y, size, wide, tall }) => ({
      transform: `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${(size / unit) * wide}, ${(size / unit) * tall})`,
    })),
    pupil: poses.map(({ lookX, lookY }) => ({ transform: `translate(${lookX}px, ${lookY}px)` })),
    lid: poses.map(({ lid }) => ({ translate: `0 ${lid}px` })),
    low: poses.map(({ low }) => ({ translate: `0 ${low}px` })),
  };
}
