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
}

/**
 * A link in a message. Its tag shows as dots below it, much like the line on destiny.gg, and in the tooltip.
 * On TV the dots are too small to see and there is no tooltip, so the tag is written out.
 */
export function ChatLink({ href, label, linkFlag, interactive }: ChatLinkProps) {
  const { isTvMode } = useTvMode();
  const title = linkFlag ? FLAG_TITLES[linkFlag] : href !== label ? href : undefined;
  const text = isTvMode && linkFlag ? <><span className="chat-link-label">{linkFlag.toUpperCase()}</span>{label}</> : label;
  const look = { className: 'externallink chat-link', 'data-tag': linkFlag ?? undefined, title };
  if (!interactive) return <span {...look}>{text}</span>;
  return <a {...look} href={href} target="_blank" rel="noreferrer">{text}</a>;
}
