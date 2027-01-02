import { Fragment, memo, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react';
import type { ChatMessage } from '../../api/client';
import { NO_CHAT_HIGHLIGHTS, type ChatHighlights } from '../../lib/chatHighlights';
import { formatClock } from '../../lib/format';
import { nickColorOnLight } from '../../lib/nickColor';
import { ChatLink, type LinkFlag } from './ChatLink';
import { resolveUserFlairs, type DggAssetMaps } from './dggAssets';
import './chat-mark.css';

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
const SPOILER_WORD_RE = /\bspoilers?\b/i;
const SPOILER_TEXT_RE = /\|\|.+?\|\|/;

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
  hideSpoilers?: boolean;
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
    hideSpoilers = false,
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
    if (hideNsfl && NSFL_RE.test(msg.text) && hasLink(msg.text)) continue;
    if (hideNsfw && NSFW_RE.test(msg.text) && hasLink(msg.text)) continue;
    if (hideSpoilers && (SPOILER_TEXT_RE.test(msg.text) || (SPOILER_WORD_RE.test(msg.text) && hasLink(msg.text)))) continue;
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

/** The colour of a name, and the darker one for light themes. Goes with the class `chat-nick`. */
export function nickStyle(color: string): CSSProperties | undefined {
  return color ? ({ '--nick': color, '--nick-light': nickColorOnLight(color) } as CSSProperties) : undefined;
}

export function isGreentextMessage(text: string): boolean {
  // Match classic greentext (>implying, > text, >>quote) while excluding emoticons like >:(, >_<, >;/, ><
  return /^>(?![:_;/<\\3()\-])(?=\S|\s+\S)/.test(text);
}

const DGG_SHORTHAND_RE =
  /^([(\["']*)#(twitch|kick|youtube|rumble|twitter|x|reddit|facebook|odysee)\/([A-Za-z0-9_.\-/@?=&%]+)([)\]"'.,!?;:]*)$/i;

function resolveDggShorthand(platform: string, slug: string): string {
  switch (platform.toLowerCase()) {
    case 'twitch':
      return `https://www.twitch.tv/${slug}`;
    case 'kick':
      return `https://kick.com/${slug}`;
    case 'youtube':
      return `https://youtu.be/${slug}`;
    case 'rumble':
      return `https://rumble.com/${slug}`;
    case 'twitter':
    case 'x':
      return `https://x.com/${slug}`;
    case 'reddit':
      return `https://www.reddit.com/${slug}`;
    case 'facebook':
      return `https://www.facebook.com/${slug}`;
    case 'odysee':
      return `https://odysee.com/${slug}`;
    default:
      return `https://${platform}/${slug}`;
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

/** Whether the message shows a link. Only then do the words NSFW, NSFL and spoiler tag something. */
function hasLink(text: string): boolean {
  return text.split(/[\s|]+/).some((tok) => splitUrlToken(tok) !== null || DGG_SHORTHAND_RE.test(tok));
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

/** A piece of a message, with the viewer's own highlights marked in it. */
function markText(piece: string, start: number, marks: [number, number][]) {
  const parts = [];
  let done = 0;
  for (const [from, to] of marks) {
    const a = Math.max(from - start, done);
    const b = Math.min(to - start, piece.length);
    if (a >= b) continue;
    parts.push(piece.slice(done, a), <span key={a} className="chat-mark-name">{piece.slice(a, b)}</span>);
    done = b;
  }
  return done === 0 ? piece : [...parts, piece.slice(done)];
}

interface MessageTextProps {
  text: string;
  authorNick: string;
  assets: DggAssetMaps | null;
  knownNicks?: Map<string, string>;
  highlightedLower?: string[];
  highlights?: ChatHighlights;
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
  highlights: ChatHighlights,
  interactive: boolean,
  onMentionClick?: (authorNick: string, mentionedNick: string) => void,
  onUserContextMenu?: (nick: string, e: ReactMouseEvent) => void
) {
  const tokens = text.split(/(\s+)/);
  const marks = highlights.find(text);
  let nextStart = 0;
  return tokens.map((tok, i) => {
    const start = nextStart;
    nextStart += tok.length;
    if (!tok || /^\s+$/.test(tok)) return <Fragment key={i}>{markText(tok, start, marks)}</Fragment>;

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
          <ChatLink href={urlParts.url} label={urlParts.url} linkFlag={linkFlag} interactive={interactive} />
          {urlParts.suffix}
        </Fragment>
      );
    }

    const shorthand = DGG_SHORTHAND_RE.exec(tok);
    if (shorthand) {
      const [, prefix, platform, slug, suffix] = shorthand;
      const href = resolveDggShorthand(platform, slug);
      return (
        <Fragment key={i}>
          {prefix}
          <ChatLink
            href={href}
            label={`#${platform}/${slug}`}
            linkFlag={linkFlag}
            interactive={interactive}
          />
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

      const content = markText(name, start + prefix.length, marks);
      const hlIdx = highlightedLower ? highlightedLower.indexOf(lower) : -1;
      if (hasAt || hlIdx >= 0 || (name.length >= 3 && canonical !== undefined)) {
        const targetNick = canonical ?? name;
        const mentionClass =
          hlIdx >= 0
            ? 'chat-mark-name'
            : interactive
              ? 'hover:underline hover:text-sky-600 dark:hover:text-sky-300'
              : '';
        const mark = hlIdx > 0 ? 'second' : undefined;
        return (
          <Fragment key={i}>
            {prefix}
            {interactive && onMentionClick ? (
              <button
                type="button"
                onClick={() => onMentionClick(authorNick, targetNick)}
                onContextMenu={onUserContextMenu ? (e) => onUserContextMenu(targetNick, e) : undefined}
                data-mark={mark}
                className={`chat-user inline p-0 m-0 bg-transparent border-0 font-inherit cursor-pointer ${mentionClass}`}
                title={`Highlight conversation between ${authorNick} and ${targetNick} (right-click for recent messages)`}
              >
                {hlIdx >= 0 ? name : content}
              </button>
            ) : (
              <span data-mark={mark} className={`chat-user ${mentionClass}`}>{hlIdx >= 0 ? name : content}</span>
            )}
            {suffix}
          </Fragment>
        );
      }
    }

    return <Fragment key={i}>{markText(tok, start, marks)}</Fragment>;
  });
}

export const MessageText = memo(function MessageText({
  text,
  authorNick,
  assets,
  knownNicks,
  highlightedLower,
  highlights = NO_CHAT_HIGHLIGHTS,
  interactive,
  onMentionClick,
  onUserContextMenu,
}: MessageTextProps) {
  const linkFlag: LinkFlag = NSFL_RE.test(text)
    ? 'nsfl'
    : NSFW_RE.test(text)
      ? 'nsfw'
      : SPOILER_WORD_RE.test(text)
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
          highlights,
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
                highlights,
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
              highlights,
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
  marked = false,
}: {
  comboEmote: string;
  comboCount: number;
  hasEmote: boolean;
  hasHighlight?: boolean;
  /** Whether the emote is one of the viewer's own highlights. */
  marked?: boolean;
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
        hasHighlight ? 'opacity-35' : marked ? 'chat-mark' : ''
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
      <span className="chat-combo-word text-[11px] text-zinc-500 uppercase tracking-wide">Combo</span>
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
  highlights = NO_CHAT_HIGHLIGHTS,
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
  highlights?: ChatHighlights;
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
  const isMarked =
    (highlightDestiny && msg.nick.toLowerCase() === 'destiny') ||
    highlights.hasUser(msg.nick) ||
    highlights.hasText(displayText);

  const highlightIdx = hasHighlight
    ? highlightedLower.indexOf(msg.nick.toLowerCase())
    : -1;
  const isHighlighted = highlightIdx >= 0;
  const mentionsHighlighted =
    hasHighlight && !isHighlighted
      ? messageMentionsHighlighted(displayText, highlightedLower, assets?.emotes)
      : false;

  const rowHighlightClass = isHighlighted
    ? 'chat-mark'
    : hasHighlight && !mentionsHighlighted
      ? 'opacity-35 hover:opacity-85 px-1 -mx-1 hover:bg-black/[0.04] dark:hover:bg-white/[0.03]'
      : isMarked
        ? 'chat-mark'
        : interactive
          ? 'px-1 -mx-1 hover:bg-black/[0.04] dark:hover:bg-white/[0.03]'
          : 'px-1 -mx-1';

  return (
    <div
      className={`msg-chat msg-user py-0.5 rounded transition-opacity ${rowHighlightClass}`}
      data-mark={highlightIdx > 0 ? 'second' : undefined}
      data-username={msg.nick.toLowerCase()}
    >
      {showTimestamps &&
        (interactive && onSeekTimestamp ? (
          <button
            type="button"
            onClick={() => onSeekTimestamp(msg.timestamp)}
            className="chat-time text-[10px] font-mono text-zinc-400 dark:text-zinc-600 hover:text-sky-600 dark:hover:text-sky-400 mr-1.5 cursor-pointer"
            title="Jump video to this message"
          >
            {formatClock(msg.timestamp)}
          </button>
        ) : (
          <span className="chat-time text-[10px] font-mono text-zinc-400 dark:text-zinc-500 mr-1.5 select-none">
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
          className={`${nickColor ? 'chat-nick ' : ''}font-semibold mr-1 hover:underline cursor-pointer text-left text-zinc-800 dark:text-[#d4d6dc] ${
            isMeAction ? 'italic' : ''
          }`}
          style={nickStyle(nickColor)}
          title={`Highlight messages from ${msg.nick} (right-click for recent messages)`}
        >
          {isMeAction ? msg.nick : `${msg.nick}:`}
        </button>
      ) : (
        <span
          className={`${nickColor ? 'chat-nick ' : ''}font-semibold mr-1 text-zinc-800 dark:text-[#d4d6dc] ${
            isMeAction ? 'italic' : ''
          }`}
          style={nickStyle(nickColor)}
        >
          {isMeAction ? msg.nick : `${msg.nick}:`}
        </span>
      )}
      <span
        className={`text ${
          isMeAction
            ? 'italic text-zinc-700 dark:text-[#d4d6dc]'
            : isGreentext
              ? 'chat-green text-emerald-700 dark:text-[#789922]'
              : 'text-zinc-800 dark:text-[#e2e4e9]'
        }`}
      >
        <MessageText
          text={displayText}
          authorNick={msg.nick}
          assets={assets}
          knownNicks={knownNicks}
          highlightedLower={highlightedLower}
          highlights={highlights}
          interactive={interactive}
          onMentionClick={onMentionClick}
          onUserContextMenu={onUserContextMenu}
        />
      </span>
    </div>
  );
});
