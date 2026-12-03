/**
 * "Configurar com IA": o que o usuário aprovou vira eventos e plataformas sempre pelas mesmas regras do
 * "+ Novo evento" (`parseEventForm`) e da tela Plataformas (`createPlatform`, `saveConversion`). Nada que
 * veio da análise (IA, página ou GTM) é gravado sem passar por elas; a publicação é uma só.
 */
import { publishedConfigSchema, type EventDefinition, type Trigger } from '@tk/core';
import {
  activeKinds,
  adsSendToOptions,
  CONFIG_INVALID,
  duplicateOf,
  eventDisplayName,
  eventKind,
  MAX_EVENT_NAME,
  MAX_EVENTS,
  META_STANDARD_EVENTS,
  newEventKey,
  parseEventForm,
  readConfigEvents,
  republishConfig,
  type EventFormValues,
} from './event-editor';
import type { AdminDb, Result, SelectQuery } from './manage';
import {
  configPlatforms,
  createPlatform,
  listPlatforms,
  MAX_CONVERSIONS,
  MAX_PLATFORMS_PER_KIND,
  normalizeConversionId,
  PLATFORM_NAMES,
  removeConversion,
  saveConversion,
  validateConversionLabel,
  validateLabel,
  type ClientPlatform,
  type PlatformKind,
} from './platforms';
import { buildConfig, DEFAULT_LEAD_SELECTOR, WHATSAPP_URL_CONTAINS } from './validate';

/** Gatilho sugerido (mesmo formato de `SuggestedTrigger` de @tk/ai). */
export type AiTrigger =
  | { type: 'page_view' }
  | { type: 'form_submit'; form_selector: string }
  | { type: 'link_click'; url_contains: string[] }
  | { type: 'element_click'; selector: string }
  | { type: 'datalayer_event'; event: string };

/** Evento sugerido (mesmo formato de `SuggestedEvent` de @tk/ai). */
export type AiEvent = {
  label: string;
  trigger: AiTrigger;
  page_contains?: string | undefined;
  never_on_pages?: string[] | undefined;
  meta?: { event_name: string; custom: boolean } | undefined;
  ga4?: { event_name: string } | undefined;
  google_ads_conversion_id?: string | undefined;
  openai?: { event_name: string; kind: 'standard' | 'custom' } | undefined;
  google_ads_new?: { conversion_id: string; name: string; label: string } | undefined;
  /** A análise achou um evento igual já cadastrado: o servidor ignora o item mesmo se vier marcado. */
  duplicates_existing_key?: string | undefined;
};

const GENERIC = 'Não foi possível salvar agora. Tente de novo em instantes.';
/** Aprovar eventos de um cliente sem nenhuma plataforma ativa: os eventos não teriam para onde ir. */
export const NO_PLATFORM = 'Cadastre pelo menos uma plataforma acima: os eventos vão para as plataformas que o cliente tiver.';
const isWhatsapp = (t: string) => /wa\.me|whatsapp/i.test(t);

/**
 * Sugestão → campos do editor de eventos, como se o usuário tivesse preenchido o "+ Novo evento".
 * Só entram as plataformas que o cliente tem (`kinds`); `sendTo` = conversões do Google Ads ("AW-…/rótulo").
 */
