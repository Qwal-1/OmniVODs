/** What the big eyes do where a video loads, where nothing was found and where something went wrong. */
import { stepper, type Step } from '../lib/animateSteps';
import { standsStill } from '../lib/motion';
import { eyesStandStill } from '../lib/movingEyes';

interface Look {
  /** Where it looks, away from the middle. */
  x: number;
  y: number;
  /** The lids: 0 is where they hang on a sleepy eye. The upper one is open at -82 and shut at 44, the lower one comes up from 45. */
  lid: number;
  low: number;
  /** The whole eye. */
  rot: number;
  up: number;
  size: number;
  /** A dizzy one has a spiral in place of its pupil. */
  spiral: number;
  spin: number;
}
type Steps = Step<Look>[];

export type Mood = 'waiting' | 'searching' | 'dizzy';

const OPEN: Look = { x: 0, y: -6, lid: -82, low: 45, rot: 0, up: 0, size: 1, spiral: 0, spin: 0 };
const SLEEPY: Look = { ...OPEN, y: 0, lid: 0 };
const SHUT = 44;

const look = (ms: number, x: number, rest = 0): Steps => [{ ms, to: { x, y: -3 } }, { ms: rest }];
const HOP: Steps = [{ ms: 110, to: { up: -7 }, ease: 'out' }, { ms: 110, to: { up: 0 }, ease: 'in' }];
const HOPS = [...HOP, ...HOP];
const roll = (ms: number): Steps => [
  { ms, to: { lid: -68, low: 45, x: 14, y: -18 }, ease: 'in' }, { ms: 190, to: { x: 0, y: -26 }, ease: 'linear' },
  { ms: 190, to: { x: -14, y: -18 }, ease: 'linear' }, { ms: 280, to: { x: -20, y: -2 }, ease: 'out' },
];
const ANNOYED: Partial<Look> = { lid: -26, low: 26 };

/** Calm for as long as most videos take to load. */
const CALM: Steps = [
  { ms: 400 }, ...look(700, -24, 500), { ms: 150, to: { lid: SHUT }, ease: 'in' }, { ms: 30 }, { ms: 200, to: { lid: -82 }, ease: 'out' }, ...look(500, 24, 400),
];
const IMPATIENT: Steps = [
  { ms: 180, to: { lid: -36, x: 0, y: -2 } }, { ms: 300 },
  ...look(140, -24, 220), ...look(140, 24, 220), ...look(140, -24, 180), ...look(140, 24, 260),
  ...roll(240), { ms: 380, to: ANNOYED }, { ms: 500 },
];
const FED_UP: Steps = [
  ...HOPS, { ms: 500 }, ...look(160, 22, 420), ...look(160, -20, 420), ...HOPS, { ms: 300 }, ...roll(200), { ms: 300, to: ANNOYED }, { ms: 1200 },
];
/** The video is there. This is shorter than the fade in player-screens.css. */
const AT_LAST: Steps = [{ ms: 200, to: { ...OPEN, size: 1.14 }, ease: 'out' }, { ms: 100, to: { size: 1.06 } }];

/** It looks for the thing itself, and then it doesn't know either. */
const SEARCH: Steps = [
  { ms: 220, to: { x: -25, y: -2, lid: -66, low: 34 }, ease: 'out' }, { ms: 300 }, { ms: 320, to: { x: 25 } }, { ms: 300 },
  { ms: 90, to: { lid: SHUT }, ease: 'in' }, { ms: 30 }, { ms: 160, to: OPEN, ease: 'out' }, { ms: 220 },
  { ms: 200, to: { up: -13, rot: -7, lid: -18, low: 20, x: 10, y: -12 }, ease: 'out' }, { ms: 520 },
  { ms: 300, to: { up: 0, rot: 0 } }, { ms: 500, to: SLEEPY },
];

/** Round and round, ever slower and smaller. After 1.5 s it has shaken the dizziness off, because there is something to read. */
const DIZZY: Steps = [
  ...Array.from({ length: 12 }, (_, i): Step<Look> => {
    const turn = ((i + 1) / 8) * 2 * Math.PI;
    const far = 1 - (i + 1) / 15;
    return {
      ms: 66 + i * 4, ease: 'linear',
      to: { x: Math.sin(turn) * 17 * far, y: -6 - Math.cos(turn) * 10 * far, rot: Math.sin(turn) * 7 * far, spin: 118 * (i + 1) - 1.6 * (i + 1) ** 2, lid: -67 + 2 * i },
    };
  }),
  { ms: 120, to: { x: 0, y: -6, rot: 0 } }, { ms: 90, to: { lid: SHUT }, ease: 'in' }, { ms: 1, to: { spiral: 0, spin: 0 } },
  { ms: 50, to: { rot: -6 } }, { ms: 70, to: { rot: 5 } }, { ms: 70, to: { rot: 0 } },
  { ms: 200, to: { lid: -52 }, ease: 'out' }, { ms: 300 }, { ms: 500, to: SLEEPY },
];

/** Moves the svg of `MoodEye`. The sleepy moods end as the eye that nods off, which eye.css moves. */
export function animateMood(svg: SVGSVGElement, mood: Mood): { brighten: () => void; stop: () => void } {
  const find = (name: string) => svg.querySelector<SVGElement>(name)!;
  const [iris, pupil, spiral, lid, low] = ['.mood-iris', '.mood-pupil', '.mood-spiral', '.sleepy-lid', '.mood-low'].map(find);
  const still = standsStill() || eyesStandStill();
  const now: Look = { ...(mood === 'waiting' || !still ? OPEN : SLEEPY), ...(mood === 'dizzy' && !still && { spiral: 1, lid: -68 }) };
  const draw = () => {
    iris.style.translate = `${now.x}px ${now.y}px`;
    pupil.style.opacity = `${1 - now.spiral}`;
    spiral.style.opacity = `${now.spiral}`;
    spiral.style.rotate = `${now.spin}deg`;
    lid.style.translate = `0 ${now.lid}px`;
    low.style.translate = `0 ${now.low}px`;
    svg.style.transform = `translateY(${now.up}px) rotate(${now.rot}deg) scale(${now.size})`;
  };
  const steps = stepper(now, draw);
  const doing = (what: string) => { svg.dataset.doing = what; };
  const fedUp = () => {
    doing('fed-up');
    steps.run(FED_UP, fedUp);
  };
  draw();
  doing(mood);
  if (still) {
    if (mood !== 'waiting') doing('sleepy');
  } else if (mood === 'waiting') {
    steps.run(CALM, () => {
      doing('impatient');
      steps.run(IMPATIENT, fedUp);
    });
  } else steps.run(mood === 'dizzy' ? DIZZY : SEARCH, () => doing('sleepy'));
  return {
    brighten: () => {
      if (still) return;
      doing('bright');
      steps.run(AT_LAST);
    },
    stop: steps.stop,
  };
}
