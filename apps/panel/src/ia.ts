/**
 * "Configurar com IA" (/clientes/:id/eventos/ia), igual ao quadro do desenho aprovado
 * (seção Eventos). O usuário cola o endereço de uma página do cliente
 * (e, se quiser, o arquivo exportado do GTM); o servidor lê a página, pede sugestões à IA e mostra o
 * resultado. O resultado fica salvo (ai_analyses, até 10 por cliente) e pode ser aberto de novo sem outra
 * chamada à IA; aprovar e adicionar leem as sugestões do banco e passam pelas regras de @tk/admin.
 *
 * Saída de rede só para: a página do cliente (domínio do site cadastrado), www.googletagmanager.com e
 * api.anthropic.com. A chave da IA só sai do cofre aqui no servidor, na hora da chamada.
 */
import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { html, raw } from 'hono/html';
import { z } from 'zod';
import {
  activeKinds,
  addAiPlatform,
  adsSendToOptions,
  approveAiEvents,
  DEFAULT_LEAD_SELECTOR,
  eventDisplayName,
  existingFor,
  linkAdsConversion,
  NO_PLATFORM,
  PLATFORM_KINDS,
  PLATFORM_NAMES,
  type AdminDb,
  type ClientPlatform,
  type EventDefinition,
  type PlatformKind,
  type Result,
} from '@tk/admin';
import {
  AI_ERROR_MESSAGES,
  AiError,
  readPage,
  TRUNCATED_WARNING,
  fetchPage,
  fetchPublicGtm,
  gtmIdsFromSummary,
  parseGtmExport,
  suggestEvents,
  type GtmPlatforms,
  type GtmSummary,
  type PageSummary,
  type Suggestion,
} from '@tk/ai';
import type { CheckResult } from '@tk/admin';
import type { ClientDetail, Deps, Env } from './deps';
import { RateLimiter } from './ratelimit';
import { banner, clientShell, LOGOS, logoSrc, messagePage, sectionHref, whereToFind, type ClientView, type Flash } from './views';

type H = ReturnType<typeof html>;
type AppEnv = { Bindings: Env; Variables: { deps: Deps; accessToken: string; email: string } };
type C = Context<AppEnv>;

// ---------- Chave da IA e rede (porta trocada nos testes) ----------

export const AI_KEY_NAME = 'ai_key';
export const ANTHROPIC_HOST = 'api.anthropic.com';
export const GTM_HOST = 'www.googletagmanager.com';

/** Operações do "Configurar com IA" que dependem do banco e da rede. */
export interface AiPort {
  /** Dica mascarada da chave salva ("sk-…abcd"); null = sem chave. */
  keyHint(): Promise<string | null>;
  /** A chave em si (cofre). Só no servidor, na hora da chamada. null = sem chave; erro do cofre = exceção. */
  readKey(): Promise<string | null>;
  /** 'dica' = o cofre aceitou, mas a dica da tabela não foi atualizada. */
  saveKey(key: string): Promise<KeyWrite>;
  removeKey(): Promise<KeyWrite>;
  /** Rede de saída. Toda chamada passa antes por `only()` (lista fechada de destinos). */
  fetch: typeof fetch;
  approve(input: Parameters<typeof approveAiEvents>[1]): Promise<Result<{ version: number; created: number }>>;
  addPlatform(input: Parameters<typeof addAiPlatform>[1]): Promise<Result<{ id: string; conversions: number; discarded: number }>>;
  /** Conversão do Google Ads achada: cadastra (se nova) e liga a um evento, publicando uma vez. */
  linkConversion(input: Parameters<typeof linkAdsConversion>[1]): ReturnType<typeof linkAdsConversion>;
  /** Análises salvas (ai_analyses), sempre pelo par (cliente, id). */
  saveAnalysis(input: { clientId: string; pageUrl: string; source: AnalysisSource; result: IaResult }): Promise<string | null>;
  listAnalyses(clientId: string): Promise<SavedAnalysis[]>;
  getAnalysis(clientId: string, id: string): Promise<(SavedAnalysis & { result: unknown }) | null>;
  deleteAnalysis(clientId: string, id: string): Promise<boolean>;
}

export type AnalysisSource = 'pagina' | 'gtm_publico' | 'gtm_arquivo';
export type SavedAnalysis = { id: string; pageUrl: string; source: AnalysisSource; createdAt: string };
/** Até 10 análises por cliente: ao salvar a 11ª, a mais antiga sai. */
export const MAX_ANALYSES = 10;
const SOURCES: readonly AnalysisSource[] = ['pagina', 'gtm_publico', 'gtm_arquivo'];
const ANALYSIS_COLUMNS = 'id, page_url, source, created_at';

function toSaved(r: Record<string, unknown>): SavedAnalysis | null {
  const source = SOURCES.find((x) => x === r.source);
  if (typeof r.id !== 'string' || typeof r.page_url !== 'string' || !source) return null;
  return { id: r.id, pageUrl: r.page_url, source, createdAt: String(r.created_at ?? '') };
}

export type KeyWrite = 'ok' | 'falhou' | 'dica';
/** Mensagem quando o cofre não pôde ser lido (nunca "cole a sua chave": a chave pode estar lá). */
export const VAULT_READ_FAIL = 'Não foi possível ler a chave de IA agora; tente de novo.';

/** "sk-…abcd": só o começo fixo e os 4 últimos caracteres. */
export function maskAiKey(key: string): string {
  return key.length > 12 ? `sk-…${key.slice(-4)}` : 'sk-…';
}

const KEY_RE = /^sk-[A-Za-z0-9_-]{20,300}$/;

/** Porta real: app_settings + RPCs do cofre (service_role). */
export function createAiPort(db: AdminDb, fetchFn: typeof fetch): AiPort {
  const done = async (r: PromiseLike<{ error: unknown }>) => {
    try {
      return (await r).error === null;
    } catch {
      return false;
    }
  };
  return {
    async keyHint() {
      const { data, error } = await db.from('app_settings').select('public').eq('name', AI_KEY_NAME).limit(1);
      if (error) throw new Error('db_failed');
      const pub = data?.[0]?.public;
      const hint = pub && typeof pub === 'object' ? (pub as Record<string, unknown>).hint : null;
      return typeof hint === 'string' && hint !== '' ? hint : null;
    },
    async readKey() {
      const { data, error } = await db.rpc('tk_get_app_secret', { p_name: AI_KEY_NAME });
      if (error) throw new Error('vault_failed');
      return typeof data === 'string' && data !== '' ? data : null;
    },
    async saveKey(key) {
      if (!(await done(db.rpc('tk_set_app_secret', { p_name: AI_KEY_NAME, p_secret: key })))) return 'falhou';
      return (await done(db.from('app_settings').update({ public: { hint: maskAiKey(key), provider: 'anthropic' } }).eq('name', AI_KEY_NAME))) ? 'ok' : 'dica';
    },
    async removeKey() {
      // Não há RPC de apagar: o segredo vira vazio no cofre e a dica sai da tabela.
      if (!(await done(db.rpc('tk_set_app_secret', { p_name: AI_KEY_NAME, p_secret: '' })))) return 'falhou';
      return (await done(db.from('app_settings').update({ public: {} }).eq('name', AI_KEY_NAME))) ? 'ok' : 'dica';
    },
    fetch: fetchFn,
    approve: (input) => approveAiEvents(db, input),
    addPlatform: (input) => addAiPlatform(db, input),
    linkConversion: (input) => linkAdsConversion(db, input),
    async saveAnalysis(input) {
      const id = crypto.randomUUID();
      const row = { id, client_id: input.clientId, page_url: input.pageUrl.slice(0, MAX_URL), source: input.source, result: input.result };
      if (JSON.stringify(input.result).length > MAX_TRANSPORT || !(await done(db.from('ai_analyses').insert(row)))) return null;
      // Mantém só as 10 mais novas deste cliente (melhor esforço: a nova já está salva).
      try {
        const { data } = await db.from('ai_analyses').select('id, created_at').eq('client_id', input.clientId).order('created_at', { ascending: false }).limit(50);
        for (const old of (data ?? []).slice(MAX_ANALYSES)) {
          if (typeof old.id === 'string' && old.id !== id) await done(db.from('ai_analyses').delete().eq('id', old.id).eq('client_id', input.clientId));
        }
      } catch {
        // a limpeza fica para a próxima
      }
      return id;
    },
    async listAnalyses(clientId) {
      const { data, error } = await db.from('ai_analyses').select(ANALYSIS_COLUMNS).eq('client_id', clientId).order('created_at', { ascending: false }).limit(MAX_ANALYSES);
      if (error) throw new Error('db_failed');
      return (data ?? []).flatMap((r) => toSaved(r) ?? []);
    },
    async getAnalysis(clientId, id) {
      const { data, error } = await db.from('ai_analyses').select(`${ANALYSIS_COLUMNS}, result`).eq('client_id', clientId).eq('id', id).limit(1);
      if (error) throw new Error('db_failed');
      const row = data?.[0];
      const saved = row ? toSaved(row) : null;
      return row && saved ? { ...saved, result: row.result } : null;
    },
    deleteAnalysis: (clientId, id) => done(db.from('ai_analyses').delete().eq('id', id).eq('client_id', clientId)),
  };
}

