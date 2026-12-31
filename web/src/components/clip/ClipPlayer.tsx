import { forwardRef, lazy, Suspense } from 'react';
import { Loader2 } from 'lucide-react';
import type { VODDetail } from '../../api/client';
import type { ClipRange } from '../../lib/clip';
import { resolvePlaybackSource } from '../../lib/playbackSource';
import { importKickHlsPlayer } from '../../lib/preload';
import { WithoutActivity } from '../player/ChatActivity';
import type { PlayerHandle } from '../player/types';
import { YouTubePlayer } from '../player/YouTubePlayer';

const KickHlsPlayer = lazy(() => importKickHlsPlayer().then((m) => ({ default: m.KickHlsPlayer })));

interface ClipPlayerProps {
  vod: VODDetail;
  preferKick: boolean;
  initialTimeSec: number;
  range?: ClipRange;
  hideTimeline?: boolean;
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
  return (
    <WithoutActivity>
      {useKickPlayer ? (
        <Suspense
          fallback={
            <div className="w-full h-full max-lg:portrait:h-auto max-lg:portrait:aspect-video flex items-center justify-center bg-black">
              <Loader2 className="w-6 h-6 text-zinc-400 animate-spin" />
            </div>
          }
        >
          <KickHlsPlayer
            {...player}
            ref={ref}
            externalId={kickUUID}
            playbackUrl={kickPlaybackUrl}
            posterUrl={vod.linkedKick?.thumbnailUrl || vod.thumbnailUrl}
          />
        </Suspense>
      ) : (
        <YouTubePlayer {...player} ref={ref} externalId={vod.externalId} />
      )}
    </WithoutActivity>
  );
});
