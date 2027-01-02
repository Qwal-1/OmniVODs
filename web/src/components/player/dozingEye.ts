/** How the eye over a paused video lands, dozes off, looks at the chat and wakes up. */
import { stepper, type Step as StepOf } from '../../lib/animateSteps';
import { eyesStandStill } from '../../lib/movingEyes';
import { holdEyeColour, onEyeColour, releaseEyeColour } from '../eyeColour';

interface Look {
  /** How far the lid is from where it hangs while paused: -60 is open and 66 is shut. */
  lid: number;
  /** Where the iris looks, away from the middle. */
  x: number;
  y: number;
  /** Flattens the eye while the lid lands. */
  squash: number;
  /** From 0 to 1, how far the lashes of the shut eye have grown. */
  lash: number;
  /** The lower lid: 45 is out of sight, and less is further up. */
  low: number;
  /** From 0 to 1, how full of tears the eye is. */
  pool: number;
}

type Step = StepOf<Look>;

type Doing = 'end' | 'land' | 'pause' | 'play' | 'awake' | 'doze' | 'sleep' | 'glance' | 'wake' | 'open' | 'close' | 'hide' | 'show';

const NEXT: Record<Doing, Doing> = {
  end: 'awake', land: 'awake', pause: 'play', play: 'awake', awake: 'doze', doze: 'sleep', sleep: 'glance', glance: 'sleep', wake: 'awake', open: 'doze', close: 'awake', hide: 'show', show: 'awake',
};

const SHUT = 66;
const AWAKE_MS = 4000;
/** How long the landed eye keeps the pause sign. The landing shows it for 650 ms before that. */
const PAUSE_SIGN_MS = 300;
/** The same with still eyes, which don't land. */
const STILL_PAUSE_SIGN_MS = 1000;

function stepsOf(doing: Doing, chat: { x: number; y: number } | null): Step[] {
  switch (doing) {
    // The video is over: one slow, happy blink.
    case 'end':
      return [
        { ms: 700 }, { ms: 700, to: { lid: 28, low: -18, pool: 0.3 } }, { ms: 700 },
        { ms: 800, to: { lid: -10, low: 28, pool: 0 } }, { ms: 500 }, { ms: 500, to: { lid: 0, low: 45 } },
      ];
    case 'land':
      return [
        { ms: 190, to: { lid: 20, squash: 1 }, ease: 'in' },
        { ms: 170, to: { lid: -9, squash: -0.35 }, ease: 'out' },
        { ms: 150, to: { lid: 4, squash: 0.15 } },
        { ms: 140, to: { lid: 0, squash: 0 } },
      ];
    // The pause sign stays for a moment, and then the eye shuts on it.
    case 'pause':
      return [{ ms: PAUSE_SIGN_MS }, { ms: 120, to: { lid: SHUT }, ease: 'in' }];
    // The sign changed behind the lid.
    case 'play':
      return [{ ms: 40 }, { ms: 200, to: { lid: 0 }, ease: 'out' }];
    case 'awake':
      return [{ ms: AWAKE_MS }];
    // The lid sinks, and twice the eye nods off and catches itself. It sleeps about 20 seconds after the pause.
    case 'doze':
      return [
        { ms: 2000, to: { lid: 15 } }, { ms: 2200 },
        { ms: 1100, to: { lid: 40 }, ease: 'in' }, { ms: 240, to: { lid: 8 }, ease: 'out' }, { ms: 500 },
        { ms: 900, to: { lid: 19 } }, { ms: 2200 },
        { ms: 1300, to: { lid: 50 }, ease: 'in' }, { ms: 260, to: { lid: 14 }, ease: 'out' }, { ms: 600 },
        { ms: 1000, to: { lid: 26 } }, { ms: 1000 },
        { ms: 1800, to: { lid: SHUT } }, { ms: 260, to: { lash: 1 }, ease: 'out' },
      ];
    case 'sleep':
      return [{ ms: 28000 + Math.random() * 30000 }];
    // Without a chat to look at it sleeps on.
    case 'glance':
      return chat ? [
        { ms: 120, to: { lash: 0 }, ease: 'out' },
        { ms: 480, to: { lid: 12 }, ease: 'out' }, { ms: 350 },
        { ms: 320, to: { lid: 0, ...chat } }, { ms: 1300 },
        { ms: 100, to: { lid: SHUT }, ease: 'in' }, { ms: 150, to: { lid: 2 }, ease: 'out' }, { ms: 1500 },
        { ms: 1100, to: { lid: 30, x: chat.x * 0.6, y: chat.y * 0.6 } }, { ms: 260, to: { lid: 20 }, ease: 'out' },
        { ms: 1500, to: { lid: SHUT, x: 0, y: 0 } }, { ms: 260, to: { lash: 1 }, ease: 'out' },
      ] : [];
    case 'wake':
      return [
        { ms: 60, to: { lash: 0 }, ease: 'out' }, { ms: 80, to: { lid: SHUT }, ease: 'in' },
        { ms: 150, to: { lid: -60, x: 0, y: 0 }, ease: 'out' }, { ms: 450 }, { ms: 260, to: { lid: 0 } },
      ];
    // Under the mouse.
    case 'open':
      return [{ ms: 200, to: { lid: -60, x: 0, y: 0, lash: 0, low: 45, pool: 0 }, ease: 'out' }, { ms: AWAKE_MS }];
    case 'close':
      return [{ ms: 200, to: { lid: 0 } }];
    // Around a change of colour, like the logo.
    case 'hide':
      return [{ ms: 160, to: { lid: SHUT, squash: 0, low: 45, pool: 0 }, ease: 'in' }, { ms: 40 }];
    case 'show':
      return [{ ms: 40 }, { ms: 270, to: { lid: 0, x: 0, y: 0, lash: 0 }, ease: 'out' }];
  }
}