/** fetch que só chama endereços https aceitos por `allow`; o resto falha sem sair do Worker. */
export function only(fetchFn: typeof fetch, allow: (u: URL) => boolean, onBlocked?: () => void): typeof fetch {
  return (input, init) => {
    let u: URL | null = null;
    try {
      u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    } catch {
      u = null;
    }
    if (!u || u.protocol !== 'https:' || u.username || u.password || (u.port !== '' && u.port !== '443') || !allow(u)) {
      onBlocked?.();
      return Promise.reject(new Error('destino_bloqueado'));
    }
    return fetchFn(input, init);
  };
}

const ANTHROPIC_MODELS = `https://${ANTHROPIC_HOST}/v1/models?limit=1`;

/** "Testar chave": a chamada mais barata da API (lista 1 modelo). Mensagens fixas, nunca a chave. */
export async function testAiKey(fetchFn: typeof fetch, key: string): Promise<CheckResult> {
  const f = only(fetchFn, (u) => u.hostname === ANTHROPIC_HOST);
  let res: Response;
  try {
    res = await f(ANTHROPIC_MODELS, { method: 'GET', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } });
  } catch {
    return { ok: false, message: AI_ERROR_MESSAGES.ia_indisponivel };
  }
  await res.body?.cancel().catch(() => {});
  if (res.ok) return { ok: true, message: 'Chave funcionando.' };
  if (res.status === 401 || res.status === 403) return { ok: false, message: AI_ERROR_MESSAGES.ia_chave_invalida };
  if (res.status === 429) return { ok: false, message: AI_ERROR_MESSAGES.ia_limite };
  return { ok: false, message: AI_ERROR_MESSAGES.ia_indisponivel };
}

/** Valida a chave colada (formato) sem nunca devolvê-la. */
export function validateAiKey(v: string): string | null {
  if (v === '') return 'Cole a chave de API da Anthropic.';
  return KEY_RE.test(v) ? null : 'A chave da Anthropic começa com sk-ant- e não tem espaços. Copie de novo.';
}

// ---------- Domínio do cliente ----------

/**
 * Domínios dos sites do cliente (origens permitidas de todos os sites, o principal primeiro; sem www.,
 * sem o painel e a página de teste).
 */
export function siteDomains(c: Pick<ClientDetail, 'allowedOrigins' | 'sites'>, exclude: readonly string[]): string[] {
  const out = new Set<string>();
  const origins = c.sites?.length ? c.sites.flatMap((x) => x.allowedOrigins) : c.allowedOrigins;
  for (const o of origins) {
    try {
      const u = new URL(o);
      if (u.protocol !== 'https:') continue;
      const host = u.hostname.toLowerCase().replace(/\.$/, '');
      if (exclude.includes(host)) continue;
      out.add(host.replace(/^www\./, ''));
    } catch {
      // origem inválida: ignora
    }
  }
  return [...out];
}

/** O host é um dos domínios do cliente ou um subdomínio dele. */
export function inDomains(host: string, domains: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return domains.some((d) => h === d || h.endsWith(`.${d}`));
}

// ---------- Resultado (salvo em ai_analyses) ----------

export const MAX_TRANSPORT = 64 * 1024;
/**
 * Plano gratuito do Worker (~10 ms de CPU): a página é enxugada e cortada em 300 KB pela biblioteca
 * (`readPage`, `EXTRACT_MAX_CHARS`); o arquivo do GTM vai até 500 KB.
 */
export const MAX_GTM_FILE = 500 * 1024;
export const GTM_TOO_BIG = 'Arquivo grande demais; exporte só o contêiner web.';
const MAX_URL = 2048;

const s = (n: number) => z.string().max(n);
const triggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('page_view') }),
  z.object({ type: z.literal('form_submit'), form_selector: s(512) }),
  z.object({ type: z.literal('link_click'), url_contains: z.array(s(300)).min(1).max(20) }),
  z.object({ type: z.literal('element_click'), selector: s(512) }),
  z.object({ type: z.literal('datalayer_event'), event: s(128) }),
]);
const eventSchema = z.object({
  label: s(80),
  trigger: triggerSchema,
  page_contains: s(200).optional(),
  never_on_pages: z.array(s(200)).max(20).optional(),
  meta: z.object({ event_name: s(64), custom: z.boolean() }).optional(),
  ga4: z.object({ event_name: s(40) }).optional(),
  google_ads_conversion_id: s(200).optional(),
  openai: z.object({ event_name: s(64), kind: z.enum(['standard', 'custom']) }).optional(),
  duplicates_existing_key: s(100).optional(),
  google_ads_new: z.object({ conversion_id: s(30), name: s(100), label: s(100) }).optional(),
});
const suggestionSchema = z.object({
  title: s(200),
  why: s(300),
  selected: z.boolean(),
  needs_user_step: s(300).optional(),
  event: eventSchema.optional(),
});
const ids = z.array(s(30)).max(5);
export const iaResultSchema = z.object({
  url: s(MAX_URL),
  suggestions: z.array(suggestionSchema).max(8),
  warnings: z.array(s(400)).max(20),
  found: z.object({
    meta_pixel_ids: z.array(s(30)).max(5),
    ga4_ids: z.array(s(30)).max(5),
    google_ads: z
      .array(
        z.object({
          conversion_id: s(30),
          conversions: z
            .array(z.object({ name: s(100), label: s(100), hint: z.object({ kind: z.enum(['form', 'link', 'datalayer', 'page']), value: s(200).optional() }).optional() }))
            .max(20),
        }),
      )
      .max(5),
    openai_pixel_ids: z.array(s(60)).max(5),
    other: z.array(z.object({ name: s(80), hint: s(200) })).max(10),
  }),
  facts: z.object({
    our_script: z.boolean(),
    installed: z.object({ meta: ids, gtm: ids, ga4: ids, ads: ids }),
    ghl: z.boolean(),
    server: s(300).nullable(),
  }),
});
export type IaResult = z.infer<typeof iaResultSchema>;

/** Resultado lido do banco (dado não confiável): passa pelo mesmo esquema. null = inválido. */
export function storedResult(json: unknown): IaResult | null {
  const parsed = iaResultSchema.safeParse(json);
  return parsed.success && JSON.stringify(parsed.data).length <= MAX_TRANSPORT ? parsed.data : null;
}

