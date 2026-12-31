import type { VODDetail } from '../api/client';
import type { ChatTimeGap } from '../components/chat/ChatReplay';

type KickParts = NonNullable<NonNullable<VODDetail['linkedKick']>['parts']>;

/** Which player shows a VOD, and what the Kick player needs to load it. */
export function resolvePlaybackSource(vod: VODDetail | null, preferKick: boolean) {
  const useKickPlayer = Boolean(
    vod && (vod.source === 'kick' || (vod.source === 'rumble' && vod.playbackUrl) || (preferKick && vod.linkedKick))
  );
  const kickUUID = vod ? (vod.source === 'kick' ? vod.externalId : vod.linkedKick?.uuid ?? '') : '';
  const staticKickUrl = vod
    ? vod.source === 'kick' || vod.source === 'rumble'
      ? vod.playbackUrl
      : vod.linkedKick?.sourceUrl
    : undefined;
  const kickParts = vod?.linkedKick?.parts && vod.linkedKick.parts.length > 1 ? vod.linkedKick.parts : null;
  const kickPlaybackUrl =
    kickParts
      ? `/api/kick/stitch/manifest.m3u8?uuids=${kickParts.map((p) => encodeURIComponent(p.uuid)).join(',')}`
      : staticKickUrl ||
        (useKickPlayer && kickUUID ? `/api/kick/${encodeURIComponent(kickUUID)}/manifest.m3u8` : undefined);
  return { useKickPlayer, kickUUID, kickParts, kickPlaybackUrl };
}

/** Where a split recording was offline, so chat can skip the same time. */
export function findChatTimeGaps(kickParts: KickParts | null): ChatTimeGap[] | undefined {
  if (!kickParts || kickParts.length < 2) return undefined;
  const baseStartMs = kickParts[0].startMs;
  let cumVideoSec = 0;
  let prevExtraMs = 0;
  const gaps: ChatTimeGap[] = [];
  for (let i = 1; i < kickParts.length; i++) {
    cumVideoSec += kickParts[i - 1].durationSec;
    const expectedWallMs = baseStartMs + cumVideoSec * 1000;
    const extraMs = kickParts[i].startMs - expectedWallMs;
    const thisGapMs = extraMs - prevExtraMs;
    if (thisGapMs > 5000) {
      gaps.push({
        atVideoSec: cumVideoSec,
        extraMs,
        gapDurationSec: Math.round(thisGapMs / 1000),
        partIndex: i + 1,
        totalParts: kickParts.length,
      });
      prevExtraMs = extraMs;
    }
  }
  return gaps.length > 0 ? gaps : undefined;
}

/** How far into the joined video a link to one part of a split Kick recording starts. */
export function kickPartOffsetSec(vod: VODDetail, apiVodId: string | undefined): number {
  const parts = vod.linkedKick?.parts;
  if (!apiVodId?.startsWith('kick:') || !parts || parts.length < 2) return 0;
  const index = parts.findIndex((part) => part.uuid === apiVodId.slice(5));
  return parts.slice(0, Math.max(0, index)).reduce((sec, part) => sec + part.durationSec, 0);
}
