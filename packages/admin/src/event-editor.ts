/**
 * Tela "Eventos": a lista de eventos fica na própria config publicada. Cada mudança (salvar, ligar,
 * desligar, excluir) parte da versão mais nova, aplica a mudança, acerta os destinos com as plataformas
 * ativas e publica uma versão nova. O republish da tela Plataformas usa o mesmo caminho sem mudança:
 * os destinos que o usuário editou nunca são sobrescritos.
 */
import { publishedConfigSchema, type Condition, type EventDefinition, type PublishedConfig, type Trigger } from '@tk/core';
import type { AdminDb, Result, SelectQuery } from './manage';
import { configPlatforms, listPlatforms, PLATFORM_KINDS, type ClientPlatform, type PlatformKind } from './platforms';
import type { AdsAccount } from './validate';
import {
  activeIds,
  buildConfig,
  DEFAULT_DESTINATION_NAMES,
  DEFAULT_LEAD_SELECTOR,
  platformBlocks,
  slugify,
  WHATSAPP_URL_CONTAINS,
  type ConfigPlatforms,
} from './validate';

export type { EventDefinition } from '@tk/core';

type Row = Record<string, unknown>;
type Destinations = EventDefinition['destinations'];

export const MAX_EVENTS = 30;
export const MAX_EVENT_NAME = 60;
export const MAX_EVENT_SELECTOR = 512;
export const MAX_EVENT_PAGE = 2048;
const MAX_LINK_ITEM = 256;
export const MAX_DEST_NAME = 64;
const MAX_ITEMS = 20;
const MAX_DATALAYER = 128;

/** A Visita (`page_view` base): não sai da lista e o gatilho não muda. */
export const VISIT_KEY = 'page_view';

export const META_STANDARD_EVENTS = [
  'PageView',
  'Lead',
  'Contact',
  'Schedule',
  'CompleteRegistration',
  'ViewContent',
  'InitiateCheckout',
  'AddToCart',
  'AddPaymentInfo',
  'Purchase',
  'Subscribe',
  'StartTrial',
  'SubmitApplication',
  'Search',
] as const;

export type TriggerChoice = 'page' | 'form' | 'link' | 'element' | 'datalayer';
export const TRIGGER_CHOICES: readonly TriggerChoice[] = ['page', 'form', 'link', 'element', 'datalayer'];
export const TRIGGER_LABELS: Record<TriggerChoice, string> = {
  page: 'Uma página é aberta',
  form: 'Um formulário é enviado',
  link: 'Clique em link',
  element: 'Clique em botão ou elemento',
  datalayer: 'O site avisa um evento (dataLayer)',
};

/** Nomes de exibição das chaves antigas (enquanto o rótulo for o que o sistema gravava sozinho). */
const LEGACY: Record<string, { name: string; auto: string[] }> = {
  page_view: { name: 'Visita', auto: ['PageView', 'page_view', ''] },
  lead: { name: 'Lead', auto: ['Lead', 'lead', ''] },
  whatsapp: { name: 'Contato pelo WhatsApp', auto: ['Contato (WhatsApp)', 'whatsapp', ''] },
};

export function eventDisplayName(e: Pick<EventDefinition, 'key' | 'label'>): string {
  const legacy = LEGACY[e.key];
  if (legacy && legacy.auto.includes(e.label)) return legacy.name;
  return e.label || e.key;
}

/**
 * Eventos da config publicada, com a Visita primeiro (config inválida ou ausente: nenhum). O Google Ads no
 * formato antigo (`label`, `lead_label`, `event_key`) já vem convertido em `send_to` (ver `normalizeLegacyAds`).
 */
export function readConfigEvents(config: unknown, platforms: readonly ClientPlatform[] | ConfigPlatforms = []): EventDefinition[] {
  const parsed = publishedConfigSchema.safeParse(config);
  if (!parsed.success) return [];
  const events = normalizeLegacyAds(parsed.data.events, parsed.data, accountsOf(platforms));
  const visit = events.find((e) => e.key === VISIT_KEY);
  return visit ? [visit, ...events.filter((e) => e !== visit)] : events;
}

/** A config publicada passa no esquema? (Sem versão publicada também vale: nada a estragar.) */
export function configIsValid(config: unknown): boolean {
  return publishedConfigSchema.safeParse(config).success;
}

/** Contas do Google Ads ativas, venham as plataformas da tela (`ClientPlatform`) ou da config. */
function accountsOf(platforms: readonly ClientPlatform[] | ConfigPlatforms): AdsAccount[] {
  return Array.isArray(platforms)
    ? (platforms as readonly ClientPlatform[]).flatMap((p) =>
        p.kind === 'google_ads' && p.enabled ? [{ conversionId: p.conversionId, conversions: p.conversions, ...(p.previousIds ? { previousIds: p.previousIds } : {}) }] : [],
      )
    : activeIds(platforms as ConfigPlatforms).accounts;
}

