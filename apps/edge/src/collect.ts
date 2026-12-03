import { captureParams, collectRequestSchema } from '@tk/core';
import type { CanonicalEvent, CollectResponse, PublishedConfig, WireEvent } from '@tk/core';
import { resolveRequestClient } from './clients';
import type { ReadonlyClientRuntime } from './clients';
import type { Db, Row } from './db';
import { SUBREQUEST_LIMIT, SubrequestBudget } from './dispatch';
import type { Env } from './env';
import { buildSetCookies, randomTenDigits, resolveCookieState } from './set-cookies';
import type { CookieState } from './set-cookies';
import { upsertVisitor } from './visitors';

export type EnrichContext = {
  vid: string;
  state: CookieState;
  ip: string;
  ua: string;
  geo: { country?: string; region?: string; city?: string };
  attribution: ReturnType<typeof captureParams>;
  /** id da sessão do GA4 (cookie `_ga_<id>`), lido pelo SDK */
  gaSessionId?: string;
  /** URL da página do último evento do lote (vira `visitors.last_page_url`) */
  lastPageUrl?: string;
  env: Env;
  nowMs: number;
};
export type EnrichFn = (
  db: Db,
  client: ReadonlyClientRuntime,
  wire: WireEvent,
  ctx: EnrichContext,
) => Promise<{ event: CanonicalEvent; deliveryIds: number[] }>;
export type DispatchFn = (db: Db, deliveryIds: number[], env: Env, nowMs: number, budget?: SubrequestBudget) => Promise<void>;

export type CollectDeps = {
  db: Db;
  now: () => number;
  enrichAndQueue: EnrichFn;
  dispatchNow: DispatchFn;
  /** inteiro de 10 dígitos para `_fbp`/`_ga` (injetável nos testes) */
  rand?: () => number;
};

export const MAX_BODY_BYTES = 64 * 1024;
export const RATE_LIMIT_PER_WINDOW = 120;
export const RATE_WINDOW_MS = 60_000;
export const RATE_MAP_MAX_ENTRIES = 5000;
const RESOLVE_CLIENT_COST = 1;
const VISITOR_COST = 3;
const ENRICH_COST = 4;
const MAX_EVENT_AGE_MS = 7 * 86_400_000;
const GA_SESSION_ID = /^\d{6,20}$/;
const BOT_UA = /bot|crawler|spider|headless|lighthouse/i;

// Limite de melhor esforço por isolate (cada isolate conta só o que passa por ele).
const rateWindows = new Map<string, { windowStartMs: number; count: number }>();

export function __resetRateLimitForTests(): void {
  rateWindows.clear();
}

export function withinRateLimit(ip: string, nowMs: number): boolean {
  const entry = rateWindows.get(ip);
  if (entry && nowMs - entry.windowStartMs < RATE_WINDOW_MS) {
    entry.count++;
    return entry.count <= RATE_LIMIT_PER_WINDOW;
  }
  rateWindows.delete(ip);
  if (rateWindows.size >= RATE_MAP_MAX_ENTRIES) {
    for (const [k, e] of rateWindows) if (nowMs - e.windowStartMs >= RATE_WINDOW_MS) rateWindows.delete(k);
    while (rateWindows.size >= RATE_MAP_MAX_ENTRIES) {
      const oldest = rateWindows.keys().next();
      if (oldest.done) break;
      rateWindows.delete(oldest.value);
    }
  }
  rateWindows.set(ip, { windowStartMs: nowMs, count: 1 });
  return true;
}

function cors(origin: string): Record<string, string> {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-credentials': 'true',
    'cache-control': 'no-store',
    vary: 'Origin',
  };
}

function text(body: string, status: number, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...headers } });
}

/** Lê no máximo `MAX_BODY_BYTES`; `null` se passar disso. */
export async function readBody(req: Request, maxBytes: number = MAX_BODY_BYTES): Promise<string | null> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > maxBytes) return null;
  if (!req.body) return '';
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    out += decoder.decode(value, { stream: true });
  }
  return out + decoder.decode();
}

/**
 * Geo do `request.cf`. `region` é o que vira o `st`: no Brasil o nome do estado (`normalizeState` acha a
 * sigla); fora dele o `regionCode` de 2 letras em minúsculas (o nome não serve) ou nada.
 */
function readGeo(req: Request): EnrichContext['geo'] {
  const cf = (req as { cf?: Record<string, unknown> }).cf;
  const str = (key: string): string | undefined => {
    const v = cf?.[key];
    return typeof v === 'string' && v ? v : undefined;
  };
  const geo: EnrichContext['geo'] = {};
  const country = str('country');
  const city = str('city');
  const region = country === 'BR' ? str('region') : str('regionCode')?.toLowerCase();
  if (country) geo.country = country;
  if (region && (country === 'BR' || /^[a-z]{2}$/.test(region))) geo.region = region;
  if (city) geo.city = city;
  return geo;
}

/** Navegação = acionador `page_view` (rolagem/tempo entram num plano futuro) ou a chave `page_view`. */
function isNavigation(client: ReadonlyClientRuntime, key: string): boolean {
  return key === 'page_view' || client.config.events.find((d) => d.key === key)?.trigger.type === 'page_view';
}

