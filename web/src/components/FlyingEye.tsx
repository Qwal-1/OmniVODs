import { useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { EyeDrawing } from './Brand';
import { flyLogo, type LogoPage } from './logoFlight';

const pageOf = (pathname: string): LogoPage | null =>
  pathname === '/' ? 'home' : pathname.startsWith('/watch/') ? 'watch' : null;

/** The eye of the logo on its way between the homepage and the watch page. It has to come after the pages. */
export function FlyingEye() {
  const ref = useRef<HTMLDivElement | null>(null);
  const page = pageOf(useLocation().pathname);
  const shownRef = useRef(page);

  useLayoutEffect(() => {
    if (shownRef.current === page) return;
    shownRef.current = page;
    if (ref.current) flyLogo(ref.current, page);
  }, [page]);

  return (
    <div ref={ref} className="flying-eye" aria-hidden="true">
      <EyeDrawing />
    </div>
  );
}
