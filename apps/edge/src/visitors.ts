import { gaClientIdFromCookie, hasAttribution } from '@tk/core';
import type { CapturedParams } from '@tk/core';
import type { ReadonlyClientRuntime } from './clients';
import type { Db, Row } from './db';
import type { CookieState } from './set-cookies';

/** Atribuição last-click anterior vale por 30 dias quando a visita chega sem UTM/ID de clique. */
export const ATTRIBUTION_TTL_MS = 30 * 86_400_000;

function expired(at: unknown, nowMs: number): boolean {
  if (typeof at !== 'string') return false;
  const t = Date.parse(at);
  return Number.isFinite(t) && nowMs - t > ATTRIBUTION_TTL_MS;
}

/**
 * Id do visitante, estável, só deste cliente, para quando o `vid` do navegador já pertence a outro
 * cliente: SHA-256(`client_id:vid`) formatado como UUID versão 8 (RFC 9562, formato próprio).
 */
export async function clientScopedVisitorId(clientId: string, vid: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${clientId}:${vid.toLowerCase()}`));
  const b = new Uint8Array(digest).slice(0, 16);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x80; // versão 8
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80; // variante RFC 9562
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Cria ou atualiza o visitante do cliente e devolve o id efetivo a usar nos eventos e na identidade.
 * Se `state.vid` já pertence a outro cliente, a linha dele nunca é tocada: usa-se
 * `clientScopedVisitorId(client_id, vid)` (isolamento por `client_id`). Erros viram `Error` com código curto, sem dados.
 */
export async function upsertVisitor(
  db: Db,
  client: ReadonlyClientRuntime,
  state: CookieState,
  attribution: CapturedParams,
  ip: string,
  ua: string,
  nowMs: number,
  extra: VisitExtra = {},
): Promise<string> {
  const own = await writeVisitor(db, client, state.vid, state, attribution, ip, ua, nowMs, extra);
  if (own) return state.vid;
  const scoped = await clientScopedVisitorId(client.client_id, state.vid);
  if (!(await writeVisitor(db, client, scoped, state, attribution, ip, ua, nowMs, extra))) throw new Error('visitor_conflict');
  return scoped;
}

/** Dados da visita além dos cookies: sessão do GA4 e última página (usados pela compra via webhook). */
export type VisitExtra = { ga_session_id?: string | undefined; last_page_url?: string | undefined };

/** `false` (sem gravar nada) quando o id pertence a outro cliente. */
async function writeVisitor(
  db: Db,
  client: ReadonlyClientRuntime,
  id: string,
  state: CookieState,
  attribution: CapturedParams,
  ip: string,
  ua: string,
  nowMs: number,
  extra: VisitExtra,
): Promise<boolean> {
  const now = new Date(nowMs).toISOString();
  const read = await db.from('visitors').select('id,client_id,attribution_at').eq('id', id);
  if (read.error) throw new Error('visitor_read_failed');
  const existing = read.data?.[0];
  if (existing && existing.client_id !== client.client_id) return false;

  const row: Row = {
    last_seen: now,
    fbp: state.fbp,
    ga_client_id: gaClientIdFromCookie(state.ga) ?? null,
    ip,
    user_agent: ua,
  };
  if (state.fbc) row.fbc = state.fbc; // sem `_fbc` nesta visita: mantém o gravado
  if (extra.ga_session_id) row.ga_session_id = extra.ga_session_id;
  if (extra.last_page_url) row.last_page_url = extra.last_page_url;
  if (hasAttribution(attribution)) {
    row.attribution = attribution;
    row.attribution_at = now;
  } else if (existing && expired(existing.attribution_at, nowMs)) {
    row.attribution = null;
    row.attribution_at = null;
  }

  if (!existing) {
    const ins = await db
      .from('visitors')
      .upsert({ id, client_id: client.client_id, first_seen: now, ...row }, { onConflict: 'id', ignoreDuplicates: true })
      .select('id');
    if (ins.error) throw new Error('visitor_insert_failed');
    if ((ins.data ?? []).length > 0) return true;
    // Nada inserido: outra requisição gravou o mesmo id entre a leitura e a inserção. Relê para saber de quem é.
    const again = await db.from('visitors').select('id,client_id').eq('id', id);
    if (again.error) throw new Error('visitor_read_failed');
    const raced = again.data?.[0];
    if (!raced) throw new Error('visitor_insert_failed');
    if (raced.client_id !== client.client_id) return false;
  }
  const upd = await db.from('visitors').update(row).eq('id', id).eq('client_id', client.client_id);
  if (upd.error) throw new Error('visitor_update_failed');
  return true;
}
