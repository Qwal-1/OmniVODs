import { getHighlightRegex } from '../../lib/librarySearch';

export function HighlightText({ text, terms }: { text: string; terms: string[] }) {
  const re = getHighlightRegex(terms);
  if (!re || !text) return <>{text}</>;
  const parts = text.split(re);
  if (parts.length === 1) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark
            key={i}
            className="bg-amber-300/60 dark:bg-sky-500/30 text-inherit rounded-sm px-0.5"
          >
            {part}
          </mark>
        ) : (
          part
        )
      )}
    </>
  );
}
