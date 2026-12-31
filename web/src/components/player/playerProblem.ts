import Hls, { type ErrorData } from 'hls.js';

/** Why a video can't be played, as far as the viewer needs to know. */
export type PlayerProblem = 'load' | 'gone' | 'unsupported';

/** True when the recording itself is missing, so that asking again is no use. */
export function isGone(data: ErrorData): boolean {
  return data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR && [403, 404, 410].includes(data.response?.code ?? 0);
}

export function toPlayerProblem(data: ErrorData): PlayerProblem {
  if (isGone(data)) return 'gone';
  return data.type === Hls.ErrorTypes.MEDIA_ERROR ? 'unsupported' : 'load';
}

/** What to tell the viewer about a Kick video. */
export function kickProblemText(problem: PlayerProblem, isLive: boolean): { title: string; text: string } {
  const what = isLive ? 'stream' : 'recording';
  switch (problem) {
    case 'gone':
      return {
        title: `This Kick ${what} is no longer available`,
        text: isLive ? 'The stream may have ended.' : 'Kick only keeps recordings for a while.',
      };
    case 'unsupported':
      return { title: "Your browser can't play this video", text: 'Try again, or use another browser.' };
    default:
      return {
        title: `The Kick ${what} couldn't be loaded`,
        text: 'Check your connection, or try again in a moment.',
      };
  }
}
