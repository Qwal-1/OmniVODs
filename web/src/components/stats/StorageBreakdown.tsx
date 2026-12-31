import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { AdminStatsResponse } from '../../api/client';
import { formatBytes, formatNum, formatPct } from './statsFormat';

type Category = NonNullable<AdminStatsResponse['db']['storageBreakdown']>[number];

function Sizes({ part, total }: { part: Pick<Category, 'tableBytes' | 'indexBytes' | 'totalBytes'>; total: number }) {
  return (
    <span className="shrink-0 flex items-baseline gap-3 tabular-nums">
      {part.indexBytes > 0 && (
        <span className="max-sm:hidden text-sm text-zinc-500 dark:text-zinc-400">
          {formatBytes(part.tableBytes)} data, {formatBytes(part.indexBytes)} index
        </span>
      )}
      <span className="w-20 text-right font-semibold">{formatBytes(part.totalBytes)}</span>
      <span className="w-12 text-right text-zinc-500 dark:text-zinc-400">{formatPct(part.totalBytes, total)}</span>
    </span>
  );
}

/** How the database size is made up. Each row opens to show its tables. */
export function StorageBreakdown({ categories, totalBytes }: { categories: Category[]; totalBytes: number }) {
  const [open, setOpen] = useState<string[]>([]);
  const total = Math.max(
    totalBytes,
    categories.reduce((sum, category) => sum + category.totalBytes, 0),
    1
  );
  const expandable = categories.filter((category) => category.tables?.length).map((category) => category.key);
  const allOpen = expandable.every((key) => open.includes(key));

  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 mb-1">
        <h4 className="font-bold">Database, {formatBytes(totalBytes)}</h4>
        {expandable.length > 0 && (
          <button
            type="button"
            onClick={() => setOpen(allOpen ? [] : expandable)}
            className="text-sm underline underline-offset-2 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white cursor-pointer"
          >
            {allOpen ? 'Close all' : 'Open all'}
          </button>
        )}
      </div>
      {categories.map((category) => {
        const tables = category.tables ?? [];
        const isOpen = open.includes(category.key);
        return (
          <div key={category.key}>
            <button
              type="button"
              disabled={tables.length === 0}
              aria-expanded={tables.length > 0 ? isOpen : undefined}
              onClick={() => setOpen(isOpen ? open.filter((key) => key !== category.key) : [...open, category.key])}
              className="block w-[calc(100%+1.5rem)] -mx-3 px-3 py-2 rounded-xl text-left enabled:cursor-pointer enabled:hover:bg-white/60 dark:enabled:hover:bg-white/10"
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0">
                  {category.label}
                  {tables.length > 0 && (
                    <ChevronRight className={`inline w-4 h-4 ml-1 -mt-0.5 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
                  )}
                  {category.rows > 0 && (
                    <span className="ml-2 text-sm text-zinc-500 dark:text-zinc-400">{formatNum(category.rows)} rows</span>
                  )}
                </span>
                <Sizes part={category} total={total} />
              </span>
              <span className="mt-1.5 block h-1.5 rounded-full bg-black/10 dark:bg-white/10">
                <span
                  className="block h-full rounded-full bg-go"
                  style={{ width: category.totalBytes > 0 ? `max(6px, ${(category.totalBytes / total) * 100}%)` : 0 }}
                />
              </span>
            </button>
            {isOpen &&
              tables.map((table) => (
                <div key={table.name} className="flex items-baseline justify-between gap-3 pl-5 py-1.5">
                  <span className="min-w-0" title={table.name}>
                    {table.label}
                    {table.rows > 0 && (
                      <span className="ml-2 text-sm text-zinc-500 dark:text-zinc-400">{formatNum(table.rows)} rows</span>
                    )}
                  </span>
                  <Sizes part={table} total={total} />
                </div>
              ))}
          </div>
        );
      })}
    </div>
  );
}
