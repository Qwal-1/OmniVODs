/** Whose controls the YouTube player shows. 'picking' is YouTube's, only until a quality is picked. */
export type YouTubeControls = 'ours' | 'picking' | 'youtube';

const KEY = 'omnivods.youtubeControls';

/** The viewer's lasting choice, kept in this browser. */
export function readYouTubeControls(): YouTubeControls {
  try {
    return localStorage.getItem(KEY) === 'youtube' ? 'youtube' : 'ours';
  } catch {
    return 'ours';
  }
}

export function storeYouTubeControls(next: YouTubeControls) {
  if (next === 'picking') return;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // The choice still counts until the page closes.
  }
}
