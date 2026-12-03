import { publishedConfigSchema } from '@tk/core';
import type { DbResult, SeedDb } from './register';
import { configPlatforms, listPlatforms } from './platforms';
import {
  buildConfig,
  DEFAULT_LEAD_SELECTOR,
  maskSecret,
  maskToken,
  parseGoogleAds,
  validateGa4Secret,
  validateLeadPage,
  validateLeadSelector,
  validateMeasurementId,
  validatePixelId,
  type EventSwitches,
  type GoogleAdsLabels,
} from './validate';

type Row = Record<string, unknown>;
export type SelectResult = { data: Row[] | null; error: { message: string } | null };

/** Consulta de leitura encadeável (subconjunto do PostgrestFilterBuilder). */
export interface SelectQuery extends PromiseLike<SelectResult> {
  eq(column: string, value: unknown): SelectQuery;
  order(column: string, options?: { ascending?: boolean }): SelectQuery;
  limit(count: number): SelectQuery;
  gte(column: string, value: unknown): SelectQuery;
}

/** update/delete com filtros encadeados (ex.: `.eq('id', x).eq('client_id', y)`). */
export interface FilterQuery extends PromiseLike<{ data?: unknown; error: { message: string } | null }> {
  eq(column: string, value: unknown): FilterQuery;
}

/** Subconjunto do cliente do Supabase (service_role) usado pelo painel. */
export interface AdminDb extends SeedDb {
  from(table: string): {
    insert(row: Record<string, unknown>): DbResult;
    update(row: Record<string, unknown>): { eq(column: string, value: unknown): FilterQuery };
    delete(): { eq(column: string, value: unknown): FilterQuery };
    select(columns: string): SelectQuery;
  };
  rpc(fn: string, args: Record<string, unknown>): DbResult;
}

export type Result<T extends object = object> = ({ ok: true } & T) | { ok: false; message: string };

const GENERIC = 'Não foi possível salvar agora. Tente de novo em instantes.';

async function selectRows(q: SelectQuery): Promise<Row[] | null> {
  try {
    const { data, error } = await q;
    return error ? null : (data ?? []);
  } catch {
    return null;
  }
}

async function ok(r: DbResult): Promise<boolean> {
  try {
    return (await r).error === null;
  } catch {
    return false;
  }
}

/** Seletor do formulário e trecho da página do evento Lead de uma config publicada. */
export function readLeadSettings(config: unknown): { leadFormSelector: string; leadPageContains: string } {
  const parsed = publishedConfigSchema.safeParse(config);
  const lead = parsed.success ? parsed.data.events.find((e) => e.key === 'lead') : undefined;
  return {
    leadFormSelector: lead?.trigger.type === 'form_submit' ? lead.trigger.form_selector : DEFAULT_LEAD_SELECTOR,
    leadPageContains: lead?.conditions.find((c) => c.field === 'page_url' && c.op === 'contains')?.value ?? '',
  };
}

/** Interruptores de Lead e WhatsApp da config publicada. Sem a definição (config antiga) ou inválida: ligado. */
export function readEventSwitches(config: unknown): EventSwitches {
  const parsed = publishedConfigSchema.safeParse(config);
  const on = (key: string) => (parsed.success ? parsed.data.events.find((e) => e.key === key)?.enabled !== false : true);
  return { lead: on('lead'), whatsapp: on('whatsapp') };
}

export type DestinationKind = 'meta' | 'ga4' | 'google_ads';
type Destination = { id: string; publicConfig: Row; enabled: boolean };

async function findDestination(db: AdminDb, clientId: string, kind: DestinationKind): Promise<Destination | null> {
  const rows = await selectRows(db.from('destinations').select('id, public_config, enabled').eq('client_id', clientId).eq('kind', kind).limit(1));
  const row = rows?.[0];
  if (!row || typeof row.id !== 'string') return null;
  const pc = row.public_config;
  return { id: row.id, publicConfig: pc && typeof pc === 'object' ? { ...(pc as Row) } : {}, enabled: row.enabled !== false };
}

/** Rótulos do Google Ads por evento; `lead_label` (formato antigo) vale como o do Lead. */
export function readGoogleAdsLabels(pc: Row): GoogleAdsLabels {
  const raw = pc.labels && typeof pc.labels === 'object' ? (pc.labels as Row) : {};
  const out: GoogleAdsLabels = {};
  const lead = typeof raw.lead === 'string' && raw.lead ? raw.lead : typeof pc.lead_label === 'string' ? pc.lead_label : '';
  if (lead) out.lead = lead;
  for (const key of ['whatsapp', 'page_view'] as const) if (typeof raw[key] === 'string' && raw[key]) out[key] = raw[key] as string;
  return out;
}

const findMetaDestination = (db: AdminDb, clientId: string) => findDestination(db, clientId, 'meta');

