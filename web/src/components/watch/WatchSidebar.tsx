import type { ComponentProps, CSSProperties, Dispatch, RefObject, SetStateAction } from 'react';
import { ChevronLeft, ChevronRight, Clock, ListVideo, Loader2, MessageSquare, Settings } from 'lucide-react';
import type { Chapter, VODDetail } from '../../api/client';
import { formatHMS } from '../../lib/format';
import { ActiveChapterBar, ChapterList, type detectIncompleteLwod } from '../chapters/ChapterPanel';
import { ChatReplay, type ChatTimeGap } from '../chat/ChatReplay';
import { TV_CHAT_FONT_OPTIONS, computeTvOverlayBoxStyle, type TvChatLayoutSettings } from '../tv/TvWatchOverlay';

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
  chapterBarPos,
  toggleChapterBarPos,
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
  chapterBarPos: 'video' | 'sidebar';
  toggleChapterBarPos: () => void;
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
  return (
    <aside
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
                tvChatEditing ? 'ring-4 ring-sky-400 shadow-2xl shadow-sky-500/30' : ''
              }`
            : `tv-chat-pane min-w-[200px] ${
                tvChatEditing ? 'ring-4 ring-sky-400 ring-inset' : ''
              }`
          : `w-full max-lg:landscape:w-[250px] md:max-lg:landscape:w-[300px] ${
              chatWidth !== null ? 'lg:w-[var(--chat-width)] lg:max-w-[calc(100%-160px)]' : 'lg:w-[370px] xl:w-[400px]'
            }`
      } h-[45vh] max-lg:landscape:h-auto lg:h-auto shrink-0 max-lg:portrait:h-auto max-lg:portrait:flex-1 max-lg:portrait:shrink border-t max-lg:landscape:border-t-0 lg:border-t-0 ${
        chatSide === 'left' ? 'max-lg:landscape:border-r' : 'max-lg:landscape:border-l'
      } border-zinc-200 dark:border-zinc-800/90 ${theaterMode ? 'hidden' : 'flex'} flex-col min-h-0 bg-zinc-50 dark:bg-[#0e0f12]`}
    >
      {!isCustomVod && (isTvMode ? tvChatLayout.mode === 'side' : chapterBarPos === 'sidebar') && (
        <ActiveChapterBar
          chapters={vodChapters}
          currentTimeSec={wholeTimeSec}
          activeIdx={activeChapterIdx}
          durationSec={effectiveDurationSec}
          incompleteLwod={incompleteLwod}
          isLive={Boolean(vod.isLive)}
          compact
          tvMode={isTvMode}
          onTogglePosition={toggleChapterBarPos}
          onSeek={handleChapterSeek}
        />
      )}
      {!isCustomVod && (
        <div
          data-tv-hide
          className={`flex items-stretch ${
            chatSide === 'left' ? 'max-lg:landscape:flex-row-reverse lg:flex-row-reverse' : ''
          } border-b border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#13151a] shrink-0 text-xs font-medium`}
        >
          <button
            type="button"
            onClick={toggleChatSide}
            className={`hidden max-lg:landscape:inline-flex lg:inline-flex px-2 items-center justify-center ${
              chatSide === 'left'
                ? 'max-lg:landscape:border-l lg:border-l'
                : 'max-lg:landscape:border-r lg:border-r'
            } border-zinc-200 dark:border-zinc-800/80 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer shrink-0`}
            title={chatSide === 'left' ? 'Move chat to right side' : 'Move chat to left side'}
            aria-label={chatSide === 'left' ? 'Move chat to right side' : 'Move chat to left side'}
          >
            {chatSide === 'left' ? (
              <ChevronRight className="w-3.5 h-3.5" />
            ) : (
              <ChevronLeft className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            onClick={() => setRightTab('chat')}
            className={`flex-1 min-w-0 overflow-hidden whitespace-nowrap px-1 py-2.5 max-lg:landscape:py-1.5 inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
              rightTab === 'chat'
                ? 'border-sky-500 dark:border-sky-400 text-zinc-900 dark:text-white'
                : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">DGG Chat</span>
          </button>
          <button
            onClick={() => {
              setRightTab('chapters');
              setChatSettingsOpen(false);
            }}
            className={`flex-1 min-w-0 overflow-hidden whitespace-nowrap px-1 py-2.5 max-lg:landscape:py-1.5 inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
              rightTab === 'chapters'
                ? 'border-sky-500 dark:border-sky-400 text-zinc-900 dark:text-white'
                : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
          >
            <ListVideo className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Chapters ({vod.chapters.length})</span>
            {syncingChapters ? (
              <span
                className="inline-flex text-sky-500 dark:text-sky-400"
                title="Checking LWOD archive for chapters…"
              >
                <Loader2 className="w-3 h-3 animate-spin" />
              </span>
            ) : incompleteLwod ? (
              <span
                className="inline-flex text-zinc-400 dark:text-zinc-500"
                title={
                  vod.isLive
                    ? 'LWOD in progress — chapters auto-refresh every 5 min'
                    : `LWOD chapters currently end at ${formatHMS(incompleteLwod.coveredUntilSec)}`
                }
              >
                <Clock className="w-3 h-3" />
              </span>
            ) : null}
          </button>
          <button
            ref={chatSettingsBtnRef}
            type="button"
            onClick={() => {
              if (rightTab !== 'chat') {
                setRightTab('chat');
                setChatSettingsOpen(true);
              } else {
                setChatSettingsOpen((v) => !v);
              }
            }}
            className={`px-2.5 inline-flex items-center justify-center border-l ${
              chatSide === 'left'
                ? 'max-lg:landscape:border-l-0 max-lg:landscape:border-r lg:border-l-0 lg:border-r'
                : ''
            } border-zinc-200 dark:border-zinc-800/80 transition-colors cursor-pointer shrink-0 ${
              chatSettingsOpen && rightTab === 'chat'
                ? 'bg-zinc-200 text-zinc-900 dark:bg-zinc-700 dark:text-white'
                : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800'
            }`}
            title="Chat settings"
            aria-label="Chat settings"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0">
        <div className={isCustomVod || rightTab === 'chat' ? 'h-full' : 'hidden'}>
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
            onSeekToTime={handleSeek}
            onSaveSync={handleSaveSync}
          />
        </div>
        {/* Reopen with playback following and no filters hiding the current chapter. */}
        {!isCustomVod && rightTab === 'chapters' && (
          <div className="h-full">
            <ChapterList
              key={vod.id}
              chapters={vodChapters}
              activeIdx={activeChapterIdx}
              incompleteLwod={incompleteLwod}
              isLive={Boolean(vod.isLive)}
              lwodUrl={vod.sheetUrl}
              isOpen={!theaterMode}
              onSeek={handleChapterSeek}
            />
          </div>
        )}
      </div>
    </aside>
  );
}
