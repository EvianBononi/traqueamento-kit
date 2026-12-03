import { z } from 'zod';
import { AiError } from './errors';
import { conditionLiterals, gtmSummarySchema, type GtmPlatforms, type GtmSummary, type GtmTag } from './gtm';
import { pageSummarySchema, THANK_YOU_RE, type PageSummary } from './summary';

export const platformSchema = z.enum(['meta', 'ga4', 'google_ads', 'openai']);
export type Platform = z.infer<typeof platformSchema>;

export const suggestInputSchema = z.object({
  summary: pageSummarySchema,
  platforms: z.array(platformSchema).max(4),
  existing_events: z.array(z.object({ key: z.string().min(1).max(100), label: z.string().max(200) })).max(200),
  google_ads_conversions: z.array(z.object({ id: z.string().min(1).max(200), name: z.string().max(200) })).max(50),
  /** Tags do GTM do cliente (arquivo exportado ou contêiner público): fonte principal quando presente. */
  gtm: gtmSummarySchema.optional(),
});
export type SuggestInput = z.infer<typeof suggestInputSchema>;

export type SuggestedTrigger =
  | { type: 'page_view' }
  | { type: 'form_submit'; form_selector: string }
  | { type: 'link_click'; url_contains: string[] }
  | { type: 'element_click'; selector: string }
  | { type: 'datalayer_event'; event: string };

export interface SuggestedEvent {
  label: string;
  trigger: SuggestedTrigger;
  page_contains?: string;
  never_on_pages?: string[];
  meta?: { event_name: string; custom: boolean };
  ga4?: { event_name: string };
  google_ads_conversion_id?: string;
  openai?: { event_name: string; kind: 'standard' | 'custom' };
  duplicates_existing_key?: string;
  /** Conversão achada no GTM/página que ainda não está cadastrada no cliente. */
  google_ads_new?: { conversion_id: string; name: string; label: string };
}

export interface Suggestion {
  title: string;
  why: string;
  selected: boolean;
  needs_user_step?: string;
  event?: SuggestedEvent;
}

export interface SuggestResult {
  suggestions: Suggestion[];
  warnings: string[];
  /** Ids e conversões achados na página e no GTM (montado por código, não pela IA). */
  platforms_found: GtmPlatforms;
}

export const MAX_SUGGESTIONS = 8;

/* ---------- Esquema da saída bruta da IA (tolerante a null/ausente; nada é confiado) ---------- */

const str = (max: number) => z.string().max(max * 4);
const rawTrigger = z.discriminatedUnion('type', [
  z.object({ type: z.literal('page_view') }),
  z.object({ type: z.literal('form_submit'), form_selector: str(200) }),
  z.object({ type: z.literal('link_click'), url_contains: z.array(str(256)).max(20) }),
  z.object({ type: z.literal('element_click'), selector: str(200) }),
  z.object({ type: z.literal('datalayer_event'), event: str(80) }),
]);
const rawEvent = z.object({
  label: str(80),
  trigger: rawTrigger,
  page_contains: str(200).nullish(),
  never_on_pages: z.array(str(200)).max(20).nullish(),
  meta: z.object({ event_name: str(50), custom: z.boolean() }).nullish(),
  ga4: z.object({ event_name: str(40) }).nullish(),
  google_ads_conversion_id: str(200).nullish(),
  openai: z.object({ event_name: str(50), kind: z.enum(['standard', 'custom']) }).nullish(),
  duplicates_existing_key: str(100).nullish(),
  google_ads_new: z.object({ conversion_id: str(30), name: str(100), label: str(100) }).nullish(),
});
export const rawResultSchema = z.object({
  suggestions: z
    .array(
      z.object({
        title: str(200),
        why: str(300),
        selected: z.boolean(),
        needs_user_step: str(300).nullish(),
        event: rawEvent.nullish(),
      }),
    )
    .max(30),
  warnings: z.array(str(300)).max(30),
});
type RawEvent = z.infer<typeof rawEvent>;

/* ---------- Regras fixas ---------- */

const META_STANDARD = new Set([
  'AddPaymentInfo', 'AddToCart', 'AddToWishlist', 'CompleteRegistration', 'Contact', 'CustomizeProduct', 'Donate',
  'FindLocation', 'InitiateCheckout', 'Lead', 'PageView', 'Purchase', 'Schedule', 'Search', 'StartTrial',
  'SubmitApplication', 'Subscribe', 'ViewContent',
]);
const NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,49}$/;
const GA4_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const LEAD_TRIGGER_EVENT_RE = /schedul|agend|booking|book|calend|appointment|reuni|form|submit|lead|cadastr|inscri|sign_?up|registr/i;
const THANK_TEXT_RE = /obrigad|thank|gracias|sucesso/i;

