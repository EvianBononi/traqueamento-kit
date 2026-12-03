/** Pixel da Meta no navegador: snippet oficial (`fbevents.js`), `init` com Advanced Matching e eventos com `eventID`. */
type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...a: unknown[]) => void; queue: unknown[]; push: unknown; loaded: boolean; version: string };
type W = Window & { fbq?: Fbq; _fbq?: Fbq };

export type PixelUser = Record<string, string | undefined>;

const PIXEL_SRC = 'https://connect.facebook.net/en_US/fbevents.js';

/** Snippet padrão da Meta; não faz nada se o site já tiver `fbq`. */
function loadPixel(): void {
  const w = window as W;
  if (w.fbq) return;
  const n = function (...args: unknown[]) {
    if (n.callMethod) n.callMethod(...args);
    else n.queue.push(args);
  } as Fbq;
  w.fbq = n;
  if (!w._fbq) w._fbq = n;
  n.push = n;
  n.loaded = true;
  n.version = '2.0';
  n.queue = [];
  const t = document.createElement('script');
  t.async = true;
  t.src = PIXEL_SRC;
  const s = document.getElementsByTagName('script')[0];
  if (s?.parentNode) s.parentNode.insertBefore(t, s);
  else document.head.appendChild(t);
}

function fbq(...args: unknown[]): void {
  (window as W).fbq?.(...args);
}

function clean(user: PixelUser): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k in user) {
    const v = user[k];
    if (v) out[k] = v;
  }
  return out;
}

let loaded = false;

/** Carrega o Pixel uma vez e faz `init`. Chamado de novo com dados do usuário, atualiza o Advanced Matching. */
export function initPixel(pixelId: string, user: PixelUser): void {
  if (!loaded) {
    loadPixel();
    loaded = true;
  }
  fbq('init', pixelId, clean(user));
}

/** `trackSingle*`: o evento vai só para o nosso pixel, nunca para outros pixels do cliente na mesma página. */
export function trackPixel(
  pixelId: string,
  kind: 'standard' | 'custom',
  eventName: string,
  params: Record<string, unknown>,
  eventId: string,
): void {
  fbq(kind === 'custom' ? 'trackSingleCustom' : 'trackSingle', pixelId, eventName, params, { eventID: eventId });
}
