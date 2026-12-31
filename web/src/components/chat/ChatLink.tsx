import { useTvMode } from '../../context/TvModeContext';
import './chat-text.css';

export type LinkFlag = 'nsfl' | 'nsfw' | 'spoiler' | null;

const FLAG_TITLES = {
  nsfl: 'NSFL link — viewer discretion strongly advised',
  nsfw: 'NSFW link',
  spoiler: 'Spoiler link',
};

interface ChatLinkProps {
  href: string;
  label: string;
  linkFlag: LinkFlag;
  interactive: boolean;
  /** Only Android TV mode shows links in the colour of their site. */
  tvColorClass?: string;
}

/** A link in a message. Its tag only shows as dots below it, much like the line on destiny.gg, and in the tooltip. */
export function ChatLink(props: ChatLinkProps) {
  const { isTvMode } = useTvMode();
  const { href, label, linkFlag, interactive } = props;
  if (isTvMode) return <TvChatLink {...props} />;
  const title = linkFlag ? FLAG_TITLES[linkFlag] : href !== label ? href : undefined;
  const look = { className: 'externallink chat-link', 'data-tag': linkFlag ?? undefined, title };
  if (!interactive) return <span {...look}>{label}</span>;
  return <a {...look} href={href} target="_blank" rel="noreferrer">{label}</a>;
}

function TvChatLink({ href, label, linkFlag, interactive, tvColorClass = 'text-sky-600 dark:text-sky-400' }: ChatLinkProps) {
  const linkClass =
    linkFlag === 'nsfl'
      ? 'px-1 py-px rounded bg-amber-500/20 border border-amber-500/60 text-amber-700 dark:text-amber-300 underline decoration-amber-500 dark:decoration-amber-400 decoration-2 underline-offset-2 break-all'
      : linkFlag === 'nsfw'
        ? 'px-1 py-px rounded bg-red-500/15 border border-red-500/50 text-red-700 dark:text-red-300 underline decoration-red-500 dark:decoration-red-400 decoration-dashed underline-offset-2 break-all'
        : linkFlag === 'spoiler'
          ? 'px-1 py-px rounded bg-violet-500/15 border border-violet-500/50 text-violet-700 dark:text-violet-300 underline decoration-violet-500 dark:decoration-violet-400 decoration-dotted underline-offset-2 break-all'
          : `${tvColorClass} visited:text-purple-700 dark:visited:text-purple-400 hover:underline break-all`;

  const badges = (
    <>
      {linkFlag === 'nsfl' && (
        <span className="mr-1 px-1 py-px rounded bg-amber-500 text-zinc-950 text-[9px] font-bold uppercase tracking-wide align-middle no-underline inline-block">
          NSFL
        </span>
      )}
      {linkFlag === 'nsfw' && (
        <span className="mr-1 px-1 py-px rounded bg-red-600 text-white text-[9px] font-bold uppercase tracking-wide align-middle no-underline inline-block">
          NSFW
        </span>
      )}
      {linkFlag === 'spoiler' && (
        <span className="mr-1 px-1 py-px rounded bg-violet-600 text-white text-[9px] font-bold uppercase tracking-wide align-middle no-underline inline-block">
          SPOILER
        </span>
      )}
      {label}
    </>
  );

  if (!interactive) {
    return (
      <span className={`externallink ${linkClass}`}>
        {badges}
      </span>
    );
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={linkFlag ? FLAG_TITLES[linkFlag] : href !== label ? href : undefined}
      className={`externallink ${linkClass}`}
    >
      {badges}
    </a>
  );
}
