import { Fragment } from 'react';
import { TV_CHAT_ANCHOR_RING, type TvChatLayoutSettings } from './tvChatLayout';

/** Which keys do what while the viewer moves and resizes chat. */
export function TvChatEditGuide({ layout, chatSide, precise }: {
  layout: TvChatLayoutSettings;
  chatSide: 'left' | 'right';
  /** The arrows change width and height instead of position and size. */
  precise: boolean;
}) {
  const overlay = layout.mode === 'overlay';
  const place = overlay
    ? TV_CHAT_ANCHOR_RING.find((a) => a.key === layout.anchor)?.label ?? 'Right Edge'
    : chatSide === 'left' ? 'Left Sidebar' : 'Right Sidebar';
  const keys = overlay
    ? [
        ['◀ ▶', precise ? 'Width' : 'Position'],
        ['▲ ▼', precise ? 'Height' : 'Size'],
        ['OK', precise ? 'Back to position and size' : 'Set width and height'],
        ['Menu', 'Background'],
        ['Back', 'Done'],
      ]
    : [
        ['◀ ▶', 'Side'],
        ['▲ ▼', 'Width'],
        ['OK', 'Done'],
      ];
  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center">
      <div className="rounded-3xl bg-menu px-7 py-5 text-white shadow-2xl">
        <div className="text-2xl font-extrabold tracking-tight">Modify Chat</div>
        <div className="text-sm text-zinc-300 tabular-nums">
          {place} · W {layout.sizePct}%
          {overlay && ` × H ${layout.heightPct}% · Background ${layout.overlayOpacityPct}%`}
        </div>
        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-5 gap-y-2">
          {keys.map(([key, what]) => (
            <Fragment key={key}>
              <dt className="font-bold text-sky-200">{key}</dt>
              <dd>{what}</dd>
            </Fragment>
          ))}
        </dl>
      </div>
    </div>
  );
}