/**
 * Google Ads no formato antigo → `send_to`. Sem `send_to`: `label` próprio vira "AW-…/label"; sem ele, no
 * formulário, o `lead_label` do topo; e entram as conversões com `event_key` igual à chave do evento.
 * `enabled: false` (sem `send_to`) continua sem destino.
 */
export function normalizeLegacyAds(
  events: readonly EventDefinition[],
  cfg: Pick<PublishedConfig, 'google_ads'>,
  accounts: readonly AdsAccount[],
): EventDefinition[] {
  const id = cfg.google_ads?.conversion_id ?? '';
  const leadLabel = cfg.google_ads?.lead_label ?? '';
  return events.map((e) => {
    const ads = e.destinations.google_ads;
    if (!ads || ads.send_to?.length) return e;
    const { google_ads: _old, ...rest } = e.destinations;
    if (!ads.enabled) return { ...e, destinations: rest };
    const to: string[] = [];
    if (id && ads.label) to.push(`${id}/${ads.label}`);
    else if (id && leadLabel && e.trigger.type === 'form_submit') to.push(`${id}/${leadLabel}`);
    for (const a of accounts) for (const c of a.conversions) if (c.event_key === e.key) to.push(`${a.conversionId}/${c.label}`);
    const list = [...new Set(to)].slice(0, MAX_ITEMS);
    return { ...e, destinations: list.length ? { ...rest, google_ads: { enabled: true, send_to: list } } : rest };
  });
}

/** `kind` coerente com a Meta: personalizado só quando o nome na Meta é personalizado. */
export function eventKind(destinations: EventDefinition['destinations']): 'standard' | 'custom' {
  return destinations.meta?.custom ? 'custom' : 'standard';
}

/** Regras de página que o editor não representa (mais de uma, outro operador, `page_path`). */
export function hasAdvancedPages(e: EventDefinition): boolean {
  const simple = (c: Condition) => c.field === 'page_url' && c.op === 'contains';
  return e.conditions.length > 1 || !e.conditions.every(simple) || !(e.exclude_conditions ?? []).every(simple);
}

/** Meta com nome personalizado (`trackSingleCustom`)? `custom` vale; sem ele, `kind`. */
export function metaIsCustom(e: EventDefinition): boolean {
  return e.destinations.meta?.custom ?? e.kind === 'custom';
}

// ---------- "Quando: …" ----------

/** Pedaço da frase: texto simples ou um valor digitado (mostrado como código). */
export type WhenPart = string | { code: string };

function joinCodes(values: string[], sep: string): WhenPart[] {
  return values.flatMap((v, i) => (i === 0 ? [{ code: v }] : [sep, { code: v }]));
}

const containsValues = (list: readonly Condition[] | undefined) => (list ?? []).filter((c) => c.op === 'contains' || c.op === 'equals' || c.op === 'starts_with').map((c) => c.value);

/** Frase do gatilho, das páginas e das exclusões, em português simples. */
export function describeWhen(e: EventDefinition): WhenPart[] {
  const t = e.trigger;
  const pages = containsValues(e.conditions);
  const never = containsValues(e.exclude_conditions);
  const out: WhenPart[] = [];
  let pagesUsed = false;
  switch (t.type) {
    case 'page_view':
      if (pages.length === 0) out.push('qualquer página é aberta');
      else {
        out.push('uma página que contém ', ...joinCodes(pages, ' e '), ' é aberta');
        pagesUsed = true;
      }
      break;
    case 'form_submit':
      out.push(...(t.form_selector === DEFAULT_LEAD_SELECTOR ? ['um formulário é enviado'] : ['o formulário ', { code: t.form_selector }, ' é enviado']));
      break;
    case 'link_click': {
      const wa = t.url_contains.length === WHATSAPP_URL_CONTAINS.length && t.url_contains.every((u) => WHATSAPP_URL_CONTAINS.includes(u));
      out.push(...(wa ? ['clique em um link de WhatsApp'] : ['clique em um link que contém ', ...joinCodes(t.url_contains, ' ou ')]));
      break;
    }
    case 'element_click':
      out.push('clique no elemento ', { code: t.selector });
      break;
    case 'datalayer_event':
      out.push('o site avisa o evento ', { code: t.event });
      break;
  }
  if (!pagesUsed && pages.length > 0) out.push(', nas páginas que contêm ', ...joinCodes(pages, ' e '));
  if (never.length > 0) out.push(', nunca nas páginas que contêm ', ...joinCodes(never, ' ou '));
  return out;
}

// ---------- Formulário do editor ----------

/** Valores do formulário (texto, como no HTML). `ads_send_to` pode repetir: vai junto, separado por \n. */
export type EventFormValues = Record<string, string>;