/** JSON em texto (testes e ferramentas): tamanho antes de tudo, depois o formato. null = inválido. */
export function decodeResult(raw: string): IaResult | null {
  if (raw.length === 0 || raw.length > MAX_TRANSPORT) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = iaResultSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/** Avisos que o "O que falta" já cobre (códigos instalados, script ausente) saem da lista de avisos. */
const COVERED_WARNING = /^(Esta página já tem |Esta página tem o Google Tag Manager |O nosso script ainda não está instalado)/;

/** Plataformas achadas, com limites que cabem no formulário. */
function capFound(f: GtmPlatforms): GtmPlatforms {
  return {
    meta_pixel_ids: f.meta_pixel_ids.slice(0, 5),
    ga4_ids: f.ga4_ids.slice(0, 5),
    google_ads: f.google_ads.slice(0, 5).map((a) => ({
      conversion_id: a.conversion_id,
      conversions: a.conversions.slice(0, 20).map((x) => ({ name: x.name.slice(0, 100), label: x.label, ...(x.hint ? { hint: x.hint } : {}) })),
    })),
    openai_pixel_ids: f.openai_pixel_ids.slice(0, 5),
    other: f.other.slice(0, 10),
  };
}

export function buildResult(url: string, summary: PageSummary, gtm: GtmSummary | undefined, out: { suggestions: Suggestion[]; warnings: string[]; platforms_found: GtmPlatforms }, extraWarnings: string[]): IaResult {
  const inst = summary.installed;
  // Só sugestões que cabem no formato do campo oculto: o resultado sempre pode ser aprovado.
  const fit = out.suggestions.flatMap((sg) => {
    const p = suggestionSchema.safeParse(sg);
    return p.success ? [p.data] : [];
  });
  const r: IaResult = {
    url: url.slice(0, MAX_URL),
    suggestions: fit.slice(0, 8),
    warnings: [...extraWarnings, ...out.warnings.filter((w) => !COVERED_WARNING.test(w))].map((w) => w.slice(0, 400)).slice(0, 20),
    found: capFound(out.platforms_found),
    facts: {
      our_script: inst.our_script,
      installed: { meta: inst.meta_pixels, gtm: inst.gtm, ga4: inst.ga4, ads: inst.google_ads },
      ghl: summary.iframes.some((f) => f.kind === 'ghl'),
      server: gtm?.server_side_hint ?? null,
    },
  };
  // Nunca maior que o limite de uma análise salva (64 KB).
  while (r.suggestions.length > 0 && JSON.stringify(r).length > MAX_TRANSPORT) r.suggestions.pop();
  return r;
}

/**
 * Estados recalculados contra o que o cliente tem AGORA: "já existe" (e desmarcado) só se o cliente já tem um
 * evento equivalente; senão a sugestão volta a ser selecionável.
 */
export function refreshResult(r: IaResult, c: Pick<ClientDetail, 'eventList' | 'platforms'>): IaResult {
  const suggestions: IaResult['suggestions'] = r.suggestions.map((sg) => {
    if (!sg.event) return sg;
    const { duplicates_existing_key: _old, ...ev } = sg.event;
    const dup = existingFor(c.eventList, c.platforms, ev);
    return dup ? { ...sg, selected: false, event: { ...ev, duplicates_existing_key: dup.key } } : { ...sg, event: ev };
  });
  // Conversão achada com pista "evento do dataLayer X" que o cliente ainda não tem, mas há sugestão para X:
  // a sugestão carrega a conversão (google_ads_new) e ela é ligada ao aprovar.
  for (const a of r.found.google_ads) {
    const acct = c.platforms.find((p) => p.kind === 'google_ads' && p.enabled && p.conversionId === a.conversion_id);
    if (!acct) continue;
    for (const conv of a.conversions) {
      if (conv.hint?.kind !== 'datalayer' || !conv.hint.value) continue;
      const sendTo = `${a.conversion_id}/${conv.label}`;
      if (eventsSending(c.eventList, sendTo).length || c.eventList.some((e) => e.trigger.type === 'datalayer_event' && e.trigger.event === conv.hint?.value)) continue;
      const i = suggestions.findIndex((sg) => sg.event?.trigger.type === 'datalayer_event' && sg.event.trigger.event === conv.hint?.value && !sg.event.duplicates_existing_key);
      const sg = suggestions[i];
      if (!sg?.event || sg.event.google_ads_conversion_id || sg.event.google_ads_new) continue;
      suggestions[i] = { ...sg, event: { ...sg.event, google_ads_new: { conversion_id: a.conversion_id, name: (conv.name || sg.event.label).slice(0, 100), label: conv.label } } };
    }
  }
  return { ...r, suggestions };
}

/** Eventos (ligados) que mandam a conversão "AW-…/rótulo". */
function eventsSending(events: readonly EventDefinition[], sendTo: string): EventDefinition[] {
  return events.filter((e) => e.enabled !== false && e.destinations.google_ads?.enabled && (e.destinations.google_ads.send_to ?? []).includes(sendTo));
}

/** Evento do cliente pré-escolhido pela pista da conversão; '' = decidir depois. */
export function preselectEvent(hint: IaResult['found']['google_ads'][number]['conversions'][number]['hint'], events: readonly EventDefinition[]): string {
  if (!hint) return '';
  const find = (f: (e: EventDefinition) => boolean) => events.find(f)?.key ?? '';
  if (hint.kind === 'form') return find((e) => e.key === 'lead') || find((e) => e.trigger.type === 'form_submit' && e.trigger.form_selector === DEFAULT_LEAD_SELECTOR);
  if (hint.kind === 'link' && /wa\.me|whatsapp/i.test(hint.value ?? '')) {
    return find((e) => e.key === 'whatsapp') || find((e) => e.trigger.type === 'link_click' && e.trigger.url_contains.some((u) => /wa\.me|whatsapp/i.test(u)));
  }
  if (hint.kind === 'datalayer' && hint.value) return find((e) => e.trigger.type === 'datalayer_event' && e.trigger.event === hint.value);
  return '';
}

// ---------- "O que falta" (montado por código) ----------

type Registered = { meta: Set<string>; ga4: Set<string>; google_ads: Set<string>; openai: Set<string> };

function registered(platforms: ClientPlatform[]): Registered {
  const r: Registered = { meta: new Set(), ga4: new Set(), google_ads: new Set(), openai: new Set() };
  for (const p of platforms) {
    if (p.kind === 'ga4') r.ga4.add(p.measurementId.toUpperCase());
    else if (p.kind === 'google_ads') r.google_ads.add(p.conversionId);
    else r[p.kind].add(p.pixelId);
  }
  return r;
}

type Step = { text: H | string; link?: { href: string; label: string; newTab?: boolean }; where?: (string | H)[] };

const META_WHERE = [
  html`Abra o <b>Gerenciador de Eventos</b> da Meta e escolha o conjunto de dados (Pixel).`,
  html`Vá em <b>Configurações</b> e desça até <b>API de Conversões</b>.`,
  html`Clique em <b>Gerar token de acesso</b> e copie o token.`,
];
const GA4_WHERE = [
  html`No Google Analytics, clique em <b>Administrador</b> e abra <b>Fluxos de dados</b> → fluxo <b>Web</b>.`,
  html`Abra <b>Chaves secretas da API do Measurement Protocol</b>, clique em <b>Criar</b> e copie o valor.`,
];

/** Formulário de Plataformas já com o id achado; `volta` = análise para onde voltar depois de salvar. */
export function platformAddHref(clientId: string, kind: 'meta' | 'ga4', id: string, volta?: string): string {
  const q = kind === 'meta' ? `pixelId=${encodeURIComponent(id)}` : `measurementId=${encodeURIComponent(id)}`;
  return `/clientes/${clientId}/plataformas/adicionar/${kind}?${q}${volta ? `&volta=${volta}` : ''}#adicionar`;
}

/** Id da análise para voltar (só uuid). */
export function analysisBack(v: string | undefined): string | undefined {
  return v && UUID_RE.test(v) ? v : undefined;
}

/** Endereço de uma análise salva. */
export const analysisHref = (clientId: string, aid: string) => `${sectionHref(clientId, 'eventos')}/ia/${aid}`;

/** Passo a passo do que falta, só com o que se aplica a esta página e a este cliente. */
export function missingSteps(r: IaResult, c: ClientDetail, aid?: string): Step[] {
  const has = registered(c.platforms);
  const out: Step[] = [];
  for (const id of r.found.meta_pixel_ids.filter((x) => !has.meta.has(x))) {
    out.push({
      text: html`Cadastre o Pixel <code>${id}</code> da Meta e cole o token da API de Conversões.`,
      link: { href: platformAddHref(c.id, 'meta', id, aid), label: 'Cadastrar' },
      where: META_WHERE,
    });
  }
  for (const id of r.found.ga4_ids.filter((x) => !has.ga4.has(x.toUpperCase()))) {
    out.push({
      text: html`Cadastre o GA4 <code>${id}</code> e cole a chave secreta.`,
      link: { href: platformAddHref(c.id, 'ga4', id, aid), label: 'Cadastrar' },
      where: GA4_WHERE,
    });
  }
  const ads = r.found.google_ads.filter((a) => !has.google_ads.has(a.conversion_id)).map((a) => a.conversion_id);
  const oai = r.found.openai_pixel_ids.filter((x) => !has.openai.has(x));
  if (ads.length || oai.length) {
    out.push({ text: html`Adicione ${[...ads.map((a) => `a conta do Google Ads ${a}`), ...oai.map((o) => `o pixel da OpenAI ${o}`)].join(', ')} (botão Adicionar, acima).` });
  }
  if (!r.facts.our_script) {
    out.push({ text: 'O script do traqueamento ainda não está nesta página: instale a linha do script.', link: { href: sectionHref(c.id, 'instalacao'), label: 'Instalação' } });
  }
  const i = r.facts.installed;
  const old = [...i.meta.map((x) => `Pixel ${x}`), ...i.gtm, ...i.ga4.map((x) => `GA4 ${x}`), ...i.ads.map((x) => `Google Ads ${x}`)];
  if (old.length) {
    out.push({ text: html`Depois de conferir os eventos novos, pause as tags antigas para não contar em dobro: ${old.join(', ')}.` });
  }
  if (r.facts.ghl) {
    out.push({ text: 'O formulário está dentro de um quadro do GoHighLevel: o Lead chega pelo aviso (webhook) do GoHighLevel.', link: { href: sectionHref(c.id, 'webhooks'), label: 'Webhooks → GoHighLevel' } });
  }
  if (r.facts.server) {
    out.push({ text: html`Depois de conferir, você pode desligar o contêiner do servidor. ${r.facts.server.replace(/\.?$/, '.')}` });
  }
  if (!c.testEventCode && c.platforms.some((p) => p.kind === 'meta')) {
    out.push({ text: 'Para ver os testes em Testar eventos, no Gerenciador de Eventos, adicione um código de teste no Pixel da Meta. Eles continuam contando na Meta: para testar sem misturar com campanhas, use um Pixel só de teste.', link: { href: sectionHref(c.id, 'plataformas'), label: 'Plataformas' } });
  }
  return out;
}

/** Valores do formulário de Plataformas vindos da análise (só ids no formato certo). */
export function platformPrefill(kind: PlatformKind, query: (k: string) => string | undefined): Record<string, string> | undefined {
  if (kind === 'meta') {
    const v = (query('pixelId') ?? '').trim();
    return /^\d{10,20}$/.test(v) ? { pixelId: v } : undefined;
  }
  if (kind === 'ga4') {
    const v = (query('measurementId') ?? '').trim().toUpperCase();
    return /^G-[A-Z0-9]{4,20}$/.test(v) ? { measurementId: v } : undefined;
  }
  return undefined;
}

// ---------- HTML ----------

export const IA_JS_PATH = '/ia.js';
/** Conta as caixas marcadas no botão "Aprovar". Sem JS o botão diz "Aprovar os selecionados". */
export const IA_JS = `document.addEventListener('DOMContentLoaded', function () {
  var f = document.getElementById('ia-aprovar');
  if (!f) return;
  var b = f.querySelector('[data-aprovar]');
  function sync() {
    var n = f.querySelectorAll('input[name=sel]:checked').length;
    b.textContent = n === 1 ? 'Aprovar o 1 selecionado' : 'Aprovar os ' + n + ' selecionados';
    b.disabled = n === 0 || b.hasAttribute('data-bloqueado');
  }
  f.addEventListener('change', sync);
  sync();
});
`;

export type IaValues = { url: string; readGtm: boolean };
export type IaUi = {
  values: IaValues;
  error?: string | undefined;
  /** Análise aberta (resultado lido do banco). */
  analysis?: (SavedAnalysis & { result: IaResult }) | undefined;
  /** Lista "Análises salvas" (na tela do formulário). */
  saved?: SavedAnalysis[] | undefined;
  approveError?: string | undefined;
  notice?: Flash | undefined;
  /** Erro ao lado da linha da conversão (rótulo). */
  convError?: { label: string; message: string } | undefined;
};

const OTHER_LOGOS = new Set(['tiktok', 'linkedin', 'taboola', 'outbrain', 'pinterest']);

function logo(kind: PlatformKind | null, name?: string): H | string {
  const file = kind ? LOGOS[kind] : name && OTHER_LOGOS.has(name.toLowerCase()) ? name.toLowerCase() : null;
  return file ? html`<span class="logo sm"><img src="${logoSrc(file)}" alt="" width="20" height="20"></span>` : html`<span class="logo sm" aria-hidden="true"></span>`;
}

const iaBase = (clientId: string) => `${sectionHref(clientId, 'eventos')}/ia`;

function analyzeForm(c: ClientDetail, v: IaValues): H {
  const site = siteDomains(c, [])[0];
  return html`<form class="ia-form" method="post" action="${iaBase(c.id)}" enctype="multipart/form-data">
  <label class="field"><span class="lbl">Endereço da página</span>
    <span class="ia-linha">
      <input class="input" type="url" name="url" required maxlength="${MAX_URL}" value="${v.url}" placeholder="https://${site ?? 'cliente.com.br'}/pagina-de-captura" spellcheck="false" autocapitalize="off">
      <button class="btn btn-ia">Analisar página</button>
    </span>
  </label>
  <details class="more ia-gtm">
    <summary>O cliente já usa o Google Tag Manager? (opcional)</summary>
    <label class="field"><span class="lbl">Arquivo exportado do GTM <span class="opt">(opcional)</span></span>
      <input class="input" type="file" name="gtm_file" accept=".json,application/json">
      <span class="help">No GTM: Admin → Exportar contêiner. Até 500 KB.</span>
    </label>
    <label class="ia-check"><input type="checkbox" name="read_gtm" value="1"${v.readGtm ? raw(' checked') : ''}> Ler o GTM instalado na página, se houver</label>
  </details>
</form>`;
}

/** Uma linha por conversão achada numa conta do Google Ads que o cliente JÁ tem. */
function conversionRows(c: ClientDetail, r: IaResult, aid: string, a: IaResult['found']['google_ads'][number], ui: IaUi): H[] {
  const acct = c.platforms.find((p) => p.kind === 'google_ads' && p.conversionId === a.conversion_id);
  const known = acct?.kind === 'google_ads' ? acct.conversions : [];
  const options = (selected: string) =>
    html`<option value="">decidir depois</option>${c.eventList.map((e) => html`<option value="${e.key}"${e.key === selected ? raw(' selected') : ''}>${eventDisplayName(e)}</option>`)}`;
  return a.conversions.map((conv) => {
    const sendTo = `${a.conversion_id}/${conv.label}`;
    const reg = known.find((k) => k.label === conv.label);
    const using = eventsSending(c.eventList, sendTo).map(eventDisplayName);
    const viaSuggestion = r.suggestions.find((sg) => sg.event?.google_ads_new?.label === conv.label && sg.event.google_ads_new.conversion_id === a.conversion_id);
    const err = ui.convError?.label === conv.label ? html`<span class="err">${ui.convError.message}</span>` : '';
    const shown = reg?.name || conv.name;
    const head = html`<span class="ia-cnome">${shown ? html`<b>${shown}</b> ` : ''}<code>${conv.label}</code></span>`;
    if (reg && using.length) return html`<li class="ia-conv">${head}<span class="conectado">já cadastrada ✓ · dispara no evento ${using.join(', ')}</span></li>`;
    if (viaSuggestion) return html`<li class="ia-conv">${head}<span class="muted small">será ligada ao aprovar a sugestão ${viaSuggestion.title}</span></li>`;
    const hidden = html`<input type="hidden" name="conta" value="${a.conversion_id}"><input type="hidden" name="rotulo" value="${conv.label}">`;
    const sel = preselectEvent(conv.hint, c.eventList);
    if (reg) {
      return html`<li class="ia-conv"><form method="post" action="${analysisHref(c.id, aid)}/conversao" class="ia-cform">${hidden}${head}
  <label class="ia-csel"><span class="sr">Dispara no evento</span><select class="input" name="evento">${options(sel)}</select></label>
  <button class="btn-mini">Ligar ao evento</button>${err}</form></li>`;
    }
    return html`<li class="ia-conv"><form method="post" action="${analysisHref(c.id, aid)}/conversao" class="ia-cform">${hidden}
  <label class="ia-cnome">Nome <input class="input" name="nome" value="${conv.name}" maxlength="60" required placeholder="ex.: Contato"></label>
  <span>rótulo <code>${conv.label}</code></span>
  <label class="ia-csel">Dispara no evento <select class="input" name="evento">${options(sel)}</select></label>
  <button class="btn-mini">Adicionar conversão</button>${err}</form></li>`;
  });
}

function platformRows(c: ClientDetail, r: IaResult, aid: string, ui: IaUi): H | string {
  const has = registered(c.platforms);
  const done = html`<span class="conectado">já cadastrada ✓</span>`;
  // Cada "Adicionar" é um formulário pequeno: o servidor lê a análise do banco.
  const add = (kind: 'google_ads' | 'openai', id: string) =>
    html`<form method="post" action="${analysisHref(c.id, aid)}/plataforma"><button class="btn-mini" name="add" value="${kind}:${id}">Adicionar</button></form>`;
  const link = (kind: 'meta' | 'ga4', id: string) => html`<a class="btn-mini" href="${platformAddHref(c.id, kind, id, aid)}">Adicionar</a>`;
  const rows: H[] = [];
  const row = (kind: PlatformKind, id: string, action: H, extra: H | string = '') =>
    rows.push(html`<li class="ia-plat">${logo(kind)}<span><b>${PLATFORM_NAMES[kind]}</b> <code>${id}</code>${extra}</span>${action}</li>`);
  for (const id of r.found.meta_pixel_ids) row('meta', id, has.meta.has(id) ? done : link('meta', id));
  for (const id of r.found.ga4_ids) row('ga4', id, has.ga4.has(id.toUpperCase()) ? done : link('ga4', id));
  for (const a of r.found.google_ads) {
    if (has.google_ads.has(a.conversion_id)) {
      row('google_ads', a.conversion_id, done);
      if (a.conversions.length) rows.push(html`<li class="ia-convs"><ul>${conversionRows(c, r, aid, a, ui)}</ul></li>`);
      continue;
    }
    const conv = a.conversions.length ? html`<small class="det">Conversões: ${a.conversions.map((x) => (x.name ? `${x.name} (${x.label})` : x.label)).join(', ')}</small>` : '';
    row('google_ads', a.conversion_id, add('google_ads', a.conversion_id), conv);
  }
  for (const id of r.found.openai_pixel_ids) row('openai', id, has.openai.has(id) ? done : add('openai', id));
  for (const o of r.found.other) rows.push(html`<li class="ia-plat">${logo(null, o.name)}<span class="muted">encontrado, mas ainda sem suporte: ${o.name}</span><span></span></li>`);
  if (rows.length === 0) return '';
  return html`<h3 class="ia-h">Plataformas encontradas</h3><ul class="ia-lista">${rows}</ul>`;
}

function suggestionRow(sg: IaResult['suggestions'][number], i: number): H {
  const ev = sg.event;
  const tags: H[] = [];
  if (sg.needs_user_step) tags.push(html`<span class="ia-tag">precisa de 1 passo seu</span>`);
  if (ev?.duplicates_existing_key) tags.push(html`<span class="ia-tag cinza">já existe</span>`);
  const box = ev
    ? html`<input type="checkbox" name="sel" value="${i}" aria-label="${sg.title}"${sg.selected ? raw(' checked') : ''}>`
    : html`<span class="ia-sem" aria-hidden="true">–</span>`;
  return html`<label class="sug">${box}<span><b>${sg.title}</b><span class="quando">${sg.why}${sg.needs_user_step ? html`<br>${sg.needs_user_step}` : ''}</span></span><span class="ia-tags">${tags}</span></label>`;
}

const SOURCE_TEXT: Record<AnalysisSource, string> = { gtm_arquivo: 'arquivo do GTM', gtm_publico: 'GTM instalado no site', pagina: 'só a página' };
const whenFmt = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : whenFmt.format(d).replace(', ', ' às ');
}

