/** How the eye over a paused video lands, dozes off, looks at the chat and wakes up. */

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
}

interface Step {
  ms: number;
  /** Left out where the eye only waits. */
  to?: Partial<Look>;
  ease?: 'in' | 'out';
}

type Doing = 'land' | 'awake' | 'doze' | 'sleep' | 'glance' | 'wake' | 'open' | 'close';

const NEXT: Record<Doing, Doing> = {
  land: 'awake', awake: 'doze', doze: 'sleep', sleep: 'glance', glance: 'sleep', wake: 'awake', open: 'doze', close: 'awake',
};

const SHUT = 66;
const AWAKE_MS = 4000;

function stepsOf(doing: Doing, chat: { x: number; y: number } | null): Step[] {
  switch (doing) {
    case 'land':
      return [
        { ms: 190, to: { lid: 20, squash: 1 }, ease: 'in' },
        { ms: 170, to: { lid: -9, squash: -0.35 }, ease: 'out' },
        { ms: 150, to: { lid: 4, squash: 0.15 } },
        { ms: 140, to: { lid: 0, squash: 0 } },
      ];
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
      return [{ ms: 200, to: { lid: -60, x: 0, y: 0, lash: 0 }, ease: 'out' }, { ms: AWAKE_MS }];
    case 'close':
      return [{ ms: 200, to: { lid: 0 } }];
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

/** Moves the eye until the returned function is called. `root` is the element of `DozingPlayEye`. */
export function animateDozingEye(root: HTMLElement): () => void {
  const button = root.closest('button');
  const video = button?.parentElement;
  const find = (name: string) => root.querySelector<SVGElement>(name);
  const [svg, lid, iris, lashes] = [find('svg'), find('.dozing-lid'), find('.dozing-iris'), find('.dozing-lashes')];
  if (!button || !video || !svg || !lid || !iris || !lashes) return () => {};

  const look: Look = { lid: -60, x: 0, y: 0, squash: 0, lash: 0 };
  const draw = () => {
    lid.style.translate = `0 ${look.lid}px`;
    iris.style.translate = `${look.x}px ${look.y}px`;
    lashes.style.opacity = look.lash > 0 ? '1' : '0';
    lashes.style.strokeDashoffset = `${1 - look.lash}`;
    svg.style.transform = `translateY(${look.squash * 3}px) scale(${1 + look.squash * 0.035}, ${1 - look.squash * 0.07})`;
  };

  let doing: Doing = 'land';
  let steps: Step[] = [];
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const start = (what: Doing) => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    doing = what;
    root.dataset.doing = what;
    steps = stepsOf(what, what === 'glance' ? towardsChat(root) : null);
    next();
  };
  const next = () => {
    const step = steps.shift();
    if (!step) {
      start(NEXT[doing]);
      return;
    }
    const { to, ms, ease } = step;
    // Nothing has to be drawn during the long waits.
    if (!to) {
      timer = setTimeout(next, ms);
      return;
    }
    const from = { ...look };
    let began: number | undefined;
    const move = (now: number) => {
      began ??= now;
      const t = Math.min(1, (now - began) / ms);
      const eased = ease === 'in' ? t * t : ease === 'out' ? 1 - (1 - t) ** 2 : t * t * (3 - 2 * t);
      for (const key of Object.keys(to) as (keyof Look)[]) look[key] = from[key] + ((to[key] ?? 0) - from[key]) * eased;
      draw();
      if (t < 1) frame = requestAnimationFrame(move);
      else next();
    };
    frame = requestAnimationFrame(move);
  };

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    // It stays still, and only opens under the mouse.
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
      button.removeEventListener('pointerenter', onEnter);
      button.removeEventListener('pointerleave', onLeave);
    };
  }

  // Only a mouse that moves counts: the click that paused the video can leave the pointer on the eye.
  const onMove = (e: PointerEvent) => {
    if (doing === 'land' || e.pointerType === 'touch' || (!e.movementX && !e.movementY)) return;
    if (inside(e, button)) {
      if (doing !== 'open') start('open');
      else if (steps.length === 0) {
        clearTimeout(timer);
        timer = setTimeout(next, AWAKE_MS);
      }
    } else if (doing === 'open') start('close');
    else if (!inside(e, video)) return;
    else if (doing === 'awake') start('awake');
    else if (doing !== 'wake' && doing !== 'close') start('wake');
  };
  const onFocus = () => {
    if (button.matches(':focus-visible')) start('open');
  };
  const onBlur = () => {
    if (doing === 'open') start('close');
  };
  window.addEventListener('pointermove', onMove, { passive: true });
  button.addEventListener('focus', onFocus);
  button.addEventListener('blur', onBlur);
  draw();
  start('land');
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    window.removeEventListener('pointermove', onMove);
    button.removeEventListener('focus', onFocus);
    button.removeEventListener('blur', onBlur);
  };
}