/**
 * Publica uma nova versão (maior versão existente + 1) com os eventos padrão (PageView, Lead e WhatsApp, com os
 * interruptores informados; sem eles, tudo ligado), todas as plataformas ativas do cliente (pixels da Meta, GA4,
 * contas do Google Ads e pixels da OpenAI, na ordem de criação) e o DDI; depois aponta `clients.published_version`.
 */
export async function publishNewVersion(
  db: AdminDb,
  input: { clientId: string; leadFormSelector: string; leadPageContains: string; events?: EventSwitches | undefined },
): Promise<Result<{ version: number }>> {
  const leadFormSelector = input.leadFormSelector.trim();
  const leadPageContains = input.leadPageContains.trim();
  const leadErr = validateLeadSelector(leadFormSelector) ?? validateLeadPage(leadPageContains);
  if (leadErr) return { ok: false, message: leadErr };

  const clients = await selectRows(db.from('clients').select('id, default_ddi').eq('id', input.clientId).limit(1));
  if (clients === null) return { ok: false, message: GENERIC };
  const client = clients[0];
  if (!client) return { ok: false, message: 'Cliente não encontrado.' };

  const platforms = await listPlatforms(db, input.clientId);
  if (platforms === null) return { ok: false, message: GENERIC };
  const active = configPlatforms(platforms);

  const versions = await selectRows(
    db.from('config_versions').select('version').eq('client_id', input.clientId).order('version', { ascending: false }).limit(1),
  );
  if (versions === null) return { ok: false, message: GENERIC };
  const version = (typeof versions[0]?.version === 'number' ? versions[0].version : 0) + 1;

  const config = buildConfig({
    clientId: input.clientId,
    ddi: typeof client.default_ddi === 'string' ? client.default_ddi : '55',
    leadFormSelector,
    leadPageContains,
    version,
    events: input.events,
    platforms: active,
  });
  if (!publishedConfigSchema.safeParse(config).success) return { ok: false, message: 'Configuração inválida.' };

  if (!(await ok(db.from('config_versions').insert({ client_id: input.clientId, version, config })))) {
    return { ok: false, message: GENERIC };
  }
  if (!(await ok(db.from('clients').update({ published_version: version }).eq('id', input.clientId)))) {
    return { ok: false, message: GENERIC };
  }
  return { ok: true, version };
}

/**
 * Atualiza o destino Meta do cliente.
 * - `pixelId`: undefined mantém.
 * - `token`: vazio/undefined mantém o segredo atual; preenchido grava no Vault (RPC) e atualiza `token_hint` e `token_saved_at`.
 * - `testEventCode`: undefined mantém; vazio remove; preenchido troca.
 * `pixelChanged` avisa que é preciso publicar nova versão (a config do navegador leva o Pixel).
 */
export async function updateMetaDestination(
  db: AdminDb,
  input: { clientId: string; pixelId?: string | undefined; token?: string | undefined; testEventCode?: string | undefined },
  now: () => Date = () => new Date(),
): Promise<Result<{ pixelChanged: boolean }>> {
  const pixelId = input.pixelId?.trim();
  const token = input.token?.trim() ?? '';
  if (pixelId !== undefined) {
    const err = validatePixelId(pixelId);
    if (err) return { ok: false, message: err };
  }

  const dest = await findMetaDestination(db, input.clientId);
  if (!dest) return { ok: false, message: 'Destino Meta não encontrado para este cliente.' };

  const next: Row = { ...dest.publicConfig };
  const pixelChanged = pixelId !== undefined && pixelId !== next.pixel_id;
  if (pixelId !== undefined) next.pixel_id = pixelId;

  if (token !== '') {
    // O segredo vai primeiro: se falhar, nada muda na tabela.
    if (!(await ok(db.rpc('tk_set_destination_secret', { p_destination_id: dest.id, p_secret: token })))) {
      return { ok: false, message: 'Não foi possível guardar o token. Nada foi alterado.' };
    }
    next.token_hint = maskToken(token);
    next.token_saved_at = now().toISOString();
  }

  if (input.testEventCode !== undefined) {
    const code = input.testEventCode.trim();
    if (code === '') delete next.test_event_code;
    else next.test_event_code = code;
  }

  if (!(await ok(db.from('destinations').update({ public_config: next }).eq('id', dest.id)))) {
    return { ok: false, message: GENERIC };
  }
  return { ok: true, pixelChanged };
}

/**
 * Cria o destino (se ainda não existe) ou atualiza o `public_config`. Com `secret`, grava no Vault.
 * Na criação, se o segredo falhar, o destino é apagado (nada fica pela metade).
 */