const triggerChoice = (t: Trigger): TriggerChoice =>
  t.type === 'page_view' ? 'page' : t.type === 'form_submit' ? 'form' : t.type === 'link_click' ? 'link' : t.type === 'element_click' ? 'element' : 'datalayer';

/** Definição → campos do editor. */
export function eventToForm(e: EventDefinition): EventFormValues {
  const t = e.trigger;
  const d = e.destinations;
  const pages = containsValues(e.conditions);
  const custom = metaIsCustom(e);
  const metaName = d.meta?.event_name ?? '';
  const v: EventFormValues = {
    name: eventDisplayName(e),
    trigger: triggerChoice(t),
    form_which: t.type === 'form_submit' && t.form_selector !== DEFAULT_LEAD_SELECTOR ? 'specific' : 'any',
    form_selector: t.type === 'form_submit' && t.form_selector !== DEFAULT_LEAD_SELECTOR ? t.form_selector : '',
    link_contains: t.type === 'link_click' ? t.url_contains.join(', ') : '',
    element_selector: t.type === 'element_click' ? t.selector : '',
    datalayer_event: t.type === 'datalayer_event' ? t.event : '',
    pages: pages.length > 0 ? 'some' : 'all',
    pages_contains: pages[0] ?? '',
    never_pages: containsValues(e.exclude_conditions).join(', '),
    to_meta: d.meta?.enabled ? '1' : '',
    meta_event: d.meta?.enabled ? (!custom && (META_STANDARD_EVENTS as readonly string[]).includes(metaName) ? metaName : 'custom') : '',
    meta_custom: d.meta?.enabled && (custom || !(META_STANDARD_EVENTS as readonly string[]).includes(metaName)) ? metaName : '',
    to_ga4: d.ga4?.enabled ? '1' : '',
    ga4_event: d.ga4?.event_name ?? '',
    to_google_ads: d.google_ads?.enabled && d.google_ads.send_to?.length ? '1' : '',
    ads_send_to: (d.google_ads?.enabled ? (d.google_ads.send_to ?? []) : []).join('\n'),
    to_openai: d.openai?.enabled ? '1' : '',
    openai_kind: d.openai?.kind ?? 'custom',
    openai_name: d.openai?.event_name ?? '',
  };
  return v;
}

/** Evento novo: Meta e GA4 já na lista (se o cliente tiver), o resto em "+ Adicionar destino". */
export function newEventForm(kinds: readonly PlatformKind[]): EventFormValues {
  return {
    name: '',
    trigger: '',
    form_which: 'any',
    pages: 'all',
    to_meta: kinds.includes('meta') ? '1' : '',
    meta_event: '',
    to_ga4: kinds.includes('ga4') ? '1' : '',
    to_google_ads: '',
    to_openai: '',
    openai_kind: 'custom',
  };
}

const list = (v: string) =>
  v
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');

const contains = (value: string): Condition => ({ field: 'page_url', op: 'contains', value });
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Colchetes e parênteses fechados na ordem certa (fora de aspas). */
export function balancedSelector(s: string): boolean {
  const stack: string[] = [];
  let quote: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i] as string;
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '\\') i++;
    else if (ch === '[' || ch === '(') stack.push(ch === '[' ? ']' : ')');
    else if (ch === ']' || ch === ')') {
      if (stack.pop() !== ch) return false;
    }
  }
  return stack.length === 0 && quote === null;
}

/** Tags HTML que fazem sentido num seletor de formulário ou de clique. */
const HTML_TAGS = new Set(
  (
    'a abbr article aside b body button div em figure footer form h1 h2 h3 h4 h5 h6 header html i iframe img input label li main nav ol ' +
    'option p path picture section select small span strong svg table tbody td textarea th tr u ul video'
  ).split(' '),
);

/**
 * Erros comuns de quem copia do Inspecionar: palavra solta que não é tag ("faltou o # antes do id?") e id que
 * começa com número (`#123` não vale em CSS). Texto entre aspas, colchetes e parênteses não conta.
 */
export function selectorHint(v: string): string | null {
  const bare = v.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""').replace(/\[[^\]]*\]/g, '[]').replace(/\([^)]*\)/g, '()');
  const digit = /#(\d[\w-]*)/.exec(bare);
  if (digit) return `Um id que começa com número não funciona com #. Use [id="${digit[1]}"].`;
  for (const part of bare.split(/[\s,>+~]+/)) {
    const word = /^[A-Za-z][A-Za-z0-9_-]*/.exec(part)?.[0];
    if (word && !HTML_TAGS.has(word.toLowerCase())) return `"${word}" não é uma tag do HTML: faltou o # antes do id (#${word}) ou o ponto antes da classe (.${word})?`;
  }
  return null;
}

function selectorError(v: string, what: string): string | null {
  if (v === '') return `Informe ${what}.`;
  if (v.length > MAX_EVENT_SELECTOR) return `Use no máximo ${MAX_EVENT_SELECTOR} caracteres.`;
  if (CONTROL.test(v) || !balancedSelector(v)) return 'Seletor incompleto: confira os colchetes [ ] e parênteses ( ).';
  return selectorHint(v);
}

