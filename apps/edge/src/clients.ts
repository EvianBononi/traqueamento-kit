import { AUTO_KEY_RE, autoHostname, publishedConfigSchema, rootDomain } from '@tk/core';
import type { PublishedConfig } from '@tk/core';
import type { Db, Row } from './db';

export const CACHE_TTL_MS = 60_000;

export type DestinationKind = 'meta' | 'ga4' | 'google_ads';
export type HostnameMode = 'completo' | 'cname' | 'sem_dns';

export type ClientRuntime = {
  client_id: string;
  hostname: string;
  mode: HostnameMode;
  root_domain: string;
  allowed_origins: string[];
  config: PublishedConfig;
  destinations: { id: string; kind: DestinationKind; public_config: Record<string, unknown> }[];
};
/** O que resolveClient devolve: congelado em profundidade (o cache é compartilhado entre requisições). */
export type ReadonlyClientRuntime = DeepReadonly<ClientRuntime>;
type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;

export const MAX_CONFIG_CACHE_ENTRIES = 1000;
let configCacheCap = MAX_CONFIG_CACHE_ENTRIES;
export function __setConfigCacheCapForTests(cap: number): void {
  configCacheCap = cap;
}

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const child of Object.values(v)) deepFreeze(child);
  }
  return v;
}

type Entry<T> = { expiresAt: number; value: T };

// Caches do isolate: config por hostname, segredo por id de destino. Nunca compartilhados entre chaves.
const configCache = new Map<string, Entry<ReadonlyClientRuntime | null>>();
const secretCache = new Map<string, Entry<string>>();
const webhookCache = new Map<string, Entry<WebhookClient | null>>();
const MAX_WEBHOOK_CACHE_ENTRIES = 1000;

export function __resetCachesForTests(): void {
  configCache.clear();
  secretCache.clear();
  webhookCache.clear();
  configCacheCap = MAX_CONFIG_CACHE_ENTRIES;
}

export function normalizeHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.$/, '').replace(/:\d+$/, '');
}

const MODES: readonly string[] = ['completo', 'cname', 'sem_dns'];
const KINDS: readonly string[] = ['meta', 'ga4', 'google_ads'];

type ResolvedRow = {
  hostname?: unknown;
  mode?: unknown;
  allowed_origins?: unknown;
  client_id?: unknown;
  config?: unknown;
  destinations?: unknown;
};

/** Uma única chamada ao banco (`tk_resolve_client`): hostname, cliente, config publicada e destinos habilitados. */
async function load(hostname: string, db: Db): Promise<ClientRuntime | null> {
  const { data, error } = await db.rpc('tk_resolve_client', { p_hostname: hostname });
  if (error) throw new Error('consulta falhou: tk_resolve_client'); // nunca inclui dados/chaves
  const row = (Array.isArray(data) ? data[0] : undefined) as ResolvedRow | undefined;
  if (!row || typeof row.client_id !== 'string') return null;
  const clientId = row.client_id;
  const mode = String(row.mode);
  if (!MODES.includes(mode)) return null;

  // Sem versão publicada a config vem nula e não passa na validação.
  const parsed = publishedConfigSchema.safeParse(row.config);
  if (!parsed.success || parsed.data.client_id !== clientId) return null;

  const dests = (Array.isArray(row.destinations) ? row.destinations : []) as Row[];
  return {
    client_id: clientId,
    hostname,
    mode: mode as HostnameMode,
    root_domain: rootDomain(hostname),
    allowed_origins: Array.isArray(row.allowed_origins) ? row.allowed_origins.map(String) : [],
    config: parsed.data,
    destinations: dests
      .filter((d) => KINDS.includes(String(d.kind)))
      .map((d) => ({
        id: String(d.id),
        kind: d.kind as DestinationKind,
        public_config: (d.public_config ?? {}) as Record<string, unknown>,
      })),
  };
}

export async function resolveClient(hostname: string, db: Db, nowMs: number): Promise<ReadonlyClientRuntime | null> {
  const key = normalizeHostname(hostname);
  const hit = configCache.get(key);
  if (hit && nowMs < hit.expiresAt) return hit.value;
  const value = await load(key, db);
  deepFreeze(value);
  configCache.delete(key); // reinserir move a chave para o fim (ordem de inserção = idade)
  if (configCache.size >= configCacheCap) {
    for (const [k, e] of configCache) if (nowMs >= e.expiresAt) configCache.delete(k);
    while (configCache.size >= configCacheCap) {
      const oldest = configCache.keys().next();
      if (oldest.done) break;
      configCache.delete(oldest.value);
    }
  }
  configCache.set(key, { expiresAt: nowMs + CACHE_TTL_MS, value });
  return value;
}

