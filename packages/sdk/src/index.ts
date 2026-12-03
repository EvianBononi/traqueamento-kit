/**
 * s.js — script universal do traqueamento. Instalação: `<script async src="https://t.<cliente>/s.js"></script>`
 * ou, no endereço automático, `<script async src="https://<motor>/s.js?c=<chave>"></script>` (a chave vai em toda chamada).
 * Envia os eventos ao motor (mesma origem do `src`) e dispara o Pixel da Meta com o mesmo `event_id`
 * (a Meta desduplica navegador + Conversions API). Com GA4/Google Ads na config, carrega o `gtag.js`
 * (lead com conversões otimizadas). Decora os links de checkout com `sck` (id do visitante) e UTMs.
 * Cliques em links configurados (ex.: WhatsApp) viram eventos (`link_click`). Iframes de formulário do
 * GoHighLevel recebem o `tk_vid` na URL (o lead volta pelo webhook do GHL). Vários pixels/contas por plataforma;
 * com o OpenAI Ads na config, carrega o `oaiq`. Eventos de `dataLayer.push` (GTM), clique em elemento e
 * visualizações de página extras (outras definições `page_view` que casam com a página). Cada evento leva ao
 * motor a lista das plataformas disparadas no navegador (`fired`).
 * Nunca lança erro para a página e nunca bloqueia formulário.
 */
import type { BrowserPlatform, Commerce, EventDefinition, PublishedConfig, UserData, WireEvent } from '@tk/core';
// Subcaminhos sem zod: o índice de @tk/core puxaria o zod para o bundle.
import { matchDefinition } from '@tk/core/conditions';
import { normalizeEmail, normalizePhone, splitFullName } from '@tk/core/normalize';
import { attachCheckoutLinks, currentUtms, setCheckoutDomains } from './checkout';
import { loadConfig, saveConfig } from './config-cache';
import { log, safe } from './debug';
import { extractUser } from './form-identity';
import { attachGhlFrames, scanGhlFrames } from './ghl';
import { shouldFire } from './guard';
import { gtagEvent, initGtag, setUserData } from './google-browser';
import { initPixel, trackPixel } from './meta-browser';
import { initOpenAI, measureOpenAI } from './openai-browser';
import { attachDataLayer, attachElementClicks, attachFormTriggers, here } from './triggers';
import { attachLinkTriggers } from './links';
import { collectUrl, send, setGaMeasurementId, storedVid, uuid } from './transport';

/** Espera máxima pela configuração do motor antes de usar a guardada no navegador. */
const CFG_WAIT_MS = 1500;
const MAX_STR = 2048;
const MAX_USER_VALUE = 256;
const MAX_ARRAY = 100;
const USER_KEYS = ['em', 'ph', 'fn', 'ln', 'ct', 'st', 'zp', 'country'] as const;

type TkFn = ((...args: unknown[]) => void) & { q?: ArrayLike<unknown>[]; v?: number };
type W = Window & { tk?: TkFn };

/** Endereço de coleta do motor (`/c`, com `?c=<chave>` no endereço automático). */
let motor = '';
let cfg: PublishedConfig | null = null;
let ready = false;
let vid: string | undefined;
/** Dados de `tk('identify')`: só em memória (Advanced Matching do próximo evento). */
let known: UserData = {};
const pending: ArrayLike<unknown>[] = [];
/** Durante a reprodução da fila, os eventos são juntados num lote. */
let batch: WireEvent[] | null = null;

