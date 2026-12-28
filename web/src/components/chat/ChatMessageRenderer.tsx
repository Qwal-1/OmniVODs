import { Fragment, memo, useState, type MouseEvent as ReactMouseEvent } from 'react';
import type { ChatMessage } from '../../api/client';
import { formatClock } from '../../lib/format';
import { resolveUserFlairs, type DggAssetMaps } from './dggAssets';

export interface RenderedChatItem {
  kind: 'msg' | 'combo';
  key: string;
  firstMsgId: number;
  msg: ChatMessage;
  comboEmote?: string;
  comboCount?: number;
}

const MENTION_TOKEN_RE = /^([@(]*)([A-Za-z0-9_]{2,24})([,.:;!?)]*)$/;
const NSFW_RE = /\bnsfw\b/i;
const NSFL_RE = /\bnsfl\b/i;

export function messageMentionsHighlighted(
  text: string,
  highlightedLower: string[],
  emotes?: Map<string, unknown>
): boolean {
  if (highlightedLower.length === 0) return false;
  for (const tok of text.split(/\s+/)) {
    if (!tok || emotes?.has(tok)) continue;
    const m = MENTION_TOKEN_RE.exec(tok);
    if (m && highlightedLower.includes(m[2].toLowerCase())) {
      return true;
    }
  }
  return false;
}

export interface CollapseChatOptions {
  emotes?: Map<string, unknown>;
  maxLines: number;
  hideNsfw?: boolean;
  hideNsfl?: boolean;
  ignoredUsersSet?: Set<string>;
  ignoredUsersList?: string[];
  ignoredKeywordsList?: string[];
  harshIgnore?: boolean;
}

/**
 * Filters messages according to user preferences and collapses consecutive
 * pure-emote messages into DGG-style combo rows, returning up to `maxLines` items.
 */
export function collapseChatItems(
  messages: readonly ChatMessage[],
  {
    emotes,
    maxLines,
    hideNsfw = false,
    hideNsfl = false,
    ignoredUsersSet,
    ignoredUsersList,
    ignoredKeywordsList,
    harshIgnore = false,
  }: CollapseChatOptions
): RenderedChatItem[] {
  const out: RenderedChatItem[] = [];
  const hasIgnoredUsers = Boolean(ignoredUsersSet && ignoredUsersSet.size > 0);
  const hasIgnoredKeywords = Boolean(ignoredKeywordsList && ignoredKeywordsList.length > 0);

  for (const msg of messages) {
    if (hideNsfl && NSFL_RE.test(msg.text)) continue;
    if (hideNsfw && NSFW_RE.test(msg.text)) continue;
    if (hasIgnoredUsers) {
      if (ignoredUsersSet!.has(msg.nick.toLowerCase())) continue;
      if (
        harshIgnore &&
        ignoredUsersList &&
        messageMentionsHighlighted(msg.text, ignoredUsersList, emotes)
      ) {
        continue;
      }
    }
    if (hasIgnoredKeywords) {
      const lowerText = msg.text.toLowerCase();
      if (ignoredKeywordsList!.some((kw) => lowerText.includes(kw))) continue;
    }

    const trimmed = msg.text.trim();
    const isSingleEmote = emotes ? emotes.has(trimmed) : false;
    if (isSingleEmote && out.length > 0) {
      const prev = out[out.length - 1];
      if (prev.kind === 'combo' && prev.comboEmote === trimmed) {
        prev.comboCount = (prev.comboCount ?? 2) + 1;
        prev.msg = msg;
        continue;
      }
      if (prev.kind === 'msg' && prev.msg.text.trim() === trimmed) {
        out[out.length - 1] = {
          kind: 'combo',
          key: `combo-${prev.msg.id}`,
          firstMsgId: prev.msg.id,
          msg,
          comboEmote: trimmed,
          comboCount: 2,
        };
        continue;
      }
    }
    out.push({ kind: 'msg', key: String(msg.id), firstMsgId: msg.id, msg });
  }

  return out.length > maxLines ? out.slice(out.length - maxLines) : out;
}

function comboCountClass(count: number): string {
  if (count >= 50) return 'text-xl font-black text-fuchsia-500 dark:text-fuchsia-400';
  if (count >= 30) return 'text-lg font-extrabold text-red-500 dark:text-red-400';
  if (count >= 20) return 'text-base font-extrabold text-orange-500 dark:text-orange-400';
  if (count >= 10) return 'text-sm font-bold text-amber-500 dark:text-amber-300';
  if (count >= 5) return 'text-[13px] font-bold text-amber-600 dark:text-amber-300';
  return 'text-xs font-bold text-zinc-700 dark:text-zinc-200';
}

