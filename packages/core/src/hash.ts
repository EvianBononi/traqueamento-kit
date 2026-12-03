import type { HashedUserData, UserData } from './event';
import {
  normalizeCity,
  normalizeCountry,
  normalizeEmail,
  normalizeNamePart,
  normalizePhone,
  normalizeState,
  normalizeZip,
  splitFullName,
} from './normalize';

/** SHA-256 em hex via WebCrypto (Worker e navegador; nunca node:crypto). */
export async function sha256Hex(v: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function isSha256Hex(v: string): boolean {
  return /^[a-f0-9]{64}$/.test(v);
}

/**
 * Hash já pronto (64 hex, qualquer caixa) passa em minúsculas, sem re-hash e
 * antes de normalizar (a normalização o destruiria). Senão normaliza e faz hash.
 */
async function hashField(raw: string | undefined, normalize?: Normalizer): Promise<string | undefined> {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (isSha256Hex(lower)) return lower;
  const value = normalize ? normalize(trimmed) : trimmed;
  return value ? sha256Hex(value) : undefined;
}

type Normalizer = (v?: string) => string | undefined;

export async function hashUserData(
  u: UserData & { full_name?: string },
  opts: { ddi: string; externalId?: string },
): Promise<HashedUserData> {
  const split = splitFullName(u.full_name);
  const fields: Array<[keyof UserData, string | undefined, Normalizer]> = [
    ['em', u.em, normalizeEmail],
    ['ph', u.ph, (v) => normalizePhone(v, opts.ddi)],
    ['fn', u.fn?.trim() ? u.fn : split.fn, normalizeNamePart],
    ['ln', u.ln?.trim() ? u.ln : split.ln, normalizeNamePart],
    ['ct', u.ct, normalizeCity],
    ['st', u.st, normalizeState],
    ['zp', u.zp, normalizeZip],
    ['country', u.country, normalizeCountry],
  ];
  const out: HashedUserData = {};
  for (const [name, raw, normalize] of fields) {
    const h = await hashField(raw, normalize);
    if (h) out[name] = h;
  }
  const ext = await hashField(opts.externalId);
  if (ext) out.external_id = ext;
  return out;
}