/** Este `<script>` (o que está executando ou o último `…/s.js` da página). */
function ownScript(): HTMLScriptElement | null {
  const cur = document.currentScript as HTMLScriptElement | null;
  if (cur?.src) return cur;
  const scripts = Array.from(document.getElementsByTagName('script')).filter((s) => /\/s\.js$/.test(s.src.split(/[?#]/)[0] ?? ''));
  return scripts[scripts.length - 1] ?? null;
}

/**
 * Modo de teste (`data-tk-test` ou `?tk_test=1` no src): não carrega nem dispara o Pixel do navegador,
 * só envia ao motor (onde vale o código de teste da CAPI). Usado pela página de teste do painel.
 */
let testMode = false;

function cleanUser(x: unknown): UserData {
  const out: UserData = {};
  if (!x || typeof x !== 'object') return out;
  for (const k of USER_KEYS) {
    const v = (x as Record<string, unknown>)[k];
    if (typeof v !== 'string' && typeof v !== 'number') continue;
    const s = String(v).trim().slice(0, MAX_USER_VALUE);
    if (s) out[k] = s;
  }
  return out;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);
const str = (v: unknown) => String(v).slice(0, MAX_STR);

/** Só campos no formato que o motor aceita: um campo inválido faria o lote inteiro ser recusado. */
function cleanCommerce(x: unknown): Commerce | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const c = x as Record<string, unknown>;
  const out: Commerce = {};
  if (isNum(c.value)) out.value = c.value;
  if (typeof c.currency === 'string') out.currency = c.currency.slice(0, 16);
  if (typeof c.order_id === 'string' || isNum(c.order_id)) out.order_id = str(c.order_id);
  if (Array.isArray(c.content_ids)) out.content_ids = c.content_ids.slice(0, MAX_ARRAY).map(str);
  if (c.content_type === 'product' || c.content_type === 'product_group') out.content_type = c.content_type;
  if (Array.isArray(c.items)) {
    out.items = (c.items as Record<string, unknown>[])
      .filter((i) => i && typeof i === 'object' && (typeof i.id === 'string' || isNum(i.id)))
      .slice(0, MAX_ARRAY)
      .map((i) => ({
        id: str(i.id),
        ...(typeof i.name === 'string' ? { name: str(i.name) } : {}),
        ...(isNum(i.price) ? { price: i.price } : {}),
        ...(isNum(i.quantity) ? { quantity: i.quantity } : {}),
      }));
  }
  return Object.keys(out).length ? out : undefined;
}

function pixelParams(c?: Commerce): Record<string, unknown> {
  const p: Record<string, unknown> = {};
  if (c?.value !== undefined) p.value = c.value;
  if (c?.currency) p.currency = c.currency;
  if (c?.content_ids) p.content_ids = c.content_ids;
  if (c?.content_type) p.content_type = c.content_type;
  return p;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function wire(key: string, extra: Partial<WireEvent> = {}): WireEvent {
  const ev: WireEvent = { event_id: uuid(), key: key.slice(0, 128), time: Date.now(), url: location.href.slice(0, MAX_STR), ...extra };
  if (document.referrer) ev.ref = document.referrer.slice(0, MAX_STR);
  return ev;
}

function emit(ev: WireEvent): void {
  if (batch) batch.push(ev);
  else void send(motor, [ev]).then(onResponse);
}

function onResponse(resp: { vid: string } | null): void {
  if (resp) {
    vid = resp.vid;
    safe(scanGhlFrames)(); // primeira visita: o vid só chega agora
  }
}

/**
 * Dados para o Advanced Matching do Pixel: telefone só com DDI (a Meta exige dígitos com código do país e o
 * Pixel não tem como deduzi-lo); sem formato válido, o telefone fica de fora. O motor recebe o valor cru.
 */
function pixelUser(user: UserData): UserData {
  const { ph, ...rest } = user;
  const phone = normalizePhone(ph, cfg?.default_ddi);
  return phone ? { ...rest, ph: phone } : rest;
}

const idOf = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** Lista de ids da config (a do cache só passou por uma checagem rasa); sem lista, o id único das configs antigas. */
function idList(list: unknown, single: unknown): string[] {
  const ids = Array.isArray(list) ? list.filter((v): v is string => !!idOf(v)) : [];
  if (ids.length) return ids;
  const one = idOf(single);
  return one ? [one] : [];
}

const pixelIds = (c: PublishedConfig | null) => idList(c?.meta?.pixel_ids, c?.meta?.pixel_id);

/** Evento do navegador em cada pixel, com o mesmo `event_id` do motor. Com dados do usuário, refaz o `init` (Advanced Matching). */
function firePixel(def: EventDefinition, eventId: string, params: Record<string, unknown>, p: Plan, user?: UserData): void {
  const meta = def.destinations?.meta;
  if (!p.meta || !meta) return;
  const kind = (meta.custom ?? def.kind === 'custom') ? 'custom' : 'standard';
  for (const pixelId of pixelIds(cfg)) {
    if (user && Object.keys(user).length) initPixel(pixelId, { external_id: vid, ...pixelUser(user) });
    trackPixel(pixelId, kind, meta.event_name, params, eventId);
  }
  log('pixel', meta.event_name, eventId);
}

/** IDs do Google na config. */
function googleIds(c: PublishedConfig | null): { ga4: string[]; ads: string[]; label?: string } {
  return {
    ga4: idList(c?.ga4?.measurement_ids, c?.ga4?.measurement_id),
    ads: idList(c?.google_ads?.conversion_ids, c?.google_ads?.conversion_id),
    label: idOf(c?.google_ads?.lead_label),
  };
}

/**
 * Destinos das conversões do Google Ads: o `send_to` do evento, quando existe; senão, a conta principal com o
 * rótulo do evento ou (só o Lead de formulário) o `lead_label`.
 */
function adsSendTo(def: EventDefinition, ads?: string, leadLabel?: string): string[] {
  const g = def.destinations?.google_ads;
  if (Array.isArray(g?.send_to)) return g.send_to.filter((v): v is string => !!idOf(v));
  const label = idOf(g?.label) ?? (def.trigger.type === 'form_submit' ? leadLabel : undefined);
  return ads && label ? [`${ads}/${label}`] : [];
}

/** O que o navegador dispara para uma definição nesta página. `base`: o `page_view` da carga da página. */
type Plan = { meta: boolean; gaConfig: boolean; ga: boolean; sendTo: string[]; openai: boolean };

/**
 * Decide, numa função só, o que sai no navegador e o que vai em `fired`. Nada em modo de teste. Definição
 * desligada ou fora das condições/exclusões: nada (o `config` do GA4 manda o `page_view` da página assim mesmo).
 */
function plan(c: PublishedConfig | null, def: EventDefinition | undefined, base = false): Plan {
  const { ga4, ads, label } = googleIds(c);
  const p: Plan = { meta: false, gaConfig: !testMode && base && ga4.length > 0, ga: false, sendTo: [], openai: false };
  if (testMode || !def || def.enabled === false || !matchDefinition(def, here())) return p;
  const d = def.destinations ?? {};
  p.meta = !!(d.meta?.enabled && d.meta.event_name && pixelIds(c).length);
  // page_view do GA4 já sai do `config`: não manda de novo
  p.ga = !!(ga4.length && d.ga4?.enabled && d.ga4.event_name && !(def.trigger.type === 'page_view' && d.ga4.event_name === 'page_view'));
  p.sendTo = d.google_ads?.enabled ? adsSendTo(def, ads[0], label) : [];
  p.openai = !!(d.openai?.enabled && d.openai.event_name && idList(c?.openai?.pixel_ids, undefined).length);
  return p;
}

function firedOf(p: Plan): BrowserPlatform[] {
  const out: BrowserPlatform[] = [];
  if (p.meta) out.push('meta');
  if (p.ga || p.gaConfig) out.push('ga4');
  if (p.sendTo.length) out.push('google_ads');
  if (p.openai) out.push('openai');
  return out;
}

/**
 * GA4 (`send_to` o G-…) e conversão do Google Ads (`send_to` AW-…/rótulo, `transaction_id` = `event_id`).
 * Antes, `user_data` cru (e-mail e telefone E.164) para as conversões otimizadas.
 */
function fireGoogle(def: EventDefinition, eventId: string, user: UserData, p: Plan, commerce?: Commerce): void {
  const { ga4, ads } = googleIds(cfg);
  const g = def.destinations?.ga4;
  const sendTo = p.sendTo;
  const sendGa = p.ga;
  const sendAds = sendTo.length > 0;
  if (!sendGa && !sendAds) return;
  initGtag(ga4, ads);
  setUserData(normalizeEmail(user.em), normalizePhone(user.ph, cfg?.default_ddi));
  const value: Record<string, unknown> = {};
  if (commerce?.value !== undefined) value.value = commerce.value;
  if (commerce?.currency) value.currency = commerce.currency;
  if (sendGa && g) gtagEvent(g.event_name, { send_to: ga4.length === 1 ? ga4[0] : ga4, ...value });
  for (const to of sendTo) gtagEvent('conversion', { send_to: to, transaction_id: eventId, ...value });
  log('google', sendGa ? g?.event_name : '', sendAds ? 'conversion' : '', eventId);
}

/** OpenAI Ads (`oaiq`), mesmo `event_id`. */
function fireOpenAI(def: EventDefinition, eventId: string, p: Plan): void {
  const o = def.destinations?.openai;
  if (!p.openai || !o) return;
  initOpenAI(idList(cfg?.openai?.pixel_ids, undefined));
  measureOpenAI(o.kind === 'custom' ? 'custom' : 'standard', o.event_name, eventId);
  log('openai', o.event_name, eventId);
}

/** Envia ao motor e às plataformas do navegador. `eventId` (UUID vindo do dataLayer) substitui o gerado. */
function fire(def: EventDefinition | undefined, key: string, user: UserData, commerce?: Commerce, eventId?: unknown): void {
  if (!shouldFire(key, Date.now())) {
    log('ignorado (repetido em < 2 s)', key);
    return;
  }
  const u = { ...known, ...user };
  // Mesmas condições e exclusões que o servidor aplica antes de enfileirar a CAPI (senão a desduplicação quebra).
  const p = safe(plan)(cfg, def) ?? plan(null, undefined);
  const ev = wire(key, {
    ...(Object.keys(u).length ? { user: u } : {}),
    ...(commerce ? { commerce } : {}),
    ...(typeof eventId === 'string' && UUID_RE.test(eventId) ? { event_id: eventId } : {}),
    fired: firedOf(p),
  });
  emit(ev);
  log('evento', key, ev.event_id);
  if (def) {
    safe(firePixel)(def, ev.event_id, pixelParams(commerce), p, u);
    safe(fireGoogle)(def, ev.event_id, u, p, commerce);
    safe(fireOpenAI)(def, ev.event_id, p);
  }
}

function onForm(def: EventDefinition, form: HTMLFormElement): void {
  const { full_name, ...user } = extractUser(form, def.trigger.type === 'form_submit' ? def.trigger.field_map : undefined);
  if (full_name && !user.fn) {
    // Mesma regra do servidor (primeira e última palavra): Pixel e CAPI com o mesmo nome.
    const split = splitFullName(full_name);
    if (split.fn) user.fn = split.fn;
    if (split.ln && !user.ln) user.ln = split.ln;
  }
  fire(def, def.key, cleanUser(user));
}

function run(args: ArrayLike<unknown>): void {
  const [cmd, a, b] = Array.from(args);
  if (cmd === 'identify') {
    known = { ...known, ...cleanUser(a) };
  } else if (cmd === 'track' && typeof a === 'string' && a) {
    const opts = (b && typeof b === 'object' ? b : {}) as { user?: unknown; commerce?: unknown };
    fire(cfg?.events.find((d) => d.key === a), a, cleanUser(opts.user), cleanCommerce(opts.commerce));
  }
}

/** Definição do `page_view` da carga da página (a "base"): a chave pedida, senão `page_view`, senão a primeira. */
function pageViewDef(c: PublishedConfig | null, key?: string): EventDefinition | undefined {
  const defs = c?.events.filter((d) => d.trigger.type === 'page_view') ?? [];
  return defs.find((d) => d.key === key) ?? defs.find((d) => d.key === 'page_view') ?? defs[0];
}

/** Uma vez só: com a configuração (resposta ou cache) ou sem nenhuma (motor fora e nada guardado). */
function onReady(c: PublishedConfig | null, pageView: WireEvent): void {
  if (ready) return;
  ready = true;
  cfg = c;
  log('configuração', c ? `v${c.version}` : 'indisponível');
  if (c) {
    safe(setCheckoutDomains)(c.checkout_domains);
    const { ga4, ads } = googleIds(c);
    setGaMeasurementId(ga4[0]);
    const pixels = pixelIds(c);
    const def = pageViewDef(c, pageView.key);
    const p = safe(plan)(c, def, true) ?? plan(null, undefined);
    if (pixels.length && !testMode) {
      for (const pixelId of pixels) initPixel(pixelId, { external_id: vid, ...pixelUser(known) });
    }
    if (def) safe(firePixel)(def, pageView.event_id, {}, p);
    if (!testMode) safe(initGtag)(ga4, ads);
    if (def) safe(fireGoogle)(def, pageView.event_id, known, p);
    if (def) safe(fireOpenAI)(def, pageView.event_id, p);
    attachFormTriggers(c.events, safe(onForm));
    const onClick = safe((d: EventDefinition) => fire(d, d.key, {}));
    safe(attachElementClicks)(c.events, onClick);
    // Clique em link (WhatsApp): a página costuma sair logo depois; o envio ao motor usa `keepalive`.
    safe(attachLinkTriggers)(c.events, onClick);
    // Visualizações extras (ex.: "Viu a página de obrigado"): as outras definições page_view que casam com a página.
    for (const d of c.events) {
      if (d !== def && d.trigger.type === 'page_view' && d.enabled !== false && safe(matchDefinition)(d, here()) === true) {
        pending.push(['track', d.key]);
      }
    }
  }
  batch = [];
  // dataLayer: os pushes que já aconteceram entram neste lote; os próximos saem na hora.
  if (c) safe(attachDataLayer)(c.events, safe((d: EventDefinition, id: unknown) => fire(d, d.key, {}, undefined, id)));
  for (const args of pending.splice(0)) safe(run)(args);
  const events = batch;
  batch = null;
  if (events.length) void send(motor, events).then(onResponse);
}

function boot(w: W): void {
  const script = ownScript();
  if (!script?.src) return;
  const src = new URL(script.src);
  motor = collectUrl(src);
  testMode = script.hasAttribute('data-tk-test') || src.searchParams.get('tk_test') === '1';
  if (testMode) log('modo de teste: sem Pixel do navegador');
  const queued = w.tk?.q;
  if (queued) pending.push(...Array.from(queued));
  const api: TkFn = function (...args: unknown[]) {
    safe(() => (ready ? run(args) : pending.push(args)))();
  };
  api.v = 1;
  w.tk = api;

  const host = location.host;
  vid = storedVid();
  const cached = loadConfig(host);
  safe(setCheckoutDomains)(cached?.checkout_domains);
  setGaMeasurementId(idOf(cached?.ga4?.measurement_id));
  safe(currentUtms)(); // guarda as UTMs da chegada para os links de checkout das próximas páginas
  safe(attachCheckoutLinks)(() => vid ?? storedVid());
  // Formulário do GoHighLevel em iframe: tk_vid e UTMs na URL do iframe (o lead volta pelo webhook do GHL).
  safe(attachGhlFrames)(() => vid ?? storedVid());
  const cachedPv = safe(() => pageViewDef(cached))();
  // `fired` do page_view sai da config guardada (a do motor só chega com a resposta deste envio); sem ela, vai sem.
  const pvPlan = cached ? safe(plan)(cached, cachedPv, true) : undefined;
  const pageView = wire(cachedPv?.key ?? 'page_view', pvPlan ? { fired: firedOf(pvPlan) } : {});
  log('evento', pageView.key, pageView.event_id);

  const timer = setTimeout(
    safe(() => {
      if (cached) onReady(cached, pageView);
    }),
    CFG_WAIT_MS,
  );
  void send(motor, [pageView], true).then(
    safe((resp) => {
      clearTimeout(timer);
      onResponse(resp);
      if (resp?.cfg) saveConfig(host, resp.cfg);
      onReady(resp?.cfg ?? cached, pageView);
    }),
  );
}

try {
  const w = window as W;
  if (!w.tk?.v) boot(w);
} catch (e) {
  log('erro', e);
}
