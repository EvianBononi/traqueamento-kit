/**
 * Tela "Plataformas": cada linha de `destinations` (meta, ga4, google_ads, openai) vira um cartão.
 * Várias linhas do mesmo tipo por cliente (ex.: dois pixels da Meta). Toda leitura e escrita é filtrada
 * pelo `client_id` E pelo `id` do destino: o destino de outro cliente simplesmente não existe aqui.
 * Segredos (token da Meta, chave do GA4) só vão ao cofre pela RPC; na tabela fica só a dica mascarada.
 */
import { explainFailure, testGa4Connection, testMetaConnection, type CheckResult } from './connection';
import type { AdminDb, Result, SelectQuery } from './manage';
import {
  EVENT_KEYS,
  legacyConversions,
  maskSecret,
  maskToken,
  MAX_CONFIG_IDS,
  validateGa4Secret,
  validateMeasurementId,
  validatePixelId,
  validateToken,
  type AdsConversion,
  type ConfigPlatforms,
  type EventKey,
  type GoogleAdsLabels,
} from './validate';

type Row = Record<string, unknown>;

export const PLATFORM_KINDS = ['meta', 'ga4', 'google_ads', 'openai'] as const;
export type PlatformKind = (typeof PLATFORM_KINDS)[number];

/** Nome de cada plataforma na tela e rótulo padrão gravado quando o usuário não dá um nome. */
export const PLATFORM_NAMES: Record<PlatformKind, string> = {
  meta: 'Meta',
  ga4: 'Google Analytics 4',
  google_ads: 'Google Ads',
  openai: 'OpenAI Ads',
};
/** Rótulos que o sistema gravava sozinho (não são um nome dado pelo usuário). */
const DEFAULT_LABELS = new Set(['meta', 'ga4', 'google analytics 4', 'google ads', 'openai', 'openai ads']);

type Base = { id: string; label: string | null; enabled: boolean };
export type ClientPlatform =
  | (Base & { kind: 'meta'; pixelId: string; tokenHint: string | null; testEventCode: string | null; tokenSavedAt?: string | null })
  | (Base & { kind: 'ga4'; measurementId: string; secretHint: string | null })
  | (Base & { kind: 'google_ads'; conversionId: string; conversions: AdsConversion[]; previousIds?: string[] })
  | (Base & { kind: 'openai'; pixelId: string });

export const MAX_LABEL = 60;
export const MAX_PLATFORMS_PER_KIND = MAX_CONFIG_IDS;
export const MAX_CONVERSIONS = MAX_CONFIG_IDS;
const MAX_TOKEN = 4096;
const MAX_TEST_CODE = 100;

const GENERIC = 'Não foi possível salvar agora. Tente de novo em instantes.';
const SECRET_FAIL = 'Não foi possível guardar a chave no cofre. Nada foi alterado.';

const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '').slice(0, 10) : []);
const isKind = (v: unknown): v is PlatformKind => (PLATFORM_KINDS as readonly unknown[]).includes(v);

// ---------- Validação ----------

export function validateLabel(v: string): string | null {
  return v.length > MAX_LABEL ? `O nome pode ter no máximo ${MAX_LABEL} caracteres.` : null;
}

export function validateOpenAiPixelId(v: string): string | null {
  return /^[A-Za-z0-9_-]{6,64}$/.test(v) ? null : 'O ID do pixel da OpenAI tem de 6 a 64 letras, números, - ou _. Copie de novo, sem espaços.';
}

/** ID de conversão do Google Ads: "AW-123456789" ou só o número; o que vier depois de uma barra é ignorado. */
export function normalizeConversionId(v: string): string | null {
  let id = v.trim().split('/')[0]?.trim().toUpperCase() ?? '';
  if (/^\d+$/.test(id)) id = `AW-${id}`;
  return /^AW-\d{6,15}$/.test(id) ? id : null;
}