function pageListError(items: string[], max = MAX_EVENT_PAGE): string | null {
  if (items.length > MAX_ITEMS) return `Use no máximo ${MAX_ITEMS} trechos.`;
  if (items.some((p) => p.length > max)) return `Cada trecho pode ter no máximo ${max} caracteres.`;
  if (items.some((p) => CONTROL.test(p))) return 'Use só texto simples.';
  return null;
}

const GA4_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const META_CUSTOM_RE = /^[A-Za-z0-9_][A-Za-z0-9_ .-]{0,63}$/;
const OPENAI_RE = /^[A-Za-z0-9_]{1,64}$/;

export type EventFormContext = {
  /** Editando a Visita: só nome e destinos. */
  visit: boolean;
  /** Tipos com plataforma ativa no cliente. */
  kinds: readonly PlatformKind[];
  /** `send_to` válidos ("AW-123/rótulo") de todas as conversões do cliente. */
  adsSendTo: ReadonlySet<string>;
  /** Editando: o evento como está (para não perder o que o editor não mostra). */
  original?: EventDefinition | undefined;
};

/** Mensagem do campo de páginas quando o evento tem regras que o editor não mostra. */
export const ADVANCED_PAGES =
  'Este evento tem regras de página avançadas; edite com cuidado. Para trocá-las pelas páginas acima, clique em Salvar e publicar de novo.';

export type ParsedEvent = { ok: true; event: EventDefinition } | { ok: false; errors: Record<string, string> };

/**
 * Campos do editor → definição. Erros por campo (em português), sem perder o que foi digitado.
 * `get` lê um campo; `ads_send_to` pode vir repetido (um por linha).
 */
