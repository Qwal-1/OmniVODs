import { useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { Chapter, VODDetail } from '../../api/client';
import { ChapterLid } from '../chapters/ChapterLid';
import { ChapterList } from '../chapters/ChapterList';
import { ActiveChapterBar, type detectIncompleteLwod } from '../chapters/ChapterPanel';
import { ChatReplay, type ChatTimeGap } from '../chat/ChatReplay';
import { Icon } from '../Icon';
import { TV_CHAT_FONT_OPTIONS, computeTvOverlayBoxStyle, type TvChatLayoutSettings } from '../tv/tvChatLayout';

/** Below this width of the chat, the button that moves chat to the other side goes into the chat settings. */
const ROOM_FOR_SIDE_BUTTON = 402;

/** Whether the chapter bar is too narrow for all of its buttons. */
function useCramped(ref: RefObject<HTMLElement | null>) {
  const [cramped, setCramped] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      // Theater mode hides the chat.
      if (el.clientWidth) setCramped(el.clientWidth < ROOM_FOR_SIDE_BUTTON);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return cramped;
}

export function WatchSidebar({
  vod,
  isCustomVod,
  isAdmin,
  isTvMode,
  theaterMode,
  tvChatLayout,
  tvChatEditing,
  chatWidth,
  chatSide,
  toggleChatSide,
  rightTab,
  setRightTab,
  chatSettingsOpen,
  setChatSettingsOpen,
  chatSettingsBtnRef,
  vodChapters,
  activeChapterIdx,
  wholeTimeSec,
  currentTimeSec,
  effectiveDurationSec,
  incompleteLwod,
  syncingChapters,
  isPlaying,
  chatTimeGaps,
  setReplayOrigin,
  handleSeek,
  handleChapterSeek,
  handleSaveSync,
}: {
  vod: VODDetail;
  isCustomVod: boolean;
  isAdmin: boolean;
  isTvMode: boolean;
  theaterMode: boolean;
  tvChatLayout: TvChatLayoutSettings;
  tvChatEditing: boolean;
  chatWidth: number | null;
  chatSide: 'left' | 'right';
  toggleChatSide: () => void;
  rightTab: 'chat' | 'chapters';
  setRightTab: (value: 'chat' | 'chapters') => void;
  chatSettingsOpen: boolean;
  setChatSettingsOpen: Dispatch<SetStateAction<boolean>>;
  chatSettingsBtnRef: RefObject<HTMLButtonElement | null>;
  vodChapters: Chapter[];
  activeChapterIdx: number;
  wholeTimeSec: number;
  currentTimeSec: number;
  effectiveDurationSec: number;
  incompleteLwod: ReturnType<typeof detectIncompleteLwod>;
  syncingChapters: boolean;
  isPlaying: boolean;
  chatTimeGaps: ChatTimeGap[] | undefined;
  setReplayOrigin: Dispatch<SetStateAction<number | undefined>>;
  handleSeek: (sec: number) => void;
  handleChapterSeek: (sec: number) => void;
  handleSaveSync: ComponentProps<typeof ChatReplay>['onSaveSync'];
}) {
  const asideRef = useRef<HTMLElement | null>(null);
  const cramped = useCramped(asideRef);
  const hasLid = !isCustomVod && !isTvMode;
  const listOpen = rightTab === 'chapters';
  const chat = (
    <ChatReplay
      vodId={vod.id}
      vodDate={vod.date}
      chatStartMs={vod.chatStartMs}
      onReplayOrigin={setReplayOrigin}
      startTimeSource={vod.startTimeSource}
      manualOffsetSec={vod.manualOffsetSec}
      hasPersonalSync={Boolean(vod.hasPersonalSync)}
      currentTimeSec={currentTimeSec}
      timeGaps={chatTimeGaps}
      isPlaying={isPlaying}
      isAdmin={isAdmin && !isCustomVod}
      settingsOpen={chatSettingsOpen}
      onSettingsOpenChange={setChatSettingsOpen}
      externalSettingsBtnRef={chatSettingsBtnRef}
      hideInternalSettingsButton={!isCustomVod}
      chatSide={chatSide}
      onToggleChatSide={toggleChatSide}
      chatSideInSettings={hasLid && cramped}
      onSeekToTime={handleSeek}
      onSaveSync={handleSaveSync}
    />
  );
  return (
    <aside
      ref={asideRef}
      data-side={chatSide}
      style={
        isTvMode
          ? tvChatLayout.mode === 'overlay'
            ? ({
                ...computeTvOverlayBoxStyle(tvChatLayout),
                '--tv-chat-font-size': `${TV_CHAT_FONT_OPTIONS.find((f) => f.key === tvChatLayout.fontSize)?.px ?? 13}px`,
                '--tv-chat-bg-opacity': String(tvChatLayout.overlayOpacityPct / 100),
              } as CSSProperties)
            : ({
                width: `${tvChatLayout.sizePct}vw`,
                '--tv-chat-font-size': `${TV_CHAT_FONT_OPTIONS.find((f) => f.key === tvChatLayout.fontSize)?.px ?? 13}px`,
              } as CSSProperties)
          : chatWidth !== null
            ? ({ '--chat-width': `${chatWidth}px` } as CSSProperties)
            : undefined
      }
      className={`${
        isTvMode
          ? tvChatLayout.mode === 'overlay'
            ? `tv-chat-pane tv-chat-overlay pointer-events-none fixed z-30 min-w-[200px] overflow-hidden ${
                tvChatEditing ? 'ring-4 ring-go' : ''
              }`
            : `tv-chat-pane min-w-[200px] ${
                tvChatEditing ? 'ring-4 ring-go ring-inset' : ''
              }`
          : `w-full max-lg:landscape:w-[250px] md:max-lg:landscape:w-[300px] ${
              chatWidth !== null ? 'lg:max-w-[calc(100%-160px)]' : ''
            } lg:w-(--chat-width)`
      } h-[45vh] max-lg:landscape:h-auto lg:h-auto shrink-0 max-lg:portrait:h-auto max-lg:portrait:flex-1 max-lg:portrait:shrink ${
        theaterMode ? 'hidden' : 'flex'
      } watch-side flex-col min-h-0 bg-white dark:bg-pane`}
    >
      {!isCustomVod && isTvMode && tvChatLayout.mode === 'side' && (
        <ActiveChapterBar
          chapters={vodChapters}
          currentTimeSec={wholeTimeSec}
          activeIdx={activeChapterIdx}
          durationSec={effectiveDurationSec}
          incompleteLwod={incompleteLwod}
        />
      )}
      {hasLid ? (
        <ChapterLid
          chapters={vodChapters}
          activeIdx={activeChapterIdx}
          currentTimeSec={wholeTimeSec}
          durationSec={effectiveDurationSec}
          incompleteLwod={incompleteLwod}
          isLive={Boolean(vod.isLive)}
          syncing={syncingChapters}
          open={listOpen}
          onToggle={() => {
            setRightTab(listOpen ? 'chat' : 'chapters');
            setChatSettingsOpen(false);
          }}
          onUnpin={() => setChatSettingsOpen(false)}
          onSeek={handleChapterSeek}
          buttons={
            <>
              {!cramped && (
                <button
                  type="button"
                  onClick={toggleChatSide}
                  className="max-lg:!hidden"
                  title={chatSide === 'left' ? 'Move chat to right side' : 'Move chat to left side'}
                  aria-label={chatSide === 'left' ? 'Move chat to right side' : 'Move chat to left side'}
                >
                  <Icon name="otherSide" className={chatSide === 'left' ? 'rotate-180' : ''} />
                </button>
              )}
              <button
                ref={chatSettingsBtnRef}
                type="button"
                onClick={() => {
                  setRightTab('chat');
                  setChatSettingsOpen((v) => listOpen || !v);
                }}
                aria-pressed={chatSettingsOpen}
                title="Chat settings"
                aria-label="Chat settings"
              >
                <Icon name="chatSettings" />
              </button>
            </>
          }
          list={
            <ChapterList
              key={vod.id}
              chapters={vodChapters}
              activeIdx={activeChapterIdx}
              incompleteLwod={incompleteLwod}
              isLive={Boolean(vod.isLive)}
              lwodUrl={vod.sheetUrl}
              onSeek={handleChapterSeek}
            />
          }
        >
          {chat}
        </ChapterLid>
      ) : (
        <div className="flex-1 min-h-0">{chat}</div>
      )}
    </aside>
  );
}
