import type { ComponentProps, CSSProperties, RefObject } from 'react';
import type { ChatMessage } from '../../api/client';
import { X } from 'lucide-react';
import { formatClock } from '../../lib/format';
import { MessageText, isGreentextMessage, nickStyle } from './ChatMessageRenderer';
import { ChatLoadingEye } from './ChatNotice';
import { resolveUserFlairs, type DggAssetMaps } from './dggAssets';
import './user-card.css';

type TextProps = ComponentProps<typeof MessageText>;

/** The last messages of one user, next to the name that was right-clicked. */
export function UserCard({
  cardRef, style, nick, messages, loading, assets, hideDggBadges, highlighted, onHighlight, onSeek, onClose, ...text
}: {
  cardRef: RefObject<HTMLDivElement | null>;
  style: CSSProperties;
  nick: string;
  messages: ChatMessage[];
  loading: boolean;
  assets: DggAssetMaps | null;
  hideDggBadges: boolean;
  highlighted: boolean;
  onHighlight: () => void;
  onSeek: (timestampMs: number) => void;
  onClose: () => void;
} & Pick<TextProps, 'knownNicks' | 'highlightedLower' | 'highlights' | 'onMentionClick' | 'onUserContextMenu'>) {
  const latest = messages[messages.length - 1];
  const { icons, nickColor } = assets && latest
    ? resolveUserFlairs(latest.flairs, assets.flairs, hideDggBadges)
    : { icons: [], nickColor: '' };
  return (
    <div ref={cardRef} style={style} className="user-card" role="dialog" aria-label={`Recent messages from ${nick}`}>
      <header>
        {icons.map((f) => (
          <img key={f.name} src={f.image![0].url} alt={f.label} title={f.label} className="dgg-flair shrink-0 !m-0" />
        ))}
        <strong className={nickColor ? 'chat-nick' : undefined} style={nickStyle(nickColor)}>{nick}</strong>
        <small>{messages.length > 0 ? `Last ${messages.length}` : loading ? 'Loading…' : 'Recent'}</small>
        <button
          type="button"
          onClick={onHighlight}
          aria-pressed={highlighted}
          title={highlighted ? 'Clear highlight' : `Highlight ${nick} in chat`}
        >
          {highlighted ? 'Highlighted' : 'Highlight'}
        </button>
        <button type="button" onClick={onClose} aria-label="Close">
          <X className="w-[18px] h-[18px]" />
        </button>
      </header>
      <div className="user-card-messages dgg-scroll">
        {messages.map((m) => {
          const isMe = /^\/me(?:\s+|$)/i.test(m.text);
          const body = isMe ? m.text.replace(/^\/me\s*/i, '') : m.text;
          return (
            <div key={m.id} className="msg-chat msg-user" data-username={m.nick.toLowerCase()}>
              <button type="button" onClick={() => onSeek(m.timestamp)} className="user-card-time" title="Jump video to this message">
                {formatClock(m.timestamp)}
              </button>
              <span className={`text ${isMe ? 'italic' : isGreentextMessage(body) ? 'chat-green text-emerald-700 dark:text-[#9dbf3b]' : ''}`}>
                <MessageText text={body} authorNick={m.nick} assets={assets} interactive {...text} />
              </span>
            </div>
          );
        })}
        {loading ? (
          <div className="user-card-status">
            <ChatLoadingEye />
            {messages.length > 0 ? 'Checking earlier messages…' : 'Loading recent messages…'}
          </div>
        ) : messages.length === 0 && (
          <div className="user-card-status">No recent messages found before this moment.</div>
        )}
      </div>
    </div>
  );
}
