export interface Step<Look> {
  ms: number;
  /** Left out where nothing moves for a while. */
  to?: Partial<Look>;
  ease?: 'in' | 'out' | 'linear';
}

/** Moves the numbers in `look` step by step. Running new steps stops the ones before them. */
export function stepper<Look extends { [K in keyof Look]: number }>(look: Look, draw: () => void) {
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
  const run = (steps: Step<Look>[], done?: () => void) => {
    stop();
    const [step, ...rest] = steps;
    if (!step) {
      done?.();
      return;
    }
    const { to, ms, ease } = step;
    // Nothing has to be drawn during the long waits.
    if (!to) {
      // First let the browser show the last move, however busy it is.
      frame = requestAnimationFrame(() => { timer = setTimeout(() => run(rest, done), ms); });
      return;
    }
    const from = { ...look };
    let began: number | undefined;
    const move = (now: number) => {
      began ??= now;
      const t = Math.min(1, (now - began) / ms);
      const eased = ease === 'in' ? t * t : ease === 'out' ? 1 - (1 - t) ** 2 : ease === 'linear' ? t : t * t * (3 - 2 * t);
      for (const key of Object.keys(to) as (keyof Look)[]) {
        look[key] = (from[key] + ((to[key] ?? 0) - from[key]) * eased) as Look[keyof Look];
      }
      draw();
      if (t < 1) frame = requestAnimationFrame(move);
      else run(rest, done);
    };
    frame = requestAnimationFrame(move);
  };
  return { run, stop };
}
