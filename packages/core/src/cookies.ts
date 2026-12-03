import { getDomain } from 'tldts';

/** `rand`: inteiro de 10 dígitos injetado pelo chamador (esta função não gera aleatoriedade). */
export function makeFbp(nowMs: number, rand: number): string {
  return `fb.1.${nowMs}.${rand}`;
}

export function makeFbc(fbclid: string, nowMs: number): string {
  return `fb.1.${nowMs}.${fbclid}`;
}

export function fbclidFromFbc(fbc?: string): string | undefined {
  if (!fbc) return undefined;
  const m = /^fb\.\d+\.\d+\.(.+)$/.exec(fbc);
  return m?.[1];
}

export function makeGaClientId(nowSec: number, rand: number): string {
  return `${rand}.${nowSec}`;
}

export function gaCookieValue(cid: string): string {
  return `GA1.1.${cid}`;
}

/** Devolve os dois últimos blocos de `GA1.<n>.<a>.<b>`; undefined se o formato não bater. */
export function gaClientIdFromCookie(v?: string): string | undefined {
  if (!v) return undefined;
  const m = /^GA1\.\d+\.(\d+)\.(\d+)$/.exec(v);
  return m ? `${m[1]}.${m[2]}` : undefined;
}

export function makeGclAw(gclid: string, nowSec: number): string {
  return `GCL.${nowSec}.${gclid}`;
}

/** Domínio raiz para o cookie; IP/localhost devolvem o próprio hostname. */
export function rootDomain(hostname: string): string {
  return getDomain(hostname) ?? hostname;
}
