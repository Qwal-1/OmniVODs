import { memo, useMemo } from 'react';
import { X } from 'lucide-react';
import type { DggPoll } from '../../api/client';
import { MessageText } from './ChatMessageRenderer';
import type { DggAssetMaps } from './dggAssets';
import './chat-poll.css';

const EMPTY_NICKS = new Map<string, string>();
const SIM_STEPS = 24;

// Deterministic PRNG (Mulberry32) seeded from poll ID + option index so scrubbing
// produces consistent, monotonic simulated live vote curves that land on exact final counts.
function hashSeed(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildVoteCurves(pollId: string, optionCount: number): number[][] {
  const curves: number[][] = [];
  for (let opt = 0; opt < optionCount; opt++) {
    const rng = mulberry32(hashSeed(`${pollId}:${opt}`));
    const peakCenter = 0.28 + rng() * 0.34;
    const spread = 0.22 + rng() * 0.14;
    const weights: number[] = [];
    let sum = 0;
    for (let s = 0; s < SIM_STEPS; s++) {
      const t = (s + 0.5) / SIM_STEPS;
      const lag = t < 0.06 ? 0.15 : 1;
      const bell = Math.exp(-Math.pow((t - peakCenter) / spread, 2));
      const jitter = 0.45 + rng() * 1.1;
      const w = lag * (0.18 + bell) * jitter;
      weights.push(w);
      sum += w;
    }
    const cum: number[] = [0];
    let acc = 0;
    for (let s = 0; s < SIM_STEPS; s++) {
      acc += weights[s] / sum;
      cum.push(Math.min(1, acc));
    }
    cum[SIM_STEPS] = 1;
    curves.push(cum);
  }
  return curves;
}

function sampleCurve(curve: number[], progress: number): number {
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  const f = progress * SIM_STEPS;
  const i = Math.min(SIM_STEPS - 1, Math.floor(f));
  const frac = f - i;
  return curve[i] + (curve[i + 1] - curve[i]) * frac;
}

interface ChatPollWidgetProps {
  poll: DggPoll;
  playheadMs: number;
  assets: DggAssetMaps | null;
  onDismiss: () => void;
}

export const ChatPollWidget = memo(function ChatPollWidget({
  poll,
  playheadMs,
  assets,
  onDismiss,
}: ChatPollWidgetProps) {
  const isClosed = playheadMs >= poll.endMs;
  const durationMs = Math.max(1000, poll.endMs - poll.startMs);
  const elapsedMs = Math.max(0, Math.min(durationMs, playheadMs - poll.startMs));
  const remainingMs = Math.max(0, poll.endMs - playheadMs);
  const remainingPct = Math.min(100, Math.max(0, (remainingMs / durationMs) * 100));

  const curves = useMemo(
    () => buildVoteCurves(poll.id, poll.options.length),
    [poll.id, poll.options.length]
  );

  // Quantize to ~400ms batches while open so vote bars pulse smoothly like real DGG updates
  const quantizedProgress = isClosed ? 1 : Math.floor(elapsedMs / 400) * (400 / durationMs);

  const displayedVotes = poll.options.map((_, idx) => {
    const finalVotes = poll.votes[idx] ?? 0;
    if (isClosed) return finalVotes;
    if (finalVotes <= 0) return 0;
    return Math.min(finalVotes, Math.round(finalVotes * sampleCurve(curves[idx], quantizedProgress)));
  });

  const displayedTotal = isClosed
    ? poll.totalVotes > 0
      ? poll.totalVotes
      : displayedVotes.reduce((a, b) => a + b, 0)
    : displayedVotes.reduce((a, b) => a + b, 0);

  const maxVotes = displayedVotes.reduce((m, v) => (v > m ? v : m), 0);

  const headerLabel = poll.weighted
    ? poll.startedBy
      ? `Weighted poll by ${poll.startedBy}`
      : 'Weighted poll'
    : poll.startedBy
      ? `Poll by ${poll.startedBy}`
      : 'Poll';

  const optCount = poll.options.length;
  const isDense = optCount >= 4;
  const isGrid = optCount >= 6;

  return (
    <div
      data-dense={isDense || undefined}
      className={`poll-widget m-1 rounded-[4px] bg-zinc-200 dark:bg-[#2f2f2f] text-zinc-900 dark:text-[#dedede] shadow-md shrink-0 flex flex-col min-h-0 max-h-[50%] overflow-hidden ${
        isDense
          ? 'px-2.5 py-1.5 text-[12px] max-lg:px-2 max-lg:py-1 max-lg:text-[11.5px]'
          : 'px-3 py-2 max-lg:px-2.5 max-lg:py-1.5 text-[13px] max-lg:text-[12px]'
      }`}
    >
      <div className={`poll-header flex flex-col w-full shrink-0 ${isDense ? 'mb-1.5' : 'mb-2 max-lg:mb-1.5'}`}>
        <div className="flex items-center justify-between gap-2 w-full">
          <div className="poll-meta flex items-center justify-between gap-2 flex-1 min-w-0 opacity-60 dark:opacity-50 text-[11px] max-lg:text-[10.5px] leading-tight">
            <span className="truncate">{headerLabel}</span>
            <span
              className="tabular-nums shrink-0 mr-1"
              title={isClosed ? 'Final archived votes' : 'Simulated live vote pace (final counts are exact)'}
            >
              {displayedTotal.toLocaleString()} {displayedTotal === 1 ? 'vote' : 'votes'}
            </span>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            className="opacity-50 hover:opacity-100 p-0.5 cursor-pointer shrink-0 transition-opacity"
            title="Close poll"
            aria-label="Close poll"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="poll-question font-bold leading-snug break-words line-clamp-2 mt-0.5">
          <MessageText
            text={poll.question}
            assets={assets}
            knownNicks={EMPTY_NICKS}
            authorNick={poll.startedBy}
            interactive={false}
          />
        </div>
      </div>

      <div
        className={`poll-options flex-1 min-h-0 overflow-y-auto dgg-scroll ${
          isGrid
            ? 'grid grid-cols-2 gap-1'
            : isDense
              ? 'space-y-1'
              : 'space-y-1.5 max-lg:space-y-1'
        }`}
      >
        {poll.options.map((opt, idx) => {
          const votes = displayedVotes[idx];
          const pct = displayedTotal > 0 ? Math.round((votes / displayedTotal) * 100) : 0;
          const isWinner = isClosed && maxVotes > 0 && votes === maxVotes;

          const barColor = isClosed
            ? isWinner
              ? 'bg-[#4c7c42]'
              : 'bg-zinc-400 dark:bg-[#333333]'
            : 'bg-[#850000]';

          return (
            <div
              key={`${poll.id}-${idx}`}
              className={`poll-option rounded-[5px] bg-white dark:bg-[#222222] ${
                isDense ? 'px-2 py-1 max-lg:py-0.5' : 'px-2 py-1'
              }`}
            >
              <div className="poll-info flex items-start gap-1.5 min-w-0">
                <span className="poll-number rounded-[3px] px-0.5 text-[11px] max-lg:text-[10.5px] font-bold leading-snug shrink-0">
                  {idx + 1}
                </span>
                <span
                  className={`poll-text flex-1 min-w-0 font-medium leading-snug break-words ${
                    isDense
                      ? 'text-[11.5px] max-lg:text-[11px]'
                      : 'text-[12px] max-lg:text-[11.5px]'
                  }`}
                >
                  <MessageText
                    text={opt}
                    assets={assets}
                    knownNicks={EMPTY_NICKS}
                    authorNick={poll.startedBy}
                    interactive={false}
                  />
                </span>
                <span
                  className={`poll-count font-medium leading-snug tabular-nums whitespace-nowrap shrink-0 ${
                    isDense ? 'text-[11px] max-lg:text-[10.5px]' : 'text-[11.5px] max-lg:text-[11px]'
                  }`}
                >
                  {pct}% ({votes})
                </span>
              </div>

              <div
                className={`poll-track w-full overflow-hidden bg-zinc-200 dark:bg-[#111111] rounded-[3px] mt-1 ${
                  isDense ? 'h-[6px] max-lg:h-[5px]' : 'h-[7px] max-lg:h-[6px]'
                }`}
              >
                <div
                  data-state={isClosed ? (isWinner ? 'won' : 'lost') : 'open'}
                  className={`poll-bar h-full rounded-[3px] transition-[width,background-color] duration-700 ease-out shadow-[1px_1px_3px_rgba(0,0,0,0.1)] ${barColor}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <div
        className={`poll-footer shrink-0 flex items-center text-[11px] max-lg:text-[10.5px] text-zinc-600 dark:text-[#999999] ${
          isDense ? 'mt-1.5' : 'mt-2 max-lg:mt-1.5'
        }`}
      >
        {isClosed ? (
          <span>Poll ended</span>
        ) : (
          <div className="poll-time w-full bg-zinc-300 dark:bg-[#222222] overflow-hidden p-[2px] rounded-[5px]">
            <div
              className="h-[4px] bg-[#0079bf] rounded-[3px] shadow-[1px_1px_3px_rgba(0,0,0,0.1)] transition-[width] duration-200 linear"
              style={{ width: `${remainingPct}%` }}
            />
          </div>
        )}
      </div>
    </div>
  );
});