export function parseEventForm(v: EventFormValues, ctx: EventFormContext): ParsedEvent {
  const get = (k: string) => (v[k] ?? '').trim();
  const errors: Record<string, string> = {};
  const name = get('name');
  if (name === '') errors.name = 'Dê um nome para o evento.';
  else if (name.length > MAX_EVENT_NAME) errors.name = `Use no máximo ${MAX_EVENT_NAME} caracteres.`;
  else if (CONTROL.test(name)) errors.name = 'Use só texto simples.';

  let trigger: Trigger = { type: 'page_view' };
  const conditions: Condition[] = [];
  let exclude: Condition[] = [];
  if (!ctx.visit) {
    const choice = get('trigger') as TriggerChoice;
    const pagesSome = get('pages') === 'some';
    const pagesText = get('pages_contains');
    if (!(TRIGGER_CHOICES as readonly string[]).includes(choice)) errors.trigger = 'Escolha quando o evento dispara.';
    else if (choice === 'form') {
      if (get('form_which') === 'specific') {
        const sel = get('form_selector');
        const err = selectorError(sel, 'o seletor do formulário (ex.: #form-inscricao)');
        if (err) errors.form_selector = err;
        trigger = { type: 'form_submit', form_selector: sel };
      } else trigger = { type: 'form_submit', form_selector: DEFAULT_LEAD_SELECTOR };
    } else if (choice === 'link') {
      const parts = list(get('link_contains'));
      const err = parts.length === 0 ? 'Informe o que o endereço do link contém (ex.: wa.me/).' : pageListError(parts, MAX_LINK_ITEM);
      if (err) errors.link_contains = err;
      trigger = { type: 'link_click', url_contains: parts.length ? parts : ['-'] };
    } else if (choice === 'element') {
      const sel = get('element_selector');
      const err = selectorError(sel, 'o seletor do botão ou elemento (ex.: #botao-agendar)');
      if (err) errors.element_selector = err;
      trigger = { type: 'element_click', selector: sel || '-' };
    } else if (choice === 'datalayer') {
      const ev = get('datalayer_event');
      if (ev === '') errors.datalayer_event = 'Informe o nome exato do evento que o site avisa.';
      else if (ev.length > MAX_DATALAYER) errors.datalayer_event = `Use no máximo ${MAX_DATALAYER} caracteres.`;
      else if (CONTROL.test(ev)) errors.datalayer_event = 'Use só texto simples.';
      trigger = { type: 'datalayer_event', event: ev || '-' };
    }
    if (pagesSome || choice === 'page') {
      if (pagesText === '') {
        errors.pages_contains =
          choice === 'page'
            ? 'Informe o trecho do endereço (ex.: /obrigado). Sem ele, seria uma segunda Visita em toda página.'
            : 'Informe o trecho do endereço das páginas (ex.: /inscricao).';
      } else if (pagesText.length > MAX_EVENT_PAGE) errors.pages_contains = `Use no máximo ${MAX_EVENT_PAGE} caracteres.`;
      else if (CONTROL.test(pagesText)) errors.pages_contains = 'Use só texto simples.';
      else conditions.push(contains(pagesText));
    }
    const never = list(get('never_pages'));
    const neverErr = pageListError(never);
    if (neverErr) errors.never_pages = neverErr;
    exclude = never.map(contains);
    // Regras de página que o editor não mostra: intactas se os campos de página não mudaram.
    const orig = ctx.original;
    if (orig && hasAdvancedPages(orig)) {
      const shown = eventToForm(orig);
      const same = (['pages', 'pages_contains', 'never_pages'] as const).every((k) => get(k) === (shown[k] ?? '').trim());
      if (same) {
        delete errors.pages_contains;
        delete errors.never_pages;
        conditions.splice(0, conditions.length, ...orig.conditions);
        exclude = [...(orig.exclude_conditions ?? [])];
      } else if (get('confirm_pages') !== '1') errors.pages_advanced = ADVANCED_PAGES;
    }
    // Campos do gatilho que o editor não mostra (mapa de campos do formulário, chave do event_id do dataLayer).
    const ot = orig?.trigger;
    if (ot?.type === 'form_submit' && trigger.type === 'form_submit' && ot.field_map) trigger = { ...trigger, field_map: ot.field_map };
    if (ot?.type === 'datalayer_event' && trigger.type === 'datalayer_event' && ot.event_id_key) trigger = { ...trigger, event_id_key: ot.event_id_key };
  }

  const destinations: Destinations = {};
  const on = (k: PlatformKind) => ctx.kinds.includes(k) && get(`to_${k}`) === '1';
  if (on('meta')) {
    const choice = get('meta_event');
    if (choice === 'custom') {
      const custom = get('meta_custom');
      if (custom === '') errors.meta = 'Digite o nome exato do evento personalizado.';
      else if (custom.length > MAX_DEST_NAME) errors.meta = `Use no máximo ${MAX_DEST_NAME} caracteres.`;
      else if (!META_CUSTOM_RE.test(custom)) errors.meta = 'Use letras, números, espaço, _ , - ou ponto.';
      else destinations.meta = { enabled: true, event_name: custom, custom: true };
    } else if ((META_STANDARD_EVENTS as readonly string[]).includes(choice)) {
      destinations.meta = { enabled: true, event_name: choice, custom: false };
    } else errors.meta = 'Escolha o evento da Meta (ou remova a Meta deste evento).';
  }
  if (on('ga4') && !ctx.visit) {
    const ev = get('ga4_event');
    if (ev === '') errors.ga4 = 'Informe o nome do evento no GA4 (ex.: generate_lead).';
    else if (!GA4_RE.test(ev)) errors.ga4 = 'No GA4: comece com letra; só letras, números e _ (até 40), sem espaços.';
    else destinations.ga4 = { enabled: true, event_name: ev };
  }
  if (on('google_ads')) {
    const picked = [...new Set((v.ads_send_to ?? '').split('\n').map((s) => s.trim()).filter((s) => s !== ''))];
    if (picked.some((s) => !ctx.adsSendTo.has(s))) errors.google_ads = 'Escolha uma conversão da lista.';
    else if (picked.length > MAX_ITEMS) errors.google_ads = `Use no máximo ${MAX_ITEMS} conversões.`;
    else if (picked.length > 0) destinations.google_ads = { enabled: true, send_to: picked };
  }
  if (on('openai')) {
    const kind = get('openai_kind') === 'standard' ? 'standard' : 'custom';
    const ev = get('openai_name');
    if (ev === '') errors.openai = 'Informe o nome do evento na OpenAI.';
    else if (!OPENAI_RE.test(ev)) errors.openai = 'Na OpenAI: só letras, números e _ (até 64), sem espaços.';
    else destinations.openai = { enabled: true, event_name: ev, kind };
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const event: EventDefinition = {
    key: '',
    label: name,
    kind: eventKind(destinations),
    trigger,
    conditions,
    ...(exclude.length ? { exclude_conditions: exclude } : {}),
    destinations,
  };
  return { ok: true, event };
}

/** Chave nova a partir do nome: minúsculas, _ no lugar de espaço, única e imutável depois. */
export function newEventKey(name: string, taken: readonly string[]): string {
  let base = slugify(name).replace(/-/g, '_').replace(/^[^a-z]+/, '').slice(0, 40).replace(/_+$/, '');
  if (base === '') base = 'evento';
  const used = new Set([...taken, 'novo', 'purchase', 'ia']); // "novo" e "ia" são rotas da tela Eventos
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) {
    const k = `${base.slice(0, 36)}_${i}`;
    if (!used.has(k)) return k;
  }
}

// ---------- Plataformas × eventos ----------

