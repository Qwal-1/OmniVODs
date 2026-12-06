import { useEffect } from 'react';
import { HelpCircle, Search, X } from 'lucide-react';

interface SearchSyntaxModalProps {
  onClose: () => void;
  onUseExample: (query: string) => void;
}

const SYNTAX_ROWS: { syntax: string; description: string; example: string }[] = [
  {
    syntax: 'word1 word2',
    description: 'Matches VODs containing both terms (implicit AND).',
    example: 'trump debate',
  },
  {
    syntax: '"exact phrase"',
    description: 'Matches the exact phrase in titles or chapters.',
    example: '"ben shapiro"',
  },
  {
    syntax: 'A OR B',
    description: 'Matches VODs containing either term. Supports parentheses ( ).',
    example: 'debate (hasan OR vaush)',
  },
  {
    syntax: '-term  /  NOT term',
    description: 'Excludes VODs matching that word, phrase, or category.',
    example: 'politics -gaming -"just chatting"',
  },
  {
    syntax: 'cat:<category>',
    description: 'Filters by LWOD chapter category (debate, talking, research, watching, gaming, events, callins, drama, chatting, reading).',
    example: 'cat:debate trump',
  },
  {
    syntax: '-cat:<category>',
    description: 'Excludes VODs that contain chapters in that category.',
    example: 'politics -cat:gaming',
  },
  {
    syntax: 'date:YYYY[-MM[-DD]]',
    description: 'Matches VODs from a specific year, month, or day.',
    example: 'date:2025-11 debate',
  },
  {
    syntax: 'after: / before:',
    description: 'Filters VODs on or after / on or before a date (YYYY, YYYY-MM, or YYYY-MM-DD).',
    example: 'after:2025-01-01 before:2025-06-30 research',
  },
  {
    syntax: 'in:title  /  in:chapters',
    description: 'Restricts following terms to only VOD titles or only LWOD chapters.',
    example: 'in:chapters "supreme court"',
  },
  {
    syntax: 'has:chat  /  has:chapters',
    description: 'Filters VODs that have DGG chat replay available (within ~1y) or LWOD chapters.',
    example: 'has:chat cat:debate',
  },
];

export function SearchSyntaxModal({ onClose, onUseExample }: SearchSyntaxModalProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 dark:bg-black/75 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[88vh] flex flex-col rounded-xl bg-white dark:bg-[#14161b] border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 shrink-0">
          <div className="flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-sky-500" />
            <h2 className="font-semibold text-sm text-zinc-900 dark:text-white">Search Syntax Cheat Sheet</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            aria-label="Close cheat sheet"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3 text-xs">
          <p className="text-zinc-600 dark:text-zinc-400">
            Combine operators right in the search bar, or use the <strong className="text-zinc-900 dark:text-zinc-200">Filters</strong> button for date ranges and chapter categories. Click any example below to try it.
          </p>

          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-200 dark:divide-zinc-800 overflow-hidden">
            {SYNTAX_ROWS.map((row) => (
              <div
                key={row.syntax}
                className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white dark:bg-[#14161b]"
              >
                <div className="space-y-0.5 min-w-0">
                  <code className="text-[11px] font-mono font-semibold text-sky-600 dark:text-sky-400">
                    {row.syntax}
                  </code>
                  <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-snug">{row.description}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onUseExample(row.example);
                    onClose();
                  }}
                  className="shrink-0 inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-zinc-100 hover:bg-sky-500/15 dark:bg-zinc-800/90 dark:hover:bg-sky-500/20 border border-zinc-200 dark:border-zinc-700/80 text-[11px] font-mono text-zinc-800 dark:text-zinc-200 hover:text-sky-700 dark:hover:text-sky-300 cursor-pointer transition-colors self-start sm:self-center"
                  title="Try this search"
                >
                  <Search className="w-3 h-3 opacity-60 shrink-0" />
                  {row.example}
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
