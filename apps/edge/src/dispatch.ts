import { ga4Connector } from '@tk/connector-ga4';
import { metaConnector } from '@tk/connector-meta';
import { BACKOFF_SEC, nextAttemptAt } from '@tk/connector-contract';
import type { Connector, Outcome } from '@tk/connector-contract';
import type { CanonicalEvent } from '@tk/core';
import { getDestinationSecret } from './clients';
import type { Db } from './db';
import type { Env } from './env';

/** Conectores registrados. GA4 pelo servidor só para compras de webhook; Google Ads só no navegador (gtag). */
export const registry: Partial<Record<Connector['kind'], Connector>> = { meta: metaConnector, ga4: ga4Connector };

export type DispatchDeps = {
  registry: Partial<Record<Connector['kind'], Connector>>;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
};

/** `error` = falha interna depois da reserva: nada terminal nem agendado foi gravado. */
export type DispatchResult = Outcome | 'expired' | 'skipped' | 'error';

/** Entrega reservada pelo `tk_claim_deliveries`, já com evento e destino juntos. */
export type ClaimedDelivery = {
  id: number;
  client_id: string;
  event_id: string;
  destination_id: string;
  platform_event_name: string;
  /** já inclui a tentativa atual */
  attempts: number;
  payload: CanonicalEvent | null;
  kind: Connector['kind'] | null;
  public_config: Record<string, unknown> | null;
  enabled: boolean | null;
};

/** Workers Free: 50 subrequisições por invocação; 45 deixa margem. */
export const SUBREQUEST_LIMIT = 45;
/** Custo por entrega: segredo (rpc, em cache quase sempre) + fetch + gravação do resultado. */
export const SUBREQUESTS_PER_DELIVERY = 3;

/** Contador de subrequisições de uma invocação, compartilhado entre a coleta e o envio. */
export class SubrequestBudget {
  remaining: number;
  constructor(limit: number = SUBREQUEST_LIMIT) {
    this.remaining = limit;
  }
  /** Reserva `n`; `false` (sem gastar nada) se não couber. */
  take(n: number): boolean {
    if (n > this.remaining) return false;
    this.remaining -= n;
    return true;
  }
  /** Registra gasto já feito (pode zerar o saldo, nunca deixa negativo). */
  spend(n: number): void {
    this.remaining = Math.max(0, this.remaining - n);
  }
}

export const FETCH_TIMEOUT_MS = 8000;
export const ERROR_BODY_MAX = 4096;
/** Prazo da reserva feita antes de enviar: se o Worker morrer no meio, a entrega volta à fila depois disso. */
export const CLAIM_LEASE_MS = 120_000;

const defaultDeps = (): DispatchDeps => ({ registry, fetch: (url, init) => globalThis.fetch(url, init) });

const iso = (ms: number): string => new Date(ms).toISOString();

/** Troca todas as ocorrências do segredo (cru ou codificado em URL) por `***` e limita o tamanho. */
export function sanitizeBody(body: string, secret: string): string {
  let out = body;
  if (secret) {
    for (const variant of new Set([secret, encodeURIComponent(secret), encodeURI(secret)])) {
      out = out.split(variant).join('***');
    }
  }
  return out.slice(0, ERROR_BODY_MAX);
}

/**
 * Reserva, numa única chamada ao banco, entregas pendentes vencidas (todas as de `ids`, ou as mais antigas se
 * `ids` for null). Só uma execução (envio imediato ou cron) ganha cada linha; o banco já conta a tentativa.
 * Pega no máximo o que ainda cabe no orçamento de subrequisições; o resto fica pendente para o cron.
 */
export async function claimDeliveries(
  db: Db,
  ids: number[] | null,
  limit: number,
  nowMs: number,
  budget: SubrequestBudget,
): Promise<ClaimedDelivery[]> {
  const fit = Math.min(limit, Math.floor((budget.remaining - 1) / SUBREQUESTS_PER_DELIVERY));
  if (fit < 1 || !budget.take(1)) return [];
  const res = await db.rpc('tk_claim_deliveries', {
    p_ids: ids,
    p_limit: fit,
    p_now: iso(nowMs),
    p_lease_seconds: CLAIM_LEASE_MS / 1000,
  });
  if (res.error || !Array.isArray(res.data)) return [];
  return (res.data as ClaimedDelivery[]).map((r) => ({ ...r, id: Number(r.id) }));
}

async function save(db: Db, delivery: ClaimedDelivery, patch: Record<string, unknown>, nowMs: number): Promise<void> {
  const res = await db
    .from('deliveries')
    .update({ ...patch, updated_at: iso(nowMs) })
    .eq('id', delivery.id)
    .eq('client_id', delivery.client_id);
  if (res.error) throw new Error('save_failed');
}