export function validateConversionLabel(v: string): string | null {
  if (v === '') return 'Informe o rótulo da conversão.';
  return /^[A-Za-z0-9_-]{1,100}$/.test(v) ? null : 'O rótulo tem só letras, números, - e _ (até 100). Copie de novo, sem espaços.';
}

// ---------- Leitura ----------

/** Conversões da conta: `conversions` (formato novo) ou os rótulos antigos (`labels`, `lead_label`). */
export function readConversions(pc: Row): AdsConversion[] {
  if (Array.isArray(pc.conversions)) {
    return (pc.conversions as unknown[]).flatMap((c) => {
      if (!c || typeof c !== 'object') return [];
      const r = c as Row;
      const id = str(r.id);
      const name = str(r.name);
      const label = str(r.label);
      if (!id || !name || !label) return [];
      const key = (EVENT_KEYS as readonly unknown[]).includes(r.event_key) ? (r.event_key as EventKey) : undefined;
      const prev = strList(r.previous_labels);
      return [{ id, name, label, ...(key ? { event_key: key } : {}), ...(prev.length ? { previous_labels: prev } : {}) }];
    });
  }
  const raw = pc.labels && typeof pc.labels === 'object' ? (pc.labels as Row) : {};
  const labels: GoogleAdsLabels = {};
  const lead = str(raw.lead) ?? str(pc.lead_label);
  if (lead) labels.lead = lead;
  for (const k of ['whatsapp', 'page_view'] as const) {
    const v = str(raw[k]);
    if (v) labels[k] = v;
  }
  return legacyConversions(labels);
}

const KIND_ORDER: Record<PlatformKind, number> = { meta: 0, ga4: 1, google_ads: 2, openai: 3 };

/**
 * Linhas de `destinations` → cartões, na ordem de criação. As linhas novas guardam `created_at` no
 * `public_config`; as antigas (sem ele) vêm antes, na ordem Meta, GA4, Google Ads.
 */
export function readPlatforms(rows: Row[]): ClientPlatform[] {
  const out: Array<{ p: ClientPlatform; at: string }> = [];
  for (const row of rows) {
    const id = str(row.id);
    if (!id || !isKind(row.kind)) continue;
    const pc = row.public_config && typeof row.public_config === 'object' ? (row.public_config as Row) : {};
    const rawLabel = typeof row.label === 'string' ? row.label.trim() : '';
    const base: Base = { id, label: rawLabel && !DEFAULT_LABELS.has(rawLabel.toLowerCase()) ? rawLabel : null, enabled: row.enabled !== false };
    let p: ClientPlatform | null = null;
    if (row.kind === 'meta') {
      const pixelId = str(pc.pixel_id);
      if (pixelId) p = { ...base, kind: 'meta', pixelId, tokenHint: str(pc.token_hint), testEventCode: str(pc.test_event_code), tokenSavedAt: str(pc.token_saved_at) };
    } else if (row.kind === 'ga4') {
      const measurementId = str(pc.measurement_id);
      if (measurementId) p = { ...base, kind: 'ga4', measurementId, secretHint: str(pc.secret_hint) };
    } else if (row.kind === 'google_ads') {
      const conversionId = str(pc.conversion_id);
      const previousIds = strList(pc.previous_ids);
      if (conversionId) p = { ...base, kind: 'google_ads', conversionId, conversions: readConversions(pc), ...(previousIds.length ? { previousIds } : {}) };
    } else {
      const pixelId = str(pc.pixel_id);
      if (pixelId) p = { ...base, kind: 'openai', pixelId };
    }
    if (p) out.push({ p, at: str(pc.created_at) ?? '' });
  }
  out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : KIND_ORDER[a.p.kind] - KIND_ORDER[b.p.kind]));
  return out.map((x) => x.p);
}

