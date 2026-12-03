/**
 * Tela "Acompanhamento" (/clientes/:id/acompanhamento), igual ao desenho aprovado.
 * Tudo renderizado no servidor, sem JS:
 * período e abas são links. Dados: tk_panel_summary (totais, por dia, entregas, disparos, falhas)
 * e os últimos eventos que o painel já lê. "Reenviar" chama tk_retry_deliveries.
 */
import type { Context, Hono } from 'hono';
import { html, raw } from 'hono/html';
import { activeKinds, eventDisplayName, VISIT_KEY, type PlatformKind } from '@tk/admin';
import { AO_VIVO_JS, AO_VIVO_JS_PATH } from './ao-vivo-js';
import type { ClientDetail, Deps, Env, RecentEvent } from './deps';
import { canTest, clientSites, dangerZone, messagePage, SECTION_PAGES, sectionHref, testCodeWarning, type ClientView, type DetailErrors, type Flash, type NavCtx } from './views';

type H = ReturnType<typeof html>;
type AppEnv = { Bindings: Env; Variables: { deps: Deps; accessToken: string; email: string } };
type C = Context<AppEnv>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENT_KEY_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

// ---------- Período ----------

export const PERIODS = [
  { key: 'hoje', label: 'Hoje', days: 1 },
  { key: '7d', label: '7 dias', days: 7 },
  { key: '30d', label: '30 dias', days: 30 },
] as const;
export type Period = (typeof PERIODS)[number]['key'];

export function parsePeriod(v: string | undefined): Period {
  return PERIODS.some((p) => p.key === v) ? (v as Period) : '7d';
}

const TZ = 'America/Sao_Paulo';
/** Brasília não tem horário de verão desde 2019: o dia começa às 00:00 -03:00. */
const SP_OFFSET = '-03:00';
const ymdFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const hmFmt = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const nf = new Intl.NumberFormat('pt-BR');
const fmt = (n: number) => nf.format(n);

/** "2026-12-02" no horário de Brasília. */
const ymd = (t: number) => ymdFmt.format(new Date(t));
const startOf = (day: string) => Date.parse(`${day}T00:00:00${SP_OFFSET}`);
function addDays(day: string, k: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + k)).toISOString().slice(0, 10);
}

/** Limites do período (dias inteiros de Brasília, até o fim de hoje) e os dias, do mais antigo para hoje. */
export function periodRange(p: Period, now: number): { from: string; to: string; days: string[] } {
  const n = PERIODS.find((x) => x.key === p)?.days ?? 7;
  const today = ymd(now);
  const days = Array.from({ length: n }, (_, i) => addDays(today, i - (n - 1)));
  return { from: new Date(startOf(days[0] ?? today)).toISOString(), to: new Date(startOf(today) + DAY_MS).toISOString(), days };
}

// ---------- Resumo (tk_panel_summary) ----------

export type ServerDest = { destinationId: string; kind: string; label: string | null; sent: number; failed: number; pending: number };
export type Failure = { destinationId: string; kind: string; label: string | null; eventKey: string; count: number; lastAt: string | null; lastStatus: number | null; message: string };
export type Summary = {
  events: Map<string, { received: number; byDay: Map<string, number> }>;
  server: Map<string, ServerDest[]>;
  browser: Map<string, Array<{ kind: string; fired: number }>>;
  failures: Failure[];
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.trunc(v)) : 0);
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const entries = (v: unknown): Array<[string, unknown]> => (isObj(v) ? Object.entries(v) : []);

/** Lê o JSON da RPC sem confiar no formato (campo estranho = zero ou vazio, nunca 500). */
export function parseSummary(raw: unknown): Summary {
  const r = isObj(raw) ? raw : {};
  const events = new Map<string, { received: number; byDay: Map<string, number> }>();
  for (const [key, v] of entries(r.events)) {
    const o = isObj(v) ? v : {};
    const byDay = new Map<string, number>();
    for (const d of arr(o.by_day)) if (isObj(d)) byDay.set(text(d.day), num(d.count));
    events.set(key, { received: num(o.received), byDay });
  }
  const server = new Map<string, ServerDest[]>();
  for (const [key, v] of entries(r.server)) {
    server.set(
      key,
      arr(v).filter(isObj).map((d) => ({
        destinationId: text(d.destination_id),
        kind: text(d.kind),
        label: text(d.label) || null,
        sent: num(d.sent),
        failed: num(d.failed),
        pending: num(d.pending),
      })),
    );
  }
  const browser = new Map<string, Array<{ kind: string; fired: number }>>();
  for (const [key, v] of entries(r.browser)) browser.set(key, arr(v).filter(isObj).map((d) => ({ kind: text(d.kind), fired: num(d.fired) })));
  const failures = arr(r.failures)
    .filter(isObj)
    .map((f) => ({
      destinationId: text(f.destination_id),
      kind: text(f.kind),
      label: text(f.label) || null,
      eventKey: text(f.event_key),
      count: num(f.count),
      lastAt: text(f.last_at) || null,
      lastStatus: typeof f.last_status === 'number' ? f.last_status : null,
      message: text(f.message),
    }));
  return { events, server, browser, failures };
}