/** Lista "Análises salvas": página, data e hora, de onde vieram as tags; Abrir e Excluir. */
function savedList(c: ClientDetail, list: SavedAnalysis[]): H | string {
  if (list.length === 0) return '';
  return html`<h3 class="ia-h">Análises salvas</h3>
<ul class="ia-lista ia-salvas">${list.map(
    (a) => html`<li class="ia-salva"><span><b class="ia-url">${a.pageUrl}</b><small class="det">${when(a.createdAt)} · tags: ${SOURCE_TEXT[a.source]}</small></span>
  <span class="ia-acoes"><a class="btn-mini" href="${analysisHref(c.id, a.id)}">Abrir</a>
  <details class="excluir"><summary class="btn-mini bad-text">Excluir</summary><span class="confirma">Excluir esta análise? <form method="post" action="${analysisHref(c.id, a.id)}/excluir"><button class="btn-mini bad-text">Sim, excluir</button></form></span></details></span></li>`,
  )}</ul>`;
}

function resultBlock(c: ClientDetail, ui: IaUi & { analysis: SavedAnalysis & { result: IaResult } }): H {
  const a = ui.analysis;
  const r = a.result;
  const creatable = r.suggestions.filter((x) => x.event).length;
  const steps = missingSteps(r, c, a.id);
  const n = r.suggestions.length;
  // Cliente ainda sem plataforma (ex.: acabou de ser criado com IA): primeiro as plataformas, depois os eventos.
  const noPlatform = activeKinds(c.platforms).length === 0;
  return html`${noPlatform ? html`<p class="ia-ordem"><b>1.</b> Adicione as plataformas encontradas (os tokens você cola na tela da plataforma). <b>2.</b> Depois aprove os eventos.</p>` : ''}
<div class="ia-cab">
  <span><b class="ia-url">${a.pageUrl}</b><small class="det">Analisada em ${when(a.createdAt)} · tags: ${SOURCE_TEXT[a.source]}</small></span>
  <form method="post" action="${iaBase(c.id)}" enctype="multipart/form-data" class="ia-denovo"><input type="hidden" name="url" value="${a.pageUrl}"><input type="hidden" name="read_gtm" value="1"><button class="btn-mini">Analisar de novo</button><small class="det">usa a IA de novo</small></form>
</div>
${banner(ui.notice ?? null)}
<div class="ia-resultado">${platformRows(c, r, a.id, ui)}</div>
<form class="ia-resultado" id="ia-aprovar" method="post" action="${analysisHref(c.id, a.id)}/aprovar">
  <h3 class="ia-h">Eventos sugeridos</h3>
  ${banner(ui.approveError ? { kind: 'error', text: ui.approveError } : null)}
  ${n === 0
    ? html`<p class="muted">Não encontrei nada para medir nesta página.</p>`
    : html`<p class="ajuda" style="margin-top:0">Encontrei ${n === 1 ? '1 coisa' : `${n} coisas`} nesta página. Marque o que quer criar.</p>
${r.suggestions.map((sg, i) => suggestionRow(sg, i))}`}
  <div class="actions" style="margin-top:12px">
    ${creatable ? (noPlatform ? html`<button class="btn" data-aprovar data-bloqueado disabled>Aprovar os selecionados</button>` : html`<button class="btn" data-aprovar>Aprovar os selecionados</button>`) : ''}
    <a class="btn btn-quiet" href="${iaBase(c.id)}">Analisar outra página</a>
  </div>
  ${creatable && noPlatform ? html`<p class="ajuda warn">${NO_PLATFORM}</p>` : ''}
  ${r.warnings.length ? html`<h3 class="ia-h">Avisos</h3><ul class="ia-avisos">${r.warnings.map((w) => html`<li>${w}</li>`)}</ul>` : ''}
  ${steps.length
    ? html`<h3 class="ia-h">O que falta</h3><ol class="steps">${steps.map(
        (st) => html`<li><span>${st.text}${st.link ? html` <a href="${st.link.href}"${st.link.newTab ? raw(' target="_blank" rel="noopener"') : ''}>${st.link.label}</a>` : ''}${st.where ? whereToFind(st.where) : ''}</span></li>`,
      )}</ol>`
    : ''}
</form>`;
}

