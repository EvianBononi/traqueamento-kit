import { DEFAULT_CONSENT, hashUserData, sha256Hex } from '@tk/core';
import type { CanonicalEvent, ClickIds, HashedUserData, Utm } from '@tk/core';
import { resolveWebhookClient } from './clients';
import type { WebhookClient } from './clients';
import { readBody } from './collect';
import type { DispatchFn } from './collect';
import type { Db, Row } from './db';
import { SUBREQUEST_LIMIT, SubrequestBudget } from './dispatch';
import type { Env } from './env';
import { loadIdentity, upsertIdentity } from './identity';
import { clientScopedVisitorId } from './visitors';
import { processGhlLead, parseGhl } from './webhook-ghl';
import { looksLikePlatformTest, parseWebhook, purchaseEventId } from './webhook-parse';
import type { Purchase, WebhookPlatform } from './webhook-parse';

export const WEBHOOK_MAX_BODY_BYTES = 256 * 1024;
/** Estimativa do que o processamento gasta antes do envio (cliente, busca da visita, identidade, evento, entregas). */
const PROCESS_COST = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VISITOR_COLUMNS = 'id,client_id,fbp,fbc,ga_client_id,ga_session_id,ip,user_agent,last_page_url,attribution';

export type WebhookDeps = { db: Db; now: () => number; dispatchNow: DispatchFn };

/** Como a compra (ou o lead do GHL) foi ligada a uma visita do site. */
export type MatchedBy = 'sck' | 'tk_vid' | 'email' | null;

/** Meta: `queued` = entrega criada; `skipped_no_test_code` = compra de teste sem código de teste (não vai ao Pixel); `none` = sem destino Meta. */
export type MetaStatus = 'queued' | 'skipped_no_test_code' | 'none';

export type WebhookResult =
  | { ok: true; result: 'ignored' }
  | {
      ok: true;
      result: 'processed' | 'duplicate';
      event_id: string;
      matched: MatchedBy;
      test: boolean;
      meta: MetaStatus;
      /** entrega do GA4 criada (precisa de visita com client_id do GA) */
      ga4: boolean;
    };

// Limite próprio dos webhooks, por token + IP (as plataformas mandam rajadas de um mesmo IP). Melhor esforço por isolate.
export const WEBHOOK_RATE_LIMIT = 600;
const WEBHOOK_RATE_WINDOW_MS = 60_000;
const WEBHOOK_RATE_MAX_ENTRIES = 5000;
const webhookRate = new Map<string, { start: number; count: number }>();

export function __resetWebhookRateLimitForTests(): void {
  webhookRate.clear();
}

