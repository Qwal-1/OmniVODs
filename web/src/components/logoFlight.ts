/** Carries the eye of the logo from the homepage to the watch page and back, on top of the page that opens. */
import { FLIGHT_MS, keyframes, poseAt, type Place, type Pose } from './logoFlightPath';

export type LogoPage = 'home' | 'watch';

/** The logos on the page. The watch page has one while it loads, and then another one in the same place. */
const logos = new Map<LogoPage, SVGElement>();
let left: { page: LogoPage; at: number; pose: Pose } | null = null;

interface Flight {
  to: LogoPage;
  target: Place;
  from: Pose;
  eye: HTMLElement;
  animations: Animation[];
  watcher: ResizeObserver;
}
let flight: Flight | null = null;

/** Null when it can't be seen, like in theater mode. */
function placeOf(logo: Element | undefined): Place | null {
  const box = logo?.getBoundingClientRect();
  if (!box || box.width === 0 || box.bottom <= 0) return null;
  return { x: box.left + box.width / 2, y: box.top + box.height / 2, size: Math.min(box.width / 140, box.height / 100) };
}

const progress = ({ animations }: Flight) => Math.min(1, Number(animations[0].currentTime ?? 0) / FLIGHT_MS);

function animate(current: Flight, at = 0) {
  const { eye, from, target } = current;
  current.animations.forEach(animation => animation.cancel());
  const frames = keyframes(from, target, eye.offsetWidth / 140);
  const find = (name: string) => eye.querySelector(name);
  current.animations = ([
    [eye, frames.eye], [find('.eye-pupil'), frames.pupil], [find('.brand-lid'), frames.lid], [find('.brand-low'), frames.low],
  ] as const).flatMap(([part, list]) => (part ? [part.animate(list, { duration: FLIGHT_MS, fill: 'both' })] : []));
  current.animations.forEach(animation => { animation.currentTime = at * FLIGHT_MS; });
  current.animations[0].onfinish = land;
}

export const logoFlies = () => flight !== null;

/** The logo of the page shows itself again. */
function land() {
  if (!flight) return;
  flight.animations.forEach(animation => animation.cancel());
  flight.watcher.disconnect();
  flight = null;
  delete document.documentElement.dataset.logoFlies;
}

/** The place can move while the page fills, for example when it gets a scrollbar. */
function aimAgain() {
  if (!flight) return;
  const target = placeOf(logos.get(flight.to));
  if (!target) return land();
  const { x, y, size } = flight.target;
  if (target.x === x && target.y === y && target.size === size) return;
  flight.target = target;
  animate(flight, progress(flight));
}

/** Names the logo of a page until the returned function is called, with how it looks then. Call both before the browser paints. */
export function showLogo(page: LogoPage, logo: SVGElement) {
  logos.set(page, logo);
  // The watch page just got its second one.
  if (flight?.to === page) aimAgain();
  return (look: Pick<Pose, 'lid' | 'low' | 'lookX' | 'lookY'>) => {
    const place = placeOf(logo);
    left = place && { page, at: performance.now(), pose: { wide: 1, tall: 1, ...place, ...look } };
    if (logos.get(page) === logo) logos.delete(page);
    // Unless the next logo is there at once, the page turned out to have none.
    queueMicrotask(() => {
      if (flight && !logos.has(flight.to)) land();
    });
  };
}

/** Call it when `to` has replaced another page, before the browser paints. `eye` is the one that flies. */
export function flyLogo(eye: HTMLElement, to: LogoPage | null) {
  const from = flight
    ? poseAt(flight.from, flight.target, progress(flight))
    : left && left.page !== to && performance.now() - left.at < 1000 ? left.pose : null;
  // Only the page right before counts.
  left = null;
  land();
  const target = to && placeOf(logos.get(to));
  if (!to || !from || !target) return;
  document.documentElement.dataset.logoFlies = to;
  flight = { to, target, from, eye, animations: [], watcher: new ResizeObserver(aimAgain) };
  animate(flight);
  flight.watcher.observe(document.documentElement);
}
