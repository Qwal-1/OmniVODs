import { useEffect, useId, useRef } from 'react';
import { animateBrandEye } from './brandEye';
import { ALMOND, LOW_LID, TEARS } from './Eye';
import './brand-eye.css';

function BrandEye({ className }: { className: string }) {
  const clipId = `eye-${useId().replace(/:/g, '')}`;
  const ref = useRef<SVGSVGElement | null>(null);

  useEffect(() => (ref.current ? animateBrandEye(ref.current) : undefined), []);

  return (
    <svg ref={ref} viewBox="0 0 140 100" fill="none" className={`brand-eye ${className}`} aria-hidden="true">
      <clipPath id={clipId}>
        <path d={ALMOND} />
      </clipPath>
      <path d={ALMOND} fill="#fff" />
      <g clipPath={`url(#${clipId})`}>
        <g className="eye-pupil">
          <circle cx="70" cy="50" r="33" className="fill-eye-iris" />
          <circle cx="70" cy="50" r="17" className="brand-pupil fill-eye-line" />
          <circle cx="82" cy="38" r="7" fill="#fff" />
        </g>
        <path d={TEARS} className="brand-pool fill-eye-tear" fillOpacity="0.85" />
        <path d={LOW_LID} className="brand-low fill-eye-lid stroke-eye-line" strokeWidth="6" />
        <path d="M-5-70H145V24Q70 44-5 24Z" className="brand-lid fill-eye-lid stroke-eye-line" strokeWidth="6" />
      </g>
      <path d={ALMOND} className="stroke-eye-line" strokeWidth="7" strokeLinejoin="round" />
      <path
        d="M106 74C114 88 118 94 118 101A12 12 0 0 1 94 101C94 94 98 88 106 74Z"
        className="brand-drop fill-eye-tear stroke-eye-line"
        strokeWidth="4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The logo: an eye that watches along, and the name. */
export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className={`inline-flex items-center shrink-0 text-zinc-900 dark:text-white ${compact ? 'gap-2' : 'gap-2.5 max-sm:gap-1.5'}`}>
      <BrandEye className={compact ? 'w-10 h-7 max-lg:landscape:w-8 max-lg:landscape:h-6' : 'w-[84px] h-[60px] max-sm:w-[50px] max-sm:h-9'} />
      <span className={`font-extrabold leading-none tracking-tight ${compact ? 'text-base max-sm:sr-only' : 'text-[30px] max-sm:text-xl'}`}>
        OmniVODs
      </span>
    </span>
  );
}
