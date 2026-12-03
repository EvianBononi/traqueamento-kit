import { z } from 'zod';
import { AiError } from './errors';
import { readLimited } from './fetch-page';
import type { PageSummary } from './summary';

/*
 * Leitura das tags de um contêiner do Google Tag Manager (web), por duas portas:
 *  - o arquivo exportado (containerVersion.tag/trigger/variable);
 *  - o gtm.js público (data.resource: macros, tags, predicates, rules) — formato interno
 *    do Google, lido em melhor esforço: o que não for entendido vira 'other', nunca erro.
 * As duas viram o mesmo GtmSummary.
 */

export const GTM_ID_RE = /^GTM-[A-Z0-9]{4,12}$/;
export const GTM_TIMEOUT_MS = 10_000;
export const GTM_MAX_BYTES = 1024 * 1024;
/** Teto do texto resolvido de uma variável do arquivo exportado (evita expansão de constantes). */
const RESOLVE_MAX = 2000;

const s = (max: number) => z.string().max(max);
export const gtmConditionSchema = z.object({ variable: s(200), op: s(40), value: s(300) });
export const triggerDescSchema = z.object({
  kind: z.enum(['all_pages', 'page_view', 'form_submit', 'link_click', 'click', 'custom_event', 'other']),
  event: s(120).optional(),
  conditions: z.array(gtmConditionSchema).max(10),
});
/**
 * Pista determinística (sem IA) de quando a conversão dispara, tirada do primeiro gatilho da tag:
 * envio de formulário, clique em link (trecho do endereço), evento do dataLayer (nome) ou página aberta (caminho).
 */
export const conversionHintSchema = z.object({ kind: z.enum(['form', 'link', 'datalayer', 'page']), value: s(200).optional() });
export type ConversionHint = z.infer<typeof conversionHintSchema>;
export const gtmPlatformsSchema = z.object({
  meta_pixel_ids: z.array(s(30)).max(20),
  ga4_ids: z.array(s(30)).max(20),
  google_ads: z
    .array(
      z.object({
        conversion_id: s(30),
        /** `name`: nome da tag sem o prefixo "Google Ads - " (vazio quando não há nome, ex.: GTM público). */
        conversions: z.array(z.object({ name: s(200), label: s(100), hint: conversionHintSchema.optional() })).max(50),
      }),
    )
    .max(20),
  openai_pixel_ids: z.array(s(60)).max(20),
  other: z.array(z.object({ name: s(80), hint: s(200) })).max(30),
});
export const gtmTagSchema = z.object({
  name: s(200).optional(),
  platform: z.enum(['meta', 'ga4', 'google_ads', 'openai', 'other']),
  event_name: s(100).optional(),
  custom: z.boolean().optional(),
  conversion_label: s(100).optional(),
  paused: z.boolean().optional(),
  triggers: z.array(triggerDescSchema).max(10),
  exceptions: z.array(triggerDescSchema).max(10),
});
export const gtmSummarySchema = z.object({
  container_id: s(20),
  source: z.enum(['export', 'public']),
  platforms: gtmPlatformsSchema,
  tags: z.array(gtmTagSchema).max(150),
  server_side_hint: s(300).optional(),
});
export type GtmCondition = z.infer<typeof gtmConditionSchema>;
export type TriggerDesc = z.infer<typeof triggerDescSchema>;
export type GtmPlatforms = z.infer<typeof gtmPlatformsSchema>;
export type GtmTag = z.infer<typeof gtmTagSchema>;
export type GtmSummary = z.infer<typeof gtmSummarySchema>;

/* ---------- Acumulador comum ---------- */

const clip = (v: string, max: number) => (v.length > max ? v.slice(0, max) : v);
const LIMIT = { tags: 150, triggers: 10, conditions: 10, ids: 20, other: 30, conversions: 50 };

function adsId(raw: string): string | null {
  const v = raw.trim().replace(/^AW-/i, '');
  return /^\d{6,15}$/.test(v) ? `AW-${v}` : null;
}

class Acc {
  meta = new Set<string>();
  ga4 = new Set<string>();
  openai = new Set<string>();
  ads = new Map<string, Map<string, string>>();
  other = new Map<string, string>();
  tags: GtmTag[] = [];
  server?: string;