export function aiEventToForm(e: AiEvent, kinds: readonly PlatformKind[], sendTo: readonly string[] = []): EventFormValues {
  const t = e.trigger;
  const v: EventFormValues = {
    name: e.label.trim().slice(0, MAX_EVENT_NAME).trim(),
    trigger: 'form',
    form_which: 'any',
    pages: 'all',
    never_pages: (e.never_on_pages ?? []).join(', '),
    openai_kind: 'custom',
  };
  const page = (e.page_contains ?? '').trim();
  if (t.type === 'page_view') {
    v.trigger = 'page';
    v.pages_contains = page;
  } else {
    if (t.type === 'form_submit') {
      v.form_which = 'specific';
      v.form_selector = t.form_selector;
    } else if (t.type === 'link_click') {
      v.trigger = 'link';
      // WhatsApp: os trechos padrão do sistema (mesma frase "clique em um link de WhatsApp" da tela).
      v.link_contains = (t.url_contains.length > 0 && t.url_contains.every(isWhatsapp) ? WHATSAPP_URL_CONTAINS : t.url_contains).join(', ');
    } else if (t.type === 'element_click') {
      v.trigger = 'element';
      v.element_selector = t.selector;
    } else {
      v.trigger = 'datalayer';
      v.datalayer_event = t.event;
    }
    if (page) {
      v.pages = 'some';
      v.pages_contains = page;
    }
  }
  if (e.meta && kinds.includes('meta')) {
    v.to_meta = '1';
    const standard = !e.meta.custom && (META_STANDARD_EVENTS as readonly string[]).includes(e.meta.event_name);
    v.meta_event = standard ? e.meta.event_name : 'custom';
    if (!standard) v.meta_custom = e.meta.event_name;
  }
  if (e.ga4 && kinds.includes('ga4')) {
    v.to_ga4 = '1';
    v.ga4_event = e.ga4.event_name;
  }
  const ads = [...new Set([...(e.google_ads_conversion_id ? [e.google_ads_conversion_id] : []), ...sendTo])];
  if (ads.length > 0 && kinds.includes('google_ads')) {
    v.to_google_ads = '1';
    v.ads_send_to = ads.join('\n');
  }
  if (e.openai && kinds.includes('openai')) {
    v.to_openai = '1';
    v.openai_kind = e.openai.kind;
    v.openai_name = e.openai.event_name;
  }
  return v;
}

export type AiApproval = { title: string; event: AiEvent };

const DOUBLE = (o: EventDefinition, title: string) =>
  `"${title}" contaria em dobro: o evento ${eventDisplayName(o)} já dispara nesse caso e manda o mesmo evento ou a mesma conversão. Desmarque este item ou mude ${eventDisplayName(o)} em Eventos.`;
const DOUBLE_DEFAULT = (o: EventDefinition, title: string) => {
  const pages = pageTexts(o);
  const where = pages.length ? ` nas páginas que contêm ${pages.join(' ou ')}` : '';
  return `"${title}" contaria em dobro: o evento ${eventDisplayName(o)} já dispara com qualquer formulário com e-mail ou telefone${where} e manda o mesmo evento ou a mesma conversão. Desmarque este item ou mude ${eventDisplayName(o)} em Eventos.`;
};

/** Trechos de página do filtro "Em quais páginas" (as exclusões não entram). */
function pageTexts(e: EventDefinition): string[] {
  return e.conditions.filter((c) => c.field === 'page_url' && (c.op === 'contains' || c.op === 'equals' || c.op === 'starts_with')).map((c) => c.value);
}

/** As páginas de dois eventos podem coincidir: algum sem filtro, ou um trecho contido no outro. */
function pagesMayOverlap(a: EventDefinition, b: EventDefinition): boolean {
  const pa = pageTexts(a);
  const pb = pageTexts(b);
  if (pa.length === 0 || pb.length === 0) return true;
  return pa.some((x) => pb.some((y) => x.includes(y) || y.includes(x)));
}

/** Gatilho sem as páginas (mesma ideia da tela Eventos): chave antiga com outro gatilho não volta. */
function triggerSig(t: Trigger): string {
  switch (t.type) {
    case 'form_submit':
      return `form:${t.form_selector.trim()}`;
    case 'link_click':
      return `link:${[...t.url_contains].map((x) => x.trim().toLowerCase()).sort().join('|')}`;
    case 'element_click':
      return `element:${t.selector.trim()}`;
    case 'datalayer_event':
      return `dl:${t.event}`;
    default:
      return 'page';
  }
}

const sameSend = (a: EventDefinition, b: EventDefinition) => {
  const am = a.destinations.meta?.enabled ? a.destinations.meta.event_name : null;
  const bm = b.destinations.meta?.enabled ? b.destinations.meta.event_name : null;
  const aa = a.destinations.google_ads?.enabled ? (a.destinations.google_ads.send_to ?? []) : [];
  const ba = new Set(b.destinations.google_ads?.enabled ? (b.destinations.google_ads.send_to ?? []) : []);
  return (!!am && am === bm) || aa.some((x) => ba.has(x));
};

/**
 * Formulário padrão ("qualquer formulário com e-mail ou telefone") cobre QUALQUER formulário: um Lead de um
 * formulário específico + o Lead padrão, mandando o mesmo evento, contariam em dobro.
 */
