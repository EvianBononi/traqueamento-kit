import { autoHostname, autoKeyOf, isAutoHostname, newAutoKey } from '@tk/core';
import type { PublishedConfig } from '@tk/core';

export type Mode = 'completo' | 'cname' | 'sem_dns';
export const MODES: readonly Mode[] = ['completo', 'cname', 'sem_dns'];

export interface SeedInput {
  name: string;
  hostname: string;
  mode: Mode;
  allowedOrigins: string[];
  /** Pixel e token da Meta: os dois ou nenhum (cliente sem Meta nasce sem destino Meta). */
  pixelId?: string | undefined;
  token?: string | undefined;
  testEventCode?: string | undefined;
  leadFormSelector: string;
  leadPageContains: string;
  ddi: string;
}

export function slugify(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Mostra só `EAA…` e os 4 últimos caracteres; token curto não revela nada além do prefixo. */
export function maskToken(token: string): string {
  return token.length > 8 ? `EAA…${token.slice(-4)}` : 'EAA…';
}

const HOSTNAME_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const ORIGIN_RE = /^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/;

export function validateHostname(v: string): string | null {
  return HOSTNAME_RE.test(v) ? null : 'Use um domínio completo em minúsculas, sem https:// e sem barra (ex.: t.cliente.com.br).';
}

export function validateMode(v: string): string | null {
  return (MODES as readonly string[]).includes(v) ? null : `Modo inválido. Escolha: ${MODES.join(', ')}.`;
}

export function parseOrigins(v: string): string[] {
  return v.split(',').map((o) => o.trim());
}

export function validateOrigins(v: string): string | null {
  const list = parseOrigins(v);
  if (list.length === 0 || list.some((o) => !ORIGIN_RE.test(o))) {
    return 'Informe origens https:// separadas por vírgula, sem barra no final e sem caminho (ex.: https://cliente.com.br).';
  }
  return null;
}

export function validatePixelId(v: string): string | null {
  return /^\d{10,20}$/.test(v) ? null : 'O Pixel ID deve ter de 10 a 20 dígitos.';
}

export function validateToken(v: string): string | null {
  return v.trim() !== '' ? null : 'O token não pode ser vazio.';
}

export const MAX_NAME = 120;
export const MAX_SELECTOR = 512;
export const MAX_PAGE_TEXT = 2048;

export function validateName(v: string): string | null {
  if (v.length > MAX_NAME) return `Use no máximo ${MAX_NAME} caracteres.`;
  return slugify(v) !== '' ? null : 'Informe o nome do cliente.';
}

export function validateLeadSelector(v: string): string | null {
  if (v.trim() === '') return 'Informe o seletor do formulário.';
  return v.length > MAX_SELECTOR ? `Use no máximo ${MAX_SELECTOR} caracteres.` : null;
}

/** Trecho da página do Lead: opcional (vazio = qualquer página). */
export function validateLeadPage(v: string): string | null {
  return v.length > MAX_PAGE_TEXT ? `Use no máximo ${MAX_PAGE_TEXT} caracteres.` : null;
}

export function validateNonEmpty(v: string): string | null {
  return v.trim() !== '' ? null : 'Este campo não pode ficar vazio.';
}

/**
 * Endereço do script de um site. Endereço automático (`<chave>@auto`): no endereço do próprio motor com a
 * chave (`https://<motor>/s.js?c=<chave>`); senão no endereço do site (`https://<hostname>/s.js`).
 */
export function scriptSrc(hostname: string, motorHost = ''): string {
  const key = autoKeyOf(hostname);
  return key ? `https://${motorHost}/s.js?c=${key}` : `https://${hostname}/s.js`;
}

export function buildScriptTag(hostname: string, motorHost = ''): string {
  return `<script async src="${scriptSrc(hostname, motorHost)}"></script>`;
}

/** Hostname de um site novo no endereço automático (chave aleatória) e o modo dele (sempre Sem DNS). */
export function newAutoSite(): { hostname: string; mode: Mode } {
  return { hostname: autoHostname(newAutoKey()), mode: 'sem_dns' };
}

/** Hostname de site: um domínio (validateHostname) ou um endereço automático (`<chave>@auto`). */
export function validSiteHostname(v: string): boolean {
  return validateHostname(v) === null || isAutoHostname(v);
}

export { isAutoHostname };

/** Trechos de endereço dos links de WhatsApp (gatilho `link_click` do evento `whatsapp`). */
export const WHATSAPP_URL_CONTAINS = ['wa.me/', 'api.whatsapp.com/', 'whatsapp.com/send', 'web.whatsapp.com/'];

/** Interruptores do painel: PageView fica sempre ligado; Lead e Clique no WhatsApp podem ser desligados. */
export type EventSwitches = { lead: boolean; whatsapp: boolean };

/** Rótulo de conversão do Google Ads por evento (ausente = não envia conversão). */
export type GoogleAdsLabels = { lead?: string; whatsapp?: string; page_view?: string };

/** Chaves dos eventos padrão gerados pelo painel. */
export type EventKey = 'page_view' | 'lead' | 'whatsapp';
export const EVENT_KEYS: readonly EventKey[] = ['page_view', 'lead', 'whatsapp'];

/** Conversão de uma conta do Google Ads. `event_key` (interno) liga a conversão a um evento padrão. */
/** `previous_labels`: rótulos antigos desta conversão (os eventos que ainda os usam seguem o rótulo novo). */
export type AdsConversion = { id: string; name: string; label: string; event_key?: EventKey; previous_labels?: string[] };
/** `previousIds`: IDs de conversão antigos da conta (os eventos seguem o ID novo). */
export type AdsAccount = { conversionId: string; conversions: AdsConversion[]; previousIds?: string[] };

/** Plataformas ativas que vão para a config do navegador, na ordem de criação. */
export type ConfigPlatforms = { metaPixelIds: string[]; measurementIds: string[]; adsAccounts: AdsAccount[]; openaiPixelIds: string[] };

/** Limite da config publicada (ids por tipo e `send_to` por evento). */
export const MAX_CONFIG_IDS = 20;

/** Nome de cada evento padrão em cada plataforma. */
const EVENT_NAMES: Record<EventKey, { meta: string; ga4: string; openai: { event_name: string; kind: 'standard' | 'custom' } }> = {
  page_view: { meta: 'PageView', ga4: 'page_view', openai: { event_name: 'page_viewed', kind: 'standard' } },
  lead: { meta: 'Lead', ga4: 'generate_lead', openai: { event_name: 'registration_completed', kind: 'standard' } },
  whatsapp: { meta: 'Contact', ga4: 'contact', openai: { event_name: 'contactwpp', kind: 'custom' } },
};
/** Destino padrão de cada evento padrão em cada plataforma (usado ao adicionar o primeiro pixel de um tipo). */
export const DEFAULT_DESTINATION_NAMES: Readonly<typeof EVENT_NAMES> = EVENT_NAMES;

/**
 * Config publicada com os 3 eventos padrão (PageView, Lead e WhatsApp). Cada destino de evento só existe
 * se houver pelo menos uma plataforma ativa daquele tipo. Google Ads: `send_to` = conversões com o
 * `event_key` do evento (sem nenhuma, o destino fica desligado).
 */
export function buildConfig(input: {
  clientId: string;
  ddi: string;
  leadFormSelector: string;
  leadPageContains: string;
  /** Padrão 1 (primeira publicação). */
  version?: number | undefined;
  /** Padrão: tudo ligado. Desligado = `enabled: false` (a definição fica, com o seletor do Lead). */
  events?: EventSwitches | undefined;
  platforms: ConfigPlatforms;
}): PublishedConfig {
  const { metaIds, ga4Ids, accounts, openaiIds } = activeIds(input.platforms);
  const cap = <T>(list: T[]) => [...new Set(list)].slice(0, MAX_CONFIG_IDS);
  const sendTo = (key: EventKey) =>
    cap(accounts.flatMap((a) => a.conversions.filter((c) => c.event_key === key).map((c) => `${a.conversionId}/${c.label}`)));
  const destinations = (key: EventKey) => {
    const names = EVENT_NAMES[key];
    const to = sendTo(key);
    return {
      ...(metaIds.length ? { meta: { enabled: true, event_name: names.meta } } : {}),
      // O page_view do GA4 já sai do gtag('config'): aqui fica desligado para não contar em dobro.
      ...(ga4Ids.length ? { ga4: { enabled: key !== 'page_view', event_name: names.ga4 } } : {}),
      ...(accounts.length ? { google_ads: { enabled: to.length > 0, ...(to.length ? { send_to: to } : {}) } } : {}),
      ...(openaiIds.length ? { openai: { enabled: true, ...names.openai } } : {}),
    };
  };
  const off = (on: boolean | undefined) => (on === false ? { enabled: false } : {});
  const config: PublishedConfig = {
    version: input.version ?? 1,
    client_id: input.clientId,
    default_ddi: input.ddi,
    events: [
      { key: 'page_view', label: 'PageView', kind: 'standard', trigger: { type: 'page_view' }, conditions: [], destinations: destinations('page_view') },
      {
        key: 'lead',
        label: 'Lead',
        kind: 'standard',
        ...off(input.events?.lead),
        trigger: { type: 'form_submit', form_selector: input.leadFormSelector },
        // Trecho vazio = Lead em qualquer página.
        conditions: input.leadPageContains.trim() === '' ? [] : [{ field: 'page_url', op: 'contains', value: input.leadPageContains.trim() }],
        destinations: destinations('lead'),
      },
      {
        key: 'whatsapp',
        label: 'Contato (WhatsApp)',
        kind: 'standard',
        ...off(input.events?.whatsapp),
        trigger: { type: 'link_click', url_contains: [...WHATSAPP_URL_CONTAINS] },
        conditions: [],
        destinations: destinations('whatsapp'),
      },
    ],
  };
  return { ...config, ...platformBlocks(input.platforms) };
}

/** Ids ativos por tipo, sem repetidos e no limite da config (contas do Google Ads com o mesmo ID viram uma). */
export function activeIds(platforms: ConfigPlatforms): { metaIds: string[]; ga4Ids: string[]; accounts: AdsAccount[]; openaiIds: string[] } {
  // Sem repetidos: o mesmo pixel duas vezes dispararia o evento em dobro.
  const cap = <T>(list: T[]) => [...new Set(list)].slice(0, MAX_CONFIG_IDS);
  const byId = new Map<string, AdsAccount>();
  for (const a of platforms.adsAccounts) {
    const prev = byId.get(a.conversionId);
    byId.set(
      a.conversionId,
      prev ? { conversionId: a.conversionId, conversions: [...prev.conversions, ...a.conversions], previousIds: [...(prev.previousIds ?? []), ...(a.previousIds ?? [])] } : a,
    );
  }
  return { metaIds: cap(platforms.metaPixelIds), ga4Ids: cap(platforms.measurementIds), accounts: cap([...byId.values()]), openaiIds: cap(platforms.openaiPixelIds) };
}

/** Blocos `meta`, `ga4`, `google_ads` e `openai` da config publicada (só os tipos com plataforma ativa). */
export function platformBlocks(platforms: ConfigPlatforms): Pick<PublishedConfig, 'meta' | 'ga4' | 'google_ads' | 'openai'> {
  const { metaIds, ga4Ids, accounts, openaiIds } = activeIds(platforms);
  const out: Pick<PublishedConfig, 'meta' | 'ga4' | 'google_ads' | 'openai'> = {};
  if (metaIds[0]) out.meta = { pixel_id: metaIds[0], pixel_ids: metaIds };
  if (ga4Ids[0]) out.ga4 = { measurement_id: ga4Ids[0], measurement_ids: ga4Ids };
  const first = accounts[0];
  if (first) {
    out.google_ads = {
      conversion_id: first.conversionId,
      lead_label: first.conversions.find((c) => c.event_key === 'lead')?.label ?? '',
      conversion_ids: accounts.map((a) => a.conversionId),
    };
  }
  if (openaiIds.length) out.openai = { pixel_ids: openaiIds };
  return out;
}

/** Conversões de uma conta do Google Ads no formato antigo (um rótulo por evento). */
export function legacyConversions(labels: GoogleAdsLabels): AdsConversion[] {
  const names: Record<EventKey, string> = { lead: 'Lead', whatsapp: 'Contato WhatsApp', page_view: 'Visita' };
  return (['lead', 'whatsapp', 'page_view'] as const)
    .filter((k) => labels[k])
    .map((k) => ({ id: k, name: names[k], label: labels[k] as string, event_key: k }));
}

/** Config com um Pixel da Meta (opcional), um GA4 e uma conta do Google Ads (cadastro e testes). */
export function buildInitialConfig(input: {
  clientId: string;
  /** Ausente ou vazio = cliente sem Meta (os eventos padrão nascem sem destino Meta). */
  pixelId?: string | undefined;
  ddi: string;
  leadFormSelector: string;
  leadPageContains: string;
  /** Padrão 1 (primeira publicação). */
  version?: number;
  ga4?: { measurementId: string } | undefined;
  googleAds?: { conversionId: string; labels?: GoogleAdsLabels | undefined; /** legado: vira labels.lead */ leadLabel?: string | undefined } | undefined;
  /** Padrão: tudo ligado. Desligado = `enabled: false` (a definição fica, com o seletor do Lead). */
  events?: EventSwitches | undefined;
}): PublishedConfig {
  const { ga4, googleAds } = input;
  const labels: GoogleAdsLabels = googleAds ? { ...(googleAds.leadLabel ? { lead: googleAds.leadLabel } : {}), ...googleAds.labels } : {};
  return buildConfig({
    clientId: input.clientId,
    ddi: input.ddi,
    leadFormSelector: input.leadFormSelector,
    leadPageContains: input.leadPageContains,
    version: input.version,
    events: input.events,
    platforms: {
      metaPixelIds: input.pixelId ? [input.pixelId] : [],
      measurementIds: ga4 ? [ga4.measurementId] : [],
      adsAccounts: googleAds ? [{ conversionId: googleAds.conversionId, conversions: legacyConversions(labels) }] : [],
      openaiPixelIds: [],
    },
  });
}

// ---------- Google (GA4 e Google Ads) ----------

/** Mostra só os 4 últimos caracteres de um segredo; curto não revela nada. */
export function maskSecret(secret: string): string {
  return secret.length > 8 ? `…${secret.slice(-4)}` : '…';
}

export function validateMeasurementId(v: string): string | null {
  return /^G-[A-Z0-9]{4,20}$/.test(v) ? null : 'O ID de métricas do GA4 começa com G- (ex.: G-AB12CD34EF).';
}

export function validateGa4Secret(v: string): string | null {
  if (v === '') return 'Informe o segredo da API do Measurement Protocol.';
  return /^[A-Za-z0-9_-]{1,200}$/.test(v) ? null : 'O segredo tem só letras, números, - e _ (até 200). Copie de novo, sem espaços.';
}

/**
 * Google Ads: ID de conversão (AW-123456789) e rótulos de conversão por evento (todos opcionais).
 * Aceita "AW-123456789/rótulo" colado inteiro no campo do ID (o rótulo depois da barra vale mais que o
 * campo do rótulo do Lead) e o número sem o "AW-". Em branco = esse evento não envia conversão.
 */
export function parseGoogleAds(
  idInput: string,
  labelsInput: string | { lead?: string; whatsapp?: string; page_view?: string },
):
  | { ok: true; conversionId: string; leadLabel: string; labels: GoogleAdsLabels }
  | { ok: false; message: string } {
  const raw = typeof labelsInput === 'string' ? { lead: labelsInput } : labelsInput;
  let id = idInput.trim();
  const labels: GoogleAdsLabels = {};
  const slash = id.indexOf('/');
  let fromId: string | undefined;
  if (slash >= 0) {
    fromId = id.slice(slash + 1).trim();
    id = id.slice(0, slash).trim();
  }
  id = id.toUpperCase();
  if (/^\d+$/.test(id)) id = `AW-${id}`;
  if (!/^AW-\d{6,15}$/.test(id)) return { ok: false, message: 'O ID de conversão começa com AW- e tem só números depois (ex.: AW-123456789).' };
  const names = { lead: 'Lead (formulário)', whatsapp: 'Contato (WhatsApp)', page_view: 'PageView (visita)' } as const;
  for (const key of ['lead', 'whatsapp', 'page_view'] as const) {
    const v = (key === 'lead' && fromId ? fromId : (raw[key] ?? '')).trim();
    if (v === '') continue;
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(v)) return { ok: false, message: `O rótulo de ${names[key]} tem só letras, números, - e _ (até 100). Copie de novo, sem espaços.` };
    labels[key] = v;
  }
  return { ok: true, conversionId: id, leadLabel: labels.lead ?? '', labels };
}