/** Where the iris goes to look at the chat, or null while there is no chat on the page. */
function towardsChat(eye: Element): { x: number; y: number } | null {
  const chat = document.querySelector('.watch-side')?.getBoundingClientRect();
  if (!chat || chat.width === 0 || chat.height === 0) return null;
  const from = eye.getBoundingClientRect();
  const dx = chat.left + chat.width / 2 - (from.left + from.width / 2);
  const dy = chat.top + chat.height / 2 - (from.top + from.height / 2);
  const far = Math.hypot(dx, dy) || 1;
  return { x: (dx / far) * 20, y: (dy / far) * 11 };
}

const inside = (e: PointerEvent, el: Element) => {
  const { left, right, top, bottom } = el.getBoundingClientRect();
  return e.clientX >= left && e.clientX <= right && e.clientY >= top && e.clientY <= bottom;
};

interface Start {
  /** The video is over. */
  ended: boolean;
  /** Changes the pause sign to the play sign. Null if the eye has the play sign already. */
  showPlay: (() => void) | null;
}

/** Moves the eye until the returned function is called. `root` is the element of `DozingPlayEye`. */
export function animateDozingEye(root: HTMLElement, { ended, showPlay }: Start): () => void {
  const button = root.closest('button');
  const video = button?.parentElement;
  const find = (name: string) => root.querySelector<SVGElement>(name);
  const [svg, lid, iris, lashes, low, pool] =
    [find('svg'), find('.dozing-lid'), find('.dozing-iris'), find('.dozing-lashes'), find('.dozing-low'), find('.dozing-pool')];
  if (!button || !video || !svg || !lid || !iris || !lashes || !low || !pool) return () => {};

  const look: Look = { lid: -60, x: 0, y: 0, squash: 0, lash: 0, low: 45, pool: 0 };
  const draw = () => {
    lid.style.translate = `0 ${look.lid}px`;
    low.style.translate = `0 ${look.low}px`;
    pool.style.translate = `${Math.sin(look.pool * 14) * 9}px ${look.pool * -26}px`;
    iris.style.translate = `${look.x}px ${look.y}px`;
    lashes.style.opacity = look.lash > 0 ? '1' : '0';
    lashes.style.strokeDashoffset = `${1 - look.lash}`;
    svg.style.transform = `translateY(${look.squash * 3}px) scale(${1 + look.squash * 0.035}, ${1 - look.squash * 0.07})`;
  };

  let doing: Doing = 'land';
  const steps = stepper(look, draw);
  const next = () => {
    if (doing === 'land' && showPlay) start('pause');
    // Someone may have reached the button with the keyboard during the blink.
    else if (doing === 'play' && button.matches(':focus-visible')) start('open');
    else start(NEXT[doing]);
  };
  const start = (what: Doing) => {
    if (what !== 'hide') releaseEyeColour(svg);
    // The lid is down for both.
    if (what === 'play' || what === 'show') {
      showPlay?.();
      showPlay = null;
    }
    doing = what;
    root.dataset.doing = what;
    steps.run(stepsOf(what, what === 'glance' ? towardsChat(root) : null), next);
  };

  if (eyesStandStill()) {
    // It stays still, and only opens under the mouse. The sign changes without a blink.
    const timer = showPlay ? setTimeout(showPlay, STILL_PAUSE_SIGN_MS) : undefined;
    const set = (open: boolean) => {
      look.lid = open ? -60 : 0;
      draw();
    };
    const onEnter = () => set(true);
    const onLeave = () => set(false);
    set(false);
    button.addEventListener('pointerenter', onEnter);
    button.addEventListener('pointerleave', onLeave);
    return () => {
      clearTimeout(timer);
      button.removeEventListener('pointerenter', onEnter);
      button.removeEventListener('pointerleave', onLeave);
    };
  }

  // Only a mouse that moves counts: the click that paused the video can leave the pointer on the eye.
  const onMove = (e: PointerEvent) => {
    if (showPlay || doing === 'play' || doing === 'land' || doing === 'end' || doing === 'hide' || doing === 'show' || e.pointerType === 'touch' || (!e.movementX && !e.movementY)) return;
    if (inside(e, button)) {
      if (doing !== 'open') start('open');
      else if (look.lid === -60) steps.run([{ ms: AWAKE_MS }], next);
    } else if (doing === 'open') start('close');
    else if (!inside(e, video)) return;
    else if (doing === 'awake') start('awake');
    else if (doing !== 'wake' && doing !== 'close') start('wake');
  };
  const onFocus = () => {
    // The pause sign has to change first, and the eye opens after that.
    if (!showPlay && doing !== 'play' && button.matches(':focus-visible')) start('open');
  };
  const onBlur = () => {
    if (doing === 'open') start('close');
  };
  const offColour = onEyeColour(() => {
    // Asleep, it is shut already.
    if (doing === 'sleep') return;
    holdEyeColour(svg);
    start('hide');
  });
  window.addEventListener('pointermove', onMove, { passive: true });
  button.addEventListener('focus', onFocus);
  button.addEventListener('blur', onBlur);
  if (ended) Object.assign(look, { lid: -2, low: 20, pool: 0.75 });
  draw();
  start(ended ? 'end' : 'land');
  return () => {
    steps.stop();
    offColour();
    window.removeEventListener('pointermove', onMove);
    button.removeEventListener('focus', onFocus);
    button.removeEventListener('blur', onBlur);
  };
}
