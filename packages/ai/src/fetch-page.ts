import { AiError } from './errors';

export const FETCH_TIMEOUT_MS = 10_000;
export const FETCH_MAX_BYTES = 2 * 1024 * 1024;
export const FETCH_MAX_REDIRECTS = 3;

export interface FetchPageDeps {
  fetch?: typeof fetch;
  /** Tempo total (redirecionamentos + leitura). Padrão: 10 s. */
  timeoutMs?: number;
}

export interface FetchedPage {
  /** Endereço final (depois dos redirecionamentos). */
  url: string;
  html: string;
}

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.intranet', '.lan', '.home', '.corp', '.home.arpa', '.test', '.invalid', '.example'];

/** Faixas IPv4 privadas, reservadas, de loopback, link-local, multicast etc. [base, bits]. */
const BLOCKED_V4: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function v4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

export function isBlockedIPv4(ip: string): boolean {
  const n = v4ToInt(ip);
  if (n === null) return false;
  return BLOCKED_V4.some(([base, bits]) => {
    const b = v4ToInt(base)!;
    const size = 2 ** (32 - bits);
    return n >= b && n < b + size;
  });
}

/**
 * Valida o endereço contra SSRF. O parser WHATWG já normaliza IPv4 em formatos estranhos
 * (decimal, octal, hexadecimal) para a forma pontuada, então a checagem por faixa vale para eles.
 */
export function validatePublicUrl(raw: string | URL): URL {
  let u: URL;
  try {
    u = new URL(String(raw));
  } catch {
    throw new AiError('url_invalida');
  }
  if (u.protocol !== 'https:') throw new AiError('url_invalida');
  if (u.username || u.password) throw new AiError('endereco_bloqueado');
  if (u.port !== '' && u.port !== '443') throw new AiError('endereco_bloqueado');
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  // IPv6 literal: nunca é endereço de página de cliente.
  if (host.startsWith('[') || host.includes(':')) throw new AiError('endereco_bloqueado');
  if (!host.includes('.')) throw new AiError('endereco_bloqueado');
  if (host === 'localhost' || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) throw new AiError('endereco_bloqueado');
  if (/^[\d.]+$/.test(host)) {
    if (v4ToInt(host) === null || isBlockedIPv4(host)) throw new AiError('endereco_bloqueado');
  }
  return u;
}

function charsetOf(contentType: string): string {
  const m = /charset\s*=\s*"?([\w-]+)/i.exec(contentType);
  return m?.[1]?.toLowerCase() ?? 'utf-8';
}

export async function readLimited(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new AiError('pagina_grande');
  }
  if (!res.body) return new Uint8Array(await res.arrayBuffer()).slice(0, maxBytes);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new AiError('pagina_grande');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

/**
 * Baixa uma página pública: só https, sem endereços internos, até 3 redirecionamentos
 * (cada destino revalidado), 10 s no total, no máximo 2 MB, só text/html.
 */
export async function fetchPage(url: string, deps: FetchPageDeps = {}): Promise<FetchedPage> {
  const doFetch = deps.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? FETCH_TIMEOUT_MS);
  try {
    let current = validatePublicUrl(url);
    for (let hop = 0; ; hop++) {
      let res: Response;
      try {
        res = await doFetch(current.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            accept: 'text/html,application/xhtml+xml;q=0.9',
            'user-agent': 'Mozilla/5.0 (compatible; PageReader/1.0)',
          },
        });
      } catch {
        throw new AiError(controller.signal.aborted ? 'tempo_esgotado' : 'falha_acesso');
      }

      if (res.status >= 300 && res.status < 400 && res.status !== 304) {
        const location = res.headers.get('location');
        await res.body?.cancel().catch(() => {});
        if (!location) throw new AiError('falha_acesso');
        if (hop >= FETCH_MAX_REDIRECTS) throw new AiError('muitos_redirecionamentos');
        let next: URL;
        try {
          next = new URL(location, current);
        } catch {
          throw new AiError('falha_acesso');
        }
        current = validatePublicUrl(next);
        continue;
      }

      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        throw new AiError('falha_acesso');
      }
      const contentType = res.headers.get('content-type') ?? '';
      if (!/^\s*text\/html\b/i.test(contentType)) {
        await res.body?.cancel().catch(() => {});
        throw new AiError('nao_html');
      }

      let bytes: Uint8Array;
      try {
        bytes = await readLimited(res, FETCH_MAX_BYTES);
      } catch (e) {
        if (e instanceof AiError) throw e;
        throw new AiError(controller.signal.aborted ? 'tempo_esgotado' : 'falha_acesso');
      }
      let decoder: TextDecoder;
      try {
        decoder = new TextDecoder(charsetOf(contentType));
      } catch {
        decoder = new TextDecoder('utf-8');
      }
      return { url: current.toString(), html: decoder.decode(bytes) };
    }
  } finally {
    clearTimeout(timer);
  }
}
