import { currentUtms } from './checkout';
import { log } from './debug';

/**
 * Formulário do GoHighLevel (LeadConnector) num iframe: o script não lê o que está dentro, então passa o
 * `tk_vid` (e as UTMs, fbclid e gclid da visita) na URL do iframe. O campo oculto `tk_vid` do formulário
 * lê esse parâmetro e o webhook do GHL devolve o lead ao motor, que o liga a esta visita.
 */
const HOST = /(^|\.)(msgsndr\.com|leadconnectorhq\.com)$/i;
const CLICK_KEYS = ['fbclid', 'gclid'];

/** Iframes já tratados: o `src` muda no máximo uma vez (cada troca recarrega o formulário). */
const done = new WeakSet<HTMLIFrameElement>();

export function isGhlFrameUrl(src: string): boolean {
  try {
    const u = new URL(src, location.href);
    return (u.protocol === 'https:' || u.protocol === 'http:') && HOST.test(u.hostname);
  } catch {
    return false;
  }
}

function decorateFrame(f: HTMLIFrameElement, vid: string): void {
  if (done.has(f)) return;
  const src = f.getAttribute('src');
  if (!src || !isGhlFrameUrl(src)) return;
  done.add(f);
  const url = new URL(src, location.href);
  let changed = false;
  const add = (k: string, v: string | null) => {
    if (v && !url.searchParams.has(k)) {
      url.searchParams.set(k, v.slice(0, 512));
      changed = true;
    }
  };
  add('tk_vid', vid);
  let hasUtm = false;
  url.searchParams.forEach((_v, k) => {
    if (k.startsWith('utm_')) hasUtm = true;
  });
  // Mesma regra do checkout: não mistura UTMs do iframe com as da visita.
  if (!hasUtm) for (const [k, v] of currentUtms()) add(k, v);
  const q = new URLSearchParams(location.search);
  for (const k of CLICK_KEYS) add(k, q.get(k));
  if (changed) {
    f.src = url.toString();
    log('ghl', url.hostname);
  }
}

let getVid: () => string | undefined = () => undefined;

/** Decora os iframes do GHL da página (só com o vid conhecido: sem ele, espera a próxima chamada). */
export function scanGhlFrames(): void {
  const vid = getVid();
  if (!vid) return;
  const frames = document.getElementsByTagName('iframe');
  for (let i = 0; i < frames.length; i++) {
    try {
      decorateFrame(frames[i] as HTMLIFrameElement, vid);
    } catch (e) {
      log('erro', e); // iframe estranho: segue sem decorar
    }
  }
}

/** Agora e depois (formulários costumam ser injetados tarde ou ganhar o `src` depois). Nunca lança. */
export function attachGhlFrames(vid: () => string | undefined): void {
  getVid = vid;
  scanGhlFrames();
  if (typeof MutationObserver !== 'function') return;
  new MutationObserver(() => {
    try {
      scanGhlFrames();
    } catch (e) {
      log('erro', e);
    }
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
}