/** Plataformas ativas no formato da config publicada. */
export function configPlatforms(platforms: ClientPlatform[]): ConfigPlatforms {
  const on = platforms.filter((p) => p.enabled);
  const out: ConfigPlatforms = { metaPixelIds: [], measurementIds: [], adsAccounts: [], openaiPixelIds: [] };
  for (const p of on) {
    if (p.kind === 'meta') out.metaPixelIds.push(p.pixelId);
    else if (p.kind === 'ga4') out.measurementIds.push(p.measurementId);
    else if (p.kind === 'google_ads') out.adsAccounts.push({ conversionId: p.conversionId, conversions: p.conversions, ...(p.previousIds ? { previousIds: p.previousIds } : {}) });
    else out.openaiPixelIds.push(p.pixelId);
  }
  return out;
}

const COLUMNS = 'id, kind, label, public_config, enabled';

async function rows(q: SelectQuery): Promise<Row[] | null> {
  try {
    const { data, error } = await q;
    return error ? null : (data ?? []);
  } catch {
    return null;
  }
}

async function done(r: PromiseLike<{ error: unknown }>): Promise<boolean> {
  try {
    return (await r).error === null;
  } catch {
    return false;
  }
}

/** Todas as plataformas do cliente (null = erro no banco). */
export async function listPlatforms(db: AdminDb, clientId: string): Promise<ClientPlatform[] | null> {
  const r = await rows(db.from('destinations').select(COLUMNS).eq('client_id', clientId));
  return r === null ? null : readPlatforms(r);
}

type Found = { platform: ClientPlatform; publicConfig: Row };

/** Uma plataforma do cliente, sempre pelo par (client_id, id). */
async function findPlatform(db: AdminDb, clientId: string, id: string): Promise<Found | null> {
  const r = await rows(db.from('destinations').select(COLUMNS).eq('client_id', clientId).eq('id', id).limit(1));
  const row = r?.[0];
  const platform = row ? readPlatforms([row])[0] : undefined;
  if (!row || !platform) return null;
  const pc = row.public_config && typeof row.public_config === 'object' ? { ...(row.public_config as Row) } : {};
  return { platform, publicConfig: pc };
}

const NOT_FOUND = 'Plataforma não encontrada.';

// ---------- Escrita ----------

/**
 * Campos do formulário de cada tipo (texto como veio do formulário):
 * - meta: pixelId, token (vazio na edição mantém), testEventCode (vazio remove)
 * - ga4: measurementId, apiSecret (vazio na edição mantém)
 * - google_ads: conversionId
 * - openai: pixelId
 */
export type PlatformFields = Partial<Record<'pixelId' | 'token' | 'testEventCode' | 'measurementId' | 'apiSecret' | 'conversionId', string>>;

/** Valida os campos e devolve o `public_config` novo e o segredo (se houver) a guardar no cofre. */
function applyFields(kind: PlatformKind, f: PlatformFields, current: Row | null, now: Date): Result<{ pc: Row; secret?: string }> {
  const v = (k: keyof PlatformFields) => (f[k] ?? '').trim();
  const pc: Row = { ...(current ?? {}) };
  if (kind === 'meta') {
    const pixelId = v('pixelId');
    const token = v('token');
    const code = v('testEventCode');
    const err =
      validatePixelId(pixelId) ??
      (token.length > MAX_TOKEN ? `O token pode ter no máximo ${MAX_TOKEN} caracteres.` : null) ??
      (!current ? validateToken(token) : null) ??
      (code.length > MAX_TEST_CODE ? `O código de teste pode ter no máximo ${MAX_TEST_CODE} caracteres.` : null);
    if (err) return { ok: false, message: err };
    pc.pixel_id = pixelId;
    if (code) pc.test_event_code = code;
    else delete pc.test_event_code;
    if (token) {
      pc.token_hint = maskToken(token);
      // Quase todo token da Meta termina igual (…ZDZD): a data mostra que o token foi mesmo trocado.
      pc.token_saved_at = now.toISOString();
    }
    return { ok: true, pc, ...(token ? { secret: token } : {}) };
  }
  if (kind === 'ga4') {
    const measurementId = v('measurementId').toUpperCase();
    const secret = v('apiSecret');
    const err = validateMeasurementId(measurementId) ?? (secret !== '' || !current ? validateGa4Secret(secret) : null);
    if (err) return { ok: false, message: err };
    pc.measurement_id = measurementId;
    if (secret) pc.secret_hint = maskSecret(secret);
    return { ok: true, pc, ...(secret ? { secret } : {}) };
  }
  if (kind === 'google_ads') {
    const conversionId = normalizeConversionId(v('conversionId'));
    if (!conversionId) return { ok: false, message: 'O ID de conversão começa com AW- e tem só números depois (ex.: AW-123456789).' };
    pc.conversion_id = conversionId;
    if (!current) pc.conversions = [];
    return { ok: true, pc };
  }
  const pixelId = v('pixelId');
  const err = validateOpenAiPixelId(pixelId);
  if (err) return { ok: false, message: err };
  pc.pixel_id = pixelId;
  return { ok: true, pc };
}