  addMeta(ids: string): void {
    for (const id of ids.split(/[\s,;]+/)) if (/^\d{5,20}$/.test(id) && this.meta.size < LIMIT.ids) this.meta.add(id);
  }
  addGa4(id: string): void {
    const v = id.trim().toUpperCase();
    if (/^G-[A-Z0-9]{4,15}$/.test(v) && this.ga4.size < LIMIT.ids) this.ga4.add(v);
  }
  addOpenai(id: string): void {
    if (/^[\w-]{4,60}$/.test(id) && this.openai.size < LIMIT.ids) this.openai.add(id);
  }
  addAds(rawId: string, label?: string, name?: string): string | null {
    const id = adsId(rawId);
    if (!id) return null;
    if (!this.ads.has(id)) {
      if (this.ads.size >= LIMIT.ids) return id;
      this.ads.set(id, new Map());
    }
    const conv = this.ads.get(id)!;
    // O nome é o da tag (sem "01 | " e "Google Ads - "); sem nome fica vazio: o rótulo nunca vira nome.
    if (label && /^[\w-]{3,100}$/.test(label) && !conv.has(label) && conv.size < LIMIT.conversions) conv.set(label, clip(adsName(name), 200));
    return id;
  }
  addOther(name: string, hint: string): void {
    if (!this.other.has(name) && this.other.size < LIMIT.other) this.other.set(clip(name, 80), clip(hint, 200));
  }
  /** Pista da conversão `label`: o primeiro gatilho reconhecível da tag do Google Ads com esse rótulo. */
  hintFor(label: string): ConversionHint | null {
    for (const tag of this.tags) {
      if (tag.platform !== 'google_ads' || tag.conversion_label !== label) continue;
      for (const t of tag.triggers) {
        const h = triggerHint(t);
        if (h) return h;
      }
    }
    return null;
  }
  hint(url: string): void {
    const v = url.trim();
    if (v && !this.server) this.server = clip(`Envia dados para um servidor próprio (${v})`, 300);
  }

  result(container_id: string, source: 'export' | 'public'): GtmSummary {
    const out: GtmSummary = {
      container_id: clip(container_id, 20),
      source,
      platforms: {
        meta_pixel_ids: [...this.meta],
        ga4_ids: [...this.ga4],
        google_ads: [...this.ads].map(([conversion_id, conv]) => ({
          conversion_id,
          conversions: [...conv].map(([label, name]) => {
            const hint = this.hintFor(label);
            return hint ? { name, label, hint } : { name, label };
          }),
        })),
        openai_pixel_ids: [...this.openai],
        other: [...this.other].map(([name, hint]) => ({ name, hint })),
      },
      tags: this.tags.slice(0, LIMIT.tags),
    };
    if (this.server) out.server_side_hint = this.server;
    return out;
  }
}

/** Nome da conversão a partir do nome da tag: tira a numeração ("01 | ") e o prefixo "Google Ads - ". */
export function adsName(tagName: string | undefined): string {
  return (tagName ?? '')
    .replace(/^\s*\d{1,4}\s*[|.:–-]\s*/, '')
    .replace(/^\s*google\s*ads\s*[|:–-]\s*/i, '')
    .trim();
}

/** Pista de um gatilho (ver `conversionHintSchema`); null = não dá para dizer. */
function triggerHint(t: TriggerDesc): ConversionHint | null {
  const lit = (re: RegExp) => {
    for (const c of t.conditions) {
      if (c.op.startsWith('not_') || !re.test(c.variable)) continue;
      const l = conditionLiterals(c.op, c.value)[0];
      if (l) return clip(l, 200);
    }
    return undefined;
  };
  switch (t.kind) {
    case 'form_submit':
      return { kind: 'form' };
    case 'link_click': {
      const v = lit(/Click URL/i);
      return v ? { kind: 'link', value: v } : { kind: 'link' };
    }
    case 'custom_event':
      return t.event ? { kind: 'datalayer', value: clip(t.event, 200) } : null;
    case 'page_view':
    case 'all_pages': {
      const v = lit(/Page (Path|URL)/i);
      return v ? { kind: 'page', value: v } : { kind: 'page' };
    }
    default:
      return null;
  }
}

/* ---------- Classificação de uma tag (comum às duas portas) ---------- */