export function iaPage(v: ClientView, ui: IaUi): H {
  const c = v.client;
  const a = ui.analysis;
  return clientShell(
    v,
    'Configurar com IA',
    html`<div class="painel ia" id="ia">
  <header><h2>Configurar com IA</h2><a class="fechar" href="${a ? iaBase(c.id) : sectionHref(c.id, 'eventos')}" aria-label="Fechar">×</a></header>
  ${a ? '' : html`<p class="ajuda" style="margin-top:0">Cole o endereço de uma página. A IA lê a página e sugere os eventos. Você aprova um por um; nada é criado sozinho.</p>`}
  ${banner(ui.error ? { kind: 'error', text: ui.error } : null)}
  ${a ? resultBlock(c, { ...ui, analysis: a }) : html`${banner(ui.notice ?? null)}${analyzeForm(c, ui.values)}${savedList(c, ui.saved ?? [])}`}
</div>
${a ? html`<script src="${IA_JS_PATH}" defer></script>` : ''}`,
  );
}

export function iaNoKeyPage(v: ClientView, saved: SavedAnalysis[] = []): H {
  return clientShell(
    v,
    'Configurar com IA',
    html`<div class="painel ia" id="ia">
  <header><h2>Configurar com IA</h2><a class="fechar" href="${sectionHref(v.client.id, 'eventos')}" aria-label="Fechar">×</a></header>
  <p style="margin-top:8px">Para usar a IA, cole a sua chave em <a href="/geral">Configurações gerais</a>.</p>
  <p class="ajuda">Sem chave, tudo continua funcionando pelo botão "+ Novo evento".</p>
  ${savedList(v.client, saved)}
</div>`,
  );
}

