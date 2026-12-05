import { useId } from 'react';

export function OmniVodsLogo({ className = 'w-7 h-7' }: { className?: string }) {
  const uid = useId().replace(/:/g, '');
  const bgId = `omni-bg-${uid}`;
  const accentId = `omni-accent-${uid}`;

  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={bgId} x1="4" y1="4" x2="60" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#172030" />
          <stop offset="100%" stopColor="#0b0e14" />
        </linearGradient>
        <linearGradient id={accentId} x1="10" y1="10" x2="54" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#0284c7" />
        </linearGradient>
      </defs>
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="15"
        fill={`url(#${bgId})`}
        stroke="#38bdf8"
        strokeOpacity="0.35"
        strokeWidth="2"
      />
      <path
        d="M9.5 32C15 21 22.8 16.5 32 16.5C41.2 16.5 49 21 54.5 32C49 43 41.2 47.5 32 47.5C22.8 47.5 15 43 9.5 32Z"
        stroke={`url(#${accentId})`}
        strokeWidth="4.2"
        strokeLinejoin="round"
      />
      <circle cx="32" cy="32" r="11.5" fill={`url(#${accentId})`} />
      <path
        d="M29.2 26.8C29.2 26 30.1 25.5 30.8 25.9L38.3 30.9C38.9 31.3 38.9 32.3 38.3 32.7L30.8 37.7C30.1 38.1 29.2 37.6 29.2 36.8V26.8Z"
        fill="#ffffff"
      />
    </svg>
  );
}

export function YouTubeLogo({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 20" fill="none" className={className} aria-hidden="true">
      <rect width="28" height="20" rx="5" fill="#FF0000" />
      <path d="M11.2 5.6L18.8 10L11.2 14.4V5.6Z" fill="#FFFFFF" />
    </svg>
  );
}

export function KickLogo({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect width="24" height="24" rx="5" fill="#0B0E0F" />
      <path
        d="M5 4H9.6V8.6H11.9V6.3H14.2V4H19V8.6H16.6V10.9H14.3V13.1H16.6V15.4H19V20H14.2V17.7H11.9V15.4H9.6V20H5V4Z"
        fill="#53FC18"
      />
    </svg>
  );
}

export function GitHubLogo({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
      />
    </svg>
  );
}