const DEFAULTS: Record<'meta' | 'ga4' | 'openai', (key: string) => Destinations[keyof Destinations] | undefined> = {
  meta: (key) => {
    const n = DEFAULT_DESTINATION_NAMES[key as keyof typeof DEFAULT_DESTINATION_NAMES];
    return n ? { enabled: true, event_name: n.meta } : undefined;
  },
  ga4: (key) => {
    const n = DEFAULT_DESTINATION_NAMES[key as keyof typeof DEFAULT_DESTINATION_NAMES];
    // A visita do GA4 sai da própria tag (gtag config).
    return n && key !== VISIT_KEY ? { enabled: true, event_name: n.ga4 } : undefined;
  },
  openai: (key) => {
    const n = DEFAULT_DESTINATION_NAMES[key as keyof typeof DEFAULT_DESTINATION_NAMES];
    return n ? { enabled: true, ...n.openai } : undefined;
  },
};

/** Tipos de plataforma presentes numa config publicada. */
export function configKinds(cfg: Pick<PublishedConfig, 'meta' | 'ga4' | 'google_ads' | 'openai'>): Set<PlatformKind> {
  return new Set(PLATFORM_KINDS.filter((k) => Boolean(cfg[k])));
}

/** Tipos com pelo menos uma plataforma ativa, na ordem da tela (Meta, GA4, Google Ads, OpenAI). */
export function activeKinds(platforms: readonly ClientPlatform[]): PlatformKind[] {
  return PLATFORM_KINDS.filter((k) => platforms.some((p) => p.kind === k && p.enabled));
}

/** "AW-123/rótulo" de todas as conversões das contas ativas. */
export function adsSendToOptions(platforms: readonly ClientPlatform[] | ConfigPlatforms): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of accountsOf(platforms)) for (const c of a.conversions) out.set(`${a.conversionId}/${c.label}`, c.name);
  return out;
}

/**
 * Renomeações guardadas nas contas (rótulos e IDs antigos → atuais). Só vale para o que não existe mais:
 * um rótulo antigo reaproveitado por outra conversão continua apontando para ela.
 */
function storedRenames(accounts: readonly AdsAccount[], valid: ReadonlyMap<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of accounts) {
    for (const c of a.conversions) {
      const now = `${a.conversionId}/${c.label}`;
      for (const id of [a.conversionId, ...(a.previousIds ?? [])]) {
        for (const label of [c.label, ...(c.previous_labels ?? [])]) {
          const old = `${id}/${label}`;
          if (old !== now && !valid.has(old) && !out.has(old)) out.set(old, now);
        }
      }
    }
  }
  return out;
}

/**
 * Acerta os destinos com as plataformas ativas:
 * - tipo sem nenhuma plataforma ativa: sai de todos os eventos;
 * - primeira plataforma de um tipo (não estava na versão anterior): o destino padrão entra só nos 3 eventos
 *   padrão que ainda não o têm;
 * - Google Ads: conversões renomeadas seguem o nome novo; as que não existem mais saem.
 * Fora isso, nada muda (os destinos que o usuário editou ficam como estão).
 */
export function syncEvents(
  events: readonly EventDefinition[],
  opts: { previous: ReadonlySet<PlatformKind>; active: ConfigPlatforms; renames?: ReadonlyArray<readonly [string, string]> | undefined },
): EventDefinition[] {
  const ids = activeIds(opts.active);
  const on: Record<PlatformKind, boolean> = {
    meta: ids.metaIds.length > 0,
    ga4: ids.ga4Ids.length > 0,
    google_ads: ids.accounts.length > 0,
    openai: ids.openaiIds.length > 0,
  };
  const valid = adsSendToOptions(opts.active);
  const rename = new Map([...storedRenames(ids.accounts, valid), ...(opts.renames ?? [])]);
  return events.map((e) => {
    const d: Destinations = { ...e.destinations };
    for (const k of PLATFORM_KINDS) if (!on[k]) delete d[k];
    for (const k of ['meta', 'ga4', 'openai'] as const) {
      if (on[k] && !opts.previous.has(k) && !d[k]) {
        const def = DEFAULTS[k](e.key);
        if (def) (d as Record<string, unknown>)[k] = def;
      }
    }
    const ads = d.google_ads;
    if (ads?.send_to) {
      const to = [...new Set(ads.send_to.map((s) => rename.get(s) ?? s).filter((s) => valid.has(s)))];
      if (to.length > 0) d.google_ads = { ...ads, send_to: to };
      else delete d.google_ads;
    }
    return { ...e, destinations: d };
  });
}

// ---------- Publicar ----------

const GENERIC = 'Não foi possível salvar agora. Tente de novo em instantes.';
export const CONFIG_INVALID =
  'A configuração publicada deste cliente está com um problema e não pode ser alterada por aqui. Nada foi mudado; peça ajuda ao suporte técnico.';