/** Mensagem de sucesso da análise vinda do endereço (só números e tipos conhecidos; nomes vêm do cliente). */
export function analysisFlash(q: (k: string) => string | undefined, c?: Pick<ClientDetail, 'platforms' | 'eventList'>): Flash {
  const num = (k: string) => (/^\d{1,9}$/.test(q(k) ?? '') ? Number(q(k)) : null);
  const v = num('v');
  const ver = v === null ? 'uma nova versão' : `versão ${v}`;
  const ok = q('ok');
  if (ok === 'eventos') {
    const n = num('n') ?? 0;
    return { kind: 'ok', text: `${n} ${n === 1 ? 'evento criado' : 'eventos criados'} e ${ver} publicada. Chega ao site em até 1 minuto.` };
  }
  if (ok === 'plat') {
    const k = (['meta', 'ga4', 'google_ads', 'openai'] as const).find((x) => x === q('k'));
    if (!k) return null;
    const conv = num('c');
    const disc = num('d') ?? 0;
    const convs =
      k === 'google_ads' && conv
        ? ` com ${conv === 1 ? '1 conversão' : `${conv} conversões`}${disc ? ` (${disc} descartada${disc === 1 ? '' : 's'}: nome ou rótulo inválido)` : ''}`
        : '';
    return { kind: 'ok', text: `${PLATFORM_NAMES[k]} adicionado${convs} e ${ver} publicada.` };
  }
  if (ok === 'excluida') return { kind: 'ok', text: 'Análise excluída.' };
  if (ok === 'conv' && c) {
    // Nomes lidos do cliente (nunca do endereço): conversão pelo rótulo, evento pela chave.
    const label = q('r') ?? '';
    const conv = c.platforms.flatMap((p) => (p.kind === 'google_ads' ? p.conversions : [])).find((x) => x.label === label);
    if (!conv) return null;
    const ev = c.eventList.find((e) => e.key === q('e'));
    const what = q('nova') === '1' ? 'adicionada' : '';
    const text = ev
      ? `Conversão ${conv.name} ${what ? `${what} e ` : ''}ligada ao evento ${eventDisplayName(ev)}; ${ver} publicada.`
      : `Conversão ${conv.name} adicionada; ${ver} publicada.`;
    return { kind: 'ok', text };
  }
  return null;
}

// ---------- Rotas ----------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOO_MANY = 'Muitas análises seguidas; aguarde alguns minutos.';
const OTHER_SITE = 'Use uma página do site deste cliente.';
const REDIRECTS_AWAY = 'Esta página redireciona para outro site; use o endereço final.';
const REDIRECTS_HTTP = 'Esta página redireciona para um endereço sem https; use o endereço com https.';
const GENERIC = 'Não foi possível analisar agora. Tente de novo em instantes.';
const SAVE_FAIL = 'Não foi possível guardar a análise agora. Tente de novo em instantes.';
/** Folga do multipart além do arquivo e dos campos. */
export const MAX_UPLOAD_BODY = MAX_GTM_FILE + 16 * 1024;

/** Mensagens de "ok" da tela Eventos depois de aprovar ("ia-3" = 3 eventos criados). */
export const IA_OK_MESSAGES: Record<string, (version: string) => string> = Object.fromEntries(
  Array.from({ length: 30 }, (_, i) => i + 1).map((n) => [`ia-${n}`, (v: string) => `${n} ${n === 1 ? 'evento criado' : 'eventos criados'} e ${v} publicada. Chega ao site em até 1 minuto.`]),
);

export type IaHelpers = {
  now: () => number;
  /** ClientView da tela do cliente (barra lateral com Eventos marcado). */
  clientView: (c: C, client: ClientDetail, flash?: Flash) => Promise<ClientView>;
  testOrigin: (env: Env) => string;
};

/**
 * "Novo cliente com IA": o cliente acabou de ser criado (sem plataformas); a mesma análise do formulário roda
 * sobre a página inicial do site. Sucesso: 303 para a análise salva. Falha: a tela da IA do cliente com a
 * mensagem e o endereço preenchido (o cliente fica criado).
 */
export type NewClientAnalysis = (c: C, clientId: string, site: string, readGtm: boolean, gtm: GtmSummary | undefined) => Promise<Response>;

/** Limite geral do "Novo cliente com IA" (por isolate): o limite por cliente não pega cliente novo. */
export const NEW_CLIENT_KEY = 'ia:novo-cliente';