const DUPLICATE = 'Esta plataforma já está cadastrada neste cliente.';

/** Id que identifica a plataforma na própria rede (Pixel, G-, AW-, id da OpenAI). */
function platformKey(p: ClientPlatform): string {
  return p.kind === 'ga4' ? p.measurementId : p.kind === 'google_ads' ? p.conversionId : p.pixelId;
}
function keyOf(kind: PlatformKind, pc: Row): string {
  const v = kind === 'ga4' ? pc.measurement_id : kind === 'google_ads' ? pc.conversion_id : pc.pixel_id;
  return typeof v === 'string' ? v : '';
}

const setSecret = (db: AdminDb, id: string, secret: string) => db.rpc('tk_set_destination_secret', { p_destination_id: id, p_secret: secret });

/** Cadastra uma plataforma nova (o mesmo tipo pode repetir). Na criação, se o cofre falhar, a linha é apagada. */
export async function createPlatform(
  db: AdminDb,
  input: { clientId: string; kind: PlatformKind; label: string; fields: PlatformFields },
  newId: () => string = () => crypto.randomUUID(),
  now: () => Date = () => new Date(),
): Promise<Result<{ id: string }>> {
  if (!isKind(input.kind)) return { ok: false, message: 'Plataforma inválida.' };
  const label = input.label.trim();
  const labelErr = validateLabel(label);
  if (labelErr) return { ok: false, message: labelErr };
  const fields = applyFields(input.kind, input.fields, null, now());
  if (!fields.ok) return fields;
  const existingRows = await rows(db.from('destinations').select(COLUMNS).eq('client_id', input.clientId).eq('kind', input.kind));
  if (existingRows === null) return { ok: false, message: GENERIC };
  const existing = readPlatforms(existingRows);
  if (existing.some((p) => platformKey(p) === keyOf(input.kind, fields.pc))) return { ok: false, message: DUPLICATE };
  if (existingRows.length >= MAX_PLATFORMS_PER_KIND) return { ok: false, message: `Este cliente já tem ${MAX_PLATFORMS_PER_KIND} plataformas deste tipo.` };
  const id = newId();
  const row = {
    id,
    client_id: input.clientId,
    kind: input.kind,
    label: label || PLATFORM_NAMES[input.kind],
    public_config: { ...fields.pc, created_at: now().toISOString() },
    // Com segredo, a linha nasce desligada e só liga depois que o cofre aceitou a chave.
    enabled: !fields.secret,
  };
  if (!(await done(db.from('destinations').insert(row)))) return { ok: false, message: GENERIC };
  if (fields.secret) {
    const stored = await done(setSecret(db, id, fields.secret));
    if (!stored || !(await done(db.from('destinations').update({ enabled: true }).eq('id', id).eq('client_id', input.clientId)))) {
      await done(db.from('destinations').delete().eq('id', id).eq('client_id', input.clientId));
      return { ok: false, message: stored ? GENERIC : SECRET_FAIL };
    }
  }
  return { ok: true, id };
}