async function selectRows(q: SelectQuery): Promise<Row[] | null> {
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

export type EventsChange = (events: EventDefinition[]) => Result<{ events: EventDefinition[] }>;

/**
 * Publica uma versão nova a partir da mais nova: eventos dela (com `change`, se houver), destinos acertados
 * com as plataformas ativas (`syncEvents`), blocos das plataformas e os domínios de checkout. Sem versão
 * anterior válida, parte dos 3 eventos padrão.
 */
export async function republishConfig(
  db: AdminDb,
  input: { clientId: string; change?: EventsChange | undefined; renames?: ReadonlyArray<readonly [string, string]> | undefined },
): Promise<Result<{ version: number }>> {
  const clients = await selectRows(db.from('clients').select('id, default_ddi').eq('id', input.clientId).limit(1));
  if (clients === null) return { ok: false, message: GENERIC };
  const client = clients[0];
  if (!client) return { ok: false, message: 'Cliente não encontrado.' };
  const platforms = await listPlatforms(db, input.clientId);
  if (platforms === null) return { ok: false, message: GENERIC };
  const active = configPlatforms(platforms);
  if (active.metaPixelIds.length === 0) return { ok: false, message: 'Cadastre o Pixel da Meta antes de publicar.' };

  const latest = await selectRows(
    db.from('config_versions').select('version, config').eq('client_id', input.clientId).order('version', { ascending: false }).limit(1),
  );
  if (latest === null) return { ok: false, message: GENERIC };
  const version = (typeof latest[0]?.version === 'number' ? latest[0].version : 0) + 1;
  const ddi = typeof client.default_ddi === 'string' ? client.default_ddi : '55';
  const prev = publishedConfigSchema.safeParse(latest[0]?.config);
  // Versão existente que não passa no esquema: nada de recriar os eventos padrão por cima.
  if (latest[0] && !prev.success) return { ok: false, message: CONFIG_INVALID };
  const base = prev.success
    ? normalizeLegacyAds(prev.data.events, prev.data, activeIds(active).accounts)
    : buildConfig({ clientId: input.clientId, ddi, leadFormSelector: DEFAULT_LEAD_SELECTOR, leadPageContains: '', platforms: active }).events;
  const changed = input.change ? input.change(structuredClone(base)) : { ok: true as const, events: base };
  if (!changed.ok) return changed;
  const events = syncEvents(changed.events, {
    previous: prev.success ? configKinds(prev.data) : new Set(PLATFORM_KINDS),
    active,
    renames: input.renames,
  });
  const config: PublishedConfig = {
    version,
    client_id: input.clientId,
    default_ddi: ddi,
    ...(prev.success && prev.data.checkout_domains ? { checkout_domains: prev.data.checkout_domains } : {}),
    ...platformBlocks(active),
    events,
  };
  if (!publishedConfigSchema.safeParse(config).success) return { ok: false, message: 'Configuração inválida.' };
  if (!(await done(db.from('config_versions').insert({ client_id: input.clientId, version, config })))) return { ok: false, message: GENERIC };
  if (!(await done(db.from('clients').update({ published_version: version }).eq('id', input.clientId)))) return { ok: false, message: GENERIC };
  return { ok: true, version };
}

const NOT_FOUND = 'Evento não encontrado. Ele pode ter sido excluído.';

/** Gatilho: tipo + o que procura (sem as páginas). */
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

const condSig = (list: readonly Condition[] | undefined) => (list ?? []).map((c) => `${c.field}:${c.op}:${c.value}`).sort().join('|');
const fullSig = (e: EventDefinition) => `${triggerSig(e.trigger)}#${condSig(e.conditions)}#${condSig(e.exclude_conditions)}`;

/**
 * Outro evento ligado com o mesmo gatilho e as mesmas páginas que manda o mesmo evento da Meta ou a mesma
 * conversão do Google Ads: contaria em dobro.
 */
export function duplicateOf(events: readonly EventDefinition[], ev: EventDefinition): EventDefinition | null {
  if (ev.enabled === false) return null;
  const sig = fullSig(ev);
  const meta = ev.destinations.meta?.enabled ? ev.destinations.meta.event_name : null;
  const ads = new Set(ev.destinations.google_ads?.enabled ? (ev.destinations.google_ads.send_to ?? []) : []);
  for (const o of events) {
    if (o.key === ev.key || o.enabled === false || fullSig(o) !== sig) continue;
    const om = o.destinations.meta?.enabled ? o.destinations.meta.event_name : null;
    const oa = o.destinations.google_ads?.enabled ? (o.destinations.google_ads.send_to ?? []) : [];
    if ((meta && om === meta) || oa.some((x) => ads.has(x))) return o;
  }
  return null;
}

const doubleCount = (o: EventDefinition) =>
  `O evento ${eventDisplayName(o)} já dispara com esse mesmo gatilho e manda a mesma conversão. Isso contaria em dobro.`;

/**
 * Salva um evento do editor (`originalKey` null = novo) e publica. A chave do novo sai do nome e não muda
 * mais (nem reaproveita a de um evento excluído que tinha outro gatilho); a Visita só troca nome e destinos
 * (o GA4 dela continua automático). `kind` acompanha a Meta (personalizado ou padrão).
 */
export async function saveEvent(
  db: AdminDb,
  input: { clientId: string; originalKey: string | null; event: EventDefinition },
): Promise<Result<{ version: number; key: string }>> {
  let key = input.originalKey ?? '';
  // Chaves que já existiram com outro gatilho (em versões antigas) não voltam com outro sentido.
  const retired: string[] = [];
  if (input.originalKey === null) {
    const history = await selectRows(
      db.from('config_versions').select('version, config').eq('client_id', input.clientId).order('version', { ascending: false }).limit(200),
    );
    if (history === null) return { ok: false, message: GENERIC };
    const sig = triggerSig(input.event.trigger);
    for (const row of history) {
      const cfg = publishedConfigSchema.safeParse(row.config);
      if (cfg.success) for (const e of cfg.data.events) if (triggerSig(e.trigger) !== sig) retired.push(e.key);
    }
  }
  const res = await republishConfig(db, {
    clientId: input.clientId,
    change: (events) => {
      if (input.originalKey === null) {
        if (events.length >= MAX_EVENTS) return { ok: false, message: `Este cliente já tem ${MAX_EVENTS} eventos. Exclua algum antes de criar outro.` };
        key = newEventKey(input.event.label, [...events.map((e) => e.key), ...retired]);
        const { enabled: _ignored, ...rest } = input.event;
        const created: EventDefinition = { ...rest, key, kind: eventKind(rest.destinations) };
        const dup = duplicateOf(events, created);
        if (dup) return { ok: false, message: doubleCount(dup) };
        return { ok: true, events: [...events, created] };
      }
      const i = events.findIndex((e) => e.key === input.originalKey);
      const cur = events[i];
      if (!cur) return { ok: false, message: NOT_FOUND };
      let next: EventDefinition;
      if (cur.key === VISIT_KEY) {
        const { ga4: _g, ...dest } = input.event.destinations;
        const destinations = { ...dest, ...(cur.destinations.ga4 ? { ga4: cur.destinations.ga4 } : {}) };
        next = { ...cur, label: input.event.label, kind: eventKind(destinations), destinations };
      } else {
        let trigger = input.event.trigger;
        const ct = cur.trigger;
        // O editor não mostra o mapa de campos nem a chave do event_id: ficam como estavam.
        if (ct.type === 'form_submit' && trigger.type === 'form_submit' && ct.field_map && !trigger.field_map) trigger = { ...trigger, field_map: ct.field_map };
        if (ct.type === 'datalayer_event' && trigger.type === 'datalayer_event' && ct.event_id_key && !trigger.event_id_key) trigger = { ...trigger, event_id_key: ct.event_id_key };
        next = {
          ...input.event,
          trigger,
          key: cur.key,
          kind: eventKind(input.event.destinations),
          ...(cur.enabled === false ? { enabled: false } : {}),
        };
      }
      if (next.enabled === undefined) delete next.enabled;
      const dup = duplicateOf(events, next);
      if (dup) return { ok: false, message: doubleCount(dup) };
      const out = [...events];
      out[i] = next;
      return { ok: true, events: out };
    },
  });
  return res.ok ? { ok: true, version: res.version, key } : res;
}

/** Liga ou desliga um evento e publica. Ligar não pode deixar dois eventos iguais contando em dobro. */
export async function setEventEnabled(db: AdminDb, input: { clientId: string; key: string; enabled: boolean }): Promise<Result<{ version: number }>> {
  return republishConfig(db, {
    clientId: input.clientId,
    change: (events) => {
      const i = events.findIndex((e) => e.key === input.key);
      const cur = events[i];
      if (!cur) return { ok: false, message: NOT_FOUND };
      const { enabled: _old, ...rest } = cur;
      if (input.enabled) {
        const dup = duplicateOf(events, rest);
        if (dup) return { ok: false, message: doubleCount(dup) };
      }
      const out = [...events];
      out[i] = input.enabled ? rest : { ...rest, enabled: false };
      return { ok: true, events: out };
    },
  });
}

/** Exclui um evento e publica. A Visita não sai. */
export async function deleteEvent(db: AdminDb, input: { clientId: string; key: string }): Promise<Result<{ version: number }>> {
  if (input.key === VISIT_KEY) return { ok: false, message: 'A Visita não pode ser excluída. Dá para desligar ou mudar os destinos.' };
  return republishConfig(db, {
    clientId: input.clientId,
    change: (events) => {
      if (!events.some((e) => e.key === input.key)) return { ok: false, message: NOT_FOUND };
      return { ok: true, events: events.filter((e) => e.key !== input.key) };
    },
  });
}