// ---------- Nomes ----------

const STANDARD = ['page_view', 'lead', 'whatsapp', 'purchase'] as const;
const PLURAL: Record<string, string> = { page_view: 'Visitas', lead: 'Leads', whatsapp: 'Contatos WhatsApp', purchase: 'Compras' };
const SINGULAR: Record<string, { name: string; fem: boolean }> = {
  page_view: { name: 'Visita', fem: true },
  lead: { name: 'Lead', fem: false },
  whatsapp: { name: 'Contato WhatsApp', fem: false },
  purchase: { name: 'Compra', fem: true },
};
/** Eventos personalizados: o nome da config publicada (senão a própria chave). */
function customName(c: ClientDetail, key: string): string {
  const e = c.eventList.find((x) => x.key === key);
  return e ? eventDisplayName(e) : key;
}
const pluralName = (c: ClientDetail, key: string) => PLURAL[key] ?? customName(c, key);
const singularName = (c: ClientDetail, key: string) => SINGULAR[key]?.name ?? customName(c, key);

const PLATFORM_NAME: Record<string, string> = { meta: 'Meta', ga4: 'GA4', google_ads: 'Google Ads', openai: 'OpenAI' };
const LOGO: Record<string, string> = { meta: 'meta', ga4: 'googleanalytics', google_ads: 'googleads', openai: 'openai' };
const logoSrc = (kind: string) => `/vendor/logos/${LOGO[kind] ?? 'meta'}.svg`;
/** Rótulo vazio ou igual ao nome da plataforma: só o nome ("Meta", nunca "Meta · Meta"). */
export function shownLabel(kind: string, label: string | null): string | null {
  const l = label?.trim() ?? '';
  return l && l.toLowerCase() !== (PLATFORM_NAME[kind] ?? kind).toLowerCase() ? l : null;
}
export const destName = (kind: string, label: string | null) => {
  const l = shownLabel(kind, label);
  return `${PLATFORM_NAME[kind] ?? kind}${l ? ` · ${l}` : ''}`;
};

// ---------- Ícones do desenho (verde ✓, vermelho ✗, seta = disparou; relógio = na fila) ----------

const SPRITE = raw(`<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">
<symbol id="i-ok" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7.25" fill="#0aac23"/><path d="M4.7 8.3l2.2 2.2 4.4-4.7" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></symbol>
<symbol id="i-erro" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7.25" fill="#dc3c3d"/><path d="M5.3 5.3l5.4 5.4M10.7 5.3l-5.4 5.4" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/></symbol>
<symbol id="i-nav" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7.25" fill="none" stroke="#5B6678" stroke-width="1.5"/><path d="M5 8h6M8.5 5.5L11 8l-2.5 2.5" fill="none" stroke="#5B6678" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></symbol>
<symbol id="i-fila" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7.25" fill="none" stroke="#B45309" stroke-width="1.5"/><path d="M8 4.5V8l2.3 1.4" fill="none" stroke="#B45309" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></symbol>
</svg>`);
type Ic = 'i-ok' | 'i-erro' | 'i-nav' | 'i-fila';
const ic = (id: Ic) => raw(`<svg class="ic" aria-hidden="true" focusable="false"><use href="#${id}"/></svg>`);

// ---------- Dias ----------

const WEEK_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const WEEK_LONG = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const dayNum = (day: string) => Number(day.slice(8, 10));
/** "Qui 26" (eixo e dica); hoje = "Hoje". */
const dayLabel = (day: string, today: string) => (day === today ? 'Hoje' : `${WEEK_SHORT[weekday(day)]} ${dayNum(day)}`);

