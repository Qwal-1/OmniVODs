/** Two eyelids that shut over the picture and open again, once. */
export function ClipShutter() {
  return (
    <div className="clip-shutter" aria-hidden="true">
      <svg viewBox="0 0 560 315" preserveAspectRatio="none" fill="none">
        <path d="M0 0H560V170Q280 220 0 170Z" className="fill-eye-lid" />
        <path d="M0 170Q280 220 560 170" className="stroke-eye-line" strokeWidth="9" />
      </svg>
      <svg viewBox="0 0 560 315" preserveAspectRatio="none">
        <path d="M0 170Q280 220 560 170V315H0Z" className="fill-eye-lid" />
      </svg>
    </div>
  );
}