/**
 * Cliente da requisição ao motor. No endereço do próprio motor (`MOTOR_HOST`) com `?c=<chave>`: o site do
 * endereço automático (`<chave>@auto`), sempre em modo Sem DNS. Sem `c` (ou em outro host): pelo hostname,
 * como sempre (no kit, o primeiro cliente usa o próprio endereço do motor como hostname). Chave fora do
 * formato nem chega ao banco.
 */
export async function resolveRequestClient(
  url: URL,
  motorHost: string | undefined,
  db: Db,
  nowMs: number,
): Promise<ReadonlyClientRuntime | null> {
  const host = normalizeHostname(url.hostname);
  const key = url.searchParams.get('c');
  if (key === null || !motorHost || host !== normalizeHostname(motorHost)) return resolveClient(host, db, nowMs);
  if (!AUTO_KEY_RE.test(key)) return null;
  const client = await resolveClient(autoHostname(key), db, nowMs);
  return client && client.mode === 'sem_dns' ? client : null;
}

export async function getDestinationSecret(destinationId: string, db: Db, nowMs: number = Date.now()): Promise<string> {
  const hit = secretCache.get(destinationId);
  if (hit && nowMs < hit.expiresAt) return hit.value;
  const { data, error } = await db.rpc('tk_get_destination_secret', { p_destination_id: destinationId });
  if (error || typeof data !== 'string' || data === '') throw new Error('segredo do destino indisponível');
  secretCache.set(destinationId, { expiresAt: nowMs + CACHE_TTL_MS, value: data });
  return data;
}

/** Cliente resolvido pelo token do webhook (sem hostname). `config` nula = cliente ainda sem versão publicada. */
export type WebhookClient = {
  readonly client_id: string;
  readonly default_ddi: string;
  readonly config: PublishedConfig | null;
  readonly destinations: readonly { readonly id: string; readonly kind: DestinationKind; readonly public_config: Readonly<Record<string, unknown>> }[];
};

/** Formato do `clients.webhook_token` (36 hex por padrão); qualquer outra coisa nem chega ao banco. */
export const WEBHOOK_TOKEN = /^[A-Za-z0-9_-]{16,128}$/;

async function loadWebhook(token: string, db: Db): Promise<WebhookClient | null> {
  const { data, error } = await db.rpc('tk_resolve_webhook', { p_token: token });
  if (error) throw new Error('consulta falhou: tk_resolve_webhook'); // nunca inclui o token
  const row = (Array.isArray(data) ? data[0] : undefined) as Row | undefined;
  if (!row || typeof row.client_id !== 'string') return null;
  const clientId = row.client_id;
  const parsed = publishedConfigSchema.safeParse(row.config);
  const dests = (Array.isArray(row.destinations) ? row.destinations : []) as Row[];
  return {
    client_id: clientId,
    default_ddi: typeof row.default_ddi === 'string' && row.default_ddi ? row.default_ddi : '55',
    config: parsed.success && parsed.data.client_id === clientId ? parsed.data : null,
    destinations: dests
      .filter((d) => KINDS.includes(String(d.kind)))
      .map((d) => ({ id: String(d.id), kind: d.kind as DestinationKind, public_config: (d.public_config ?? {}) as Record<string, unknown> })),
  };
}

/** Cliente dono do token do webhook (uma chamada, `tk_resolve_webhook`), com cache curto por isolate. */
export async function resolveWebhookClient(token: string, db: Db, nowMs: number): Promise<WebhookClient | null> {
  if (!WEBHOOK_TOKEN.test(token)) return null;
  const hit = webhookCache.get(token);
  if (hit && nowMs < hit.expiresAt) return hit.value;
  const value = deepFreeze(await loadWebhook(token, db));
  webhookCache.delete(token);
  if (webhookCache.size >= MAX_WEBHOOK_CACHE_ENTRIES) {
    const oldest = webhookCache.keys().next();
    if (!oldest.done) webhookCache.delete(oldest.value);
  }
  webhookCache.set(token, { expiresAt: nowMs + CACHE_TTL_MS, value });
  return value;
}
