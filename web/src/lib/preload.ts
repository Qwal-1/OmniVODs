import { ensureEmotesStylesheet } from '../components/chat/dggAssets';

export const importWatchPage = () => import('../pages/WatchPage');
export const importChatOnlyPage = () => import('../pages/ChatOnlyPage');
export const importKickHlsPlayer = () => import('../components/player/KickHlsPlayer');
export const importChatOnlyModal = () => import('../components/chat/ChatOnlyModal');
export const importCustomVODModal = () => import('../components/CustomVODModal');
export const importSearchSyntaxModal = () => import('../components/SearchSyntaxModal');
export const importAdminStatsModal = () => import('../components/AdminStatsModal');

type NetworkInformationLike = {
  saveData?: boolean;
};

let backgroundPreloadScheduled = false;

/**
 * Quietly prefetches secondary routes, modals, HLS player, and emotes CSS once
 * the initial page is idle so subsequent navigation feels instantaneous.
 * AdminStatsModal stays strictly on-demand so regular users never download it.
 */
export function scheduleBackgroundPreload(): void {
  if (backgroundPreloadScheduled || typeof window === 'undefined') return;
  const nav = navigator as Navigator & { connection?: NetworkInformationLike };
  if (nav.connection?.saveData) return;
  backgroundPreloadScheduled = true;

  const runPreload = () => {
    ensureEmotesStylesheet();
    void Promise.allSettled([
      importWatchPage(),
      importChatOnlyPage(),
      importChatOnlyModal(),
      importCustomVODModal(),
      importSearchSyntaxModal(),
    ]).then(() => {
      void importKickHlsPlayer().catch(() => undefined);
    });
  };

  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(runPreload, { timeout: 2500 });
  } else {
    window.setTimeout(runPreload, 1200);
  }
}