function defaultFormOverlap(list: readonly EventDefinition[], ev: EventDefinition): EventDefinition | null {
  if (ev.enabled === false || ev.trigger.type !== 'form_submit') return null;
  const evDefault = ev.trigger.form_selector === DEFAULT_LEAD_SELECTOR;
  for (const o of list) {
    if (o.enabled === false || o.trigger.type !== 'form_submit') continue;
    const oDefault = o.trigger.form_selector === DEFAULT_LEAD_SELECTOR;
    if ((evDefault || oDefault) && sameSend(o, ev) && pagesMayOverlap(o, ev)) return o;
  }
  return null;
}

const norm = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Evento que o cliente JÁ tem e que equivale à sugestão (mesma checagem da aprovação: mesmo gatilho e mesmo
 * envio, Lead padrão sobreposto, ou o mesmo nome). Usado para recalcular "já existe" ao abrir uma análise salva.
 */
export function existingFor(events: readonly EventDefinition[], platforms: readonly ClientPlatform[], e: AiEvent): EventDefinition | null {
  const kinds = activeKinds([...platforms]);
  const ctx = { visit: false, kinds, adsSendTo: new Set(adsSendToOptions([...platforms]).keys()) };
  const res = parseEventForm(aiEventToForm(e, kinds), ctx);
  if (res.ok) {
    const ev: EventDefinition = { ...res.event, key: '', kind: eventKind(res.event.destinations) };
    const dup = duplicateOf(events, ev) ?? defaultFormOverlap(events, ev);
    if (dup) return dup;
  }
  const label = norm(e.label);
  return events.find((x) => norm(eventDisplayName(x)) === label) ?? null;
}

const LEAD_META = new Set(['Lead', 'CompleteRegistration', 'SubmitApplication']);
const LEAD_GA4 = new Set(['generate_lead', 'sign_up']);

/** Regras fixas do dono sobre o evento já revalidado. null = passa. */
export function ownerRuleError(e: EventDefinition): string | null {
  const meta = e.destinations.meta?.enabled ? e.destinations.meta.event_name : '';
  const ga4 = e.destinations.ga4?.enabled ? e.destinations.ga4.event_name : '';
  const oai = e.destinations.openai?.enabled ? e.destinations.openai.event_name : '';
  if (/^purchase$/i.test(meta) || /^(purchase|in_app_purchase|ecommerce_purchase)$/i.test(ga4) || /purchase|compra/i.test(oai)) {
    return 'Compra vem dos webhooks das plataformas de venda, não da página.';
  }
  const lead = LEAD_META.has(meta) || LEAD_GA4.has(ga4.toLowerCase());
  if (lead && !['form_submit', 'datalayer_event', 'element_click'].includes(e.trigger.type)) {
    return 'Lead só por formulário enviado, agendamento ou clique; nunca ao abrir uma página.';
  }
  if (e.trigger.type === 'page_view' && e.conditions.length === 0) return 'Um evento de página precisa do trecho do endereço da página.';
  return null;
}

/**
 * Cria os eventos aprovados e publica UMA vez. Cada evento é revalidado com as regras do "+ Novo evento" e as
 * regras fixas do dono; itens marcados como "já existe" são ignorados e itens repetidos no lote valem uma vez.
 * Tudo é conferido ANTES de gravar qualquer coisa (limite, contagem em dobro, alguma plataforma ativa, config válida);
 * a conversão nova do Google Ads (achada no GTM) só é cadastrada depois disso e é desfeita se a publicação falhar.
 */
