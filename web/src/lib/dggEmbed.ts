export type DggEmbedPlatform =
  | 'youtube'
  | 'kick'
  | 'kick-vod'
  | 'twitch'
  | 'twitch-vod'
  | 'twitch-clip'
  | 'rumble'
  | 'odysee'
  | 'vimeo'
  | 'facebook'
  | 'angelthump'
  | 'linkers';

export interface ParsedDggEmbed {
  platform: DggEmbedPlatform;
  slug: string;
  label: string;
  embedUrl: string;
  key: string; // e.g. "linkers/destiny", "kick/anythingelse"
}

export const PLATFORM_LABELS: Record<DggEmbedPlatform, string> = {
  youtube: 'YouTube',
  kick: 'Kick',
  'kick-vod': 'Kick VOD',
  twitch: 'Twitch',
  'twitch-vod': 'Twitch VOD',
  'twitch-clip': 'Twitch Clip',
  rumble: 'Rumble',
  odysee: 'Odysee',
  vimeo: 'Vimeo',
  facebook: 'Facebook',
  angelthump: 'AngelThump',
  linkers: 'Linkers',
};

export function normalizeDggPlatform(raw: string): DggEmbedPlatform | null {
  const map: Record<string, DggEmbedPlatform> = {
    youtube: 'youtube',
    yt: 'youtube',
    kick: 'kick',
    'kick-vod': 'kick-vod',
    twitch: 'twitch',
    'twitch-vod': 'twitch-vod',
    'twitch-clip': 'twitch-clip',
    rumble: 'rumble',
    odysee: 'odysee',
    vimeo: 'vimeo',
    facebook: 'facebook',
    fb: 'facebook',
    angelthump: 'angelthump',
    linkers: 'linkers',
  };
  return map[raw.trim().toLowerCase()] ?? null;
}

export function buildDggEmbedUrl(platform: DggEmbedPlatform, slug: string): string {
  const clean = slug.trim().replace(/^\/+|\/+$/g, '');
  const host = typeof window !== 'undefined' ? window.location.hostname : 'omnivods.com';
  switch (platform) {
    case 'youtube': {
      const origin = typeof window !== 'undefined' ? `&origin=${encodeURIComponent(window.location.origin)}` : '';
      return `https://www.youtube.com/embed/${encodeURIComponent(clean)}?autoplay=1&mute=0&playsinline=1&rel=0&controls=0&disablekb=1&fs=0&iv_load_policy=3&enablejsapi=1${origin}`;
    }
    case 'kick':
      return `https://player.kick.com/${encodeURIComponent(clean)}?autoplay=true&muted=false`;
    case 'kick-vod': {
      const parts = clean.split('/').filter(Boolean);
      const uuid = parts[parts.length - 1] || clean;
      return `https://player.kick.com/video/${encodeURIComponent(uuid)}?autoplay=true&muted=false`;
    }
    case 'twitch':
      return `https://player.twitch.tv/?channel=${encodeURIComponent(clean)}&parent=${encodeURIComponent(host)}&autoplay=true&muted=false`;
    case 'twitch-vod':
      return `https://player.twitch.tv/?video=${encodeURIComponent(clean)}&parent=${encodeURIComponent(host)}&autoplay=true&muted=false`;
    case 'twitch-clip':
      return `https://clips.twitch.tv/embed?clip=${encodeURIComponent(clean)}&parent=${encodeURIComponent(host)}&autoplay=true&muted=false`;
    case 'rumble':
      return `https://rumble.com/embed/${encodeURIComponent(clean)}/?pub=4`;
    case 'odysee':
      return `https://odysee.com/$/embed/${clean}`;
    case 'vimeo':
      return `https://player.vimeo.com/video/${encodeURIComponent(clean)}?autoplay=1&muted=0`;
    case 'facebook':
      return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(
        clean.startsWith('http') ? clean : `https://www.facebook.com/${clean}`
      )}&width=1920&height=1080&autoplay=true&muted=false`;
    case 'angelthump':
      return `https://player.angelthump.com/?channel=${encodeURIComponent(clean)}`;
    case 'linkers':
      return `https://linkers.ooo/streaming/embed/player/${encodeURIComponent(clean)}?autoplay=1&muted=0`;
  }
}

