import { LibraryDialog } from './library/LibraryDialog';

interface SearchSyntaxModalProps {
  onClose: () => void;
  onUseExample: (query: string) => void;
}

const GROUPS: { title: string; note?: string; rows: [example: string, meaning: string][] }[] = [
  {
    title: 'Words',
    rows: [
      ['trump debate', 'Has both words.'],
      ['"ben shapiro"', 'Has exactly this phrase.'],
      ['debate (hasan OR vaush)', 'Has one word or the other. Brackets keep them together.'],
      ['politics -gaming -"just chatting"', 'Leaves out a word, phrase or topic. NOT gaming does the same.'],
    ],
  },
  {
    title: 'Topics',
    note: 'Topics are debate, talking, research, watching, gaming, events, callins, drama, chatting and reading.',
    rows: [
      ['cat:debate trump', 'Has a chapter about this topic.'],
      ['politics -cat:gaming', 'Has no chapter about this topic.'],
    ],
  },
  {
    title: 'Dates',
    note: 'A date can be a year, a month or a day: 2025, 2025-11 or 2025-11-04.',
    rows: [
      ['date:2025-11 debate', 'From this year, month or day.'],
      ['after:2025-01-01 before:2025-06-30', 'Between two dates, both included. Each also works alone.'],
    ],
  },
  {
    title: 'Where to look',
    rows: [
      ['in:chapters "supreme court"', 'Looks for what follows only in chapters. Use in:title for titles.'],
      ['has:chat cat:debate', 'Has DGG chat, which goes back about a year. Use has:chapters for chapters.'],
    ],
  },
];

export function SearchSyntaxModal({ onClose, onUseExample }: SearchSyntaxModalProps) {
  return (
    <LibraryDialog
      label="Search cheat sheet"
      closeLabel="Close cheat sheet"
      onClose={onClose}
      heading={
        <>
          <h2 className="text-2xl font-bold leading-tight">Search cheat sheet</h2>
          <p className="mt-1 text-[15px] text-zinc-500 dark:text-zinc-400">
            Type these in the search field, alone or together. Click one to try it.
          </p>
        </>
      }
    >
      <div className="px-6 pb-6 max-sm:px-4 max-sm:pb-4 overflow-y-auto overscroll-contain space-y-5 text-[15px]">
        {GROUPS.map(({ title, note, rows }) => (
          <section key={title}>
            <h3 className="mb-2 font-bold">{title}</h3>
            <div className="grid sm:grid-cols-[19rem_1fr] gap-x-5 gap-y-2 max-sm:gap-y-1 items-center">
              {rows.map(([example, meaning]) => (
                <div key={example} className="contents">
                  <button
                    type="button"
                    onClick={() => {
                      onUseExample(example);
                      onClose();
                    }}
                    title="Try this search"
                    className="justify-self-start max-w-full px-3.5 py-1.5 rounded-xl text-left font-semibold bg-white/70 hover:bg-go hover:text-on-go dark:bg-white/10 dark:hover:bg-go dark:hover:text-on-go cursor-pointer transition-colors"
                  >
                    {example}
                  </button>
                  <p className="leading-snug text-zinc-600 dark:text-zinc-200 max-sm:pl-3.5 max-sm:mb-2">{meaning}</p>
                </div>
              ))}
            </div>
            {note && <p className="mt-2 text-sm leading-snug text-zinc-500 dark:text-zinc-400">{note}</p>}
          </section>
        ))}
      </div>
    </LibraryDialog>
  );
}
