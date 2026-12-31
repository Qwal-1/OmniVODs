import { ExternalLink } from 'lucide-react';

const LOGO = {
  youtube: {
    name: 'YouTube',
    viewBox: '0 0 28 20',
    size: 'h-6 w-[34px]',
    path: 'M5 0h18a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H5a5 5 0 0 1-5-5V5a5 5 0 0 1 5-5ZM11.2 5.6v8.8L18.8 10Z',
  },
  kick: {
    name: 'Kick',
    viewBox: '5 4 14 16',
    size: 'h-6 w-[21px]',
    path: 'M5 4H9.6V8.6H11.9V6.3H14.2V4H19V8.6H16.6V10.9H14.3V13.1H16.6V15.4H19V20H14.2V17.7H11.9V15.4H9.6V20H5V4Z',
  },
};

/** The platform's logo in white, over a thumbnail. With a link it opens the VOD on that platform. */
export function PlatformLink({ platform, href, className = '' }: {
  platform: keyof typeof LOGO;
  href: string | null;
  className?: string;
}) {
  const { name, viewBox, size, path } = LOGO[platform];
  const logo = (
    <svg viewBox={viewBox} fill="currentColor" fillRule="evenodd" className={`${size} shrink-0`} aria-hidden="true">
      <path d={path} />
    </svg>
  );
  const look = `inline-flex p-1.5 text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.8)] ${className}`;
  if (!href) {
    return (
      <span className={look} title={name}>
        {logo}
        <span className="sr-only">{name}</span>
      </span>
    );
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={`Open VOD on ${name}`}
      aria-label={`Open VOD on ${name}`}
      className={`group/logo ${look}`}
    >
      {logo}
      <ExternalLink
        className={`absolute top-1/2 -translate-y-1/2 w-4 h-4 opacity-0 group-hover/logo:opacity-100 group-focus-visible/logo:opacity-100 transition-opacity ${
          platform === 'kick' ? 'right-full' : 'left-full'
        }`}
      />
    </a>
  );
}
