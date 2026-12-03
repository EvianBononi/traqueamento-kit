/** Google no navegador: `gtag.js` oficial para o GA4 e o Google Ads (conversões otimizadas no lead). */
type Gtag = (...args: unknown[]) => void;
type W = Window & { dataLayer?: unknown[]; gtag?: Gtag };

const GTAG_SRC = 'https://www.googletagmanager.com/gtag/js?id=';

let loaded = false;

function gtag(...args: unknown[]): void {
  (window as W).gtag?.(...args);
}

/**
 * Carrega o `gtag.js` uma vez (só se o site ainda não tiver `gtag`) e configura cada GA4 e cada conta do Google Ads.
 * O `config` do GA4 já envia o `page_view` (exceto quando o gtag já existia: aí `send_page_view: false`).
 */
export function initGtag(ga4: string[], ads: string[]): void {
  const id = ga4[0] || ads[0];
  if (loaded || !id) return;
  loaded = true;
  const w = window as W;
  // Site que já tinha gtag (próprio GA4/GTM) já manda o page_view: o nosso config não manda outro.
  const preexisting = !!w.gtag;
  if (!preexisting) {
    w.dataLayer = w.dataLayer || [];
    // O gtag.js exige o objeto `arguments` (não um array) em cada item do dataLayer.
    w.gtag = function () {
      // eslint-disable-next-line prefer-rest-params
      (w.dataLayer as unknown[]).push(arguments);
    };
    const t = document.createElement('script');
    t.async = true;
    t.src = GTAG_SRC + encodeURIComponent(id);
    document.head.appendChild(t);
    gtag('js', new Date());
  }
  for (const g of ga4) gtag('config', g, ...(preexisting ? [{ send_page_view: false }] : []));
  for (const a of ads) gtag('config', a, { allow_enhanced_conversions: true });
}

export function gtagLoaded(): boolean {
  return loaded;
}

/** Dados do lead para as conversões otimizadas (crus: o Google faz o hash). Telefone em E.164 (`+` e dígitos). */
export function setUserData(email?: string, phoneDigits?: string): void {
  const data: Record<string, string> = {};
  if (email) data.email = email;
  if (phoneDigits) data.phone_number = '+' + phoneDigits;
  if (email || phoneDigits) gtag('set', 'user_data', data);
}

export function gtagEvent(name: string, params: Record<string, unknown>): void {
  gtag('event', name, params);
}

/**
 * Id da sessão do GA4 no cookie `_ga_<id sem "G-">`. Formatos: `GS1.1.<sid>.…` e `GS2.1.s<sid>$o…`.
 * Sem o ID de métricas, usa o único cookie `_ga_*` da página (com mais de um, não arrisca).
 */
export function gaSessionId(cookies: string, measurementId?: string): string | undefined {
  const want = measurementId ? '_ga_' + measurementId.replace(/^G-/, '') : '';
  const found: string[] = [];
  for (const part of cookies.split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const name = part.slice(0, i).trim();
    if (want ? name === want : name.startsWith('_ga_')) found.push(part.slice(i + 1).trim());
  }
  if (found.length !== 1) return undefined;
  const [kind, , third] = (found[0] ?? '').split('.');
  const sid = kind === 'GS1' ? third : kind === 'GS2' ? /^s(\d+)/.exec(third ?? '')?.[1] : undefined;
  return sid && /^\d{6,20}$/.test(sid) ? sid : undefined;
}
