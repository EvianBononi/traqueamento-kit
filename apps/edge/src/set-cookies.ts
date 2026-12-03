import { captureParams, fbclidFromFbc, gaClientIdFromCookie, gaCookieValue, makeFbc, makeFbp, makeGaClientId, makeGclAw } from '@tk/core';
import type { CollectRequest } from '@tk/core';
import type { ClientRuntime } from './clients';

/** Valor de cada cookie do motor (só IDs, nunca PII). `ga` é o valor completo do `_ga`. */
export type CookieState = { vid: string; fbp: string; fbc?: string; ga: string; gcl_aw?: string };

const COOKIE_NAMES: Record<keyof CookieState, string> = {
  vid: 'tk_vid',
  fbp: '_fbp',
  fbc: '_fbc',
  ga: '_ga',
  gcl_aw: '_gcl_aw',
};
const ORDER: (keyof CookieState)[] = ['vid', 'fbp', 'fbc', 'ga', 'gcl_aw'];

/** 400 dias; sem HttpOnly: o Pixel e o gtag oficiais precisam ler `_fbp`/`_fbc`/`_ga`. */
const ATTRIBUTES = 'Path=/; Max-Age=34560000; Secure; SameSite=Lax';

/** Só caracteres que não quebram o cabeçalho `Set-Cookie` (sem `;`, `,`, espaço, aspas). */
const SAFE = /^[A-Za-z0-9_.-]{1,1024}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FBP = /^fb\.\d+\.\d+\.\d+$/;
const FBC = /^fb\.\d+\.\d+\.[A-Za-z0-9_.-]+$/;
const GCL_AW = /^GCL\.\d+\.[A-Za-z0-9_.-]+$/;
const GA_CID = /^\d+\.\d+$/;

/** Inteiro aleatório de 10 dígitos (parte aleatória do `_fbp` e do `_ga`). */
export function randomTenDigits(): number {
  const [x = 0] = crypto.getRandomValues(new Uint32Array(1));
  return 1_000_000_000 + Math.floor((x / 2 ** 32) * 9_000_000_000);
}

function parseCookies(header: string | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const name = part.slice(0, i).trim();
    if (!out.has(name)) out.set(name, part.slice(i + 1).trim());
  }
  return out;
}

const safe = (v: string | undefined): string | undefined => (v !== undefined && SAFE.test(v) ? v : undefined);
const valid = (re: RegExp, v: string | undefined): string | undefined => (safe(v) && re.test(v as string) ? v : undefined);
const validGa = (v: string | undefined): string | undefined => (valid(/^GA1\./, v) && gaClientIdFromCookie(v) ? v : undefined);
const gaFromBody = (v: string | undefined): string | undefined =>
  validGa(v) ?? (valid(GA_CID, v) ? gaCookieValue(v as string) : undefined);

/**
 * Estado dos cookies desta visita. Prioridade: cookie do servidor > valor do corpo (modo Sem DNS) > novo.
 * `changed` = chaves cujo valor difere do cookie que o servidor recebeu.
 */
export function resolveCookieState(
  cookieHeader: string | null,
  body: CollectRequest,
  pageUrl: string,
  nowMs: number,
  rand: () => number,
): { state: CookieState; changed: (keyof CookieState)[] } {
  const jar = parseCookies(cookieHeader);
  const server: Partial<CookieState> = {
    vid: valid(UUID, jar.get('tk_vid')),
    fbp: valid(FBP, jar.get('_fbp')),
    fbc: valid(FBC, jar.get('_fbc')),
    ga: validGa(jar.get('_ga')),
    gcl_aw: valid(GCL_AW, jar.get('_gcl_aw')),
  };
  const nowSec = Math.floor(nowMs / 1000);
  const { click_ids } = captureParams(pageUrl);
  // ID de clique com caractere inseguro é ignorado (evita injetar atributos no Set-Cookie)
  const fbclid = safe(click_ids.fbclid);
  const gclid = safe(click_ids.gclid);

  const vid = server.vid ?? body.vid ?? crypto.randomUUID();
  const fbp = server.fbp ?? valid(FBP, body.fbp) ?? makeFbp(nowMs, rand());
  let fbc = server.fbc ?? valid(FBC, body.fbc);
  if (fbclid && fbclidFromFbc(fbc) !== fbclid) fbc = makeFbc(fbclid, nowMs);
  const ga = server.ga ?? gaFromBody(body.ga) ?? gaCookieValue(makeGaClientId(nowSec, rand()));
  const gcl_aw = gclid ? makeGclAw(gclid, nowSec) : server.gcl_aw;

  const state: CookieState = { vid, fbp, ga };
  if (fbc) state.fbc = fbc;
  if (gcl_aw) state.gcl_aw = gcl_aw;
  const changed = ORDER.filter((k) => state[k] !== server[k]);
  return { state, changed };
}

/**
 * Um `Set-Cookie` por cookie presente. Reemite todos a cada visita (renova a validade), não só os de `changed`.
 * Modo `sem_dns`: o motor não está no domínio do site, então não grava nada (o navegador mantém os seus).
 */
export function buildSetCookies(
  state: CookieState,
  changed: (keyof CookieState)[],
  rootDomain: string,
  mode: ClientRuntime['mode'],
): string[] {
  void changed; // informativo: todos são reemitidos
  if (mode === 'sem_dns') return [];
  const out: string[] = [];
  for (const key of ORDER) {
    const value = state[key];
    if (value === undefined || !SAFE.test(value)) continue;
    out.push(`${COOKIE_NAMES[key]}=${value}; Domain=${rootDomain}; ${ATTRIBUTES}`);
  }
  return out;
}