function withinWebhookRateLimit(key: string, nowMs: number): boolean {
  const e = webhookRate.get(key);
  if (e && nowMs - e.start < WEBHOOK_RATE_WINDOW_MS) {
    e.count++;
    return e.count <= WEBHOOK_RATE_LIMIT;
  }
  webhookRate.delete(key);
  if (webhookRate.size >= WEBHOOK_RATE_MAX_ENTRIES) {
    for (const [k, v] of webhookRate) if (nowMs - v.start >= WEBHOOK_RATE_WINDOW_MS) webhookRate.delete(k);
    while (webhookRate.size >= WEBHOOK_RATE_MAX_ENTRIES) {
      const oldest = webhookRate.keys().next();
      if (oldest.done) break;
      webhookRate.delete(oldest.value);
    }
  }
  webhookRate.set(key, { start: nowMs, count: 1 });
  return true;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

async function readVisitor(db: Db, clientId: string, id: string): Promise<Row | null> {
  const { data, error } = await db.from('visitors').select(VISITOR_COLUMNS).eq('id', id).eq('client_id', clientId);
  if (error) throw new Error('visitor_read_failed');
  return data?.[0] ?? null;
}

/**
 * Visita que originou a compra, sempre dentro do mesmo cliente: primeiro pelo `sck` (o `tk_vid` que o SDK pôs no
 * link do checkout, ou o id derivado dele neste cliente), depois pelo hash do e-mail do comprador na identidade.
 */
export async function matchVisitor(db: Db, clientId: string, sck: string | undefined, emHash: string | undefined): Promise<{ visitor: Row | null; by: 'sck' | 'email' | null }> {
  if (sck && UUID.test(sck)) {
    const direct = await readVisitor(db, clientId, sck.toLowerCase());
    if (direct) return { visitor: direct, by: 'sck' };
    const scoped = await readVisitor(db, clientId, await clientScopedVisitorId(clientId, sck));
    if (scoped) return { visitor: scoped, by: 'sck' };
  }
  if (emHash) {
    const { data, error } = await db
      .from('identities')
      .select('visitor_id,updated_at')
      .eq('client_id', clientId)
      .eq('em', emHash)
      .order('updated_at', { ascending: false })
      .limit(1);
    if (error) throw new Error('identity_read_failed');
    const vid = data?.[0]?.visitor_id;
    if (typeof vid === 'string') {
      const v = await readVisitor(db, clientId, vid);
      if (v) return { visitor: v, by: 'email' };
    }
  }
  return { visitor: null, by: null };
}

const s = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

export function attributionOf(visitor: Row): { utm: Utm; click_ids: ClickIds } {
  const a = (visitor.attribution ?? {}) as { utm?: Utm; click_ids?: ClickIds };
  return { utm: a.utm && typeof a.utm === 'object' ? a.utm : {}, click_ids: a.click_ids && typeof a.click_ids === 'object' ? a.click_ids : {} };
}

export const hasTestCode = (pub: Readonly<Record<string, unknown>>): boolean => typeof pub.test_event_code === 'string' && pub.test_event_code !== '';

function isTestClient(client: WebhookClient): boolean {
  return client.destinations.some((d) => d.kind === 'meta' && hasTestCode(d.public_config));
}

/**
 * Grava a compra (evento idempotente + entregas) e devolve os ids das entregas novas para envio imediato.
 * Erro de banco lança: o webhook responde 500 e a plataforma reenvia (o reenvio não duplica nada).
 */
export async function processPurchase(
  db: Db,
  client: WebhookClient,
  purchase: Purchase,
  /** `simulated` = compra fictícia (X-TK-Test ou heurística); `test` = simulada ou cliente com código de teste da Meta. */
  opts: { test: boolean; simulated?: boolean; nowMs: number; env: Env },
): Promise<{ result: Extract<WebhookResult, { result: 'processed' | 'duplicate' }>; deliveryIds: number[] }> {
  const ddi = client.default_ddi;
  const eventId = await purchaseEventId(purchase.platform, purchase.transaction);
  const buyerHashes = await hashUserData(purchase.buyer, { ddi });
  const { visitor, by } = await matchVisitor(db, client.client_id, purchase.sck, buyerHashes.em);
  const vid = visitor ? String(visitor.id) : undefined;

  // Identidade: com visita, o comprador é mesclado nela (hashes + pii_enc); sem visita, só os hashes do comprador.
  // Compra de teste nunca grava na identidade (dado fictício não pode contaminar o visitante real).
  let user: HashedUserData = buyerHashes;
  if (vid && opts.simulated) {
    user = { ...((await loadIdentity(db, client.client_id, vid).catch(() => null)) ?? {}), ...buyerHashes };
    user = { ...user, external_id: await sha256Hex(vid) };
  } else if (vid) {
    try {
      user = await upsertIdentity(db, client.client_id, vid, purchase.buyer, ddi, opts.env.PII_KEY);
    } catch {
      console.error('webhook: identity_failed'); // segue com os hashes do comprador
    }
    user = { ...user, external_id: await sha256Hex(vid) };
  }

  const nowS = Math.floor(opts.nowMs / 1000);
  const commerce: NonNullable<CanonicalEvent['commerce']> = {
    ...(purchase.value !== undefined ? { value: purchase.value } : {}),
    currency: purchase.currency,
    order_id: purchase.transaction,
    ...(purchase.product_name ? { content_name: purchase.product_name } : {}),
    ...(purchase.product_id
      ? {
          content_ids: [purchase.product_id],
          content_type: 'product' as const,
          items: [{ id: purchase.product_id, ...(purchase.product_name ? { name: purchase.product_name } : {}), ...(purchase.value !== undefined ? { price: purchase.value } : {}), quantity: 1 }],
        }
      : {}),
  };
  const fromVisit = visitor
    ? {
        visitor_id: vid,
        ...attributionOf(visitor),
        ...(s(visitor.last_page_url) ? { page_url: s(visitor.last_page_url) } : {}),
        ...(s(visitor.fbp) ? { fbp: s(visitor.fbp) } : {}),
        ...(s(visitor.fbc) ? { fbc: s(visitor.fbc) } : {}),
        ...(s(visitor.ga_client_id) ? { ga_client_id: s(visitor.ga_client_id) } : {}),
        ...(s(visitor.ga_session_id) ? { ga_session_id: s(visitor.ga_session_id) } : {}),
        // IP e navegador são os da visita do comprador, nunca os do servidor da plataforma
        ...(s(visitor.ip) ? { ip: s(visitor.ip) } : {}),
        ...(s(visitor.user_agent) ? { user_agent: s(visitor.user_agent) } : {}),
      }
    : { utm: {}, click_ids: {} };
  const event: CanonicalEvent = {
    client_id: client.client_id,
    event_id: eventId,
    event_name: 'purchase',
    event_time: nowS,
    source: `webhook:${purchase.platform}`,
    ...fromVisit,
    user,
    commerce,
    consent: DEFAULT_CONSENT,
    ...(opts.test ? { test: true } : {}),
  };

  // Reserva idempotente já com o payload completo (o reenvio da plataforma cai aqui como repetido).
  const claim = await db
    .from('events')
    .upsert(
      {
        client_id: client.client_id,
        event_id: eventId,
        event_name: 'purchase',
        event_time: new Date(nowS * 1000).toISOString(),
        source: event.source,
        visitor_id: vid ?? null,
        is_navigation: false,
        payload: event,
      },
      { onConflict: 'client_id,event_id', ignoreDuplicates: true },
    )
    .select('event_id');
  if (claim.error) throw new Error('claim_failed');
  const duplicate = (claim.data ?? []).length === 0;

  // Entregas: Meta sempre; GA4 só com a visita e o client_id do GA (sem ele o Measurement Protocol não liga a nada).
  // Repetido também passa aqui: o upsert ignora as que já existem e completa as que faltaram numa tentativa anterior.
  const nextAttemptAt = new Date(opts.nowMs).toISOString();
  const rows: Row[] = [];
  let meta: MetaStatus = 'none';
  let ga4 = false;
  for (const d of client.destinations) {
    if (d.kind === 'meta') {
      // Teste sem código de teste: a entrega existe (o painel mostra) e o envio a marca como skipped.
      rows.push(deliveryRow(client.client_id, eventId, d.id, 'Purchase', nextAttemptAt));
      if (meta !== 'queued') meta = opts.test && !hasTestCode(d.public_config) ? 'skipped_no_test_code' : 'queued';
    } else if (d.kind === 'ga4') {
      if (event.ga_client_id) {
        rows.push(deliveryRow(client.client_id, eventId, d.id, 'purchase', nextAttemptAt));
        ga4 = true;
      } else console.log('webhook: ga4_skipped_unmatched');
    }
  }
  let deliveryIds: number[] = [];
  if (rows.length > 0) {
    const ins = await db.from('deliveries').upsert(rows, { onConflict: 'event_id,destination_id', ignoreDuplicates: true }).select('id');
    if (ins.error) throw new Error('deliveries_insert_failed');
    deliveryIds = (ins.data ?? []).map((r) => Number(r.id));
  }
  return {
    result: { ok: true, result: duplicate ? 'duplicate' : 'processed', event_id: eventId, matched: by, test: opts.test, meta, ga4 },
    deliveryIds,
  };
}

export function deliveryRow(clientId: string, eventId: string, destinationId: string, name: string, at: string): Row {
  return {
    client_id: clientId,
    event_id: eventId,
    destination_id: destinationId,
    platform_event_name: name,
    status: 'pending',
    next_attempt_at: at,
  };
}

/** `POST /w/hotmart/:token`, `/w/kiwify/:token` e `/w/ghl/:token`. Nunca registra o token nem dados do comprador. */
export async function handleWebhook(
  req: Request,
  env: Env,
  ctx: ExecutionContext,
  platform: WebhookPlatform | 'ghl',
  token: string,
  deps: WebhookDeps,
): Promise<Response> {
  if (req.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
  const nowMs = deps.now();
  const ip = req.headers.get('cf-connecting-ip') ?? '';
  if (!withinWebhookRateLimit(`${token.slice(0, 128)}|${ip}`, nowMs)) return json({ ok: false, error: 'rate_limited' }, 429);

  const client = await resolveWebhookClient(token, deps.db, nowMs);
  if (!client) return json({ ok: false, error: 'not_found' }, 404);

  const raw = await readBody(req, WEBHOOK_MAX_BODY_BYTES);
  if (raw === null) return json({ ok: false, error: 'payload_too_large' }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: 'bad_json' }, 400);
  }
  if (platform === 'ghl') {
    const lead = parseGhl(body);
    if (lead.kind === 'invalid') return json({ ok: false, error: 'invalid_payload' }, 400);
    const domain = lead.lead.user.em?.trim().toLowerCase().split('@')[1];
    const simulated = req.headers.get('x-tk-test') === '1' || (!!domain && EXAMPLE_DOMAINS.includes(domain));
    const out = await processGhlLead(deps.db, client, lead.lead, { test: simulated || isTestClient(client), simulated, nowMs, env });
    return finish(out, ctx, deps, env, nowMs);
  }
  const parsed = parseWebhook(platform, body);
  if (parsed.kind === 'invalid') return json({ ok: false, error: 'invalid_payload' }, 400);
  if (parsed.kind === 'ignored') return json({ ok: true, result: 'ignored' } satisfies WebhookResult);

  const simulated = req.headers.get('x-tk-test') === '1' || looksLikePlatformTest(parsed.purchase);
  const test = simulated || isTestClient(client);
  return finish(await processPurchase(deps.db, client, parsed.purchase, { test, simulated, nowMs, env }), ctx, deps, env, nowMs);
}

const EXAMPLE_DOMAINS: readonly string[] = ['example.com', 'example.org', 'example.net'];

function finish(
  out: { result: WebhookResult; deliveryIds: number[] },
  ctx: ExecutionContext,
  deps: WebhookDeps,
  env: Env,
  nowMs: number,
): Response {
  if (out.deliveryIds.length > 0) {
    ctx.waitUntil(deps.dispatchNow(deps.db, out.deliveryIds, env, nowMs, new SubrequestBudget(SUBREQUEST_LIMIT - PROCESS_COST)));
  }
  return json(out.result satisfies WebhookResult);
}
