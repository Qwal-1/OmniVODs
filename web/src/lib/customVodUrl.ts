import type { VOD, VODDetail } from '../api/client';

export function buildVodPath(
  vod: Pick<VOD, 'id' | 'source' | 'externalId' | 'kickVodId'> & { linkedKick?: { uuid: string } },
  preferKick = false
): string {
  const kickUUID = vod.linkedKick?.uuid || vod.kickVodId || (vod.source === 'kick' ? vod.externalId : '');
  if (preferKick && kickUUID) {
    return `/watch/kick/${encodeURIComponent(kickUUID)}`;
  }
  if (vod.source === 'youtube' && vod.externalId) {
    return `/watch/youtube/${encodeURIComponent(vod.externalId)}`;
  }
  if (vod.source === 'kick' && vod.externalId) {
    return `/watch/kick/${encodeURIComponent(vod.externalId)}`;
  }
  return `/watch/${encodeURIComponent(vod.id)}`;
}

export function buildVodPathFromId(vodId: string): string {
  if (vodId.startsWith('yt:')) {
    return `/watch/youtube/${encodeURIComponent(vodId.slice(3))}`;
  }
  if (vodId.startsWith('kick:')) {
    return `/watch/kick/${encodeURIComponent(vodId.slice(5))}`;
  }
  return `/watch/${encodeURIComponent(vodId)}`;
}

export function resolveLibraryVodFromRoute(
  source?: string,
  externalId?: string
): { apiId: string; routePreferKick: boolean } | null {
  if (!source || !externalId) return null;
  switch (source.toLowerCase()) {
    case 'youtube':
    case 'yt':
      return { apiId: `yt:${externalId}`, routePreferKick: false };
    case 'kick':
      return { apiId: `kick:${externalId}`, routePreferKick: true };
    default:
      return null;
  }
}

export function buildCustomVodPath(vod: VODDetail, rawUrl: string, startMs?: number): string {
  const sp = new URLSearchParams();
  if (startMs) sp.set('startMs', String(startMs));

  let basePath = '/watch/custom';
  if (vod.source === 'youtube' && vod.externalId) {
    basePath = `/watch/custom/youtube/${encodeURIComponent(vod.externalId)}`;
  } else if (vod.source === 'kick' && vod.externalId && !vod.externalId.startsWith('hls-')) {
    basePath = `/watch/custom/kick/${encodeURIComponent(vod.externalId)}`;
  } else if (vod.source === 'twitch' && vod.externalId) {
    basePath = `/watch/custom/twitch/${encodeURIComponent(vod.externalId)}`;
  } else if (vod.source === 'rumble' && vod.externalId) {
    basePath = `/watch/custom/rumble/${encodeURIComponent(vod.externalId)}`;
  } else {
    sp.set('url', rawUrl);
  }

  const qs = sp.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

export function resolveCustomUrlFromRoute(
  source?: string,
  externalId?: string,
  queryUrl?: string | null
): string | null {
  if (source && externalId) {
    const safeId = encodeURIComponent(externalId);
    switch (source.toLowerCase()) {
      case 'youtube':
      case 'yt':
        return `https://youtu.be/${safeId}`;
      case 'kick':
        return `https://kick.com/destiny/videos/${safeId}`;
      case 'twitch':
        return `https://www.twitch.tv/videos/${safeId}`;
      case 'rumble':
        return `https://rumble.com/embed/${safeId}/`;
    }
  }
  return queryUrl || null;
}