async function upsertDestination(
  db: AdminDb,
  input: { clientId: string; kind: DestinationKind; label: string; publicConfig: Row; secret?: string | undefined },
  newId: () => string,
): Promise<Result> {
  const existing = await findDestination(db, input.clientId, input.kind);
  const setSecret = (id: string) => db.rpc('tk_set_destination_secret', { p_destination_id: id, p_secret: input.secret });
  const SECRET_FAIL = 'Não foi possível guardar o segredo. Nada foi alterado.';
  if (existing) {
    if (input.secret && !(await ok(setSecret(existing.id)))) return { ok: false, message: SECRET_FAIL };
    const next = { ...existing.publicConfig, ...input.publicConfig };
    if (!(await ok(db.from('destinations').update({ public_config: next, enabled: true }).eq('id', existing.id)))) {
      return { ok: false, message: GENERIC };
    }
    return { ok: true };
  }
  const id = newId();
  const row = { id, client_id: input.clientId, kind: input.kind, label: input.label, public_config: input.publicConfig, enabled: true };
  if (!(await ok(db.from('destinations').insert(row)))) return { ok: false, message: GENERIC };
  if (input.secret && !(await ok(setSecret(id)))) {
    await ok(db.from('destinations').delete().eq('id', id));
    return { ok: false, message: SECRET_FAIL };
  }
  return { ok: true };
}

/**
 * GA4: ID de métricas (G-…) e segredo da API do Measurement Protocol.
 * Segredo vazio mantém o atual; na primeira vez ele é obrigatório. O segredo só vai para o Vault.
 */
export async function updateGa4Destination(
  db: AdminDb,
  input: { clientId: string; measurementId: string; apiSecret: string },
  newId: () => string = () => crypto.randomUUID(),
): Promise<Result> {
  const measurementId = input.measurementId.trim().toUpperCase();
  const secret = input.apiSecret.trim();
  const idErr = validateMeasurementId(measurementId) ?? (secret !== '' ? validateGa4Secret(secret) : null);
  if (idErr) return { ok: false, message: idErr };
  const existing = await findDestination(db, input.clientId, 'ga4');
  if (!existing && secret === '') return { ok: false, message: validateGa4Secret('') ?? '' };
  const publicConfig: Row = { measurement_id: measurementId };
  if (secret !== '') publicConfig.secret_hint = maskSecret(secret);
  return upsertDestination(db, { clientId: input.clientId, kind: 'ga4', label: 'GA4', publicConfig, secret: secret || undefined }, newId);
}

/** Google Ads: ID de conversão e rótulo do Lead. Sem segredo (a conversão sai do navegador). */
export async function updateGoogleAdsDestination(
  db: AdminDb,
  input: { clientId: string; conversionId: string; leadLabel: string; whatsappLabel?: string; pageViewLabel?: string },
  newId: () => string = () => crypto.randomUUID(),
): Promise<Result> {
  const parsed = parseGoogleAds(input.conversionId, { lead: input.leadLabel, whatsapp: input.whatsappLabel ?? '', page_view: input.pageViewLabel ?? '' });
  if (!parsed.ok) return parsed;
  return upsertDestination(
    db,
    { clientId: input.clientId, kind: 'google_ads', label: 'Google Ads', publicConfig: { conversion_id: parsed.conversionId, labels: parsed.labels, lead_label: parsed.leadLabel } },
    newId,
  );
}

/** Desconecta o GA4 ou o Google Ads (o gatilho apaga o segredo do Vault). A Meta não sai por aqui. */
export async function removeDestination(db: AdminDb, clientId: string, kind: 'ga4' | 'google_ads'): Promise<Result> {
  if (kind !== 'ga4' && kind !== 'google_ads') return { ok: false, message: 'Destino inválido.' };
  const dest = await findDestination(db, clientId, kind);
  if (!dest) return { ok: true };
  if (!(await ok(db.from('destinations').delete().eq('id', dest.id)))) return { ok: false, message: GENERIC };
  return { ok: true };
}

/** Segredo de um destino (token da Meta, segredo do GA4), lido do Vault. Só para o "Testar conexão". */
export async function readDestinationSecret(db: AdminDb, clientId: string, kind: 'meta' | 'ga4'): Promise<string | null> {
  const dest = await findDestination(db, clientId, kind);
  if (!dest) return null;
  try {
    const { data, error } = await db.rpc('tk_get_destination_secret', { p_destination_id: dest.id });
    return !error && typeof data === 'string' && data !== '' ? data : null;
  } catch {
    return null;
  }
}

/** Apaga o cliente; a cascata remove hostnames, destinos e versões, e o gatilho apaga o segredo do Vault. */
export async function deleteClient(db: AdminDb, clientId: string): Promise<Result> {
  if (!(await ok(db.from('clients').delete().eq('id', clientId)))) {
    return { ok: false, message: 'Não foi possível excluir o cliente. Tente de novo.' };
  }
  return { ok: true };
}
