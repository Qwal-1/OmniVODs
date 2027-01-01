import { forwardRef, lazy, Suspense } from 'react';
import type { VODDetail } from '../../api/client';
import type { ClipRange } from '../../lib/clip';
import { resolvePlaybackSource } from '../../lib/playbackSource';
import { importKickHlsPlayer } from '../../lib/preload';
import { WithoutActivity } from '../player/ChatActivity';
import { KickPlayerFallback } from '../player/PlayerScreens';
import type { PlayerHandle } from '../player/types';
import { YouTubePlayer } from '../player/YouTubePlayer';

const KickHlsPlayer = lazy(() => importKickHlsPlayer().then((m) => ({ default: m.KickHlsPlayer })));

interface ClipPlayerProps {
  vod: VODDetail;
  preferKick: boolean;
  initialTimeSec: number;
  range?: ClipRange;
  hideTimeline?: boolean;
  shortcutsDisabled?: boolean;
  onTimeUpdate: (sec: number, playing: boolean) => void;
  onDuration?: (sec: number) => void;
  onUnavailable?: () => void;
}

/** The VOD's normal player, without the parts that only make sense for the whole VOD. */
export const ClipPlayer = forwardRef<PlayerHandle, ClipPlayerProps>(function ClipPlayer(
  { vod, preferKick, ...player },
  ref
) {
  const { useKickPlayer, kickUUID, kickPlaybackUrl } = resolvePlaybackSource(vod, preferKick);
  const posterUrl = vod.linkedKick?.thumbnailUrl || vod.thumbnailUrl;
  return (
    <WithoutActivity>
      {useKickPlayer ? (
        <Suspense fallback={<KickPlayerFallback posterUrl={posterUrl} />}>
          <KickHlsPlayer
            {...player}
            ref={ref}
            externalId={kickUUID}
            playbackUrl={kickPlaybackUrl}
            posterUrl={posterUrl}
          />
        </Suspense>
      ) : (
        <YouTubePlayer {...player} ref={ref} externalId={vod.externalId} posterUrl={vod.thumbnailUrl} />
      )}
    </WithoutActivity>
  );
});
