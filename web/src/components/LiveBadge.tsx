import './live-badge.css';

/** Marks a stream that is running right now. */
export function LiveBadge({ className = '' }: { className?: string }) {
  return <span className={`live-badge ${className}`}>LIVE</span>;
}
