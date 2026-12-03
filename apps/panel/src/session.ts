/**
 * Cache de sessão por isolate: evita validar o mesmo access token no Supabase Auth (getUser) e a
 * participação em app_members a cada página. Só guarda sessão validada de MEMBRO (o tipo exige
 * member: true), por no máximo SESSION_TTL_MS, com tamanho limitado. A chave é o SHA-256 do token
 * (o token em si não fica na memória do cache). Sair remove a entrada.
 */
export const SESSION_TTL_MS = 30_000;
export const SESSION_MAX = 500;

export type CachedSession = { userId: string; email: string; member: true };

export class SessionCache {
  private readonly map = new Map<string, { value: CachedSession; expires: number }>();

  constructor(
    private readonly ttlMs = SESSION_TTL_MS,
    private readonly max = SESSION_MAX,
  ) {}

  get size(): number {
    return this.map.size;
  }

  get(key: string, now: number): CachedSession | null {
    const e = this.map.get(key);
    if (!e) return null;
    if (now >= e.expires) {
      this.map.delete(key);
      return null;
    }
    return e.value;
  }

  /** `notAfter`: fim da validade do token (ms); a entrada nunca dura mais que o próprio token. */
  set(key: string, value: CachedSession, now: number, notAfter?: number | null): void {
    if (value.member !== true) return; // nunca guarda quem não é membro
    this.map.delete(key);
    const expires = Math.min(now + this.ttlMs, notAfter ?? Infinity);
    if (!(expires > now)) return;
    if (this.map.size >= this.max) {
      for (const [k, e] of this.map) if (now >= e.expires) this.map.delete(k);
      // Ainda cheio: sai a entrada mais antiga (ordem de inserção do Map).
      while (this.map.size >= this.max) {
        const oldest = this.map.keys().next().value;
        if (oldest === undefined) break;
        this.map.delete(oldest);
      }
    }
    this.map.set(key, { value: { userId: value.userId, email: value.email, member: true }, expires });
  }

  delete(key: string): void {
    this.map.delete(key);
  }

  /** Esquece as sessões de um usuário (senha trocada ou membro removido), menos a chave `except`. */
  deleteUser(userId: string, except?: string): void {
    for (const [k, e] of this.map) if (e.value.userId === userId && k !== except) this.map.delete(k);
  }
}

/** Chave do cache: SHA-256 (hex) do access token. */
export async function tokenKey(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function jwtPayload(token: string): Record<string, unknown> | null {
  try {
    const part = token.split('.')[1];
    if (!part || part.length > 8192) return null;
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const payload: unknown = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)));
    return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** `exp` do JWT em ms (use só depois de o Supabase Auth validar o token). */
export function tokenExpiry(token: string): number | null {
  const exp = jwtPayload(token)?.exp;
  return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : null;
}

/**
 * `sub` do JWT SEM verificar a assinatura: serve só para adiantar a consulta de membro em paralelo
 * com o getUser. O resultado só é usado se o getUser validar o token e devolver o mesmo id.
 */
export function unverifiedSub(token: string): string | null {
  const sub = jwtPayload(token)?.sub;
  return typeof sub === 'string' && UUID_RE.test(sub) ? sub : null;
}
