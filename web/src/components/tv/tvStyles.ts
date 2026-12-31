/** The looks that the TV screens share. Everything is solid, because blur is slow on TV boxes. */

/** Where the remote is. The same everywhere, so it is easy to find from the couch. */
export const tvFocus = 'bg-go text-on-go ring-2 ring-sky-200';
/** A button or row the remote isn't on. */
export const tvRest = 'bg-white/10 text-zinc-100';
/** One that is switched on or is the current one, without the remote on it. */
export const tvOn = 'bg-go/25 text-sky-200';

export const tvDialog = 'rounded-3xl bg-menu text-zinc-100 shadow-2xl';
export const tvBackdrop = 'fixed inset-0 z-50 bg-(--backdrop) flex items-center justify-center p-8';
export const tvButton = 'inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full font-semibold cursor-pointer';

export function tvField(focused: boolean) {
  return `rounded-2xl bg-black/25 px-4 py-3 text-base text-white placeholder:text-zinc-500 ${
    focused ? 'ring-3 ring-go' : 'ring-1 ring-white/15'
  }`;
}
