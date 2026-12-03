import type { UserData } from '@tk/core';

const b64encode = (b: Uint8Array): string => btoa(String.fromCharCode(...b));
const b64decode = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// CryptoKey importada uma vez por isolate, indexada pela chave em base64 (nunca logada).
const keyCache = new Map<string, Promise<CryptoKey>>();

function importKey(keyB64: string): Promise<CryptoKey> {
  let hit = keyCache.get(keyB64);
  if (!hit) {
    hit = (async () => {
      const raw = b64decode(keyB64);
      if (raw.byteLength !== 32) throw new Error('pii_key_invalid');
      return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    })();
    keyCache.set(keyB64, hit);
    hit.catch(() => keyCache.delete(keyB64));
  }
  return hit;
}

/** AES-GCM 256, IV aleatório de 12 bytes. Formato: `base64(iv).base64(ciphertext)`. */
export async function encryptPii(data: UserData, keyB64: string): Promise<string> {
  const key = await importKey(keyB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(data)));
  return `${b64encode(iv)}.${b64encode(new Uint8Array(ct))}`;
}

export async function decryptPii(enc: string, keyB64: string): Promise<UserData> {
  const key = await importKey(keyB64);
  const [ivPart, ctPart, ...rest] = enc.split('.');
  if (!ivPart || !ctPart || rest.length > 0) throw new Error('pii_format_invalid');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64decode(ivPart) }, key, b64decode(ctPart));
  return JSON.parse(new TextDecoder().decode(plain)) as UserData;
}
