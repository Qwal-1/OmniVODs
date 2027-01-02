/** What the eye in the logo does besides looking at the mouse: it blinks, squints, reads along and cries. */
import { stepper, type Step } from '../lib/animateSteps';
import { eyesStandStill } from '../lib/movingEyes';
import { holdEyeColour, onEyeColour, releaseEyeColour } from './eyeColour';
import { logoFlies, showLogo, type LogoPage } from './logoFlight';

interface Look {
  /** How far the upper lid is from where it hangs half shut: -60 is open and 66 is shut. */
  lid: number;
  /** The lower lid: 45 is out of sight, and less is further up. */
  low: number;
  pupil: number;
  /** From 0 to 1, how full of tears the eye is. */
  pool: number;
  /** From 0 to 1, how big the tear is, and how far it has fallen. */
  drop: number;
  fall: number;
}

const REST: Look = { lid: -60, low: 45, pupil: 1, pool: 0, drop: 0, fall: 0 };

const BLINK: Step<Look>[] = [{ ms: 150, to: { lid: 66 }, ease: 'in' }, { ms: 40 }, { ms: 260, to: { lid: -60 }, ease: 'out' }];

/** Around a change of colour. */
const HIDE: Step<Look>[] = [{ ms: 160, to: { ...REST, lid: 66 }, ease: 'in' }, { ms: 40 }];
const SHOW: Step<Look>[] = [{ ms: 40 }, { ms: 270, to: REST, ease: 'out' }];

/** Too bright: it peeks, squints again and gets used to it. */
const SQUINT: Step<Look>[] = [
  { ms: 110, to: { ...REST, lid: 12, low: -6, pupil: 0.6 }, ease: 'out' }, { ms: 140, to: { lid: 16, low: -9 } }, { ms: 420 },
  { ms: 260, to: { lid: -2, low: 10 } }, { ms: 160 }, { ms: 150, to: { lid: 15, low: -8 }, ease: 'in' }, { ms: 480 },
  { ms: 900, to: { lid: 0, low: 14, pupil: 0.75 } }, { ms: 250 }, { ms: 900, to: REST },
];

/** Someone pokes it: it flinches, peeks and is fine again. */
const POKE: Step<Look>[] = [
  { ms: 90, to: { ...REST, lid: 18, low: -3, pupil: 0.7 }, ease: 'out' }, { ms: 170 },
  { ms: 110, to: { lid: -4, low: 16 } }, { ms: 110, to: { lid: 13, low: 2 } }, { ms: 240, to: REST, ease: 'out' },
];

/** So many pokes in so short a time are too many, and it stays shut for a while after the last one. */
const TOO_MANY = 4;
const TOO_MANY_MS = 2500;
const TIGHT: Partial<Look> = { lid: 30, low: -14 };
const SHUT: Step<Look>[] = [{ ms: 110, to: { ...REST, ...TIGHT }, ease: 'out' }, { ms: 2890 }];
/** A poke while it is shut: the lids press together. */
const TWITCH: Step<Look>[] = [
  { ms: 70, to: { ...REST, lid: 38, low: -24 }, ease: 'out' }, { ms: 130, to: TIGHT }, { ms: 2800 },
];
/** Is it over? It looks through a slit first. */
const PEEK: Step<Look>[] = [
  { ms: 320, to: { lid: 8, low: 4 } }, { ms: 800 }, { ms: 110, to: { lid: 22, low: -6 } }, { ms: 200 }, { ms: 500, to: REST },
];

const TEAR: Step<Look>[] = [
  { ms: 500, to: { drop: 1 }, ease: 'out' }, { ms: 200 }, { ms: 650, to: { fall: 1 }, ease: 'in' }, { ms: 1, to: { drop: 0, fall: 0 } },
];
const CRY: Step<Look>[] = [
  { ms: 1800, to: { ...REST, pool: 0.6, lid: -4, low: 22 } }, { ms: 900, to: { pool: 0.75 } }, ...TEAR,
  { ms: 1300, to: { pool: 0.9 } }, ...TEAR, { ms: 2200, to: { pool: 0.7 } },
];

/** For this long after the text cursor moved, the mouse doesn't distract the eye. */
const READING_MS = 1600;
/** How many pixels away something is when the eye turns to it as far as it can. The search is close to the logo. */
const MOUSE_DISTANCE = 400;
const TEXT_DISTANCE = 150;
/** The eye looks straight ahead again when the mouse lies still or has left the page for this long. */
const MOUSE_STILL_MS = 4000;
const MOUSE_GONE_MS = 1000;

interface Point {
  x: number;
  y: number;
}

interface BrandEye {
  squint: () => void;
  poke: () => void;
  read: (point: Point | null, moved: boolean) => void;
  cry: (crying: boolean) => void;
}
/** The logos on the page. Usually there is one. */
const eyes = new Set<BrandEye>();

/** For when someone turns the light theme on. */
export const squintBrandEye = () => eyes.forEach(eye => eye.squint());

/** For a click on the logo that stays on the page. */
export const pokeBrandEye = () => eyes.forEach(eye => eye.poke());

/** Lets the eye tear up until the returned function is called. */
export function cryBrandEye(): () => void {
  eyes.forEach(eye => eye.cry(true));
  return () => eyes.forEach(eye => eye.cry(false));
}

/**
 * Looks at the text cursor at this place in the window, or straight ahead without one.
 * `moved` is false when only the page around it moved, which doesn't take the eye off the mouse.
 */
export const turnBrandEye = (point: Point | null, moved = true) => eyes.forEach(eye => eye.read(point, moved));