/** Edita uma plataforma do cliente. Segredo em branco mantém o atual; o novo vai ao cofre antes da tabela. */
export async function updatePlatform(
  db: AdminDb,
  input: { clientId: string; id: string; label: string; fields: PlatformFields },
  now: () => Date = () => new Date(),
): Promise<Result<{ kind: PlatformKind; renames: Array<[string, string]> }>> {
  const label = input.label.trim();
  const labelErr = validateLabel(label);
  if (labelErr) return { ok: false, message: labelErr };
  const found = await findPlatform(db, input.clientId, input.id);
  if (!found) return { ok: false, message: NOT_FOUND };
  const kind = found.platform.kind;
  const fields = applyFields(kind, input.fields, found.publicConfig, now());
  if (!fields.ok) return fields;
  const same = await rows(db.from('destinations').select(COLUMNS).eq('client_id', input.clientId).eq('kind', kind));
  if (same === null) return { ok: false, message: GENERIC };
  if (readPlatforms(same).some((p) => p.id !== input.id && platformKey(p) === keyOf(kind, fields.pc))) return { ok: false, message: DUPLICATE };
  if (fields.secret && !(await done(setSecret(db, input.id, fields.secret)))) return { ok: false, message: SECRET_FAIL };
  const before = found.platform;
  if (before.kind === 'google_ads' && fields.pc.conversion_id !== before.conversionId) {
    // Guarda o ID antigo: se a publicação falhar agora, a próxima ainda leva os eventos para o ID novo.
    fields.pc.previous_ids = [...new Set([...(before.previousIds ?? []), before.conversionId])].filter((x) => x !== fields.pc.conversion_id).slice(-10);
  }
  const update = { label: label || PLATFORM_NAMES[kind], public_config: fields.pc };
  if (!(await done(db.from('destinations').update(update).eq('id', input.id).eq('client_id', input.clientId)))) {
    return { ok: false, message: GENERIC };
  }
  // Google Ads com outro ID de conversão: os eventos que usavam as conversões desta conta seguem a conta.
  const renames: Array<[string, string]> =
    before.kind === 'google_ads' && fields.pc.conversion_id !== before.conversionId
      ? before.conversions.map((c) => [`${before.conversionId}/${c.label}`, `${String(fields.pc.conversion_id)}/${c.label}`])
      : [];
  return { ok: true, kind, renames };
}

/**
 * Remove uma plataforma (o gatilho do banco apaga o segredo do cofre). Pode ser a última de qualquer tipo:
 * ao republicar, um tipo sem nenhuma plataforma ativa sai de todos os eventos (`syncEvents`).
 */
export async function removePlatform(db: AdminDb, clientId: string, id: string): Promise<Result<{ kind: PlatformKind }>> {
  const found = await findPlatform(db, clientId, id);
  if (!found) return { ok: false, message: NOT_FOUND };
  const kind = found.platform.kind;
  if (!(await done(db.from('destinations').delete().eq('id', id).eq('client_id', clientId)))) return { ok: false, message: GENERIC };
  return { ok: true, kind };
}

// ---------- Conversões do Google Ads ----------

/** Rótulo colado: aceita "AW-123/rótulo" (aproveita só o rótulo). */
export function parseConversionLabel(v: string): string {
  const t = v.trim();
  const slash = t.lastIndexOf('/');
  return slash >= 0 ? t.slice(slash + 1).trim() : t;
}

/** ID de conversão colado junto com o rótulo ("AW-123/rótulo"), ou null se só veio o rótulo. */
export function pastedConversionId(v: string): string | null {
  const t = v.trim();
  const slash = t.lastIndexOf('/');
  return slash > 0 ? normalizeConversionId(t.slice(0, slash)) : null;
}

