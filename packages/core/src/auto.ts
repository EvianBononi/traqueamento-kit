/**
 * Endereço automático: o script fica no endereço do próprio motor (o da instalação) com a chave do site na
 * URL (`https://<motor>/s.js?c=<chave>`). No banco, o site é uma linha de `client_hostnames` com o hostname
 * sintético `<chave>@auto`: o `@` nunca aparece num hostname de verdade, então não colide com nenhum
 * domínio e não resolve no DNS. A chave não é segredo (vai no HTML), mas é aleatória (não sequencial).
 */
export const AUTO_SUFFIX = '@auto';
export const AUTO_KEY_LENGTH = 12;
export const AUTO_KEY_RE = /^[a-z0-9]{12}$/;

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** Chave nova: 12 caracteres [a-z0-9] aleatórios (~62 bits). */
export function newAutoKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(AUTO_KEY_LENGTH * 2));
  let out = '';
  // Rejeição acima de 252 (= 7 × 36) para não viciar a distribuição.
  for (const b of bytes) {
    if (b >= 252) continue;
    out += ALPHABET[b % 36];
    if (out.length === AUTO_KEY_LENGTH) return out;
  }
  return out.length === AUTO_KEY_LENGTH ? out : newAutoKey();
}

export function autoHostname(key: string): string {
  return `${key}${AUTO_SUFFIX}`;
}

export function isAutoHostname(hostname: string): boolean {
  return autoKeyOf(hostname) !== null;
}

/** Chave de um hostname automático (`<chave>@auto`), ou null se não for um. */
export function autoKeyOf(hostname: string): string | null {
  if (!hostname.endsWith(AUTO_SUFFIX)) return null;
  const key = hostname.slice(0, -AUTO_SUFFIX.length);
  return AUTO_KEY_RE.test(key) ? key : null;
}