/** Moves the eye until the returned function is called. `svg` is the one of `BrandEye`. On the pages that `page` names it is one and the same eye. */
export function animateBrandEye(svg: SVGSVGElement, page?: LogoPage): () => void {
  if (eyesStandStill()) return () => {};
  const find = (name: string) => svg.querySelector<SVGElement>(name);
  const [gaze, pupil, lid, low, pool, drop] =
    [find('.eye-pupil'), find('.brand-pupil'), find('.brand-lid'), find('.brand-low'), find('.brand-pool'), find('.brand-drop')];
  if (!gaze || !pupil || !lid || !low || !pool || !drop) return () => {};

  const look = { ...REST };
  const steps = stepper(look, () => {
    lid.style.translate = `0 ${look.lid}px`;
    low.style.translate = `0 ${look.low}px`;
    pupil.style.scale = `${look.pupil}`;
    pool.style.translate = `${Math.sin(look.pool * 14) * 9}px ${look.pool * -26}px`;
    drop.style.opacity = `${Math.min(1, look.drop * 2) * Math.min(1, (1 - look.fall) * 3)}`;
    drop.style.transform = `translateY(${look.fall * 62}px) scale(${0.4 + 0.6 * look.drop})`;
  });
  let doing: 'nothing' | 'blink' | 'squint' | 'poke' | 'shut' | 'peek' | 'hide' | 'show' | 'cry' | 'dry' = 'nothing';
  const start = (what: typeof doing, list: Step<Look>[], done?: () => void) => {
    if (what !== 'hide') releaseEyeColour(svg);
    doing = what;
    svg.dataset.doing = what;
    steps.run(list, done);
  };
  const rest = () => start('nothing', []);

  let blinkTimer: ReturnType<typeof setTimeout> | undefined;
  const planBlink = () => {
    blinkTimer = setTimeout(() => {
      if (doing === 'nothing' && !document.hidden) {
        start('blink', Math.random() < 0.25 ? [...BLINK, { ms: 120 }, ...BLINK] : BLINK, rest);
      }
      planBlink();
    }, 5000 + Math.random() * 7000);
  };
  // Next to a video it would distract.
  if (page !== 'watch') planBlink();

  let turned = { lookX: 0, lookY: 0 };
  const turnTo = (x: number, y: number) => {
    turned = { lookX: x, lookY: y };
    gaze.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  };
  const lookAt = (point: Point, distance: number) => {
    const box = svg.getBoundingClientRect();
    if (box.width === 0) return;
    const dx = (point.x - (box.left + box.width / 2)) / distance;
    const dy = (point.y - (box.top + box.height / 2)) / distance;
    // Never past the eyelids, however far away it is.
    const scale = 1 / Math.max(1, Math.hypot(dx, dy));
    turnTo(dx * scale * 24, dy * scale * 13);
  };
  // The text cursor comes before the mouse, which may be moving out of the way.
  let reading = false;
  let readAt = -Infinity;
  let frame = 0;
  let mouse: Point | null = null;
  let mouseTimer: ReturnType<typeof setTimeout> | undefined;
  const forgetMouseIn = (ms: number) => {
    clearTimeout(mouseTimer);
    mouseTimer = setTimeout(() => {
      cancelAnimationFrame(frame);
      if (!reading) turnTo(0, 0);
    }, ms);
  };
  const onMove = (e: PointerEvent) => {
    // Browsers also send this when the page moves under a mouse that lies still.
    if (mouse?.x === e.clientX && mouse.y === e.clientY) return;
    const point = { x: e.clientX, y: e.clientY };
    mouse = point;
    forgetMouseIn(MOUSE_STILL_MS);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (reading && performance.now() - readAt < READING_MS) return;
      reading = false;
      lookAt(point, MOUSE_DISTANCE);
    });
  };
  const onLeave = () => {
    // It may come back at the same place.
    mouse = null;
    forgetMouseIn(MOUSE_GONE_MS);
  };
  window.addEventListener('pointermove', onMove, { passive: true });
  document.documentElement.addEventListener('pointerleave', onLeave);

  let pokes: number[] = [];
  const hadEnough = () => doing === 'shut' || doing === 'peek';
  const shut = (list: Step<Look>[]) => start('shut', list, () => start('peek', PEEK, () => {
    pokes = [];
    rest();
  }));

  const eye: BrandEye = {
    squint: () => {
      // Shut, it doesn't see the light.
      if (!hadEnough()) start('squint', SQUINT, rest);
    },
    poke: () => {
      const now = performance.now();
      pokes = [...pokes.filter(at => now - at < TOO_MANY_MS), now];
      if (hadEnough()) shut(TWITCH);
      else if (pokes.length >= TOO_MANY) shut(SHUT);
      else start('poke', POKE, rest);
    },
    read: (point, moved) => {
      if (!point) {
        if (reading) turnTo(0, 0);
        reading = false;
        return;
      }
      if (moved) {
        reading = true;
        readAt = performance.now();
      }
      if (reading) lookAt(point, TEXT_DISTANCE);
    },
    cry: crying => {
      if (crying) start('cry', CRY);
      else if (doing === 'cry') start('dry', [{ ms: 900, to: REST }], rest);
    },
  };
  const offColour = onEyeColour(() => {
    if (hadEnough() || logoFlies()) return;
    holdEyeColour(svg);
    start('hide', HIDE, () => start('show', SHOW, rest));
  });
  eyes.add(eye);
  const leave = page && showLogo(page, svg);
  return () => {
    leave?.({ lid: look.lid, low: look.low, ...turned });
    eyes.delete(eye);
    offColour();
    steps.stop();
    clearTimeout(blinkTimer);
    clearTimeout(mouseTimer);
    cancelAnimationFrame(frame);
    window.removeEventListener('pointermove', onMove);
    document.documentElement.removeEventListener('pointerleave', onLeave);
  };
}