/** "hoje às 10:31", "ontem às 10:31", "28/11 às 10:31". */
function whenText(iso: string | null, now: number): string {
  const t = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(t)) return '';
  const day = ymd(t);
  const today = ymd(now);
  const d = day === today ? 'hoje' : day === addDays(today, -1) ? 'ontem' : `${day.slice(8, 10)}/${day.slice(5, 7)}`;
  return `${d} às ${hmFmt.format(new Date(t))}`;
}

// ---------- Gráfico (colunas, uma série) ----------

/** Máximo "redondo" do eixo, com o meio inteiro: 41 → 50, 3 → 4, 0 → 2. */
export function niceMax(v: number): number {
  if (v <= 1) return 2;
  const m = 10 ** Math.floor(Math.log10(v));
  for (const f of [1, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    const c = f * m;
    if (c >= v && Number.isInteger(c / 2)) return c;
  }
  return 10 * m;
}

const W = 720;
const BASE = 170;
const TOP = 20;
const X0 = 40;
const X1 = 710;

export function chartSvg(name: string, days: string[], counts: number[], today: string): H {
  const n = days.length;
  const max = Math.max(0, ...counts);
  const maxY = niceMax(max);
  const y = (v: number) => BASE - (v / maxY) * (BASE - TOP);
  const step = (X1 - X0) / n;
  const width = Math.min(24, step * 0.6);
  const maxIdx = counts.indexOf(max);
  const grid = [0, maxY / 2, maxY].map(
    (v) =>
      `<line x1="${X0}" x2="${X1}" y1="${y(v)}" y2="${y(v)}" stroke="${v ? '#EEF1F6' : '#C9D2E0'}" stroke-width="1"/><text x="${X0 - 8}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`,
  );
  const cols = days.map((day, i) => {
    const v = counts[i] ?? 0;
    const cx = X0 + step * (i + 0.5);
    const h = BASE - y(v);
    const r = Math.min(4, h, width / 2);
    const bar =
      h > 0
        ? `<path class="bar" d="M${cx - width / 2},${BASE} v${-(h - r)} q0,${-r} ${r},${-r} h${width - 2 * r} q${r},0 ${r},${r} v${h - r} z"/>`
        : '';
    const label = dayLabel(day, today);
    // 30 dias: um rótulo a cada 5 dias (contando de hoje para trás), para não encavalar.
    const showDay = n <= 10 || (n - 1 - i) % 5 === 0;
    const showVal = max > 0 && (i === n - 1 || i === maxIdx);
    return `<g><title>${label}: ${fmt(v)}</title><rect class="hit" x="${cx - step / 2}" y="${TOP}" width="${step}" height="${BASE - TOP}"/>${bar}${
      showDay ? `<text x="${cx}" y="${BASE + 18}" text-anchor="middle">${label}</text>` : ''
    }${showVal ? `<text class="val" x="${cx}" y="${y(v) - 7}" text-anchor="middle">${fmt(v)}</text>` : ''}</g>`;
  });
  const last = counts[n - 1] ?? 0;
  const maxDay = days[maxIdx] ?? today;
  const best = maxDay === today ? 'hoje' : `${WEEK_LONG[weekday(maxDay)]} ${dayNum(maxDay)}`;
  const aria =
    max === 0
      ? `${name} por dia nos últimos ${n} dias: nenhum no período.`
      : `${name} por dia nos últimos ${n} dias. O maior foi ${best}, com ${fmt(max)}. Hoje, ${fmt(last)}.`;
  // Só números e rótulos fixos entram no SVG; o nome do evento vai escapado no aria-label.
  return html`<svg viewBox="0 0 ${W} 210" width="100%" role="img" aria-label="${aria}">${raw(grid.join(''))}${raw(cols.join(''))}</svg>`;
}

// ---------- Status ----------

const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;
const tag = (id: Ic, t: string, title?: string) =>
  html`<span class="ok2"${title ? html` title="${title}"` : ''}>${ic(id)}${t}</span>`;

/** Plataformas que só enviam pelo navegador (o painel só sabe o que o script confirmou em `browser_fired`). */
const BROWSER_KINDS: readonly PlatformKind[] = ['ga4', 'google_ads', 'openai'];
export type BrowserVia = 'navegador' | 'automatico' | 'remarketing';
const VIA: Record<BrowserVia, { text: string; title: string }> = {
  navegador: { text: 'pelo navegador', title: 'Enviado pelo navegador da pessoa; o painel não recebe confirmação' },
  automatico: { text: 'automático', title: 'O GA4 registra a visita sozinho' },
  remarketing: { text: 'remarketing', title: 'Visitas vão para o Google Ads só como remarketing; conversão é nos outros eventos' },
};

/**
 * Pela config publicada ATUAL: a plataforma de navegador recebe este evento? Na Visita, o GA4 registra sozinho e o
 * Google Ads só faz remarketing (se o cliente tem a plataforma). null = sem destino daquela plataforma no evento.
 */
export function browserVia(c: ClientDetail, key: string, kind: PlatformKind): BrowserVia | null {
  if (!BROWSER_KINDS.includes(kind) || !activeKinds(c.platforms).includes(kind)) return null;
  if (key === VISIT_KEY && kind === 'ga4') return 'automatico';
  if (key === VISIT_KEY && kind === 'google_ads') return 'remarketing';
  return c.eventList.find((e) => e.key === key)?.destinations[kind]?.enabled ? 'navegador' : null;
}

/**
 * Célula de uma plataforma na tabela: aceito / disparou / 1 de 2 falhou / não envia. Sem `browser_fired` no evento
 * (primeira página da visita, eventos antigos), as plataformas de navegador seguem a config: "pelo navegador".
 */
export function platformCell(e: RecentEvent, kind: PlatformKind, client?: ClientDetail): H | string {
  const fired = (e.fired ?? []).includes(kind);
  const knowsFired = (e.fired ?? []).length > 0;
  const server = kind === 'meta' ? (e.meta ?? 'none') : kind === 'ga4' ? (e.ga4 ?? 'none') : 'none';
  if (kind === 'meta' && e.metaCount && e.metaCount.total > 1 && e.metaCount.failed > 0) {
    const { total, failed } = e.metaCount;
    return tag('i-erro', failed === total ? `${total} de ${total} falharam` : `${failed} de ${total} ${failed === 1 ? 'falhou' : 'falharam'}`);
  }
  if (server === 'sent') return tag('i-ok', 'aceito');
  if (server === 'failed') return tag('i-erro', 'falhou');
  if (server === 'pending') return tag('i-fila', 'na fila');
  if (fired) return tag('i-nav', 'disparou');
  if (server === 'skipped') return html`<span class="mudo">pulado (teste)</span>`;
  const via = !knowsFired && client ? browserVia(client, e.name, kind) : null;
  if (via) return tag('i-nav', VIA[via].text, VIA[via].title);
  return html`<span class="mudo">não envia</span>`;
}

// ---------- Erros: explicação simples ----------

/** O que a plataforma disse (em português, quando conhecido) e o que fazer. Mensagem original: até 200 caracteres. */
export function explainFailure(f: Pick<Failure, 'kind' | 'message' | 'lastStatus'>): { said: string; todo: string } {
  let msg = f.message;
  let code: number | null = null;
  try {
    const j = JSON.parse(f.message) as { error?: { message?: unknown; code?: unknown } };
    if (typeof j.error?.message === 'string') msg = j.error.message;
    if (typeof j.error?.code === 'number') code = j.error.code;
  } catch {
    const m = /"code"\s*:\s*(\d+)/.exec(f.message);
    if (m) code = Number(m[1]);
  }
  const low = f.message.toLowerCase();
  if (f.kind === 'meta') {
    if (code === 190 || low.includes('expired') || low.includes('invalid oauth')) {
      return { said: 'token expirado ou inválido', todo: 'Gere um token novo no Gerenciador de Eventos e atualize em Plataformas.' };
    }
    if (code === 200 || code === 10 || low.includes('permission')) {
      return { said: 'o token não tem permissão para este pixel', todo: 'Gere um token com acesso a este pixel e atualize em Plataformas.' };
    }
    if (low.includes('does not exist') || low.includes('invalid pixel')) {
      return { said: 'o ID do Pixel não existe ou foi digitado errado', todo: 'Confira o ID do Pixel em Plataformas.' };
    }
  }
  // GA4: só é problema de chave quando o Google recusa a credencial; o resto mostra a mensagem original.
  if (f.kind === 'ga4' && (f.lastStatus === 401 || f.lastStatus === 403 || /api[_ ]secret|unauthorized|unauthenticated|forbidden|permission/.test(low))) {
    return { said: 'a chave secreta do GA4 foi recusada', todo: 'Crie uma chave secreta nova no GA4 e atualize em Plataformas.' };
  }
  const original = msg.trim().slice(0, 200) || (f.lastStatus ? `erro ${f.lastStatus}` : 'erro sem detalhes');
  return { said: original, todo: '' };
}

// ---------- Página ----------

type Ctx = { client: ClientDetail; summary: Summary; events: RecentEvent[]; period: Period; selected: string; range: ReturnType<typeof periodRange>; now: number; deleteError?: string | undefined };

function filters(base: string, period: Period, sel: string): H {
  return html`<nav class="filtros" aria-label="Período">${PERIODS.map(
    (p) => html`<a class="filtro" href="${base}?p=${p.key}&amp;e=${encodeURIComponent(sel)}"${p.key === period ? raw(' aria-current="page"') : ''}>${p.label}</a>`,
  )}</nav>`;
}

function tiles(x: Ctx): H {
  const { client, summary } = x;
  const total = (k: string) => summary.events.get(k)?.received ?? 0;
  const extra = [...summary.events.entries()]
    .filter(([k, v]) => !(STANDARD as readonly string[]).includes(k) && v.received > 0)
    .sort((a, b) => b[1].received - a[1].received)[0]?.[0];
  // Ordem do desenho: Visitas, Leads, Contatos WhatsApp, o evento extra, Compras.
  const keys = ['page_view', 'lead', 'whatsapp', ...(extra ? [extra] : []), 'purchase'];
  const empty = [...summary.events.values()].every((v) => v.received === 0);
  return html`<div class="tiles">${keys.map(
    (k) => html`<div class="stat"><div class="v">${fmt(total(k))}</div><div class="r">${pluralName(client, k)}</div></div>`,
  )}</div>
${empty ? html`<p class="vazio">Nenhum evento neste período. Instale a linha do script${canTest(client) ? ' ou use Testar agora' : ' no site do cliente'}.</p>` : ''}`;
}

function chartCard(x: Ctx): H | string {
  if (x.period === 'hoje') return ''; // uma coluna só não diz nada: em "Hoje" ficam só os totais
  const name = pluralName(x.client, x.selected);
  const byDay = x.summary.events.get(x.selected)?.byDay ?? new Map<string, number>();
  const counts = x.range.days.map((d) => byDay.get(d) ?? 0);
  const today = x.range.days[x.range.days.length - 1] ?? '';
  return html`<section class="pcard">
  <h2>${name} por dia</h2>
  <div class="viz">${chartSvg(name, x.range.days, counts, today)}</div>
  <details><summary>Ver os números em tabela</summary>
    <table class="events"><thead><tr><th scope="col">Dia</th><th scope="col">${name}</th></tr></thead>
    <tbody>${x.range.days.map((d, i) => html`<tr><td>${dayLabel(d, today)}${d === today ? '' : `/${d.slice(5, 7)}`}</td><td>${fmt(counts[i] ?? 0)}</td></tr>`)}</tbody></table>
  </details>
</section>`;
}

/** Abas: eventos com registro no período, na ordem do desenho (Lead, Visita, Contato WhatsApp, Compra) e depois os outros. */
function tabKeys(s: Summary): string[] {
  const order = ['lead', 'page_view', 'whatsapp', 'purchase'];
  const keys = [...s.events.entries()].filter(([, v]) => v.received > 0);
  const rank = (k: string) => (order.includes(k) ? order.indexOf(k) : order.length);
  return keys.sort((a, b) => rank(a[0]) - rank(b[0]) || b[1].received - a[1].received).map(([k]) => k);
}

type Node = { kind: string; name: string; sent?: number; failed?: number; pending?: number; fired?: number; viaBrowser?: boolean };

const NODE_H = 44;
const NODE_GAP = 10;

function flowLines(nodes: Node[]): H {
  const tot = nodes.length * NODE_H + (nodes.length - 1) * NODE_GAP;
  const h = Math.max(232, tot);
  const mid = h / 2;
  const first = (h - tot) / 2 + NODE_H / 2;
  const paths = nodes.map((nd, i) => {
    const yy = first + i * (NODE_H + NODE_GAP);
    return `<path d="M0,${mid} C60,${mid} 60,${yy} 120,${yy}" fill="none" stroke="${nd.failed ? '#dc3c3d' : '#C5CEDB'}" stroke-width="2"/>`;
  });
  return html`<svg class="linhas" viewBox="0 0 120 ${h}" width="120" height="${h}" aria-hidden="true" focusable="false">${raw(paths.join(''))}</svg>`;
}

function nodeHtml(nd: Node): H {
  const st: H[] = [];
  if (nd.viaBrowser) {
    st.push(html`<span class="st2" title="${VIA.navegador.title}">${ic('i-nav')}enviado pelo navegador${nd.fired ? ` · ${plural(nd.fired, 'confirmado', 'confirmados')}` : ''}</span>`);
  } else if (nd.fired !== undefined) st.push(html`<span class="st2">${ic('i-nav')}${plural(nd.fired, 'disparo', 'disparos')}</span>`);
  else {
    st.push(html`<span class="st2">${ic('i-ok')}${plural(nd.sent ?? 0, 'aceito', 'aceitos')}</span>`);
    if (nd.failed) st.push(html`<span class="st2">${ic('i-erro')}${plural(nd.failed, 'falhou', 'falharam')}</span>`);
    if (nd.pending) st.push(html`<span class="st2">${ic('i-fila')}${fmt(nd.pending)} na fila</span>`);
  }
  return html`<div class="dnode${nd.failed ? ' erro' : ''}"><img src="${logoSrc(nd.kind)}" alt="" width="20" height="20"><span class="dn">${nd.name}</span><span class="sts">${st}</span></div>`;
}

function flowCard(x: Ctx, base: string): H {
  const { client, summary, selected, period } = x;
  const keys = tabKeys(summary);
  const server = summary.server.get(selected) ?? [];
  const nodes: Node[] = server.map((d) => ({ kind: d.kind, name: destName(d.kind, d.label), sent: d.sent, failed: d.failed, pending: d.pending }));
  const serverKinds = new Set(server.map((d) => d.kind));
  const received = summary.events.get(selected)?.received ?? 0;
  // Navegador: GA4 (eventos do site), Google Ads e OpenAI. A Meta aparece pela resposta do servidor.
  // Disparos confirmados (browser_fired) menos que os recebidos e a config liga a plataforma: "enviado pelo navegador".
  const confirmed = new Map((summary.browser.get(selected) ?? []).map((b) => [b.kind, b.fired]));
  for (const kind of ['ga4', 'google_ads', 'meta', 'openai']) {
    if (serverKinds.has(kind)) continue;
    const fired = confirmed.get(kind) ?? 0;
    const via = browserVia(client, selected, kind as PlatformKind);
    if (!via && !confirmed.has(kind)) continue;
    nodes.push({ kind, name: PLATFORM_NAME[kind] ?? kind, fired, viaBrowser: via !== null && fired < received });
  }
  const body =
    keys.length === 0
      ? html`<p class="vazio">Nada chegou do site neste período.</p>`
      : html`<div class="abas">${keys.map(
          (k) =>
            html`<a class="aba" href="${base}?p=${period}&amp;e=${encodeURIComponent(k)}#para-onde-foi"${k === selected ? raw(' aria-current="true"') : ''}>${singularName(client, k)}</a>`,
        )}</div>
<div class="fluxo">
  <div class="origem"><div class="r">Recebidos do site</div><div class="v">${fmt(received)}</div><div class="n">${singularName(client, selected)}</div></div>
  ${nodes.length ? flowLines(nodes) : html`<span></span>`}
  <div class="dests">${nodes.length ? nodes.map(nodeHtml) : html`<p class="ajuda">Este evento não foi enviado para nenhuma plataforma.</p>`}</div>
</div>`;
  return html`<section class="pcard" id="para-onde-foi">
  <h2>Para onde foi</h2>
  ${body}
  <p class="ajuda">No GA4, no Google Ads e na OpenAI o envio é feito pelo navegador da pessoa. "Disparou" = o script confirmou. "Pelo navegador" = enviado sem confirmação (acontece na primeira página de cada visita). Na Meta o painel mostra a resposta da própria Meta.</p>
</section>`;
}

function errorsCard(x: Ctx, base: string): H {
  const { client, summary, now, period, selected } = x;
  const items = summary.failures.map((f) => {
    const own = UUID_RE.test(f.destinationId) && client.platforms.some((p) => p.id === f.destinationId);
    const ev = SINGULAR[f.eventKey] ?? { name: customName(client, f.eventKey), fem: false };
    const by = f.kind === 'ga4' ? 'pelo GA4' : `pela ${PLATFORM_NAME[f.kind] ?? f.kind}`;
    const times = f.count === 1 ? '1 vez' : `${fmt(f.count)} vezes`;
    const when = whenText(f.lastAt, now);
    const ex = explainFailure(f);
    const who = f.kind === 'ga4' ? 'O Google respondeu' : `A ${PLATFORM_NAME[f.kind] ?? 'plataforma'} respondeu`;
    const edit = `${sectionHref(client.id, 'plataformas')}/${f.destinationId}/editar#p-${f.destinationId}`;
    return html`<div class="erro-l">${ic('i-erro')}<div><b>${ev.name} não ${ev.fem ? 'aceita' : 'aceito'} ${by}${shownLabel(f.kind, f.label) ? ` (${shownLabel(f.kind, f.label)})` : ''}</b> · ${times}${
      when ? `, ${f.count === 1 ? '' : 'última '}${when}` : ''
    }<div class="quando">${who} "${ex.said}".${ex.todo ? ` ${ex.todo}` : ''}</div></div>${
      own
        ? html`<div class="acoes"><a class="btn-mini" href="${edit}">${f.kind === 'ga4' ? 'Atualizar chave' : 'Atualizar token'}</a><form method="post" action="${base}/reenviar"><input type="hidden" name="destination_id" value="${f.destinationId}"><input type="hidden" name="p" value="${period}"><input type="hidden" name="e" value="${selected}"><button class="btn-mini" title="Reenvia todas as falhas desta plataforma no período">Reenviar as falhas</button></form></div>`
        : html`<span></span>`
    }</div>`;
  });
  return html`<section class="pcard" id="erros">
  <h2>Erros de disparo</h2>
  ${items.length ? items : html`<p class="ajuda">Nenhum erro no período.</p>`}
</section>`;
}

/** Caminho da página; com mais de um site no cliente, "dominio/caminho" (ex.: exemplo.com.br/contato). */
export function pagePath(url: string | undefined, withDomain = false): string {
  if (!url) return '—';
  try {
    const u = new URL(url);
    const path = u.pathname.slice(0, 80) || '/';
    return withDomain ? `${u.hostname.replace(/^www\./, '')}${path}` : path;
  } catch {
    return url.slice(0, 80);
  }
}

function lastEventsCard(x: Ctx): H {
  const { client, events, now } = x;
  const kinds = activeKinds(client.platforms);
  const multi = clientSites(client).filter((x) => !x.replaces).length > 1; // endereço novo de uma troca não é outro site
  const today = ymd(now);
  const hora = (iso: string) => {
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return '—';
    const d = ymd(t);
    return `${d === today ? '' : `${d.slice(8, 10)}/${d.slice(5, 7)} `}${hmFmt.format(new Date(t))}`;
  };
  return html`<section class="pcard">
  <h2>Últimos eventos</h2>
  ${events.length === 0
    ? html`<p class="ajuda">Nenhum evento ainda.</p>`
    : html`<div class="table-wrap"><table class="events ultimos">
  <thead><tr><th scope="col">Hora</th><th scope="col">Evento</th><th scope="col">Página</th>${kinds.map((k) => html`<th scope="col">${PLATFORM_NAME[k]}</th>`)}</tr></thead>
  <tbody>${events.slice(0, 20).map(
    (e) => html`<tr><td>${hora(e.time)}</td><td>${singularName(client, e.name)}</td><td class="pag">${pagePath(e.page, multi)}</td>${kinds.map((k) => html`<td>${platformCell(e, k, client)}</td>`)}</tr>`,
  )}</tbody>
</table></div>`}
</section>`;
}

/** Cliente que ainda não recebeu nenhum evento: o que fazer primeiro (no lugar dos antigos "Primeiros passos"). */
function firstSteps(c: ClientDetail): H {
  return html`<div class="banner is-warn comecar" role="status"><span>Este cliente ainda não recebeu nenhum evento. <a href="${sectionHref(c.id, 'instalacao')}">Instale a linha do script</a> · <a href="${sectionHref(c.id, 'plataformas')}">Cadastre as plataformas</a></span></div>`;
}

export function acompanhamentoBody(x: Ctx): H {
  const base = sectionHref(x.client.id, 'acompanhamento');
  return html`<div class="acomp" data-ao-vivo="acompanhamento">${SPRITE}
${x.events.length === 0 ? firstSteps(x.client) : ''}${testCodeWarning(x.client)}
<div class="plat-top"><div><h2>Acompanhamento</h2><p class="lead">O que chegou do site e para onde foi. Se algo falhar, aparece aqui.</p></div></div>
${filters(base, x.period, x.selected)}
${tiles(x)}
${chartCard(x)}
${flowCard(x, base)}
${errorsCard(x, base)}
${lastEventsCard(x)}
${dangerZone(x.client, x.deleteError)}
</div>`;
}

/** Evento escolhido (`?e=`): o pedido, se teve registro; senão Lead se teve; senão o primeiro com registro; senão Lead. */
export function selectEvent(s: Summary, wanted: string | undefined): string {
  const keys = tabKeys(s);
  if (wanted && EVENT_KEY_RE.test(wanted) && keys.includes(wanted)) return wanted;
  if (keys.includes('lead')) return 'lead';
  return keys[0] ?? 'lead';
}

function retryFlash(v: string | undefined): Flash {
  if (!v || !/^\d{1,9}$/.test(v)) return null;
  const n = Number(v);
  if (n === 0) return { kind: 'warn', text: 'Nenhum evento voltou para a fila: as falhas já tinham sido reenviadas.' };
  return { kind: 'ok', text: n === 1 ? '1 evento voltou para a fila.' : `${fmt(n)} eventos voltaram para a fila.` };
}

// ---------- Rotas ----------

export function mountAcompanhamento(
  app: Hono<AppEnv>,
  o: { now: () => number; loadNav: (c: C, at: NavCtx['at']) => Promise<{ nav: NavCtx }>; testOrigin: (env: Env) => string },
): { show: (c: C, client: ClientDetail, errors: DetailErrors) => Promise<Response> } {
  const clientNotFound = (c: C) => c.html(messagePage('Cliente não encontrado', 'Ele pode ter sido excluído.', true), 404);

  // JS do "ao vivo" (Sinal e Acompanhamento): só para quem está logado, como as telas que o usam.
  app.get(AO_VIVO_JS_PATH, (c) => {
    c.header('Content-Type', 'application/javascript; charset=utf-8');
    c.header('Cache-Control', 'private, max-age=300');
    return c.body(AO_VIVO_JS);
  });

  /** Monta a tela (sempre com o client_id da URL, já validado). `errors.delete` = erro do Excluir cliente (422). */
  async function render(c: C, id: string, known: ClientDetail | null, errors: DetailErrors): Promise<Response> {
    const { data, motorHost } = c.var.deps;
    if (!data.panelSummary) throw new Error('panel_summary_missing');
    const now = o.now();
    const period = parsePeriod(c.req.query('p'));
    const range = periodRange(period, now);
    const [client, { nav }, events, raw] = await Promise.all([
      known ?? data.getClient(id),
      o.loadNav(c, { page: 'cliente', id, section: 'acompanhamento' }),
      data.recentEvents(id, 20),
      data.panelSummary(id, range.from, range.to),
    ]);
    if (!client) return clientNotFound(c);
    const summary = parseSummary(raw);
    const selected = selectEvent(summary, c.req.query('e'));
    const view: ClientView = {
      nav,
      client,
      events,
      now,
      motorHost,
      testOrigin: o.testOrigin(c.env),
      flash: retryFlash(c.req.query('reenviados')),
      errors,
      page: acompanhamentoBody({ client, summary, events, period, selected, range, now, deleteError: errors.delete }),
    };
    return c.html(SECTION_PAGES.acompanhamento(view), errors.delete ? 422 : 200);
  }

  app.get('/clientes/:id/acompanhamento', async (c) => {
    const id = c.req.param('id') ?? '';
    if (!UUID_RE.test(id)) return clientNotFound(c);
    return render(c, id, null, {});
  });

  app.post('/clientes/:id/acompanhamento/reenviar', async (c) => {
    const id = c.req.param('id') ?? '';
    if (!UUID_RE.test(id)) return clientNotFound(c);
    const { data } = c.var.deps;
    if (!data.retryDeliveries) throw new Error('retry_missing');
    const body = await c.req.parseBody();
    const field = (k: string) => (typeof body[k] === 'string' ? (body[k] as string) : '');
    const destinationId = field('destination_id');
    const client = await data.getClient(id);
    if (!client) return clientNotFound(c);
    // O destino tem de ser deste cliente (o da URL); outro cliente ou id inválido = 404.
    const dest = UUID_RE.test(destinationId) ? client.platforms.find((p) => p.id === destinationId) : undefined;
    if (!dest) return c.html(messagePage('Plataforma não encontrada', 'Ela pode ter sido removida.', true), 404);
    const period = parsePeriod(field('p'));
    const e = field('e');
    const n = await data.retryDeliveries(client.id, dest.id, periodRange(period, o.now()).from);
    const back = `${sectionHref(client.id, 'acompanhamento')}?p=${period}${EVENT_KEY_RE.test(e) ? `&e=${encodeURIComponent(e)}` : ''}&reenviados=${n}`;
    return c.redirect(back, 302);
  });

  return { show: (c, client, errors) => render(c, client.id, client, errors) };
}