/**
 * Envia uma entrega já reservada e grava o resultado (segredo em cache + fetch + 1 gravação).
 * Nunca lança e nunca registra segredo, corpo ou dados do evento.
 */
export async function dispatchDelivery(
  db: Db,
  delivery: ClaimedDelivery,
  _env: Env,
  nowMs: number,
  deps: DispatchDeps = defaultDeps(),
): Promise<DispatchResult> {
  try {
    if (delivery.attempts > BACKOFF_SEC.length + 1) {
      await save(db, delivery, { status: 'failed', error_body: 'max_attempts', next_attempt_at: null }, nowMs);
      return 'failed';
    }
    const connector = delivery.kind ? deps.registry[delivery.kind] : undefined;
    const event = delivery.payload;
    if (delivery.enabled !== true || !connector || typeof event?.event_time !== 'number') {
      await save(db, delivery, { status: 'skipped', next_attempt_at: null }, nowMs);
      return 'skipped';
    }

    if (nowMs / 1000 - event.event_time > connector.maxEventAgeSec) {
      await save(db, delivery, { status: 'expired', next_attempt_at: null }, nowMs);
      return 'expired';
    }

    const retryOrFail = async (errorBody: string, lastStatus: number | null): Promise<DispatchResult> => {
      const next = nextAttemptAt(delivery.attempts - 1, nowMs);
      await save(
        db,
        delivery,
        next === null
          ? { status: 'failed', last_status: lastStatus, error_body: errorBody, next_attempt_at: null }
          : { status: 'pending', last_status: lastStatus, error_body: errorBody, next_attempt_at: iso(next) },
        nowMs,
      );
      return next === null ? 'failed' : 'retry';
    };

    let secret: string;
    try {
      secret = await getDestinationSecret(delivery.destination_id, db, nowMs);
    } catch {
      return await retryOrFail('secret_unavailable', null);
    }

    let req;
    try {
      req = connector.buildServerRequest(event, { event_name: delivery.platform_event_name }, delivery.public_config ?? {}, secret);
    } catch {
      await save(db, delivery, { status: 'failed', error_body: 'build_error', next_attempt_at: null }, nowMs);
      return 'failed';
    }
    if (!req) {
      await save(db, delivery, { status: 'skipped', next_attempt_at: null }, nowMs);
      return 'skipped';
    }

    let status: number;
    let body: string;
    try {
      const res = await deps.fetch(req.url, { ...req.init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      status = res.status;
      body = await res.text().catch(() => '');
    } catch (err) {
      const name = (err as { name?: string } | null)?.name;
      return await retryOrFail(name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network_error', null);
    }

    const outcome = connector.classify(status, body);
    if (outcome === 'sent') {
      await save(db, delivery, { status: 'sent', last_status: status, error_body: null, next_attempt_at: null }, nowMs);
      return 'sent';
    }
    const errorBody = sanitizeBody(body, secret);
    if (outcome === 'retry') return await retryOrFail(errorBody, status);
    await save(db, delivery, { status: 'failed', last_status: status, error_body: errorBody, next_attempt_at: null }, nowMs);
    return 'failed';
  } catch {
    // A tentativa já foi contada pela reserva; a linha volta à fila quando a reserva vencer.
    console.error('dispatch: delivery_failed');
    return 'error';
  }
}

/** Envia as entregas reservadas em sequência, sem começar uma que não caiba no orçamento. */
export async function dispatchClaimed(
  db: Db,
  claimed: ClaimedDelivery[],
  env: Env,
  nowMs: () => number,
  budget: SubrequestBudget,
  deps: DispatchDeps = defaultDeps(),
): Promise<number> {
  let done = 0;
  for (const delivery of claimed) {
    if (!budget.take(SUBREQUESTS_PER_DELIVERY)) break;
    if ((await dispatchDelivery(db, delivery, env, nowMs(), deps)) !== 'error') done++;
  }
  return done;
}

/** Envio imediato (usado pela coleta): reserva tudo numa chamada e envia. Nunca lança. */
export async function dispatchNow(
  db: Db,
  deliveryIds: number[],
  env: Env,
  nowMs: number,
  budget: SubrequestBudget = new SubrequestBudget(),
  deps: DispatchDeps = defaultDeps(),
): Promise<void> {
  try {
    if (deliveryIds.length === 0) return;
    const claimed = await claimDeliveries(db, deliveryIds, deliveryIds.length, nowMs, budget);
    await dispatchClaimed(db, claimed, env, () => nowMs, budget, deps);
  } catch {
    console.error('dispatch: now_failed');
  }
}