export function isGreentextMessage(text: string): boolean {
  // Match classic greentext (>implying, > text, >>quote) while excluding emoticons like >:(, >_<, >;/, ><
  return /^>(?![:_;/<\\3()\-])(?=\S|\s+\S)/.test(text);
}

const DGG_SHORTHAND_RE =
  /^([(\["']*)#(twitch|kick|youtube|rumble|twitter|x|reddit|facebook|odysee)\/([A-Za-z0-9_.\-/@?=&%]+)([)\]"'.,!?;:]*)$/i;

function resolveDggShorthand(platform: string, slug: string): { href: string; colorClass: string } {
  switch (platform.toLowerCase()) {
    case 'twitch':
      return { href: `https://www.twitch.tv/${slug}`, colorClass: 'text-purple-600 dark:text-purple-400' };
    case 'kick':
      return { href: `https://kick.com/${slug}`, colorClass: 'text-emerald-600 dark:text-[#53FC18]' };
    case 'youtube':
      return { href: `https://youtu.be/${slug}`, colorClass: 'text-red-600 dark:text-red-400' };
    case 'rumble':
      return { href: `https://rumble.com/${slug}`, colorClass: 'text-emerald-600 dark:text-emerald-400' };
    case 'twitter':
    case 'x':
      return { href: `https://x.com/${slug}`, colorClass: 'text-sky-600 dark:text-sky-400' };
    case 'reddit':
      return { href: `https://www.reddit.com/${slug}`, colorClass: 'text-orange-600 dark:text-orange-400' };
    case 'facebook':
      return { href: `https://www.facebook.com/${slug}`, colorClass: 'text-blue-600 dark:text-blue-400' };
    case 'odysee':
      return { href: `https://odysee.com/${slug}`, colorClass: 'text-pink-600 dark:text-pink-400' };
    default:
      return { href: `https://${platform}/${slug}`, colorClass: 'text-sky-600 dark:text-sky-400' };
  }
}

function splitUrlToken(tok: string): { prefix: string; url: string; suffix: string } | null {
  const m = /^([(\[<>"'`]*)(https?:\/\/\S+)$/i.exec(tok);
  if (!m) return null;
  const prefix = m[1];
  let url = m[2];
  let suffix = '';

  // Strip trailing sentence punctuation and unbalanced closing brackets
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (/[.,!?;:"'>]/.test(last)) {
      suffix = last + suffix;
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const opens = (url.match(/\(/g) || []).length;
      const closes = (url.match(/\)/g) || []).length;
      if (closes > opens) {
        suffix = last + suffix;
        url = url.slice(0, -1);
        continue;
      }
    }
    if (last === ']') {
      const opens = (url.match(/\[/g) || []).length;
      const closes = (url.match(/\]/g) || []).length;
      if (closes > opens) {
        suffix = last + suffix;
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }

  if (!/^https?:\/\/\S+$/i.test(url)) return null;
  return { prefix, url, suffix };
}

type LinkFlag = 'nsfl' | 'nsfw' | 'spoiler' | null;

function renderFlaggedLink(
  key: number,
  href: string,
  label: string,
  linkFlag: LinkFlag,
  interactive: boolean,
  defaultColorClass = 'text-sky-600 dark:text-sky-400'
) {
  const linkClass =
    linkFlag === 'nsfl'
      ? 'px-1 py-px rounded bg-amber-500/20 border border-amber-500/60 text-amber-700 dark:text-amber-300 underline decoration-amber-500 dark:decoration-amber-400 decoration-2 underline-offset-2 break-all'
      : linkFlag === 'nsfw'
        ? 'px-1 py-px rounded bg-red-500/15 border border-red-500/50 text-red-700 dark:text-red-300 underline decoration-red-500 dark:decoration-red-400 decoration-dashed underline-offset-2 break-all'
        : linkFlag === 'spoiler'
          ? 'px-1 py-px rounded bg-violet-500/15 border border-violet-500/50 text-violet-700 dark:text-violet-300 underline decoration-violet-500 dark:decoration-violet-400 decoration-dotted underline-offset-2 break-all'
          : `${defaultColorClass} visited:text-purple-700 dark:visited:text-purple-400 hover:underline break-all`;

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
      <span key={key} className={`externallink ${linkClass}`}>
        {badges}
      </span>
    );
  }

  return (
    <a
      key={key}
      href={href}
      target="_blank"
      rel="noreferrer"
      title={
        linkFlag === 'nsfl'
          ? 'NSFL link — viewer discretion strongly advised'
          : linkFlag === 'nsfw'
            ? 'NSFW link'
            : linkFlag === 'spoiler'
              ? 'Spoiler link'
              : href !== label
                ? href
                : undefined
      }
      className={`externallink ${linkClass}`}
    >
      {badges}
    </a>
  );
}

interface SpoilerSegmentProps {
  children: React.ReactNode;
  interactive: boolean;
}

function SpoilerSegment({ children, interactive }: SpoilerSegmentProps) {
  const [revealed, setRevealed] = useState(false);
  if (!interactive || revealed) {
    return (
      <span className="text rounded px-1 py-px bg-zinc-200/75 dark:bg-zinc-800/90">
        {children}
      </span>
    );
  }
  return (
    <span
      role="button"
      tabIndex={0}
      onClick={() => setRevealed(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setRevealed(true);
        }
      }}
      title="Click to reveal spoiler"
      className="rounded px-1 py-px bg-zinc-800 dark:bg-zinc-700 hover:bg-zinc-700 dark:hover:bg-zinc-600 text-transparent select-none cursor-pointer transition-colors"
    >
      <span className="text pointer-events-none opacity-0">{children}</span>
    </span>
  );
}

interface MessageTextProps {
  text: string;
  authorNick: string;
  assets: DggAssetMaps | null;
  knownNicks?: Map<string, string>;
  highlightedLower?: string[];
  interactive: boolean;
  onMentionClick?: (authorNick: string, mentionedNick: string) => void;
  onUserContextMenu?: (nick: string, e: ReactMouseEvent) => void;
}

function renderMessageTokens(
  text: string,
  linkFlag: LinkFlag,
  authorNick: string,
  assets: DggAssetMaps | null,
  knownNicks: Map<string, string> | undefined,
  highlightedLower: string[] | undefined,
  interactive: boolean,
  onMentionClick?: (authorNick: string, mentionedNick: string) => void,
  onUserContextMenu?: (nick: string, e: ReactMouseEvent) => void
) {
  const tokens = text.split(/(\s+)/);
  return tokens.map((tok, i) => {
    if (!tok || /^\s+$/.test(tok)) return <Fragment key={i}>{tok}</Fragment>;

    const emote = assets?.emotes.get(tok);
    if (emote) {
      return (
        <span key={i} className={`emote ${tok}`} title={tok}>
          {tok}
        </span>
      );
    }

    const urlParts = splitUrlToken(tok);
    if (urlParts) {
      return (
        <Fragment key={i}>
          {urlParts.prefix}
          {renderFlaggedLink(i, urlParts.url, urlParts.url, linkFlag, interactive)}
          {urlParts.suffix}
        </Fragment>
      );
    }

    const shorthand = DGG_SHORTHAND_RE.exec(tok);
    if (shorthand) {
      const [, prefix, platform, slug, suffix] = shorthand;
      const { href, colorClass } = resolveDggShorthand(platform, slug);
      return (
        <Fragment key={i}>
          {prefix}
          {renderFlaggedLink(i, href, `#${platform}/${slug}`, linkFlag, interactive, `${colorClass} font-medium`)}
          {suffix}
        </Fragment>
      );
    }

    const mentionMatch = MENTION_TOKEN_RE.exec(tok);
    if (mentionMatch) {
      const [, prefix, name, suffix] = mentionMatch;
      const lower = name.toLowerCase();
      const hasAt = prefix.includes('@');
      const canonical = knownNicks?.get(lower);

      const hlIdx = highlightedLower ? highlightedLower.indexOf(lower) : -1;
      if (hasAt || hlIdx >= 0 || (name.length >= 3 && canonical !== undefined)) {
        const targetNick = canonical ?? name;
        const mentionClass =
          hlIdx === 0
            ? 'text-sky-700 dark:text-sky-300 font-semibold underline decoration-sky-500/70 dark:decoration-sky-400/70'
            : hlIdx > 0
              ? 'text-amber-700 dark:text-amber-300 font-semibold underline decoration-amber-500/70 dark:decoration-amber-400/70'
              : interactive
                ? 'hover:underline hover:text-sky-600 dark:hover:text-sky-300'
                : '';
        return (
          <Fragment key={i}>
            {prefix}
            {interactive && onMentionClick ? (
              <button
                type="button"
                onClick={() => onMentionClick(authorNick, targetNick)}
                onContextMenu={onUserContextMenu ? (e) => onUserContextMenu(targetNick, e) : undefined}
                className={`chat-user inline p-0 m-0 bg-transparent border-0 font-inherit cursor-pointer ${mentionClass}`}
                title={`Highlight conversation between ${authorNick} and ${targetNick} (right-click for recent messages)`}
              >
                {name}
              </button>
            ) : (
              <span className={`chat-user ${mentionClass}`}>{name}</span>
            )}
            {suffix}
          </Fragment>
        );
      }
    }

    return <Fragment key={i}>{tok}</Fragment>;
  });
}

export const MessageText = memo(function MessageText({
  text,
  authorNick,
  assets,
  knownNicks,
  highlightedLower,
  interactive,
  onMentionClick,
  onUserContextMenu,
}: MessageTextProps) {
  const linkFlag: LinkFlag = NSFL_RE.test(text)
    ? 'nsfl'
    : NSFW_RE.test(text)
      ? 'nsfw'
      : /\bspoilers?\b/i.test(text)
        ? 'spoiler'
        : null;

  if (!text.includes('||')) {
    return (
      <>
        {renderMessageTokens(
          text,
          linkFlag,
          authorNick,
          assets,
          knownNicks,
          highlightedLower,
          interactive,
          onMentionClick,
          onUserContextMenu
        )}
      </>
    );
  }

  const parts = text.split(/(\|\|.+?\|\|)/g);
  return (
    <>
      {parts.map((part, idx) => {
        if (part.length > 4 && part.startsWith('||') && part.endsWith('||')) {
          const inner = part.slice(2, -2);
          return (
            <SpoilerSegment key={idx} interactive={interactive}>
              {renderMessageTokens(
                inner,
                linkFlag,
                authorNick,
                assets,
                knownNicks,
                highlightedLower,
                interactive,
                onMentionClick,
                onUserContextMenu
              )}
            </SpoilerSegment>
          );
        }
        return (
          <Fragment key={idx}>
            {renderMessageTokens(
              part,
              linkFlag,
              authorNick,
              assets,
              knownNicks,
              highlightedLower,
              interactive,
              onMentionClick,
              onUserContextMenu
            )}
          </Fragment>
        );
      })}
    </>
  );
});

export const ChatComboRow = memo(function ChatComboRow({
  comboEmote,
  comboCount,
  hasEmote,
  hasHighlight = false,
}: {
  comboEmote: string;
  comboCount: number;
  hasEmote: boolean;
  hasHighlight?: boolean;
}) {
  const comboGroup =
    comboCount >= 50
      ? 'x50'
      : comboCount >= 30
        ? 'x30'
        : comboCount >= 20
          ? 'x20'
          : comboCount >= 10
            ? 'x10'
            : comboCount >= 5
              ? 'x5'
              : undefined;

  return (
    <div
      className={`msg-chat msg-emote flex items-center gap-1.5 py-1 text-zinc-700 dark:text-zinc-300 transition-opacity ${
        hasHighlight ? 'opacity-35' : ''
      }`}
      data-combo={comboCount}
      data-combo-group={comboGroup}
    >
      {hasEmote ? (
        <span className="text inline-flex items-center">
          <span
            className={`emote ${comboEmote}`}
            title={comboEmote}
            style={{ marginTop: 0, top: 0 }}
          >
            {comboEmote}
          </span>
        </span>
      ) : (
        <span>{comboEmote}</span>
      )}
      <span
        key={comboCount}
        className={`chat-combo dgg-combo-pop inline-block leading-none ${comboCountClass(comboCount)}`}
      >
        {comboCount}x
      </span>
      <span className="text-[11px] text-zinc-500 uppercase tracking-wide">Combo</span>
    </div>
  );
});

const EMPTY_HIGHLIGHTED: string[] = [];

export const ChatMessageRow = memo(function ChatMessageRow({
  msg,
  assets,
  knownNicks,
  showTimestamps,
  hideDggBadges,
  highlightDestiny,
  hasHighlight = false,
  highlightedLower = EMPTY_HIGHLIGHTED,
  interactive = true,
  onSeekTimestamp,
  onAuthorClick,
  onMentionClick,
  onUserContextMenu,
}: {
  msg: ChatMessage;
  assets: DggAssetMaps | null;
  knownNicks?: Map<string, string>;
  showTimestamps: boolean;
  hideDggBadges?: boolean;
  highlightDestiny: boolean;
  hasHighlight?: boolean;
  highlightedLower?: string[];
  interactive?: boolean;
  onSeekTimestamp?: (timestampMs: number) => void;
  onAuthorClick?: (nick: string) => void;
  onMentionClick?: (authorNick: string, mentionedNick: string) => void;
  onUserContextMenu?: (nick: string, e: ReactMouseEvent) => void;
}) {
  const { icons, nickColor } = assets
    ? resolveUserFlairs(msg.flairs, assets.flairs, hideDggBadges)
    : { icons: [], nickColor: '' };
  const isMeAction = /^\/me(?:\s+|$)/i.test(msg.text);
  const displayText = isMeAction ? msg.text.replace(/^\/me\s*/i, '') : msg.text;
  const isGreentext = !isMeAction && isGreentextMessage(displayText);
  const isDestinyMsg = highlightDestiny && msg.nick.toLowerCase() === 'destiny';

  const highlightIdx = hasHighlight
    ? highlightedLower.indexOf(msg.nick.toLowerCase())
    : -1;
  const isHighlighted = highlightIdx >= 0;
  const mentionsHighlighted =
    hasHighlight && !isHighlighted
      ? messageMentionsHighlighted(displayText, highlightedLower, assets?.emotes)
      : false;

  const rowHighlightClass = isHighlighted
    ? highlightIdx === 0
      ? 'bg-sky-500/15 border-l-2 border-sky-500 dark:border-sky-400 pl-1.5 -ml-1.5 pr-1 -mr-1'
      : 'bg-amber-500/15 border-l-2 border-amber-500 dark:border-amber-400 pl-1.5 -ml-1.5 pr-1 -mr-1'
    : hasHighlight && !mentionsHighlighted
      ? 'opacity-35 hover:opacity-85 px-1 -mx-1 hover:bg-black/[0.04] dark:hover:bg-white/[0.03]'
      : isDestinyMsg
        ? 'bg-sky-500/12 dark:bg-sky-500/15 border-l-2 border-sky-500/80 dark:border-sky-400/80 pl-1.5 -ml-1.5 pr-1 -mr-1'
        : interactive
          ? 'px-1 -mx-1 hover:bg-black/[0.04] dark:hover:bg-white/[0.03]'
          : 'px-1 -mx-1';

  return (
    <div
      className={`msg-chat msg-user py-0.5 rounded transition-opacity ${rowHighlightClass}`}
      data-username={msg.nick.toLowerCase()}
    >
      {showTimestamps &&
        (interactive && onSeekTimestamp ? (
          <button
            type="button"
            onClick={() => onSeekTimestamp(msg.timestamp)}
            className="text-[10px] font-mono text-zinc-400 dark:text-zinc-600 hover:text-sky-600 dark:hover:text-sky-400 mr-1.5 cursor-pointer"
            title="Jump video to this message"
          >
            {formatClock(msg.timestamp)}
          </button>
        ) : (
          <span className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500 mr-1.5 select-none">
            {formatClock(msg.timestamp)}
          </span>
        ))}
      {icons.map((f) => (
        <img
          key={f.name}
          src={f.image![0].url}
          alt={f.label}
          title={f.label}
          className="dgg-flair"
          loading="lazy"
        />
      ))}
      {interactive && onAuthorClick ? (
        <button
          type="button"
          onClick={() => onAuthorClick(msg.nick)}
          onContextMenu={onUserContextMenu ? (e) => onUserContextMenu(msg.nick, e) : undefined}
          className={`font-semibold mr-1 hover:underline cursor-pointer text-left text-zinc-800 dark:text-[#d4d6dc] ${
            isMeAction ? 'italic' : ''
          }`}
          style={nickColor ? { color: nickColor } : undefined}
          title={`Highlight messages from ${msg.nick} (right-click for recent messages)`}
        >
          {isMeAction ? msg.nick : `${msg.nick}:`}
        </button>
      ) : (
        <span
          className={`font-semibold mr-1 text-zinc-800 dark:text-[#d4d6dc] ${
            isMeAction ? 'italic' : ''
          }`}
          style={nickColor ? { color: nickColor } : undefined}
        >
          {isMeAction ? msg.nick : `${msg.nick}:`}
        </span>
      )}
      <span
        className={`text ${
          isMeAction
            ? 'italic text-zinc-700 dark:text-[#d4d6dc]'
            : isGreentext
              ? 'text-emerald-700 dark:text-[#789922]'
              : 'text-zinc-800 dark:text-[#e2e4e9]'
        }`}
      >
        <MessageText
          text={displayText}
          authorNick={msg.nick}
          assets={assets}
          knownNicks={knownNicks}
          highlightedLower={highlightedLower}
          interactive={interactive}
          onMentionClick={onMentionClick}
          onUserContextMenu={onUserContextMenu}
        />
      </span>
    </div>
  );
});
