import type { ReactNode } from 'react';

const solid = { fill: 'currentColor' } as const;

/** One family of round, thick icons that sit well next to the eye. */
const SHAPES = {
  pin: (
    <>
      <path d="M12 16.5v5" />
      <path d="M8.6 3h6.8M9.6 3v6.6L6 13.4v3.1h12v-3.1l-3.6-3.8V3" />
    </>
  ),
  play: <path d="M8 5.6v12.8L18.4 12z" {...solid} />,
  pause: <path d="M8.4 6v12M15.6 6v12" strokeWidth="4" />,
  back10: (
    <>
      <path d="M6.3 5.6A9 9 0 1 0 12 3" />
      <path d="M12.4 .7v4.6L8.6 3z" {...solid} strokeWidth="1.2" />
      <RingText text="10" />
    </>
  ),
  forward10: (
    <>
      <path d="M17.7 5.6A9 9 0 1 1 12 3" />
      <path d="M11.6 .7v4.6L15.4 3z" {...solid} strokeWidth="1.2" />
      <RingText text="10" />
    </>
  ),
  back60: (
    <>
      <path d="M6.3 5.6A9 9 0 1 0 12 3" />
      <path d="M12.4 .7v4.6L8.6 3z" {...solid} strokeWidth="1.2" />
      <RingText text="1m" />
    </>
  ),
  forward60: (
    <>
      <path d="M17.7 5.6A9 9 0 1 1 12 3" />
      <path d="M11.6 .7v4.6L15.4 3z" {...solid} strokeWidth="1.2" />
      <RingText text="1m" />
    </>
  ),
  volume: (
    <>
      <path d="M4 9.8v4.4h3.4L12 18V6L7.4 9.8z" {...solid} />
      <path d="M16 9.2a4.2 4.2 0 0 1 0 5.6M18.8 6.6a8 8 0 0 1 0 10.8" />
    </>
  ),
  volumeLow: (
    <>
      <path d="M4 9.8v4.4h3.4L12 18V6L7.4 9.8z" {...solid} />
      <path d="M16 9.2a4.2 4.2 0 0 1 0 5.6" />
    </>
  ),
  muted: (
    <>
      <path d="M4 9.8v4.4h3.4L12 18V6L7.4 9.8z" {...solid} />
      <path d="m16 9.5 5 5M21 9.5l-5 5" />
    </>
  ),
  settings: (
    <>
      <path d="M4 8h7M17 8h3M4 16h3M13 16h7" />
      <circle cx="14" cy="8" r="2.6" {...solid} />
      <circle cx="10" cy="16" r="2.6" {...solid} />
    </>
  ),
  chatSettings: (
    <>
      <path d="M4 8h7M17 8h3M4 16h3M13 16h7" />
      <circle cx="14" cy="8" r="2.6" />
      <circle cx="10" cy="16" r="2.6" />
    </>
  ),
  theater: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="3.5" />
      <path d="M8 12H6.8M17.2 12H16" />
    </>
  ),
  theaterOff: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="3.5" />
      <path d="M15 6v12" />
    </>
  ),
  fullscreen: <path d="M4 9V7a3 3 0 0 1 3-3h2M15 4h2a3 3 0 0 1 3 3v2M20 15v2a3 3 0 0 1-3 3h-2M9 20H7a3 3 0 0 1-3-3v-2" />,
  subtitles: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="4" />
      <path d="M7.5 14.5h4M15 14.5h1.5M7.5 10.5H9M12.5 10.5h4" />
    </>
  ),
  heatmap: <path d="M3 18c3 0 3-7 5.5-7s2 3.5 4 3.5S15 5 17 5s2 13 4 13z" {...solid} />,
  speed: <path d="M4.5 17a8.5 8.5 0 1 1 15 0M12 14l3.5-4.5" />,
  quality: (
    <>
      <path d="M12 3.5 20 8l-8 4.5L4 8z" />
      <path d="m4 12.5 8 4.5 8-4.5M4 16.5 12 21l8-4.5" />
    </>
  ),
  audio: (
    <>
      <path d="M4 15v-2.5a8 8 0 0 1 16 0V15" />
      <path d="M5 14v4.5M19 14v4.5" strokeWidth="4.2" />
    </>
  ),
  pip: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="4" />
      <rect x="12" y="11.5" width="5.5" height="4" rx="1" {...solid} />
    </>
  ),
  controls: (
    <>
      <path d="M4 8h16" />
      <rect x="4" y="13" width="16" height="6" rx="3" />
    </>
  ),
  clip: (
    <>
      <circle cx="6.5" cy="7" r="2.8" />
      <circle cx="6.5" cy="17" r="2.8" />
      <path d="M9 8.6 20 17M9 15.4 20 7" />
    </>
  ),
  share: <path d="M12 15V4M8 7.5 12 3.8l4 3.7M5 12v5a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3v-5" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  more: <path d="M5.5 12h.01M12 12h.01M18.5 12h.01" strokeWidth="4" />,
  sheet: (
    <>
      <rect x="4" y="3.5" width="16" height="17" rx="3.5" />
      <path d="M8 9h8M8 13h8M8 17h4" />
    </>
  ),
  external: <path d="M13 4h7v7M20 4l-9 9M18 14v3a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3h3" />,
  otherSide: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="4" />
      <path d="M14.5 5v14M10.5 9.5 8 12l2.5 2.5" />
    </>
  ),
  palette: (
    <>
      <path d="M12 20.8A8.8 8.8 0 1 1 20.8 12c0 2.6-1.9 4.1-4.2 4.1h-1.9a1.7 1.7 0 0 0-1.3 2.8c.7.9 0 1.9-1.4 1.9z" />
      <path d="M7.4 12.6h.01M9.3 8.3h.01M14 7.5h.01M17 11h.01" strokeWidth="2.7" />
    </>
  ),
  noRoundCorners: (
    <g strokeWidth="2">
      <circle cx="12" cy="12" r="10" />
      <path d="M8 17v-5.5A3.5 3.5 0 0 1 11.5 8H17M4.9 4.9l14.2 14.2" />
    </g>
  ),
  bug: <path d="M8 9.5a4 4 0 0 1 8 0V15a4 4 0 0 1-8 0zM8 12H4M20 12h-4M8.5 8 5.5 5.5M15.5 8l3-2.5M8.5 16l-3 2.5M15.5 16l3 2.5" />,
  list: (
    <>
      <path d="M9 6h11M9 12h11M9 18h11" />
      <path d="M4 6h.01M4 12h.01M4 18h.01" strokeWidth="2.6" />
    </>
  ),
  previous: <path d="m14.5 6-6 6 6 6" />,
  next: <path d="m9.5 6 6 6-6 6" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  hourglass: (
    <>
      <path d="M6 3h12M6 21h12" />
      <path d="M7.5 3v3.5L12 12l4.5-5.5V3M7.5 21v-3.5L12 12l4.5 5.5V21" />
    </>
  ),
  find: (
    <>
      <circle cx="10.8" cy="10.8" r="6.3" />
      <path d="m15.6 15.6 4.4 4.4" />
    </>
  ),
} satisfies Record<string, ReactNode>;

function RingText({ text }: { text: string }) {
  return (
    <text
      x="12"
      y="15.7"
      textAnchor="middle"
      fill="currentColor"
      stroke="none"
      fontSize="9.5"
      fontWeight="800"
      letterSpacing="-.4"
      fontFamily="Gabarito, ui-sans-serif, system-ui, sans-serif"
    >
      {text}
    </text>
  );
}

export type IconName = keyof typeof SHAPES;

export function Icon({ name, className = 'w-6 h-6' }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      {SHAPES[name]}
    </svg>
  );
}