export const TYP_VIEW = { label: 'Viu a página de obrigado', meta: 'TypView', ga4: 'typ_view' } as const;
export const WHATSAPP_CONTACT = { label: 'Contato pelo WhatsApp', meta: 'Contact', ga4: 'contact' } as const;

const isWhatsappToken = (t: string) => /wa\.me|whatsapp/i.test(t);

/** Texto livre da IA: texto puro (sem tags HTML nem endereços), sem controle, tamanho limitado. */
function text(s: string | null | undefined, max: number): string {
  const t = (s ?? '')
    .slice(0, Math.max(max * 4, 400))
    .replace(/<[^>]{0,500}>?/g, ' ')
    .replace(/\b(?:https?:\/\/|www\.)[^\s]{1,2000}/gi, ' ')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

function isPurchaseLike(ev: RawEvent): boolean {
  return (
    /^purchase$/i.test(ev.meta?.event_name ?? '') ||
    /^(purchase|in_app_purchase|ecommerce_purchase)$/i.test(ev.ga4?.event_name ?? '') ||
    /purchase|compra/i.test(ev.openai?.event_name ?? '') ||
    /^(compra|purchase|venda)$/i.test(norm(ev.label))
  );
}

/** Lead e equivalentes (cadastro, inscrição): só por formulário enviado ou aviso do site. */
function isLeadLike(ev: RawEvent): boolean {
  return (
    /^(lead|completeregistration|submitapplication)$/i.test(ev.meta?.event_name ?? '') ||
    /^(generate_lead|sign_up)$/i.test(ev.ga4?.event_name ?? '') ||
    /lead|registration|sign_?up/i.test(ev.openai?.event_name ?? '') ||
    /\blead\b/i.test(ev.label)
  );
}

/** Agendamento: por formulário, aviso do site ou clique em elemento — nunca ao abrir página. */
function isScheduleLike(ev: RawEvent): boolean {
  return /^schedule$/i.test(ev.meta?.event_name ?? '') || /^schedule$/i.test(ev.ga4?.event_name ?? '');
}

const PURCHASE_NAME_RE = /compra|purchase|venda|pedido/i;
const LEAD_NAME_RE = /lead|cadastr|inscri|registr/i;

interface Grounding {
  formSelectors: Set<string>;
  clickables: Set<string>;
  siteEvents: Set<string>;
  linkTokens: string[];
}

const CSS_ID_RE = /^-?[A-Za-z_][\w-]{0,99}$/;

/** O que pode ser usado em gatilhos: o que está na página e o que o GTM do cliente já usava. */
function grounding(summary: PageSummary, gtm: GtmSummary | undefined): Grounding {
  const linkTokens: string[] = [...summary.links.whatsapp.patterns];
  for (const c of summary.links.checkout) linkTokens.push(c.host.toLowerCase());
  if (summary.links.tel.count > 0) linkTokens.push('tel:');
  if (summary.links.mailto.count > 0) linkTokens.push('mailto:');
  for (const t of summary.links.thank_you) linkTokens.push(t.path.toLowerCase());
  const formSelectors = new Set(summary.forms.map((f) => f.selector).filter((s): s is string => !!s));
  const clickables = new Set(summary.clickables.map((c) => c.selector));
  const siteEvents = new Set(summary.site_events);

  for (const tag of gtm?.tags ?? []) {
    for (const t of tag.triggers) {
      if (t.kind === 'custom_event' && t.event) siteEvents.add(t.event);
      for (const c of t.conditions) {
        if (c.op.startsWith('not_')) continue;
        const css = c.op === 'css_selector' && c.value.length <= 200 ? c.value : null;
        const idSel = /\bID\b/i.test(c.variable) && c.op === 'equals' && CSS_ID_RE.test(c.value) ? `#${c.value}` : null;
        if (t.kind === 'link_click' && /Click URL/i.test(c.variable)) {
          for (const lit of conditionLiterals(c.op, c.value)) if (lit.length >= 3) linkTokens.push(lit.toLowerCase());
        }
        if (t.kind === 'form_submit' && (css || (idSel && /Form/i.test(c.variable)))) formSelectors.add((css ?? idSel)!);
        if ((t.kind === 'click' || t.kind === 'link_click') && (css || (idSel && /Click/i.test(c.variable)))) clickables.add((css ?? idSel)!);
      }
    }
  }
  return {
    formSelectors,
    clickables,
    siteEvents,
    linkTokens: [...new Set(linkTokens)].sort((a, b) => b.length - a.length),
  };
}

/** Gatilho só passa se apontar para algo que está no resumo. */
function groundTrigger(t: z.infer<typeof rawTrigger>, g: Grounding): SuggestedTrigger | null {
  switch (t.type) {
    case 'page_view':
      return { type: 'page_view' };
    case 'form_submit':
      return g.formSelectors.has(t.form_selector) ? { type: 'form_submit', form_selector: t.form_selector } : null;
    case 'element_click':
      return g.clickables.has(t.selector) ? { type: 'element_click', selector: t.selector } : null;
    case 'datalayer_event':
      return g.siteEvents.has(t.event) ? { type: 'datalayer_event', event: t.event } : null;
    case 'link_click': {
      const out: string[] = [];
      for (const raw of t.url_contains) {
        const v = raw.toLowerCase().trim();
        const tok = g.linkTokens.find((a) => v === a || (v.includes(a) && v.length <= 200));
        if (tok && !out.includes(tok)) out.push(tok);
      }
      return out.length ? { type: 'link_click', url_contains: out } : null;
    }
  }
}

/** Trecho de endereço de página: só letras, números, _ - . / (3 a 200), e nunca só barras. */
function pagePattern(s: string | null | undefined): string | undefined {
  const t = (s ?? '').trim();
  return /^[\w\-./]{3,200}$/.test(t) && !/^\/+$/.test(t) ? t : undefined;
}

function applyPlatforms(ev: SuggestedEvent, raw: RawEvent, input: SuggestInput): void {
  const has = (p: Platform) => input.platforms.includes(p);
  if (has('meta') && raw.meta && NAME_RE.test(raw.meta.event_name)) {
    ev.meta = { event_name: raw.meta.event_name, custom: !META_STANDARD.has(raw.meta.event_name) };
  }
  if (has('ga4') && raw.ga4 && GA4_RE.test(raw.ga4.event_name) && !/^(ga_|google_|firebase_)/i.test(raw.ga4.event_name)) {
    ev.ga4 = { event_name: raw.ga4.event_name };
  }
  if (has('google_ads') && raw.google_ads_conversion_id && input.google_ads_conversions.some((c) => c.id === raw.google_ads_conversion_id)) {
    ev.google_ads_conversion_id = raw.google_ads_conversion_id;
  }
  if (has('openai') && raw.openai && NAME_RE.test(raw.openai.event_name)) {
    ev.openai = { event_name: raw.openai.event_name, kind: raw.openai.kind };
  }
}

function forceMapping(ev: SuggestedEvent, input: SuggestInput, meta: string, metaCustom: boolean, ga4: string): void {
  delete ev.meta;
  delete ev.ga4;
  if (input.platforms.includes('meta')) ev.meta = { event_name: meta, custom: metaCustom };
  if (input.platforms.includes('ga4')) ev.ga4 = { event_name: ga4 };
}

const PROVIDER_STEP: Record<'ghl' | 'typeform' | 'calendly', { name: RegExp; title: string; step: string }> = {
  ghl: {
    name: /gohighlevel|\bghl\b|leadconnector|highlevel/i,
    title: 'Formulário dentro de um quadro do GoHighLevel',
    step: 'Formulário dentro de um quadro do GoHighLevel: precisa do aviso (webhook) do GHL',
  },
  typeform: {
    name: /typeform/i,
    title: 'Formulário dentro de um quadro do Typeform',
    step: 'Formulário dentro de um quadro do Typeform: precisa do aviso (webhook) do Typeform',
  },
  calendly: {
    name: /calendly/i,
    title: 'Agendamento dentro de um quadro do Calendly',
    step: 'Agendamento dentro de um quadro do Calendly: precisa do aviso (webhook) do Calendly',
  },
};

function installedWarnings(s: PageSummary): string[] {
  const w: string[] = [];
  for (const id of s.installed.meta_pixels) w.push(`Esta página já tem o Pixel ${id} instalado por fora: remova para não contar em dobro.`);
  for (const id of s.installed.ga4) w.push(`Esta página já tem o GA4 ${id} instalado por fora: remova para não contar em dobro.`);
  for (const id of s.installed.google_ads) w.push(`Esta página já tem a tag do Google Ads ${id} instalada por fora: remova para não contar em dobro.`);
  for (const id of s.installed.gtm)
    w.push(`Esta página tem o Google Tag Manager ${id}: confira se ele não dispara os mesmos eventos (Pixel, GA4, Google Ads) para não contar em dobro.`);
  if (!s.installed.our_script) w.push('O nosso script ainda não está instalado nesta página: os eventos só funcionam depois de instalar.');
  return w;
}

/** Ids e conversões da página + GTM, sem repetição. */
export function platformsFound(summary: PageSummary, gtm?: GtmSummary): GtmPlatforms {
  const uniq = (a: string[]) => [...new Set(a)];
  type Conv = GtmPlatforms['google_ads'][number]['conversions'][number];
  const ads = new Map<string, Map<string, Conv>>();
  for (const id of summary.installed.google_ads) ads.set(id, new Map());
  for (const g of gtm?.platforms.google_ads ?? []) {
    const conv = ads.get(g.conversion_id) ?? new Map<string, Conv>();
    for (const c of g.conversions) if (!conv.has(c.label)) conv.set(c.label, c);
    ads.set(g.conversion_id, conv);
  }
  return {
    meta_pixel_ids: uniq([...summary.installed.meta_pixels, ...(gtm?.platforms.meta_pixel_ids ?? [])]),
    ga4_ids: uniq([...summary.installed.ga4, ...(gtm?.platforms.ga4_ids ?? [])]),
    google_ads: [...ads].map(([conversion_id, conv]) => ({
      conversion_id,
      conversions: [...conv.values()],
    })),
    openai_pixel_ids: uniq(gtm?.platforms.openai_pixel_ids ?? []),
    other: gtm?.platforms.other ?? [],
  };
}

/** Conversão nova do Google Ads: só se foi achada (GTM/página); se já está cadastrada, usa a cadastrada. */
function applyAdsNew(ev: SuggestedEvent, raw: RawEvent, input: SuggestInput, found: GtmPlatforms): void {
  const n = raw.google_ads_new;
  if (!n || ev.google_ads_conversion_id || !input.platforms.includes('google_ads')) return;
  const digits = n.conversion_id.trim().replace(/^AW-/i, '');
  if (!/^\d{6,15}$/.test(digits)) return;
  const id = `AW-${digits}`;
  const label = n.label.trim();
  const conv = found.google_ads.find((a) => a.conversion_id === id)?.conversions.find((c) => c.label === label);
  if (!conv) return;
  const registered = input.google_ads_conversions.find((c) => c.id === `${id}/${label}` || c.id.endsWith(`/${label}`) || c.id === label);
  if (registered) ev.google_ads_conversion_id = registered.id;
  else ev.google_ads_new = { conversion_id: id, name: text(n.name, 100) || text(conv.name, 100) || label, label };
}

/** Nomes da conversão do Google Ads do evento (cadastrada, nova e como aparece no GTM). */
function adsConversionNames(ev: SuggestedEvent, input: SuggestInput, found: GtmPlatforms): string {
  const names: string[] = [];
  if (ev.google_ads_conversion_id) {
    const reg = input.google_ads_conversions.find((c) => c.id === ev.google_ads_conversion_id);
    if (reg) names.push(reg.name);
  }
  if (ev.google_ads_new) {
    names.push(ev.google_ads_new.name);
    const label = ev.google_ads_new.label;
    for (const a of found.google_ads) for (const c of a.conversions) if (c.label === label) names.push(c.name);
  }
  return names.join(' ');
}

const literalsOf = (c: { op: string; value: string }) => conditionLiterals(c.op, c.value).map((l) => l.toLowerCase());

function triggerMatches(t: GtmTag['triggers'][number], ev: SuggestedEvent): boolean {
  const tr = ev.trigger;
  switch (tr.type) {
    case 'datalayer_event':
      return t.kind === 'custom_event' && t.event === tr.event;
    case 'form_submit':
      return t.kind === 'form_submit';
    case 'element_click':
      return t.kind === 'click' || t.kind === 'link_click';
    case 'link_click':
      return (
        t.kind === 'link_click' &&
        t.conditions.some((c) => literalsOf(c).some((l) => tr.url_contains.some((u) => l.includes(u) || u.includes(l))))
      );
    case 'page_view': {
      const pc = ev.page_contains?.toLowerCase();
      if (!pc) return t.kind === 'all_pages';
      return (
        (t.kind === 'page_view' || t.kind === 'custom_event') &&
        t.conditions.some((c) => /page/i.test(c.variable) && literalsOf(c).some((l) => l.includes(pc) || pc.includes(l)))
      );
    }
  }
}

/** Tags do GTM que correspondem à sugestão (mesmo evento numa plataforma e gatilho parecido). */
function matchingGtmTags(ev: SuggestedEvent, gtm: GtmSummary | undefined): GtmTag[] {
  if (!gtm) return [];
  return gtm.tags.filter((tag) => {
    const sameName =
      !!tag.event_name &&
      ((tag.platform === 'meta' && ev.meta?.event_name === tag.event_name) ||
        (tag.platform === 'ga4' && ev.ga4?.event_name === tag.event_name) ||
        (tag.platform === 'openai' && ev.openai?.event_name === tag.event_name));
    const sameConv =
      tag.platform === 'google_ads' &&
      !!tag.conversion_label &&
      (ev.google_ads_new?.label === tag.conversion_label || !!ev.google_ads_conversion_id?.endsWith(`/${tag.conversion_label}`));
    return (sameName || sameConv) && tag.triggers.some((t) => triggerMatches(t, ev));
  });
}

/** Exceções das tags do GTM viram páginas onde o evento nunca dispara. */
function exceptionPages(tags: GtmTag[]): string[] {
  const out: string[] = [];
  for (const tag of tags)
    for (const ex of tag.exceptions)
      for (const c of ex.conditions)
        if (/page (path|url)/i.test(c.variable) && !c.op.startsWith('not_'))
          for (const l of conditionLiterals(c.op, c.value)) if (!out.includes(l)) out.push(l);
  return out;
}

/**
 * Valida a saída da IA e impõe as regras fixas do dono. Nunca confia na IA: o que não
 * estiver no resumo é descartado, mapeamentos proibidos são corrigidos ou removidos.
 */
export function validateSuggestions(rawOutput: unknown, inputUnknown: SuggestInput): SuggestResult {
  const inputParsed = suggestInputSchema.safeParse(inputUnknown);
  if (!inputParsed.success) throw new AiError('entrada_invalida');
  return validateParsedInput(rawOutput, inputParsed.data);
}

/** Igual a `validateSuggestions`, para quem já validou a entrada com `suggestInputSchema` (evita validar duas vezes). */
export function validateParsedInput(rawOutput: unknown, input: SuggestInput): SuggestResult {
  const parsed = rawResultSchema.safeParse(rawOutput);
  if (!parsed.success) throw new AiError('ia_resposta_invalida');

  const summary = input.summary;
  const g = grounding(summary, input.gtm);
  const found = platformsFound(summary, input.gtm);
  const ruleWarnings: string[] = [];
  const existingKeys = new Set(input.existing_events.map((e) => e.key));
  const existingByLabel = new Map(input.existing_events.map((e) => [norm(e.label), e.key]));

  const out: Suggestion[] = [];
  for (const raw of parsed.data.suggestions) {
    const title = text(raw.title, 200);
    const why = text(raw.why, 300);
    const step = text(raw.needs_user_step, 300);
    if (!title) continue;

    if (!raw.event) {
      // Só um aviso: precisa dizer o passo que falta.
      if (step) out.push({ title, why, selected: false, needs_user_step: step });
      continue;
    }
    const re = raw.event;
    if (isPurchaseLike(re)) continue; // regra 5: compra vem dos webhooks

    const trigger = groundTrigger(re.trigger, g);
    if (!trigger) continue; // regra 4: nada fora do resumo

    const ev: SuggestedEvent = { label: text(re.label, 80) || title.slice(0, 80), trigger };
    const pc = pagePattern(re.page_contains);
    if (pc) ev.page_contains = pc;
    else if (trigger.type === 'page_view') continue; // visualização exige a página
    const never = (re.never_on_pages ?? []).map(pagePattern).filter((p): p is string => !!p).slice(0, 10);
    if (never.length) ev.never_on_pages = [...new Set(never)];
    applyPlatforms(ev, re, input);
    applyAdsNew(ev, re, input, found);
    const gtmTags = matchingGtmTags(ev, input.gtm);

    let selected = raw.selected;

    const leadLike = isLeadLike(re);
    const scheduleLike = isScheduleLike(re);
    const isThankView =
      trigger.type === 'page_view' && (THANK_TEXT_RE.test(pc!) || THANK_YOU_RE.test(pc!) || leadLike || scheduleLike);
    const waTokens = trigger.type === 'link_click' ? trigger.url_contains.filter(isWhatsappToken) : [];

    if (isThankView) {
      // regra 1: página de obrigado nunca é Lead; vira só visualização, desmarcada.
      ev.label = TYP_VIEW.label;
      forceMapping(ev, input, TYP_VIEW.meta, true, TYP_VIEW.ga4);
      delete ev.google_ads_conversion_id;
      delete ev.google_ads_new;
      delete ev.openai;
      selected = false;
      if (leadLike || scheduleLike) {
        const page = pc!;
        ruleWarnings.push(
          input.gtm
            ? `No GTM o Lead disparava ao abrir ${page}; pela regra, Lead só por formulário ou agendamento.`
            : `O Lead ao abrir ${page} virou só a visualização da página; pela regra, Lead só por formulário ou agendamento.`,
        );
      }
    } else if (waTokens.length) {
      // regra 2: WhatsApp é contato.
      ev.trigger = { type: 'link_click', url_contains: waTokens };
      ev.label = WHATSAPP_CONTACT.label;
      forceMapping(ev, input, WHATSAPP_CONTACT.meta, false, WHATSAPP_CONTACT.ga4);
      if (ev.openai && /lead|purchase/i.test(ev.openai.event_name)) delete ev.openai;
    } else if (leadLike) {
      // regra 1: Lead só por formulário enviado ou agendamento.
      const ok =
        trigger.type === 'form_submit' || (trigger.type === 'datalayer_event' && LEAD_TRIGGER_EVENT_RE.test(trigger.event));
      if (!ok) continue;
    } else if (scheduleLike) {
      if (!['form_submit', 'datalayer_event', 'element_click'].includes(trigger.type)) continue;
    }

    // Conversão do Google Ads classificada pelo nome: compra nunca vem de página; lead só por formulário/aviso.
    const convNames = adsConversionNames(ev, input, found);
    if (
      convNames &&
      (PURCHASE_NAME_RE.test(convNames) || (LEAD_NAME_RE.test(convNames) && !['form_submit', 'datalayer_event'].includes(ev.trigger.type)))
    ) {
      delete ev.google_ads_conversion_id;
      delete ev.google_ads_new;
    }

    // GTM: exceções viram "nunca nestas páginas"; tag pausada vem desmarcada.
    const extraNever = exceptionPages(gtmTags).map(pagePattern).filter((x): x is string => !!x);
    if (extraNever.length) ev.never_on_pages = [...new Set([...(ev.never_on_pages ?? []), ...extraNever])].slice(0, 10);
    if (gtmTags.length && gtmTags.every((t) => t.paused)) selected = false;

    // regra 4: duplicado de um evento existente vem desmarcado.
    const dup =
      re.duplicates_existing_key && existingKeys.has(re.duplicates_existing_key)
        ? re.duplicates_existing_key
        : existingByLabel.get(norm(ev.label));
    if (dup) {
      ev.duplicates_existing_key = dup;
      selected = false;
    }

    const s: Suggestion = { title, why, selected, event: ev };
    if (step) s.needs_user_step = step;
    out.push(s);
  }

  // regra 3: formulário/agendamento dentro de quadro sempre gera o aviso do passo que falta.
  const extra: Suggestion[] = [];
  const kinds = new Set(summary.iframes.map((f) => f.kind));
  for (const kind of ['ghl', 'typeform', 'calendly'] as const) {
    if (!kinds.has(kind)) continue;
    const p = PROVIDER_STEP[kind];
    const covered = out.some((s) => s.needs_user_step && p.name.test(`${s.needs_user_step} ${s.title}`));
    if (!covered) {
      extra.push({
        title: p.title,
        why: 'O script não enxerga o que acontece dentro do quadro, então o envio precisa vir pelo aviso da ferramenta.',
        selected: false,
        needs_user_step: p.step,
      });
    }
  }
  const suggestions = [...out.slice(0, Math.max(0, MAX_SUGGESTIONS - extra.length)), ...extra].slice(0, MAX_SUGGESTIONS);

  const warnings: string[] = [];
  for (const w of [...installedWarnings(summary), ...ruleWarnings, ...parsed.data.warnings.map((w) => text(w, 300))]) {
    if (w && !warnings.includes(w) && warnings.length < 16) warnings.push(w);
  }
  return { suggestions, warnings, platforms_found: found };
}
