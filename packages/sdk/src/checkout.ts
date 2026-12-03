import { log } from './debug';

/** Checkouts padrão (Hotmart, links curtos go.hotmart.com e Kiwify); a config publicada pode trocar a lista. */
export const DEFAULT_CHECKOUT_DOMAINS = ['pay.hotmart.com', 'go.hotmart.com', 'pay.kiwify.com.br'];
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
const UTM_STORE = 'tk_utm';

let domains: string[] = DEFAULT_CHECKOUT_DOMAINS;

export function setCheckoutDomains(list: unknown): void {
  if (Array.isArray(list) && list.length) domains = list.filter((d): d is string => typeof d === 'string').map((d) => d.toLowerCase());
}

/** UTMs da URL atual; sem nenhuma, as guardadas nesta sessão (a pessoa chegou com UTM e navegou no site). */
export function currentUtms(): [string, string][] {
  const out: [string, string][] = [];
  try {
    const q = new URLSearchParams(location.search);
    for (const k of UTM_KEYS) {
      const v = q.get(k);
      if (v) out.push([k, v.slice(0, 256)]);
    }
    if (out.length) sessionStorage.setItem(UTM_STORE, JSON.stringify(out));
    else {
      const saved: unknown = JSON.parse(sessionStorage.getItem(UTM_STORE) ?? '[]');
      if (Array.isArray(saved)) for (const p of saved) if (Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string') out.push([p[0], p[1]]);
    }
  } catch {
    // armazenamento bloqueado: só as da URL
  }
  return out;
}

/**
 * Acrescenta `sck=<vid>` (se faltar) e as UTMs da visita — só quando o link não tem nenhuma `utm_*`
 * (misturar UTMs do link com as da visita criaria uma origem que não existe). Nunca troca parâmetros.
 */
export function decorate(a: HTMLAnchorElement, vid: string | undefined): void {
  if (typeof a.href !== 'string' || !a.href) return;
  const url = new URL(a.href);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
  const host = url.hostname.toLowerCase();
  if (!domains.some((d) => host === d || host.endsWith('.' + d))) return;
  let changed = false;
  const add = (k: string, v: string) => {
    if (!url.searchParams.has(k)) {
      url.searchParams.set(k, v);
      changed = true;
    }
  };
  if (vid) add('sck', vid);
  let hasUtm = false;
  url.searchParams.forEach((_v, k) => {
    if (k.startsWith('utm_')) hasUtm = true;
  });
  if (!hasUtm) for (const [k, v] of currentUtms()) add(k, v);
  if (changed) {
    a.href = url.toString();
    log('checkout', host);
  }
}

/** Decora no `mousedown`/`touchstart`/`click` (captura): antes de o navegador seguir o link. Só observa. */
export function attachCheckoutLinks(getVid: () => string | undefined): void {
  const handler = (ev: Event) => {
    try {
      const t = ev.target as Element | null;
      const a = t && typeof t.closest === 'function' ? (t.closest('a[href]') as HTMLAnchorElement | null) : null;
      if (a) decorate(a, getVid());
    } catch (e) {
      log('erro', e); // link estranho: segue sem decorar, nunca quebra o clique
    }
  };
  for (const type of ['mousedown', 'touchstart', 'click']) document.addEventListener(type, handler, { capture: true, passive: true });
}
