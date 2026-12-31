/** What the eye in the logo does besides looking at the mouse: it blinks, squints, reads along and cries. */
import { stepper, type Step } from '../lib/animateSteps';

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

/** Too bright: it peeks, squints again and gets used to it. */
const SQUINT: Step<Look>[] = [
  { ms: 110, to: { ...REST, lid: 12, low: -6, pupil: 0.6 }, ease: 'out' }, { ms: 140, to: { lid: 16, low: -9 } }, { ms: 420 },
  { ms: 260, to: { lid: -2, low: 10 } }, { ms: 160 }, { ms: 150, to: { lid: 15, low: -8 }, ease: 'in' }, { ms: 480 },
  { ms: 900, to: { lid: 0, low: 14, pupil: 0.75 } }, { ms: 250 }, { ms: 900, to: REST },
];

const TEAR: Step<Look>[] = [
  { ms: 500, to: { drop: 1 }, ease: 'out' }, { ms: 200 }, { ms: 650, to: { fall: 1 }, ease: 'in' }, { ms: 1, to: { drop: 0, fall: 0 } },
];
const CRY: Step<Look>[] = [
  { ms: 1800, to: { ...REST, pool: 0.6, lid: -4, low: 22 } }, { ms: 900, to: { pool: 0.75 } }, ...TEAR,
  { ms: 1300, to: { pool: 0.9 } }, ...TEAR, { ms: 2200, to: { pool: 0.7 } },
];

const READING_MS = 1600;
/** Text this wide takes the eye all the way to the right. */
const READ_WIDTH = 300;

interface BrandEye {
  squint: () => void;
  lookAt: (part: number) => void;
  cry: (crying: boolean) => void;
}
/** The logos on the page. Usually there is one. */
const eyes = new Set<BrandEye>();

/** For when someone turns the light theme on. */
export const squintBrandEye = () => eyes.forEach(eye => eye.squint());

/** Lets the eye tear up until the returned function is called. */
export function cryBrandEye(): () => void {
  eyes.forEach(eye => eye.cry(true));
  return () => eyes.forEach(eye => eye.cry(false));
}

let pen: CanvasRenderingContext2D | null = null;
/** Looks at the place in the field where someone types. */
export function readAlongBrandEye(input: HTMLInputElement) {
  if (eyes.size === 0) return;
  pen ??= document.createElement('canvas').getContext('2d');
  if (!pen) return;
  pen.font = getComputedStyle(input).font;
  const typed = input.value.slice(0, input.selectionStart ?? input.value.length);
  const part = Math.min(1, pen.measureText(typed).width / READ_WIDTH);
  eyes.forEach(eye => eye.lookAt(part));
}

/** Moves the eye until the returned function is called. `svg` is the one of `BrandEye`. */
export function animateBrandEye(svg: SVGSVGElement): () => void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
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
  let doing: 'nothing' | 'blink' | 'squint' | 'cry' | 'dry' = 'nothing';
  const start = (what: typeof doing, list: Step<Look>[], done?: () => void) => {
    doing = what;
    svg.dataset.doing = what;
    steps.run(list, done);
  };
  const rest = () => start('nothing', []);

  let blinkTimer: ReturnType<typeof setTimeout>;
  const planBlink = () => {
    blinkTimer = setTimeout(() => {
      if (doing === 'nothing' && !document.hidden) {
        start('blink', Math.random() < 0.25 ? [...BLINK, { ms: 120 }, ...BLINK] : BLINK, rest);
      }
      planBlink();
    }, 12000 + Math.random() * 18000);
  };
  planBlink();

  const turnTo = (x: number, y: number) => {
    gaze.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  };
  // Typing comes before the mouse, which may be moving out of the way.
  let readTimer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  const onMove = (e: PointerEvent) => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const box = svg.getBoundingClientRect();
      if (readTimer !== undefined || box.width === 0) return;
      const dx = (e.clientX - (box.left + box.width / 2)) / 400;
      const dy = (e.clientY - (box.top + box.height / 2)) / 400;
      // Never past the eyelids, however far away the pointer is.
      const scale = 1 / Math.max(1, Math.hypot(dx, dy));
      turnTo(dx * scale * 24, dy * scale * 13);
    });
  };
  window.addEventListener('pointermove', onMove, { passive: true });

  const eye: BrandEye = {
    squint: () => start('squint', SQUINT, rest),
    lookAt: part => {
      clearTimeout(readTimer);
      turnTo(-22 + 44 * part, 10);
      readTimer = setTimeout(() => {
        readTimer = undefined;
        turnTo(0, 0);
      }, READING_MS);
    },
    cry: crying => {
      if (crying) start('cry', CRY);
      else if (doing === 'cry') start('dry', [{ ms: 900, to: REST }], rest);
    },
  };
  eyes.add(eye);
  return () => {
    eyes.delete(eye);
    steps.stop();
    clearTimeout(blinkTimer);
    clearTimeout(readTimer);
    cancelAnimationFrame(frame);
    window.removeEventListener('pointermove', onMove);
  };
}