function claimRow(client: ReadonlyClientRuntime, wire: WireEvent, vid: string, nowMs: number): Row {
  const timeMs = Math.min(nowMs, Math.max(nowMs - MAX_EVENT_AGE_MS, wire.time));
  return {
    client_id: client.client_id,
    event_id: wire.event_id,
    event_name: wire.key,
    event_time: new Date(timeMs).toISOString(),
    source: 'web',
    visitor_id: vid,
    is_navigation: isNavigation(client, wire.key),
    payload: {}, // a Task 8 grava o CanonicalEvent depois do claim
  };
}

/** Trabalho pesado, fora do caminho da resposta. Nunca lança e nunca registra dados do evento. */
async function persist(deps: CollectDeps, client: ReadonlyClientRuntime, events: WireEvent[], browserCtx: EnrichContext): Promise<void> {
  // Orçamento de subrequisições (Workers Free: 50) compartilhado com o envio imediato. Gasto estimado:
  // visitante ~3, reserva do evento 1, cada evento enriquecido ~4 (identidade 2, payload 1, entregas 1).
  // Começa em 44 (45 − 1): reserva o custo de `resolveClient` quando o cache do cliente falha (1 chamada, `tk_resolve_client`).
  const budget = new SubrequestBudget(SUBREQUEST_LIMIT - RESOLVE_CLIENT_COST);
  try {
    // Id efetivo do visitante neste cliente. Se o do navegador pertence a outro cliente, vira um id
    // derivado só deste cliente (a resposta e o cookie seguem com o do navegador). Sem saber qual é
    // o id efetivo, não há como gravar sem risco de misturar clientes: falha aqui encerra o trabalho.
    let vid: string;
    try {
      budget.spend(VISITOR_COST);
      vid = await upsertVisitor(deps.db, client, browserCtx.state, browserCtx.attribution, browserCtx.ip, browserCtx.ua, browserCtx.nowMs, {
        ga_session_id: browserCtx.gaSessionId,
        last_page_url: browserCtx.lastPageUrl,
      });
    } catch {
      console.error('collect: visitor_upsert_failed');
      return;
    }
    const ctx: EnrichContext = vid === browserCtx.vid ? browserCtx : { ...browserCtx, vid, state: { ...browserCtx.state, vid } };

    // Postgres devolve uuid em minúsculas; a chave de comparação ignora caixa.
    const unique = new Map<string, WireEvent>();
    for (const w of events) if (!unique.has(w.event_id.toLowerCase())) unique.set(w.event_id.toLowerCase(), w);
    budget.spend(1);
    const { data, error } = await deps.db
      .from('events')
      .upsert(
        [...unique.values()].map((w) => claimRow(client, w, ctx.vid, ctx.nowMs)),
        { onConflict: 'client_id,event_id', ignoreDuplicates: true },
      )
      .select('event_id');
    if (error) throw new Error('claim_failed');
    const claimed = new Set((data ?? []).map((r) => String(r.event_id).toLowerCase()));

    const deliveryIds: number[] = [];
    for (const [key, wire] of unique) {
      if (!claimed.has(key)) continue; // repetido: já gravado antes
      budget.spend(ENRICH_COST);
      try {
        deliveryIds.push(...(await deps.enrichAndQueue(deps.db, client, wire, ctx)).deliveryIds);
      } catch {
        console.error('collect: enrich_failed');
      }
    }
    if (deliveryIds.length > 0) await deps.dispatchNow(deps.db, deliveryIds, ctx.env, ctx.nowMs, budget);
  } catch {
    console.error('collect: background_failed');
  }
}

export async function handleCollect(req: Request, env: Env, ctx: ExecutionContext, deps: CollectDeps): Promise<Response> {
  const nowMs = deps.now();
  const client = await resolveRequestClient(new URL(req.url), env.MOTOR_HOST, deps.db, nowMs);
  if (!client) return text('not found', 404);
  const origin = req.headers.get('origin');
  if (!origin || !client.allowed_origins.includes(origin)) return text('forbidden', 403);
  const headers = cors(origin);

  const ip = req.headers.get('cf-connecting-ip') ?? '';
  if (!withinRateLimit(ip, nowMs)) return text('too many requests', 429, headers);
  const ua = req.headers.get('user-agent') ?? '';
  if (BOT_UA.test(ua)) return new Response(null, { status: 204, headers });

  const raw = await readBody(req);
  if (raw === null) return text('payload too large', 413, headers);
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return text('bad request', 400, headers);
  }
  const parsed = collectRequestSchema.safeParse(json);
  if (!parsed.success) return text('bad request', 400, headers);
  const body = parsed.data;
  const pageUrl = body.events[0]?.url ?? '';

  const { state, changed } = resolveCookieState(req.headers.get('cookie'), body, pageUrl, nowMs, deps.rand ?? randomTenDigits);
  const enrichCtx: EnrichContext = {
    vid: state.vid,
    state,
    ip,
    ua,
    geo: readGeo(req),
    attribution: captureParams(pageUrl),
    env,
    nowMs,
  };
  if (body.ga_sid && GA_SESSION_ID.test(body.ga_sid)) enrichCtx.gaSessionId = body.ga_sid;
  const lastUrl = body.events[body.events.length - 1]?.url;
  if (lastUrl && /^https?:\/\//i.test(lastUrl)) enrichCtx.lastPageUrl = lastUrl;
  ctx.waitUntil(persist(deps, client, body.events, enrichCtx));

  const out: CollectResponse = { vid: state.vid };
  if (body.want_cfg) out.cfg = client.config as PublishedConfig;
  const res = new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
  for (const cookie of buildSetCookies(state, changed, client.root_domain, client.mode)) res.headers.append('set-cookie', cookie);
  return res;
}