/** Monta as rotas do assistente. Chamar depois do middleware de sessão e antes de /clientes/:id/eventos/:key. */
export function mountIa(app: Hono<AppEnv>, h: IaHelpers): { analyzeNewClient: NewClientAnalysis } {
  const limiter = new RateLimiter(10, 10 * 60_000, 5_000); // por isolate: 10 análises por cliente a cada 10 min
  const notFound = (c: C) => c.html(messagePage('Cliente não encontrado', 'Ele pode ter sido excluído.', true), 404);

  async function load(c: C): Promise<ClientDetail | null> {
    const id = c.req.param('id') ?? '';
    return UUID_RE.test(id) ? c.var.deps.data.getClient(id) : null;
  }
  const port = (c: C): AiPort => {
    const ai = c.var.deps.ai;
    if (!ai) throw new Error('ai_port_missing');
    return ai;
  };
  const domainsOf = (c: C, client: ClientDetail) => siteDomains(client, [new URL(c.env.PANEL_ORIGIN).hostname, c.env.TEST_HOST, new URL(h.testOrigin(c.env)).hostname]);
  const page = async (c: C, client: ClientDetail, ui: IaUi, status: 200 | 413 | 422 | 429 = 200) => c.html(iaPage(await h.clientView(c, client), ui), status);

  app.get(IA_JS_PATH, (c) => {
    c.header('Content-Type', 'application/javascript; charset=utf-8');
    c.header('Cache-Control', 'public, max-age=300');
    return c.body(IA_JS);
  });

  /** Análises salvas do cliente (falha do banco: lista vazia, a tela continua). */
  const savedOf = async (c: C, clientId: string) => {
    try {
      return await port(c).listAnalyses(clientId);
    } catch {
      return [];
    }
  };

  app.get('/clientes/:id/eventos/ia', async (c) => {
    const client = await load(c);
    if (!client) return notFound(c);
    const saved = await savedOf(c, client.id);
    if (!(await port(c).keyHint())) return c.html(iaNoKeyPage(await h.clientView(c, client), saved));
    return page(c, client, { values: { url: '', readGtm: true }, saved, notice: analysisFlash((k) => c.req.query(k)) });
  });

  /**
   * A análise em si (a mesma do formulário e do "Novo cliente com IA"): endereço https só no site do cliente,
   * arquivo do GTM (lido depois do endereço), limite de análises, página, GTM público, IA e análise salva.
   * `keys`: chaves extras do limite (o cadastro com IA também conta num limite geral).
   */
  async function analyzeUrl(c: C, client: ClientDetail, rawUrl: string, readGtm: boolean, loadGtm: () => Promise<GtmRead>, keys: string[] = []): Promise<AnalyzeOutcome> {
    const ai = port(c);
    const fail = (error: string, status: 422 | 429 = 422): AnalyzeOutcome => ({ ok: false, error, status });
    // Endereço: https e só no site deste cliente.
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      return fail(AI_ERROR_MESSAGES.url_invalida);
    }
    if (rawUrl.length > MAX_URL || url.protocol !== 'https:') return fail(AI_ERROR_MESSAGES.url_invalida);
    if ((url.port !== '' && url.port !== '443') || url.username || url.password) return fail(OTHER_SITE);
    const domains = domainsOf(c, client);
    if (!inDomains(url.hostname, domains)) return fail(OTHER_SITE);

    const file = await loadGtm();
    if (!file.ok) return fail(file.error);
    let gtm: GtmSummary | undefined = file.gtm;
    let source: AnalysisSource = gtm ? 'gtm_arquivo' : 'pagina';

    if (!limiter.hit([`ia:${client.id}`, ...keys], h.now())) return fail(TOO_MANY, 429);

    let blocked = false;
    let lastRedirect: URL | null = null;
    const guarded = only(ai.fetch, (u) => inDomains(u.hostname, domains), () => {
      blocked = true;
    });
    // Guarda o destino de cada redirecionamento (para dizer se o problema é "sem https" ou "outro site").
    const pageFetch: typeof fetch = async (input, init) => {
      const res = await guarded(input, init);
      const loc = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (loc) {
        try {
          lastRedirect = new URL(loc, typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
        } catch {
          lastRedirect = null;
        }
      }
      return res;
    };
    let result: IaResult;
    try {
      const fetched = await fetchPage(url.toString(), { fetch: pageFetch });
      // A biblioteca tira <style>, <svg> e comentários e só então corta em 300 KB (avisa se cortou).
      const { summary, truncated } = readPage(fetched.html, fetched.url);
      const extra: string[] = truncated ? [TRUNCATED_WARNING] : [];
      const gtmId = gtmIdsFromSummary(summary)[0];
      if (!gtm && readGtm && gtmId) {
        try {
          gtm = await fetchPublicGtm(gtmId, { fetch: only(ai.fetch, (u) => u.hostname === GTM_HOST) });
          source = 'gtm_publico';
        } catch (e) {
          const msg = e instanceof AiError ? e.message : AI_ERROR_MESSAGES.falha_acesso;
          extra.push(`Não deu para ler o GTM ${gtmId} instalado na página (${msg}) A análise usou só a página.`);
        }
      }
      let key: string | null;
      try {
        key = await ai.readKey();
      } catch {
        return fail(VAULT_READ_FAIL);
      }
      if (!key) return { ok: false, noKey: true };
      const kinds = activeKinds(client.platforms);
      const out = await suggestEvents(
        {
          summary,
          // Cliente ainda sem plataforma (acabou de ser criado): sugestões com os nomes de todas; ao aprovar,
          // só entram as plataformas que ele tiver.
          platforms: kinds.length ? kinds : [...PLATFORM_KINDS],
          existing_events: client.eventList.slice(0, 200).map((e) => ({ key: e.key, label: eventDisplayName(e).slice(0, 200) })),
          google_ads_conversions: [...adsSendToOptions(client.platforms)].slice(0, 50).map(([id, name]) => ({ id, name: name.slice(0, 200) })),
          ...(gtm ? { gtm } : {}),
        },
        key,
        { fetch: only(ai.fetch, (u) => u.hostname === ANTHROPIC_HOST) },
      );
      result = buildResult(fetched.url, summary, gtm, out, extra);
    } catch (e) {
      // O endereço digitado já passou por estas checagens: se falharem agora, foi um redirecionamento.
      if (blocked || (e instanceof AiError && (e.code === 'endereco_bloqueado' || e.code === 'url_invalida'))) {
        const r = lastRedirect as URL | null;
        const httpSameSite = !!r && r.protocol === 'http:' && inDomains(r.hostname, domains) && (r.port === '' || r.port === '80');
        return fail(httpSameSite ? REDIRECTS_HTTP : REDIRECTS_AWAY);
      }
      return fail(e instanceof AiError ? e.message : GENERIC);
    }
    const aid = await ai.saveAnalysis({ clientId: client.id, pageUrl: result.url, source, result });
    if (!aid) return fail(SAVE_FAIL);
    return { ok: true, aid };
  }

  app.post('/clientes/:id/eventos/ia', async (c) => {
    const client = await load(c);
    if (!client) return notFound(c);
    const ai = port(c);
    // Bytes contados no fluxo (não no Content-Length). Passou do limite: erro, mantendo o endereço digitado.
    const read = await readCapped(c.req.raw, MAX_UPLOAD_BODY);
    if (!read.ok) {
      const typed = read.url.trim();
      return page(c, client, { values: { url: typed.length <= MAX_URL ? typed : '', readGtm: true }, error: GTM_TOO_BIG, saved: await savedOf(c, client.id) }, 413);
    }
    const body = await formFields(c.req.url, c.req.raw.headers, read.bytes);
    const text = (k: string) => (typeof body[k] === 'string' ? (body[k] as string) : '');
    const rawUrl = text('url').trim();
    const values: IaValues = { url: rawUrl.length <= MAX_URL ? rawUrl : '', readGtm: text('read_gtm') === '1' };

    if (!(await ai.keyHint())) return c.html(iaNoKeyPage(await h.clientView(c, client), await savedOf(c, client.id)));
    const out = await analyzeUrl(c, client, rawUrl, values.readGtm, () => readGtmFile(body.gtm_file));
    if (out.ok) return c.redirect(analysisHref(client.id, out.aid), 303);
    if ('noKey' in out) return c.html(iaNoKeyPage(await h.clientView(c, client), await savedOf(c, client.id)));
    return page(c, client, { values, error: out.error, saved: await savedOf(c, client.id) }, out.status);
  });

  /** Aprovar/Adicionar/Excluir: no máximo 64 KB de corpo (contados no fluxo), antes de qualquer leitura. */
  const postLimit = bodyLimit({
    maxSize: MAX_TRANSPORT,
    onError: (c) => c.html(messagePage('Pedido grande demais', 'Volte para a análise e tente de novo.', true), 413),
  });

  /** Cliente da URL + análise dele (uuid; de outro cliente ou inválida = null) já validada e recalculada. */
  async function loadAnalysis(c: C) {
    const client = await load(c);
    const aid = c.req.param('aid') ?? '';
    if (!client || !UUID_RE.test(aid)) return null;
    const row = await port(c).getAnalysis(client.id, aid);
    const result = row ? storedResult(row.result) : null;
    if (!row || !result) return null;
    return { client, analysis: { ...row, result: refreshResult(result, client) } };
  }
  const analysisNotFound = (c: C) => c.html(messagePage('Análise não encontrada', 'Ela pode ter sido excluída.', true), 404);
  const showAnalysis = (c: C, found: NonNullable<Awaited<ReturnType<typeof loadAnalysis>>>, extra: Partial<IaUi> = {}, status: 200 | 422 = 200) =>
    page(c, found.client, { values: { url: found.analysis.pageUrl, readGtm: true }, analysis: found.analysis, ...extra }, status);

  app.get('/clientes/:id/eventos/ia/:aid', async (c) => {
    const found = await loadAnalysis(c);
    if (!found) return analysisNotFound(c);
    return showAnalysis(c, found, { notice: analysisFlash((k) => c.req.query(k), found.client) });
  });

  app.post('/clientes/:id/eventos/ia/:aid/excluir', postLimit, async (c) => {
    const client = await load(c);
    const aid = c.req.param('aid') ?? '';
    if (!client || !UUID_RE.test(aid)) return analysisNotFound(c);
    await port(c).deleteAnalysis(client.id, aid);
    return c.redirect(`${iaBase(client.id)}?ok=excluida`, 303);
  });

  /** Caixas marcadas (índices das sugestões). */
  async function readPicked(c: C) {
    const body = await c.req.parseBody({ all: true });
    const sel = body.sel;
    const picked = (Array.isArray(sel) ? sel : [sel]).filter((x): x is string => typeof x === 'string' && /^\d{1,2}$/.test(x)).map(Number);
    const add = typeof body.add === 'string' ? body.add : '';
    return { picked: [...new Set(picked)], add };
  }
  const keepPicked = (r: IaResult, picked: number[]): IaResult => ({ ...r, suggestions: r.suggestions.map((sg, i) => ({ ...sg, selected: picked.includes(i) })) });

  app.post('/clientes/:id/eventos/ia/:aid/aprovar', postLimit, async (c) => {
    const found = await loadAnalysis(c);
    if (!found) return analysisNotFound(c);
    const { client, analysis } = found;
    const { picked } = await readPicked(c);
    const items = picked.flatMap((i) => {
      const sg = analysis.result.suggestions[i];
      return sg?.event ? [{ title: sg.title, event: sg.event }] : [];
    });
    // Volta com as caixas como o usuário deixou.
    const kept = { ...found, analysis: { ...analysis, result: keepPicked(analysis.result, picked) } };
    if (items.length === 0) return showAnalysis(c, kept, { approveError: 'Marque pelo menos um evento.' }, 422);
    if (activeKinds(client.platforms).length === 0) return showAnalysis(c, kept, { approveError: NO_PLATFORM }, 422);
    const res = await port(c).approve({ clientId: client.id, items });
    if (!res.ok) return showAnalysis(c, kept, { approveError: res.message }, 422);
    return c.redirect(`${analysisHref(client.id, analysis.id)}?ok=eventos&n=${res.created}&v=${res.version}`, 303);
  });

  app.post('/clientes/:id/eventos/ia/:aid/conversao', postLimit, async (c) => {
    const found = await loadAnalysis(c);
    if (!found) return analysisNotFound(c);
    const { client, analysis } = found;
    const body = await c.req.parseBody();
    const field = (k: string) => (typeof body[k] === 'string' ? (body[k] as string) : '');
    const conta = field('conta').trim();
    const label = field('rotulo').trim();
    const eventKey = field('evento').trim();
    // Conta e rótulo só da análise; evento só do cliente (ou "decidir depois").
    const account = analysis.result.found.google_ads.find((a) => a.conversion_id === conta);
    const conv = account?.conversions.find((x) => x.label === label);
    if (!account || !conv) return showAnalysis(c, found, { notice: { kind: 'error', text: 'Conversão não encontrada nesta análise.' } }, 422);
    if (eventKey !== '' && !client.eventList.some((e) => e.key === eventKey)) {
      return showAnalysis(c, found, { convError: { label, message: 'Evento não encontrado. Ele pode ter sido excluído.' } }, 422);
    }
    const res = await port(c).linkConversion({ clientId: client.id, conversionId: conta, label, name: field('nome').slice(0, 200), eventKey: eventKey || null });
    if (!res.ok) return showAnalysis(c, found, { convError: { label, message: res.message } }, 422);
    return c.redirect(`${analysisHref(client.id, analysis.id)}?ok=conv&r=${encodeURIComponent(label)}${eventKey ? `&e=${encodeURIComponent(eventKey)}` : ''}${res.created ? '&nova=1' : ''}&v=${res.version}`, 303);
  });

  app.post('/clientes/:id/eventos/ia/:aid/plataforma', postLimit, async (c) => {
    const found = await loadAnalysis(c);
    if (!found) return analysisNotFound(c);
    const { client, analysis } = found;
    const { picked, add } = await readPicked(c);
    const kept = { ...found, analysis: { ...analysis, result: keepPicked(analysis.result, picked) } };
    const sep = add.indexOf(':');
    const kind = sep > 0 ? add.slice(0, sep) : '';
    const id = sep > 0 ? add.slice(sep + 1).trim() : '';
    const ads = kind === 'google_ads' ? analysis.result.found.google_ads.find((a) => a.conversion_id === id) : undefined;
    const known = kind === 'google_ads' ? Boolean(ads) : kind === 'openai' && analysis.result.found.openai_pixel_ids.includes(id);
    if (!known) return showAnalysis(c, kept, { notice: { kind: 'error', text: 'Plataforma não encontrada nesta análise.' } }, 422);
    // Só as conversões com nome sugerido; as sem nome aparecem depois, uma por linha, para dar o nome e ligar.
    const res = await port(c).addPlatform({ clientId: client.id, kind: kind as 'google_ads' | 'openai', id, conversions: ads?.conversions.filter((x) => x.name.trim() !== '') });
    if (!res.ok) return showAnalysis(c, kept, { notice: { kind: 'error', text: res.message } }, 422);
    const pub = await c.var.deps.admin.republish({ clientId: client.id });
    if (!pub.ok) {
      const fresh = (await loadAnalysis(c)) ?? kept;
      return showAnalysis(c, fresh, { notice: { kind: 'warn', text: `${PLATFORM_NAMES[kind as 'google_ads' | 'openai']} adicionado, mas a nova versão não foi publicada: ${pub.message}` } });
    }
    const conv = kind === 'google_ads' ? `&c=${res.conversions}&d=${res.discarded}` : '';
    return c.redirect(`${analysisHref(client.id, analysis.id)}?ok=plat&k=${kind}${conv}&v=${pub.version}`, 303);
  });

  const analyzeNewClient: NewClientAnalysis = async (c, clientId, site, readGtm, gtm) => {
    const url = `https://${site}/`;
    const client = await c.var.deps.data.getClient(clientId);
    if (!client) return c.redirect(iaBase(clientId), 303);
    const out = await analyzeUrl(c, client, url, readGtm, async () => ({ ok: true, ...(gtm ? { gtm } : {}) }), [NEW_CLIENT_KEY]);
    if (out.ok) return c.redirect(analysisHref(client.id, out.aid), 303);
    const why = 'noKey' in out ? 'não há chave de IA salva. Cole a sua chave em Configurações gerais.' : out.error;
    return page(c, client, { values: { url, readGtm }, error: `O cliente foi criado. A análise não deu certo: ${why}`, saved: [] }, 'noKey' in out ? 422 : out.status);
  };
  return { analyzeNewClient };
}