const newConversionId = () => `c${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;

async function writeConversions(db: AdminDb, clientId: string, found: Found, conversions: AdsConversion[]): Promise<Result> {
  const pc: Row = { ...found.publicConfig, conversions };
  // O formato antigo (um rótulo por evento) vira a lista de conversões.
  delete pc.labels;
  delete pc.lead_label;
  if (!(await done(db.from('destinations').update({ public_config: pc }).eq('id', found.platform.id).eq('client_id', clientId)))) {
    return { ok: false, message: GENERIC };
  }
  return { ok: true };
}

/** Adiciona (sem `conversionId`) ou edita uma conversão de uma conta do Google Ads do cliente. */
export async function saveConversion(
  db: AdminDb,
  input: { clientId: string; destinationId: string; conversionId?: string | undefined; name: string; label: string },
  newId: () => string = newConversionId,
): Promise<Result<{ renames: Array<[string, string]> }>> {
  const name = input.name.trim();
  const label = parseConversionLabel(input.label);
  if (name === '') return { ok: false, message: 'Dê um nome para a conversão (ex.: Lead).' };
  const err = validateLabel(name) ?? validateConversionLabel(label);
  if (err) return { ok: false, message: err };
  const found = await findPlatform(db, input.clientId, input.destinationId);
  if (!found || found.platform.kind !== 'google_ads') return { ok: false, message: NOT_FOUND };
  const pasted = pastedConversionId(input.label);
  if (pasted && pasted !== found.platform.conversionId) return { ok: false, message: `Esse rótulo é de outra conta do Google Ads (${pasted}).` };
  const list = [...found.platform.conversions];
  if (list.some((c) => c.label === label && c.id !== input.conversionId)) return { ok: false, message: 'Esse rótulo já está cadastrado nesta conta.' };
  const renames: Array<[string, string]> = [];
  if (input.conversionId === undefined) {
    if (list.length >= MAX_CONVERSIONS) return { ok: false, message: `Esta conta já tem ${MAX_CONVERSIONS} conversões.` };
    list.push({ id: newId(), name, label });
  } else {
    const i = list.findIndex((c) => c.id === input.conversionId);
    const cur = list[i];
    if (!cur) return { ok: false, message: 'Conversão não encontrada.' };
    // Os eventos ligam pela "AW-…/rótulo": com rótulo novo, eles seguem a conversão. O rótulo antigo fica
    // guardado (`previous_labels`): se a publicação falhar agora, a próxima ainda leva os eventos ao novo.
    const acct = found.platform.conversionId;
    const previous = cur.label !== label ? [...new Set([...(cur.previous_labels ?? []), cur.label])].filter((x) => x !== label).slice(-10) : (cur.previous_labels ?? []);
    const { previous_labels: _p, ...rest } = cur;
    list[i] = { ...rest, name, label, ...(previous.length ? { previous_labels: previous } : {}) };
    if (cur.label !== label) renames.push([`${acct}/${cur.label}`, `${acct}/${label}`]);
  }
  const res = await writeConversions(db, input.clientId, found, list);
  return res.ok ? { ok: true, renames } : res;
}

export async function removeConversion(db: AdminDb, input: { clientId: string; destinationId: string; conversionId: string }): Promise<Result> {
  const found = await findPlatform(db, input.clientId, input.destinationId);
  if (!found || found.platform.kind !== 'google_ads') return { ok: false, message: NOT_FOUND };
  const list = found.platform.conversions;
  if (!list.some((c) => c.id === input.conversionId)) return { ok: false, message: 'Conversão não encontrada.' };
  return writeConversions(db, input.clientId, found, list.filter((c) => c.id !== input.conversionId));
}

// ---------- Testar conexão ----------

const DAY_MS = 24 * 60 * 60 * 1000;
/** Teto da contagem (o Supabase devolve no máximo 1000 linhas por consulta). */
const MAX_SENT_COUNT = 1000;

/**
 * Entregas deste destino do cliente nas últimas 24 h (ou desde que o token atual foi salvo, se for
 * mais recente): quantas a Meta aceitou e a última falha. null = erro no banco.
 */
async function recentDeliveries(db: AdminDb, clientId: string, p: ClientPlatform & { kind: 'meta' }, now: Date) {
  const dayAgo = new Date(now.getTime() - DAY_MS).toISOString();
  const saved = p.tokenSavedAt && !Number.isNaN(Date.parse(p.tokenSavedAt)) ? new Date(p.tokenSavedAt).toISOString() : null;
  const since = saved && saved > dayAgo ? saved : dayAgo;
  const base = (cols: string, status: string) =>
    db.from('deliveries').select(cols).eq('client_id', clientId).eq('destination_id', p.id).eq('status', status).gte('updated_at', since);
  const sent = await rows(base('id', 'sent').limit(MAX_SENT_COUNT));
  if (sent === null) return null;
  if (sent.length > 0) return { sent: sent.length, failure: null };
  const failed = await rows(base('last_status, error_body, updated_at', 'failed').order('updated_at', { ascending: false }).limit(1));
  const f = failed?.[0];
  return { sent: 0, failure: f ? { message: typeof f.error_body === 'string' ? f.error_body : '', lastStatus: typeof f.last_status === 'number' ? f.last_status : null } : null };
}

/**
 * "Testar conexão" de um cartão (Meta ou GA4) com o que está salvo; o segredo é lido do cofre no servidor.
 * Meta: 1) entregas aceitas nas últimas 24 h confirmam tudo (sem chamar a Meta); 2) senão, a última falha
 * explicada; 3) senão (nenhum evento ainda), só o token é conferido na Meta.
 */
export async function checkPlatform(
  db: AdminDb,
  fetchFn: typeof fetch,
  clientId: string,
  id: string,
  now: () => Date = () => new Date(),
): Promise<CheckResult> {
  const found = await findPlatform(db, clientId, id);
  const p = found?.platform;
  if (!p || (p.kind !== 'meta' && p.kind !== 'ga4')) return { ok: false, message: NOT_FOUND };
  if (p.kind === 'meta') {
    const d = await recentDeliveries(db, clientId, p, now());
    if (d && d.sent > 0) {
      const n = d.sent >= MAX_SENT_COUNT ? `mais de ${MAX_SENT_COUNT.toLocaleString('pt-BR')}` : String(d.sent);
      return { ok: true, message: `Conexão OK: a Meta aceitou ${n} ${d.sent === 1 ? 'evento' : 'eventos'} deste Pixel nas últimas 24 horas.` };
    }
    if (d?.failure) {
      const ex = explainFailure({ kind: 'meta', ...d.failure });
      return {
        ok: false,
        message: ex.todo
          ? `A Meta recusou os últimos eventos deste Pixel: ${ex.said}. ${ex.todo}`
          : `A Meta recusou os últimos eventos deste Pixel: “${ex.said}”. Veja os detalhes em Acompanhamento.`,
      };
    }
  }
  let secret: string | null = null;
  try {
    const { data, error } = await db.rpc('tk_get_destination_secret', { p_destination_id: p.id });
    secret = !error && typeof data === 'string' && data !== '' ? data : null;
  } catch {
    secret = null;
  }
  if (p.kind === 'meta') {
    if (!secret) return { ok: false, message: 'Salve o ID do Pixel e o token antes de testar.' };
    return testMetaConnection(fetchFn, { token: secret });
  }
  if (!secret) return { ok: false, message: 'Salve o ID de métricas e a chave secreta antes de testar.' };
  return testGa4Connection(fetchFn, { measurementId: p.measurementId, apiSecret: secret });
}