export function makeDggEmbed(platform: DggEmbedPlatform, slug: string, label?: string): ParsedDggEmbed {
  const clean = slug.trim().replace(/^\/+|\/+$/g, '');
  return {
    platform,
    slug: clean,
    label: label || `${PLATFORM_LABELS[platform]} / ${clean}`,
    embedUrl: buildDggEmbedUrl(platform, clean),
    key: `${platform}/${clean}`,
  };
}

/**
 * Parses either DGG shorthand (`#linkers/movie`, `#angelthump/chan`, `#kick/destiny`,
 * `#twitch/esl_csgo`, `#twitch-vod/123`, `#youtube/id`, `#rumble/id`, etc.) or a full stream URL.
 */
export function parseDggEmbedInput(raw: string): ParsedDggEmbed | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 1) DGG shorthand: #platform/slug or platform/slug (also handles /bigscreen#platform/slug)
  const hashClean = trimmed.replace(/^.*\/bigscreen#/i, '').replace(/^#/, '');
  const slashIdx = hashClean.indexOf('/');
  if (!/^https?:\/\//i.test(hashClean) && slashIdx > 0) {
    const platform = normalizeDggPlatform(hashClean.slice(0, slashIdx));
    const slug = hashClean.slice(slashIdx + 1).trim();
    if (platform && slug) {
      return makeDggEmbed(platform, slug);
    }
  }

  // 2) Full URL
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const parts = url.pathname.split('/').filter(Boolean);

    if (host === 'linkers.ooo' || host.endsWith('.linkers.ooo')) {
      const slug = parts[parts.length - 1];
      if (slug) return makeDggEmbed('linkers', slug);
    }
    if (host === 'angelthump.com' || host === 'player.angelthump.com') {
      const ch = url.searchParams.get('channel') || parts[0];
      if (ch) return makeDggEmbed('angelthump', ch);
    }
    if (host === 'youtu.be' && parts[0]) {
      return makeDggEmbed('youtube', parts[0]);
    }
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      const v = url.searchParams.get('v');
      if (v) return makeDggEmbed('youtube', v);
      if ((parts[0] === 'live' || parts[0] === 'embed' || parts[0] === 'shorts') && parts[1]) {
        return makeDggEmbed('youtube', parts[1]);
      }
    }
    if (host === 'kick.com' || host === 'player.kick.com') {
      if (parts[0] && parts[1] === 'videos' && parts[2]) {
        return makeDggEmbed('kick-vod', `${parts[0]}/${parts[2]}`);
      }
      if (parts[0]) return makeDggEmbed('kick', parts[0]);
    }
    if (host === 'clips.twitch.tv' && parts[0]) {
      return makeDggEmbed('twitch-clip', parts[0]);
    }
    if (host === 'twitch.tv' || host === 'm.twitch.tv' || host === 'player.twitch.tv') {
      if (parts[0] === 'videos' && parts[1]) {
        return makeDggEmbed('twitch-vod', parts[1]);
      }
      if (parts[1] === 'clip' && parts[2]) {
        return makeDggEmbed('twitch-clip', parts[2]);
      }
      const ch = url.searchParams.get('channel') || parts[0];
      if (ch) return makeDggEmbed('twitch', ch);
    }
    if (host === 'rumble.com') {
      if (parts[0] === 'embed' && parts[1]) return makeDggEmbed('rumble', parts[1]);
      if (parts[0]) return makeDggEmbed('rumble', parts[0].split('-')[0]);
    }
    if (host === 'odysee.com' && parts.length > 0) {
      return makeDggEmbed('odysee', parts.join('/'));
    }
    if ((host === 'vimeo.com' || host === 'player.vimeo.com') && parts.length > 0) {
      const id = parts[parts.length - 1];
      if (/^\d+$/.test(id)) return makeDggEmbed('vimeo', id);
    }
    if (host.endsWith('facebook.com')) {
      return makeDggEmbed('facebook', url.toString(), 'Facebook Live');
    }
  } catch {
    // not a URL
  }

  return null;
}
