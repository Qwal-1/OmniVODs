/** The looks shared by the forms and links in a LibraryDialog. */
// The margins keep the scrollbar clear of the window's rounded corner.
export const dialogBody =
  'mr-1 mb-2.5 pl-6 pr-5 pb-3.5 max-sm:pl-4 max-sm:pr-3 max-sm:pb-1.5 overflow-y-auto overscroll-contain text-[15px]';
export const dialogTitle = 'text-2xl max-sm:text-xl font-bold leading-tight';
export const dialogIntro = 'mt-1 text-[15px] leading-snug text-zinc-500 dark:text-zinc-400';
export const dialogNote = 'text-sm leading-snug text-zinc-500 dark:text-zinc-400';
export const dialogField =
  'w-full h-11 rounded-xl bg-white/80 dark:bg-black/25 px-3.5 text-[15px] placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:outline-2 focus:outline-go';
export const dialogButton =
  'inline-flex items-center justify-center gap-2 h-11 px-5 rounded-full bg-go hover:bg-go-hover text-on-go font-semibold cursor-pointer transition-colors disabled:opacity-60';
export const dialogSoftButton =
  'inline-flex items-center justify-center gap-2 h-11 px-4 rounded-full bg-white/70 hover:bg-white dark:bg-white/10 dark:hover:bg-white/20 cursor-pointer transition-colors';
export const dialogRoundButton =
  'inline-flex items-center justify-center w-11 h-11 rounded-full bg-white/70 hover:bg-white dark:bg-white/10 dark:hover:bg-white/20 cursor-pointer transition-colors shrink-0';
export const dialogIconButton =
  'p-2 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-white/60 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/10 cursor-pointer disabled:cursor-default';
export function dialogChoice(on: boolean) {
  return `h-9 px-3.5 rounded-full text-sm cursor-pointer transition-colors ${
    on ? 'bg-go text-on-go font-semibold' : 'bg-white/70 hover:bg-white dark:bg-white/10 dark:hover:bg-white/20'
  }`;
}
