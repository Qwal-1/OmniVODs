import { Fragment } from 'react';
import type { VODListItem } from '../../api/client';
import './watch-live-line.css';

/** Where the running stream can be watched, as one line of text. */
export function WatchLiveLine({ vod }: { vod: VODListItem }) {
  const places = [
    { name: 'destiny.gg', href: 'https://www.destiny.gg/bigscreen' },
    ...(vod.source === 'youtube'
      ? [{ name: 'YouTube', href: `https://youtu.be/${encodeURIComponent(vod.externalId)}` }]
      : []),
    { name: 'Kick', href: `https://kick.com/${encodeURIComponent(vod.linkedKick?.slug || 'destiny')}` },
  ];
  return (
    <p className="watch-live-line text-zinc-500 dark:text-zinc-400">
      <span className="watch-live-dot" aria-hidden="true" />
      Live on{' '}
      {places.map(({ name, href }, i) => (
        <Fragment key={name}>
          {i > 0 && (i === places.length - 1 ? ' and ' : ', ')}
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            title={`Watch live on ${name} (opens in a new tab)`}
            aria-label={`Watch live on ${name} (opens in a new tab)`}
            className="hover:text-zinc-900 dark:hover:text-white underline decoration-dotted underline-offset-4 transition-colors"
          >
            {name}
          </a>
        </Fragment>
      ))}
    </p>
  );
}
