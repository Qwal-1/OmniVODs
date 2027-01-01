/** Carries the picture of a VOD from its card on the homepage into the player, and back. The page under it loads meanwhile. */
import { pictureIn, SLIDE, standsStill, type Box } from '../lib/motion';

const MOVE_MS = 340;
const FADE_MS = 160;
/** How old a place may be that the picture starts from. The list of VODs can come a moment after the page. */
const FRESH_MS = 600;

let left: { to: 'video' | 'card'; at: number; box: Box; radius: number; image?: HTMLImageElement; vodId?: string; kick?: boolean } | null = null;
let flight: { layer: HTMLElement; end: () => void } | null = null;

const ready = (image: HTMLImageElement | undefined): image is HTMLImageElement => Boolean(image?.complete && image.naturalWidth);
const inView = (box: Box) => box.width > 0 && box.y + box.height > 0 && box.y < window.innerHeight;

/** A card of two recordings has the picture of YouTube first, then the one of Kick. */
function pictureOf(card: Element | null | undefined, kick: boolean) {
  const images = [...(card?.querySelectorAll<HTMLImageElement>('.aspect-video img') ?? [])];
  return images[kick ? images.length - 1 : 0];
}

/** Where the picture is now, if it is still on its way. */
function midway(): { box: Box; radius: number } | null {
  if (!flight) return null;
  const { layer } = flight;
  const box = layer.getBoundingClientRect();
  const radius = parseFloat(getComputedStyle(layer).borderRadius) * (box.width / layer.offsetWidth);
  return { box, radius };
}

function fly(image: HTMLImageElement, from: { box: Box; radius: number }, to: Box, toRadius: number, hidden?: HTMLElement) {
  flight?.end();
  const layer = document.createElement('div');
  layer.className = 'flying-picture';
  layer.ariaHidden = 'true';
  const picture = image.cloneNode() as HTMLImageElement;
  picture.alt = '';
  picture.loading = 'eager';
  picture.decoding = 'sync';
  layer.append(picture);
  layer.style.width = `${to.width}px`;
  layer.style.height = `${to.height}px`;
  document.body.append(layer);
  if (hidden) hidden.style.opacity = '0';

  const at = (box: Box, radius: number) => {
    const scale = box.width / to.width;
    return { transform: `translate(${box.x}px, ${box.y}px) scale(${scale})`, borderRadius: `${radius / scale}px` };
  };
  const end = () => {
    if (flight?.layer === layer) flight = null;
    if (hidden) hidden.style.opacity = '';
    layer.remove();
  };
  flight = { layer, end };
  // A card zooms in on its picture while the pointer is on it.
  const zoom = image.offsetWidth ? image.getBoundingClientRect().width / image.offsetWidth : 1;
  if (!hidden && zoom > 1) picture.animate([{ transform: `scale(${zoom})` }, { transform: 'none' }], { duration: MOVE_MS, easing: SLIDE });
  const move = layer.animate([at(from.box, from.radius), at(to, toRadius)], { duration: MOVE_MS, easing: SLIDE, fill: 'both' });
  move.onfinish = () => {
    if (hidden) hidden.style.opacity = '';
    // What is under it by now takes over.
    layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, fill: 'both' }).onfinish = end;
  };
}

/** Call it while the homepage is still there and the address is already the next one. */
export function leaveHome() {
  const { pathname } = window.location;
  if (standsStill() || !pathname.startsWith('/watch/')) return;
  const link = [...document.querySelectorAll<HTMLAnchorElement>('.vod-card a')].find((a) => a.pathname === pathname);
  const image = pictureOf(link?.closest('.vod-card'), pathname.startsWith('/watch/kick'));
  const now = midway();
  const box = now?.box ?? image?.closest('.aspect-video')?.getBoundingClientRect();
  if (!ready(image) || !box || !inView(box)) return;
  left = { to: 'video', at: performance.now(), box, radius: now?.radius ?? 18, image };
}

/** Call it when the watch page is there, before the browser paints. */
export function pictureToVideo() {
  const from = left;
  const video = document.querySelector('.watch-video')?.getBoundingClientRect();
  if (from?.to !== 'video') return;
  left = null;
  if (!from.image || !video?.width || performance.now() - from.at > FRESH_MS) return;
  fly(from.image, from, pictureIn(video), document.querySelector('.watch-framed') && window.innerWidth >= 1024 ? 18 : 0);
}

/** Call it while the watch page is still there. */
export function leaveWatch(vodId: string | undefined, kick: boolean) {
  const video = document.querySelector('.watch-video')?.getBoundingClientRect();
  if (standsStill() || !vodId || !video?.width) return;
  const now = midway();
  left = { to: 'card', at: performance.now(), box: now?.box ?? pictureIn(video), radius: now?.radius ?? 18, vodId, kick };
}

/** Call it when the homepage has its cards, before the browser paints. */
export function pictureToCard() {
  const from = left;
  if (from?.to !== 'card') return;
  if (performance.now() - from.at > FRESH_MS) {
    left = null;
    return;
  }
  const card = [...document.querySelectorAll<HTMLElement>('.vod-card')].find((el) => el.dataset.vod === from.vodId);
  if (!card) return;
  left = null;
  const thumbnail = card.querySelector<HTMLElement>('.aspect-video');
  const image = pictureOf(card, Boolean(from.kick));
  const box = thumbnail?.getBoundingClientRect();
  if (!thumbnail || !image?.src || !box || !inView(box)) {
    flight?.end();
    return;
  }
  fly(image, from, box, 18, thumbnail);
}
