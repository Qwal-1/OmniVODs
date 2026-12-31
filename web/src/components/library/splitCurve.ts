const STEPS = Array.from({ length: 21 }, (_, i) => i / 20);

/**
 * Points along the curve from the top right to the bottom left corner. `bend` is a number or a CSS
 * variable, so the stylesheet can move the curve. `shift` moves all of it sideways, in percent.
 */
function curve(bend: string, shift = 0) {
  return STEPS.map((t) => {
    const add = `${(4 * t * (1 - t)).toFixed(3)} * ${bend} * 1%`;
    return `calc(${100 - 100 * t + shift}% + ${add}) calc(${100 * t + shift}% + ${add})`;
  });
}
export const above = (bend: string) => `polygon(-30% 130%, -30% -30%, 130% -30%, ${curve(bend).join()})`;
export const below = (bend: string) => `polygon(-30% 130%, 130% 130%, 130% -30%, ${curve(bend).join()})`;
export const stroke = (bend: string, half: number) =>
  `polygon(${[...curve(bend, -half), ...curve(bend, half).reverse()].join()})`;