type GtmRead = { ok: true; gtm?: GtmSummary | undefined } | { ok: false; error: string };
type AnalyzeOutcome = { ok: true; aid: string } | { ok: false; error: string; status: 422 | 429 } | { ok: false; noKey: true };

/** Arquivo exportado do GTM (opcional): só JSON de até 500 KB. Sem arquivo = ok sem GTM. */
export async function readGtmFile(file: unknown): Promise<GtmRead> {
  if (!(file instanceof File) || file.size === 0) return { ok: true };
  if (file.size > MAX_GTM_FILE) return { ok: false, error: GTM_TOO_BIG };
  if (!/\.json$/i.test(file.name) && !/json/i.test(file.type)) return { ok: false, error: AI_ERROR_MESSAGES.gtm_invalido };
  try {
    return { ok: true, gtm: parseGtmExport(JSON.parse(await file.text())) };
  } catch {
    return { ok: false, error: `${AI_ERROR_MESSAGES.gtm_invalido} Envie o arquivo de novo.` };
  }
}

/** Campos de um corpo já lido (multipart ou urlencoded); corpo inválido = nenhum campo. */
export async function formFields(url: string, headers: Headers, bytes: Uint8Array): Promise<Record<string, string | File>> {
  try {
    const fd = await new Request(url, { method: 'POST', headers, body: bytes }).formData();
    return Object.fromEntries([...fd.entries()].map(([k, v]) => [k, v as string | File]));
  } catch {
    return {};
  }
}

/**
 * Lê o corpo contando os bytes do fluxo. Passou de `max`: para de ler e devolve o endereço digitado, se
 * ele veio antes do arquivo (o navegador manda os campos na ordem da página: o endereço vem primeiro).
 */
export async function readCapped(req: Request, max: number): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; url: string }> {
  const reader = req.body?.getReader();
  if (!reader) return { ok: true, bytes: new Uint8Array(0) };
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      const head = new TextDecoder().decode(concat(chunks, 16 * 1024));
      const m = /name="url"\r\n\r\n([^\r\n]{0,2048})\r\n/.exec(head);
      return { ok: false, url: m?.[1] ?? '' };
    }
    chunks.push(value);
  }
  return { ok: true, bytes: concat(chunks, total) };
}

function concat(chunks: Uint8Array[], max: number): Uint8Array {
  const size = Math.min(max, chunks.reduce((n, c) => n + c.byteLength, 0));
  const out = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) {
    if (off >= size) break;
    const part = c.subarray(0, size - off);
    out.set(part, off);
    off += part.byteLength;
  }
  return out;
}
