import { useRef, type HTMLAttributes } from 'react';
import { useAppear, type Appearance } from '../hooks/useAppear';

const MENU: Appearance = { away: { opacity: 0, transform: 'scale(0.85)' }, ms: 160, easing: 'cubic-bezier(0.25, 0.9, 0.3, 1.15)' };

/** A menu that unfolds from its button and folds back. `transform-origin` says where the button is. */
export function Menu(props: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement | null>(null);
  useAppear(ref, MENU);
  return <div {...props} ref={ref} />;
}