/** Lead padrão: formulário com campo de e-mail ou telefone (por tipo ou nome); evita caixas de busca. */
export const DEFAULT_LEAD_SELECTOR = [
  'form:has(input[type=email])',
  'form:has(input[type=tel])',
  'form:has(input[name*=mail i])',
  'form:has(input[name*=fone i])',
  'form:has(input[name*=whats i])',
  'form:has(input[name*=phone i])',
].join(', ');

/**
 * Domínio do site a partir do que a pessoa digitar: aceita https://, www., barra e caminho;
 * acentos viram punycode (via URL). Devolve null se não for um domínio válido.
 */
export function normalizeSite(v: string): string | null {
  const raw = v.trim();
  if (raw === '' || raw.length > 2048) return null;
  let host: string;
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`).hostname;
  } catch {
    return null;
  }
  host = host.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  return validateHostname(host) === null ? host : null;
}

/** Valores derivados do site para o cadastro simples (a "Configuração avançada" pode trocar). */
export function deriveFromSite(
  site: string,
  panelOrigin: string,
): { hostname: string; allowedOrigins: string[]; mode: Mode; leadFormSelector: string; leadPageContains: string } {
  return {
    hostname: `t.${site}`,
    allowedOrigins: [`https://${site}`, `https://www.${site}`, panelOrigin],
    mode: 'completo',
    leadFormSelector: DEFAULT_LEAD_SELECTOR,
    leadPageContains: '',
  };
}