type Params = Record<string, string>;
type Tables = Record<string, Array<Record<string, string>>>;
type TagInfo = Pick<GtmTag, 'platform' | 'event_name' | 'custom' | 'conversion_label'>;

const SKIP_TYPES = new Set(['gclidw', 'awcc', 'awud', 'fls', 'flc', 'img']);
const OTHER_SIGNS: Array<[RegExp, string]> = [
  [/ttq\.|tiktok/i, 'TikTok'],
  [/lintrk|_linkedin_partner_id|linkedin/i, 'LinkedIn'],
  [/pintrk|pinterest/i, 'Pinterest'],
  [/snaptr|snapchat/i, 'Snapchat'],
  [/twq\(|twitter|static\.ads-twitter/i, 'X (Twitter)'],
  [/uetq|bat\.bing\.com/i, 'Microsoft Ads'],
  [/clarity/i, 'Microsoft Clarity'],
  [/hotjar|_hjSettings/i, 'Hotjar'],
  [/kwai/i, 'Kwai'],
  [/taboola|_tfa/i, 'Taboola'],
];

function otherName(text: string): string | null {
  for (const [re, name] of OTHER_SIGNS) if (re.test(text)) return name;
  return null;
}

function serverHints(acc: Acc, p: Params, t: Tables): void {
  for (const key of ['serverContainerUrl', 'server_container_url', 'transportUrl', 'transport_url']) if (p[key]) acc.hint(p[key]!);
  for (const rows of Object.values(t)) {
    for (const r of rows) {
      const k = r.parameter ?? r.name ?? r.key ?? '';
      if (/^(server_container_url|transport_url)$/.test(k)) acc.hint(r.parameterValue ?? r.value ?? '');
    }
  }
}

function classifyHtml(acc: Acc, html: string, name: string | undefined): TagInfo {
  for (const m of html.matchAll(/fbq\(\s*['"]init['"]\s*,\s*['"](\d{5,20})['"]/g)) acc.addMeta(m[1]!);
  for (const m of html.matchAll(/oaiq\(\s*['"]init['"]\s*,\s*\{[^}]*pixelId\s*:\s*['"]([\w-]{4,60})['"]/g)) acc.addOpenai(m[1]!);
  for (const m of html.matchAll(/gtag\(\s*['"]config['"]\s*,\s*['"]((?:G|AW)-[\w-]+)['"]/g)) {
    if (m[1]!.startsWith('G-')) acc.addGa4(m[1]!);
    else acc.addAds(m[1]!);
  }
  const sendTo = /send_to['"]?\s*:\s*['"](AW-\d{6,15})\/([\w-]{3,100})['"]/.exec(html);
  if (sendTo) {
    acc.addAds(sendTo[1]!, sendTo[2]!, name);
    return { platform: 'google_ads', conversion_label: sendTo[2]! };
  }
  const fb = /fbq\(\s*['"](track|trackCustom)['"]\s*,\s*['"]([\w ]{1,100})['"]/.exec(html);
  if (fb) return { platform: 'meta', event_name: fb[2]!, custom: fb[1] === 'trackCustom' };
  const oaiCustom = /oaiq\(\s*['"]measure['"]\s*,\s*['"]custom['"][\s\S]*?custom_event_name\s*:\s*['"]([\w-]{1,100})['"]/.exec(html);
  if (oaiCustom) return { platform: 'openai', event_name: oaiCustom[1]!, custom: true };
  const oai = /oaiq\(\s*['"]measure['"]\s*,\s*['"]([\w-]{1,100})['"]/.exec(html);
  if (oai) return { platform: 'openai', event_name: oai[1]!, custom: false };
  if (/fbq\(/.test(html)) return { platform: 'meta' };
  if (/oaiq\(/.test(html)) return { platform: 'openai' };
  const other = otherName(html) ?? otherName(name ?? '');
  acc.addOther(other ?? 'HTML personalizado', name ?? 'tag de HTML personalizado');
  return { platform: 'other' };
}

function classify(acc: Acc, rawType: string, p: Params, t: Tables, name: string | undefined): TagInfo | null {
  const type = rawType.replace(/^__/, '');
  serverHints(acc, p, t);
  if (SKIP_TYPES.has(type)) return null;
  switch (type) {
    case 'gaawe': {
      acc.addGa4(p.measurementIdOverride ?? p.measurementId ?? '');
      return { platform: 'ga4', ...(p.eventName ? { event_name: p.eventName } : {}) };
    }
    case 'gaawc':
      acc.addGa4(p.measurementId ?? '');
      return { platform: 'ga4', event_name: 'page_view' };
    case 'googtag': {
      const id = (p.tagId ?? '').trim();
      if (/^G-/i.test(id)) {
        acc.addGa4(id);
        return { platform: 'ga4' };
      }
      if (adsId(id)) {
        acc.addAds(id);
        return { platform: 'google_ads' };
      }
      acc.addOther('Tag do Google', name ?? id);
      return { platform: 'other' };
    }
    case 'awct': {
      const label = (p.conversionLabel ?? '').trim();
      acc.addAds(p.conversionId ?? '', label, name);
      return { platform: 'google_ads', ...(label ? { conversion_label: clip(label, 100) } : {}) };
    }
    case 'sp':
      acc.addAds(p.conversionId ?? '');
      return { platform: 'google_ads' };
    case 'html':
      return classifyHtml(acc, p.html ?? '', name);
    case 'ua':
      acc.addOther('Universal Analytics', name ?? 'tag antiga do Google Analytics');
      return { platform: 'other' };
  }
  // Modelo da Meta (galeria): pixelId + nome de evento padrão/personalizado.
  if (p.pixelId !== undefined && ('standardEventName' in p || 'customEventName' in p || 'eventName' in p)) {
    acc.addMeta(p.pixelId);
    if (p.eventName === 'custom' && p.customEventName) return { platform: 'meta', event_name: p.customEventName, custom: true };
    if (p.standardEventName) return { platform: 'meta', event_name: p.standardEventName, custom: false };
    return { platform: 'meta' };
  }
  const other = otherName(`${type} ${name ?? ''} ${Object.keys(p).join(' ')}`);
  acc.addOther(other ?? 'Modelo personalizado', name ?? type);
  return { platform: 'other' };
}

function pushTag(acc: Acc, info: TagInfo | null, name: string | undefined, paused: boolean, triggers: TriggerDesc[], exceptions: TriggerDesc[]): void {
  if (!info || acc.tags.length >= LIMIT.tags) return;
  const tag: GtmTag = { platform: info.platform, triggers: triggers.slice(0, LIMIT.triggers), exceptions: exceptions.slice(0, LIMIT.triggers) };
  if (name) tag.name = clip(name, 200);
  if (info.event_name) tag.event_name = clip(info.event_name, 100);
  if (info.custom !== undefined) tag.custom = info.custom;
  if (info.conversion_label) tag.conversion_label = info.conversion_label;
  if (paused) tag.paused = true;
  acc.tags.push(tag);
}

const PAGE_EVENTS = new Set(['gtm.js', 'gtm.init', 'gtm.init_consent', 'gtm.dom', 'gtm.load']);

function kindFromEvent(ev: string | undefined): Pick<TriggerDesc, 'kind' | 'event'> {
  if (!ev) return { kind: 'other' };
  if (PAGE_EVENTS.has(ev)) return { kind: 'page_view' };
  if (ev === 'gtm.linkClick') return { kind: 'link_click' };
  if (ev === 'gtm.formSubmit') return { kind: 'form_submit' };
  if (ev === 'gtm.click') return { kind: 'click' };
  if (ev.startsWith('gtm.')) return { kind: 'other', event: clip(ev, 120) };
  return { kind: 'custom_event', event: clip(ev, 120) };
}

function finishTrigger(base: Pick<TriggerDesc, 'kind' | 'event'>, conditions: GtmCondition[]): TriggerDesc {
  const t: TriggerDesc = { kind: base.kind, conditions: conditions.slice(0, LIMIT.conditions) };
  if (base.event) t.event = base.event;
  if (t.kind === 'page_view' && t.conditions.length === 0) t.kind = 'all_pages';
  return t;
}

const cond = (variable: string, op: string, value: string): GtmCondition => ({
  variable: clip(variable, 200),
  op: clip(op, 40),
  value: clip(value, 300),
});

/* ---------- Arquivo exportado ---------- */

interface ExpParam {
  type?: string;
  key?: string;
  value?: string;
  list?: ExpParam[];
  map?: ExpParam[];
}
interface ExpTag {
  name?: string;
  type?: string;
  parameter?: ExpParam[];
  firingTriggerId?: string[];
  blockingTriggerId?: string[];
  paused?: boolean;
}
interface ExpFilter {
  type?: string;
  parameter?: ExpParam[];
}
interface ExpTrigger {
  triggerId?: string;
  name?: string;
  type?: string;
  filter?: ExpFilter[];
  customEventFilter?: ExpFilter[];
}
interface ExpVariable {
  name?: string;
  type?: string;
  parameter?: ExpParam[];
}

const EXPORT_OPS: Record<string, string> = {
  EQUALS: 'equals',
  CONTAINS: 'contains',
  STARTS_WITH: 'starts_with',
  ENDS_WITH: 'ends_with',
  MATCH_REGEX: 'regex',
  CSS_SELECTOR: 'css_selector',
  GREATER: 'gt',
  GREATER_OR_EQUALS: 'gte',
  LESS: 'lt',
  LESS_OR_EQUALS: 'lte',
};

/** Gatilhos embutidos do GTM (Todas as páginas, Inicialização, Consentimento). */
const BUILTIN_ALL_PAGES = new Set(['2147479553', '2147479572', '2147479573']);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** Lê o arquivo exportado do GTM web. Variáveis constantes ({{Nome}}) são resolvidas. */
export function parseGtmExport(json: unknown): GtmSummary {
  const root = isObj(json) && isObj(json.containerVersion) ? json.containerVersion : null;
  if (!root) throw new AiError('gtm_invalido');
  const container = isObj(root.container) ? root.container : {};
  const publicId = typeof container.publicId === 'string' && GTM_ID_RE.test(container.publicId) ? container.publicId : '';

  const constants = new Map<string, string>();
  for (const v of arr<ExpVariable>(root.variable)) {
    if (!isObj(v) || typeof v.name !== 'string') continue;
    if (v.type === 'c') {
      const val = arr<ExpParam>(v.parameter).find((p) => p.key === 'value')?.value;
      if (typeof val === 'string') constants.set(v.name, val);
    }
  }
  const memo = new Map<string, string>();
  const resolve = (val: unknown, depth = 0): string => {
    if (typeof val !== 'string') return val === undefined || val === null ? '' : clip(String(val), RESOLVE_MAX);
    const v = clip(val, RESOLVE_MAX);
    if (depth > 5 || !v.includes('{{')) return v;
    return clip(
      v.replace(/\{\{([^{}]{1,200})\}\}/g, (m, n: string) => {
        if (!constants.has(n)) return m;
        let r = memo.get(n);
        if (r === undefined) {
          memo.set(n, m); // ciclo: fica como {{Nome}}
          r = resolve(constants.get(n), depth + 1);
          memo.set(n, r);
        }
        return r;
      }),
      RESOLVE_MAX,
    );
  };
  const varName = (arg: string | undefined): string => {
    const m = /^\{\{([^{}]{1,200})\}\}$/.exec((arg ?? '').trim());
    return m ? m[1]! : resolve(arg);
  };

  const filterConds = (filters: unknown): GtmCondition[] =>
    arr<ExpFilter>(filters).flatMap((f) => {
      const ps = arr<ExpParam>(f.parameter);
      const a0 = ps.find((p) => p.key === 'arg0')?.value;
      const a1 = ps.find((p) => p.key === 'arg1')?.value;
      const negate = ps.some((p) => p.key === 'negate' && p.value === 'true');
      const op = EXPORT_OPS[f.type ?? ''] ?? (f.type ?? 'other').toLowerCase();
      return [cond(varName(a0), negate ? `not_${op}` : op, resolve(a1))];
    });

  const triggers = new Map<string, TriggerDesc>();
  for (const tr of arr<ExpTrigger>(root.trigger)) {
    if (!isObj(tr) || typeof tr.triggerId !== 'string') continue;
    const conditions = filterConds(tr.filter);
    let base: Pick<TriggerDesc, 'kind' | 'event'>;
    switch (tr.type) {
      case 'PAGEVIEW':
      case 'DOM_READY':
      case 'WINDOW_LOADED':
        base = { kind: 'page_view' };
        break;
      case 'FORM_SUBMISSION':
        base = { kind: 'form_submit' };
        break;
      case 'LINK_CLICK':
        base = { kind: 'link_click' };
        break;
      case 'CLICK':
        base = { kind: 'click' };
        break;
      case 'CUSTOM_EVENT': {
        const evConds = filterConds(tr.customEventFilter);
        const evEq = evConds.find((c) => c.variable === '_event' && c.op === 'equals');
        base = evEq ? { kind: 'custom_event', event: clip(evEq.value, 120) } : { kind: 'custom_event' };
        for (const c of evConds) if (c !== evEq) conditions.push(c);
        break;
      }
      default:
        base = { kind: 'other', event: clip(String(tr.type ?? ''), 120) || undefined };
    }
    triggers.set(tr.triggerId, finishTrigger(base, conditions));
  }
  const toDesc = (ids: unknown): TriggerDesc[] =>
    arr<string>(ids).map((id) =>
      BUILTIN_ALL_PAGES.has(id) ? { kind: 'all_pages', conditions: [] } : (triggers.get(id) ?? { kind: 'other', conditions: [] }),
    );

  const acc = new Acc();
  for (const tag of arr<ExpTag>(root.tag)) {
    if (!isObj(tag) || typeof tag.type !== 'string') continue;
    const p: Params = {};
    const t: Tables = {};
    for (const param of arr<ExpParam>(tag.parameter)) {
      if (!param.key) continue;
      if (param.type === 'LIST') {
        t[param.key] = arr<ExpParam>(param.list).map((row) =>
          Object.fromEntries(arr<ExpParam>(row.map).filter((x) => x.key).map((x) => [x.key!, resolve(x.value)])),
        );
      } else if (param.value !== undefined) {
        p[param.key] = resolve(param.value);
      }
    }
    const name = typeof tag.name === 'string' ? tag.name : undefined;
    const info = classify(acc, tag.type, p, t, name);
    pushTag(acc, info, name, tag.paused === true, toDesc(tag.firingTriggerId), toDesc(tag.blockingTriggerId));
  }
  return acc.result(publicId, 'export');
}

/* ---------- gtm.js público ---------- */

type Rv = unknown;
interface PubMacro {
  function?: string;
  [k: string]: Rv;
}
interface PubPredicate {
  function?: string;
  arg0?: Rv;
  arg1?: Rv;
}

const PUBLIC_OPS: Record<string, string> = {
  _eq: 'equals',
  _cn: 'contains',
  _sw: 'starts_with',
  _ew: 'ends_with',
  _re: 'regex',
  _css: 'css_selector',
  _gt: 'gt',
  _ge: 'gte',
  _lt: 'lt',
  _le: 'lte',
};

const U_COMPONENT: Record<string, string> = { URL: 'Page URL', PATH: 'Page Path', HOST: 'Page Hostname', FRAGMENT: 'Fragmento da URL' };
const AEV_TYPE: Record<string, string> = { URL: 'Click URL', TEXT: 'Click Text', ID: 'Click ID', CLASSES: 'Click Classes', ELEMENT: 'Click Element', TARGET: 'Click Target' };
const DL_NAMES: Record<string, string> = {
  'gtm.elementUrl': 'Click URL',
  'gtm.elementId': 'Click ID',
  'gtm.elementClasses': 'Click Classes',
  'gtm.element': 'Click Element',
  'gtm.elementTarget': 'Click Target',
};

/** Acha o objeto JSON que começa na primeira `{` a partir de `from`, respeitando strings. */
function sliceObject(src: string, from: number): string | null {
  const start = src.indexOf('{', from);
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    const c = src.charCodeAt(i);
    if (c === 34 || c === 39) {
      // Pula a string inteira com indexOf (aspas escapadas: número ímpar de barras antes).
      const q = c === 34 ? '"' : "'";
      let j = i + 1;
      for (;;) {
        const end = src.indexOf(q, j);
        if (end < 0) return null;
        let bs = 0;
        for (let k = end - 1; k > i && src.charCodeAt(k) === 92; k--) bs++;
        if (bs % 2 === 0) {
          i = end;
          break;
        }
        j = end + 1;
      }
    } else if (c === 123) depth++;
    else if (c === 125 && --depth === 0) return src.slice(start, i + 1);
  }
  return null;
}

/** Lê o texto do gtm.js público (melhor esforço; nunca lança por formato desconhecido). */
export function parsePublicGtm(js: string, containerId: string): GtmSummary {
  const acc = new Acc();
  let resource: Record<string, unknown> | null = null;
  // Busca por índice (sem regex sobre o arquivo todo); o arquivo é cortado em 1 MB.
  const src = js.length > GTM_MAX_BYTES ? js.slice(0, GTM_MAX_BYTES) : js;
  let at = src.indexOf('"resource"');
  if (at < 0) at = src.indexOf('resource:');
  const raw = at >= 0 ? sliceObject(src, at) : null;
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isObj(parsed)) resource = parsed;
    } catch {
      resource = null;
    }
  }
  if (!resource) {
    acc.addOther('GTM', 'formato do contêiner não reconhecido');
    return acc.result(containerId, 'public');
  }

  const macros = arr<PubMacro>(resource.macros);
  const predicates = arr<PubPredicate>(resource.predicates);
  const rules = arr<unknown[]>(resource.rules);
  const tags = arr<PubMacro>(resource.tags);

  const macroName = (n: unknown): string => {
    const m = typeof n === 'number' ? macros[n] : undefined;
    if (!isObj(m)) return 'variável';
    const f = String(m.function ?? '');
    if (f === '__e') return 'Event';
    if (f === '__u') {
      const comp = String(m.vtp_component ?? 'URL');
      return comp === 'QUERY' ? `Parâmetro ${String(m.vtp_queryKey ?? '')}` : (U_COMPONENT[comp] ?? 'Page URL');
    }
    if (f === '__aev') return AEV_TYPE[String(m.vtp_varType ?? '')] ?? 'Elemento clicado';
    if (f === '__v') {
      const n2 = String(m.vtp_name ?? '');
      return DL_NAMES[n2] ?? `dataLayer ${n2}`;
    }
    if (f === '__f') return 'Referrer';
    if (f === '__c') return 'constante';
    if (f === '__jsm') return 'JavaScript personalizado';
    return f.replace(/^__/, '') || 'variável';
  };

  const resolve = (v: Rv, depth = 0): string => {
    if (depth > 8) return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (!Array.isArray(v) || v.length === 0) return '';
    const [tag, ...rest] = v as [unknown, ...unknown[]];
    if (tag === 'macro') {
      const m = typeof rest[0] === 'number' ? macros[rest[0]] : undefined;
      if (isObj(m) && m.function === '__c') return resolve(m.vtp_value, depth + 1);
      return `{{${macroName(rest[0])}}}`;
    }
    if (tag === 'template') return rest.map((x) => resolve(x, depth + 1)).join('');
    if (tag === 'escape') return resolve(rest[0], depth + 1);
    return '';
  };

  const table = (v: Rv): Array<Record<string, string>> => {
    if (!Array.isArray(v) || v[0] !== 'list') return [];
    return v.slice(1).flatMap((row) => {
      if (!Array.isArray(row) || row[0] !== 'map') return [];
      const o: Record<string, string> = {};
      for (let i = 1; i + 1 < row.length; i += 2) o[resolve(row[i])] = resolve(row[i + 1]);
      return [o];
    });
  };

  const isEventMacro = (a: Rv) => Array.isArray(a) && a[0] === 'macro' && typeof a[1] === 'number' && macros[a[1]]?.function === '__e';
  const isUniqueTriggerCheck = (a: Rv) =>
    Array.isArray(a) && a[0] === 'macro' && typeof a[1] === 'number' && macros[a[1]]?.function === '__v' && macros[a[1]]?.vtp_name === 'gtm.triggers';

  const ruleDesc = (rule: unknown[]): TriggerDesc => {
    let ev: string | undefined;
    const conditions: GtmCondition[] = [];
    for (const clause of rule) {
      if (!Array.isArray(clause)) continue;
      const kind = clause[0];
      if (kind !== 'if' && kind !== 'unless') continue;
      for (const idx of clause.slice(1)) {
        const p = typeof idx === 'number' ? predicates[idx] : undefined;
        if (!isObj(p)) continue;
        const op = PUBLIC_OPS[String(p.function ?? '')] ?? String(p.function ?? 'other').replace(/^_/, '');
        if (isUniqueTriggerCheck(p.arg0)) continue;
        if (kind === 'if' && op === 'equals' && isEventMacro(p.arg0) && ev === undefined) {
          ev = resolve(p.arg1);
          continue;
        }
        conditions.push(cond(macroName(Array.isArray(p.arg0) ? p.arg0[1] : undefined), kind === 'unless' ? `not_${op}` : op, resolve(p.arg1)));
      }
    }
    return finishTrigger(kindFromEvent(ev), conditions);
  };

  const firing = new Map<number, TriggerDesc[]>();
  const blocking = new Map<number, TriggerDesc[]>();
  for (const rule of rules) {
    if (!Array.isArray(rule)) continue;
    let desc: TriggerDesc | null = null;
    for (const clause of rule) {
      if (!Array.isArray(clause) || (clause[0] !== 'add' && clause[0] !== 'block')) continue;
      desc ??= ruleDesc(rule);
      const map = clause[0] === 'add' ? firing : blocking;
      for (const idx of clause.slice(1)) {
        if (typeof idx !== 'number') continue;
        const list = map.get(idx) ?? [];
        list.push(desc);
        map.set(idx, list);
      }
    }
  }

  tags.forEach((tag, i) => {
    if (!isObj(tag) || typeof tag.function !== 'string') return;
    const p: Params = {};
    const t: Tables = {};
    for (const [k, v] of Object.entries(tag)) {
      if (!k.startsWith('vtp_')) continue;
      const key = k.slice(4);
      if (Array.isArray(v) && v[0] === 'list') t[key] = table(v);
      else p[key] = resolve(v);
    }
    try {
      const info = classify(acc, tag.function, p, t, undefined);
      pushTag(acc, info, undefined, tag.paused === true, firing.get(i) ?? [], blocking.get(i) ?? []);
    } catch {
      pushTag(acc, { platform: 'other' }, undefined, false, firing.get(i) ?? [], blocking.get(i) ?? []);
    }
  });
  return acc.result(containerId, 'public');
}

export interface FetchGtmDeps {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Busca o contêiner publicado (gtm.js) do GTM e resume as tags. Host fixo do Google. */
export async function fetchPublicGtm(containerId: string, deps: FetchGtmDeps = {}): Promise<GtmSummary> {
  const id = String(containerId ?? '').trim().toUpperCase();
  if (!GTM_ID_RE.test(id)) throw new AiError('gtm_id_invalido');
  const doFetch = deps.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? GTM_TIMEOUT_MS);
  try {
    let res: Response;
    try {
      res = await doFetch(`https://www.googletagmanager.com/gtm.js?id=${id}`, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
      });
    } catch {
      throw new AiError(controller.signal.aborted ? 'tempo_esgotado' : 'falha_acesso');
    }
    if (res.status === 404) {
      await res.body?.cancel().catch(() => {});
      throw new AiError('gtm_nao_encontrado');
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new AiError('falha_acesso');
    }
    let bytes: Uint8Array;
    try {
      bytes = await readLimited(res, GTM_MAX_BYTES);
    } catch (e) {
      if (e instanceof AiError) throw e;
      throw new AiError(controller.signal.aborted ? 'tempo_esgotado' : 'falha_acesso');
    }
    return parsePublicGtm(new TextDecoder('utf-8').decode(bytes), id);
  } finally {
    clearTimeout(timer);
  }
}

/** Ids de GTM achados na página, prontos para `fetchPublicGtm`. */
export function gtmIdsFromSummary(summary: PageSummary): string[] {
  return [...new Set(summary.installed.gtm.map((g) => g.toUpperCase()).filter((g) => GTM_ID_RE.test(g)))];
}

/** Literais de caminho/trecho a partir de um valor de condição (inclusive regex simples). */
export function conditionLiterals(op: string, value: string): string[] {
  const v = value.trim();
  if (!v) return [];
  if (!/regex/.test(op)) return [v];
  const body = v.replace(/^\^/, '').replace(/\$$/, '').replace(/\/\?$/, '').replace(/\/\?\)/g, ')');
  const group = /^(.*?)\(([^()]*)\)(.*)$/.exec(body);
  const parts = group ? group[2]!.split('|').map((alt) => `${group[1]}${alt}${group[3]}`) : body.split('|');
  return parts
    .map((p) => p.replace(/\\(.)/g, '$1').replace(/\/\?$/, '').replace(/\$$/, ''))
    .filter((p) => /^[\w\-./:]{3,200}$/.test(p));
}