export async function approveAiEvents(db: AdminDb, input: { clientId: string; items: AiApproval[] }): Promise<Result<{ version: number; created: number }>> {
  const items = input.items.filter((i) => !i.event.duplicates_existing_key);
  if (input.items.length === 0) return { ok: false, message: 'Marque pelo menos um evento.' };
  if (items.length === 0) return { ok: false, message: 'Os eventos marcados já existem neste cliente.' };
  const platforms = await listPlatforms(db, input.clientId);
  if (platforms === null) return { ok: false, message: GENERIC };
  const kinds = activeKinds(platforms);
  if (kinds.length === 0) return { ok: false, message: NO_PLATFORM };
  const known = new Set(adsSendToOptions(platforms).keys());

  // Conversões novas do Google Ads: só nas contas ativas que o cliente já tem.
  const plan = new Map<string, { destinationId: string; name: string; label: string }>();
  const extra: string[][] = items.map((item) => {
    const n = item.event.google_ads_new;
    if (!n || !kinds.includes('google_ads')) return [];
    const acct = normalizeConversionId(n.conversion_id);
    const p = platforms.find((x) => x.kind === 'google_ads' && x.enabled && x.conversionId === acct);
    const label = n.label.trim();
    if (!p || p.kind !== 'google_ads' || validateConversionLabel(label) !== null) return [];
    const sendTo = `${p.conversionId}/${label}`;
    if (!known.has(sendTo) && !plan.has(sendTo)) {
      const name = n.name.trim().slice(0, 60).trim() || label;
      if (validateLabel(name) !== null) return [];
      plan.set(sendTo, { destinationId: p.id, name, label });
    }
    return [sendTo];
  });
  const ctx = { visit: false, kinds, adsSendTo: new Set([...known, ...plan.keys()]) };

  const parsed: Array<{ title: string; event: EventDefinition }> = [];
  for (const [i, item] of items.entries()) {
    const title = item.title.slice(0, 120);
    const res = parseEventForm(aiEventToForm(item.event, kinds, extra[i]), ctx);
    if (!res.ok) {
      const why = Object.values(res.errors)[0] ?? 'dados inválidos.';
      return { ok: false, message: `"${title}" não pôde ser criado: ${why} Desmarque este item e aprove de novo.` };
    }
    const rule = ownerRuleError(res.event);
    if (rule) return { ok: false, message: `"${title}" não pôde ser criado: ${rule} Desmarque este item e aprove de novo.` };
    parsed.push({ title, event: res.event });
  }

  // Histórico (chaves que já existiram com outro gatilho) e a versão mais nova, para conferir tudo antes de gravar.
  const history = await rows(db.from('config_versions').select('version, config').eq('client_id', input.clientId).order('version', { ascending: false }).limit(200));
  if (history === null) return { ok: false, message: GENERIC };
  const newest = history[0];
  const prev = publishedConfigSchema.safeParse(newest?.config);
  if (newest && !prev.success) return { ok: false, message: CONFIG_INVALID };
  const retiredBy = (sig: string) => {
    const out: string[] = [];
    for (const row of history) {
      const cfg = publishedConfigSchema.safeParse(row.config);
      if (cfg.success) for (const e of cfg.data.events) if (triggerSig(e.trigger) !== sig) out.push(e.key);
    }
    return out;
  };
  const retired = parsed.map((p) => retiredBy(triggerSig(p.event.trigger)));

  let created = 0;
  const change = (current: EventDefinition[]): Result<{ events: EventDefinition[] }> => {
    const out = [...current];
    const batch: EventDefinition[] = [];
    for (const [i, p] of parsed.entries()) {
      const key = newEventKey(p.event.label, [...out.map((x) => x.key), ...(retired[i] ?? [])]);
      const { enabled: _ignored, ...rest } = p.event;
      const ev: EventDefinition = { ...rest, key, kind: eventKind(rest.destinations) };
      // Igual a outro item do mesmo lote: vale só o primeiro.
      if (duplicateOf(batch, ev) || defaultFormOverlap(batch, ev)) continue;
      const dup = duplicateOf(current, ev);
      if (dup) return { ok: false, message: DOUBLE(dup, p.title) };
      const over = defaultFormOverlap(current, ev);
      if (over) return { ok: false, message: DOUBLE_DEFAULT(over, p.title) };
      batch.push(ev);
      out.push(ev);
    }
    if (out.length > MAX_EVENTS) {
      return { ok: false, message: `Este cliente ficaria com mais de ${MAX_EVENTS} eventos. Desmarque alguns ou exclua eventos antigos.` };
    }
    created = batch.length;
    return { ok: true, events: out };
  };

  // Ensaio com a versão mais nova (ou os eventos padrão, sem versão): nada é gravado se algo falhar aqui.
  const base = prev.success
    ? readConfigEvents(newest?.config, platforms)
    : buildConfig({ clientId: input.clientId, ddi: '55', leadFormSelector: DEFAULT_LEAD_SELECTOR, leadPageContains: '', platforms: configPlatforms(platforms) }).events;
  const dry = change(structuredClone(base));
  if (!dry.ok) return dry;

  const made: Array<{ destinationId: string; id: string; name: string }> = [];
  /** Desfaz as conversões criadas aqui; o que não sair fica dito na mensagem (o usuário remove em Plataformas). */
  const undo = async (message: string): Promise<string> => {
    const left: string[] = [];
    for (const m of made.reverse()) {
      const r = await removeConversion(db, { clientId: input.clientId, destinationId: m.destinationId, conversionId: m.id });
      if (!r.ok) left.push(m.name);
    }
    return left.length ? `${message} ${left.map((n) => `A conversão ${n} ficou cadastrada em Plataformas; remova por lá se não for usar.`).join(' ')}` : message;
  };
  for (const c of plan.values()) {
    const id = `c${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const res = await saveConversion(db, { clientId: input.clientId, destinationId: c.destinationId, name: c.name, label: c.label }, () => id);
    if (!res.ok) return { ok: false, message: await undo(res.message) };
    made.push({ destinationId: c.destinationId, id, name: c.name });
  }

  const res = await republishConfig(db, { clientId: input.clientId, change });
  if (!res.ok) return { ok: false, message: await undo(res.message) };
  return { ok: true, version: res.version, created };
}

/**
 * Conversão do Google Ads achada na análise: cadastra na conta do cliente (se ainda não existe) e, se um evento
 * foi escolhido, liga a conversão a ele (`google_ads.send_to`) e publica UMA vez. Tudo é conferido antes de
 * gravar (conta, rótulo, nome, evento, contagem em dobro, config válida); se a publicação falhar,
 * a conversão criada aqui é desfeita.
 */
export async function linkAdsConversion(
  db: AdminDb,
  input: { clientId: string; conversionId: string; label: string; name: string; eventKey: string | null },
): Promise<Result<{ version: number; created: boolean; conversionName: string; eventName: string | null }>> {
  const platforms = await listPlatforms(db, input.clientId);
  if (platforms === null) return { ok: false, message: GENERIC };
  const acct = normalizeConversionId(input.conversionId);
  const p = platforms.find((x) => x.kind === 'google_ads' && x.enabled && x.conversionId === acct);
  if (!p || p.kind !== 'google_ads') return { ok: false, message: 'Conta do Google Ads não encontrada neste cliente.' };
  const label = input.label.trim();
  const labelErr = validateConversionLabel(label);
  if (labelErr) return { ok: false, message: labelErr };
  const existing = p.conversions.find((c) => c.label === label);
  const name = existing ? existing.name : input.name.trim();
  if (!existing) {
    if (name === '') return { ok: false, message: 'Dê um nome para a conversão (ex.: Contato).' };
    const nameErr = validateLabel(name);
    if (nameErr) return { ok: false, message: nameErr };
  } else if (input.eventKey === null) return { ok: false, message: 'Escolha o evento em que a conversão dispara.' };
  const sendTo = `${p.conversionId}/${label}`;
  const names = adsSendToOptions(platforms);

  let eventName: string | null = null;
  const change = (events: EventDefinition[]): Result<{ events: EventDefinition[] }> => {
    if (input.eventKey === null) return { ok: true, events };
    const i = events.findIndex((e) => e.key === input.eventKey);
    const cur = events[i];
    if (!cur) return { ok: false, message: 'Evento não encontrado. Ele pode ter sido excluído.' };
    eventName = eventDisplayName(cur);
    const sends = cur.destinations.google_ads?.enabled ? (cur.destinations.google_ads.send_to ?? []) : [];
    const other = sends.find((x) => x !== sendTo);
    if (other) return { ok: false, message: `O evento ${eventName} já envia a conversão ${names.get(other) ?? other.split('/')[1] ?? other}; troque em Eventos.` };
    const next: EventDefinition = { ...cur, destinations: { ...cur.destinations, google_ads: { enabled: true, send_to: [sendTo] } } };
    const dup = duplicateOf(events, next);
    if (dup) return { ok: false, message: `O evento ${eventDisplayName(dup)} já dispara nesse caso e manda a mesma conversão. Isso contaria em dobro.` };
    const out = [...events];
    out[i] = next;
    return { ok: true, events: out };
  };

  // Ensaio com a versão mais nova antes de gravar qualquer coisa.
  const latest = await rows(db.from('config_versions').select('version, config').eq('client_id', input.clientId).order('version', { ascending: false }).limit(1));
  if (latest === null) return { ok: false, message: GENERIC };
  const newest = latest[0];
  const prev = publishedConfigSchema.safeParse(newest?.config);
  if (newest && !prev.success) return { ok: false, message: CONFIG_INVALID };
  const base = prev.success
    ? readConfigEvents(newest?.config, platforms)
    : buildConfig({ clientId: input.clientId, ddi: '55', leadFormSelector: DEFAULT_LEAD_SELECTOR, leadPageContains: '', platforms: configPlatforms(platforms) }).events;
  const dry = change(structuredClone(base));
  if (!dry.ok) return dry;

  let createdId: string | null = null;
  if (!existing) {
    const id = `c${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const res = await saveConversion(db, { clientId: input.clientId, destinationId: p.id, name, label }, () => id);
    if (!res.ok) return res;
    createdId = id;
  }
  const res = await republishConfig(db, { clientId: input.clientId, change });
  if (!res.ok) {
    if (createdId) {
      const undone = await removeConversion(db, { clientId: input.clientId, destinationId: p.id, conversionId: createdId });
      if (!undone.ok) return { ok: false, message: `${res.message} A conversão ${name} ficou cadastrada em Plataformas; remova por lá se não for usar.` };
    }
    return res;
  }
  return { ok: true, version: res.version, created: !existing, conversionName: name, eventName };
}

/**
 * "Adicionar" uma plataforma encontrada na página/GTM que não precisa de segredo: conta do Google Ads (com as
 * conversões achadas, nome + rótulo, gravadas junto num só insert) ou pixel da OpenAI. Mesmas validações da
 * tela Plataformas. Meta e GA4 precisam do token/chave, que só o usuário tem: vão pelo formulário da tela Plataformas.
 */
export async function addAiPlatform(
  db: AdminDb,
  input: { clientId: string; kind: 'google_ads' | 'openai'; id: string; conversions?: Array<{ name: string; label: string }> | undefined },
  newId: () => string = () => crypto.randomUUID(),
  now: () => Date = () => new Date(),
): Promise<Result<{ id: string; conversions: number; discarded: number }>> {
  if (input.kind === 'openai') {
    const created = await createPlatform(db, { clientId: input.clientId, kind: 'openai', label: '', fields: { pixelId: input.id } }, newId, now);
    return created.ok ? { ok: true, id: created.id, conversions: 0, discarded: 0 } : created;
  }
  const conversionId = normalizeConversionId(input.id);
  if (!conversionId) return { ok: false, message: 'O ID de conversão começa com AW- e tem só números depois (ex.: AW-123456789).' };
  const all = await listPlatforms(db, input.clientId);
  if (all === null) return { ok: false, message: GENERIC };
  const same = all.filter((p) => p.kind === 'google_ads');
  if (same.some((p) => p.kind === 'google_ads' && p.conversionId === conversionId)) return { ok: false, message: 'Esta plataforma já está cadastrada neste cliente.' };
  if (same.length >= MAX_PLATFORMS_PER_KIND) return { ok: false, message: `Este cliente já tem ${MAX_PLATFORMS_PER_KIND} plataformas deste tipo.` };

  const found = input.conversions ?? [];
  const conversions: Array<{ id: string; name: string; label: string }> = [];
  for (const c of found) {
    const label = c.label.trim();
    const name = c.name.trim().slice(0, 60).trim() || label;
    if (conversions.length >= MAX_CONVERSIONS || validateConversionLabel(label) !== null || validateLabel(name) !== null) continue;
    if (conversions.some((x) => x.label === label)) continue;
    conversions.push({ id: `c${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`, name, label });
  }
  const id = newId();
  const row = {
    id,
    client_id: input.clientId,
    kind: 'google_ads',
    label: PLATFORM_NAMES.google_ads,
    public_config: { conversion_id: conversionId, conversions, created_at: now().toISOString() },
    enabled: true,
  };
  if (!(await done(db.from('destinations').insert(row)))) return { ok: false, message: GENERIC };
  return { ok: true, id, conversions: conversions.length, discarded: found.length - conversions.length };
}

async function rows(q: SelectQuery): Promise<Array<Record<string, unknown>> | null> {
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
