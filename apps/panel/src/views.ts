import { html, raw } from 'hono/html';
import {
  activeKinds,
  adsSendToOptions,
  buildScriptTag,
  CONFIG_INVALID,
  hasAdvancedPages,
  isAutoHostname,
  describeWhen,
  eventDisplayName,
  eventToForm,
  META_STANDARD_EVENTS,
  metaIsCustom,
  newEventForm,
  PLATFORM_NAMES,
  siteRootDomain,
  TRIGGER_CHOICES,
  TRIGGER_LABELS,
  VISIT_KEY,
  webhookUrl,
  type AdsConversion,
  type CheckResult,
  type ClientPlatform,
  type EventDefinition,
  type EventFormValues,
  type Platform,
  type PlatformKind,
  type TriggerChoice,
  type WhenPart,
} from '@tk/admin';
import { AO_VIVO_JS_PATH } from './ao-vivo-js';
import { EVENTOS_JS_PATH } from './eventos-js';
import type { ClientDetail, ClientSite, ClientSummary, RecentEvent } from './deps';
import type { EventStatus } from './status';
import { PANEL_CSS_PATH } from './styles';

type H = ReturnType<typeof html>;
export type Flash = { kind: 'ok' | 'error' | 'warn'; text: string } | null;

/** Tailwind Play CDN 3.4.17 servido pelo próprio painel (cdn.tailwindcss.com não manda CORS, então não aceita SRI). */
export const TAILWIND_PATH = '/vendor/tailwind-3.4.17.js';
/** SHA-384 de https://cdn.tailwindcss.com/3.4.17 (= public/vendor/tailwind-3.4.17.js). */
export const TAILWIND_SRI = 'sha384-igm5BeiBt36UU4gqwWS7imYmelpTsZlQ45FZf+XBn9MuJbn4nQr7yx1yFydocC/K';

/** Nome do produto no painel: troque aqui para usar a sua marca. */
export const PRODUCT_NAME = 'Traqueamento';
export const PRODUCT = { name: PRODUCT_NAME, tagline: 'Painel' };

/** Modos que o cadastro oferece: o automático (padrão, nada fora do painel) e o Completo. */
export type NewClientMode = 'auto' | 'completo';
export const NEW_CLIENT_MODES: Record<NewClientMode, { label: string; help: string }> = {
  auto: {
    label: 'Automático',
    help: 'Padrão. Sem mexer em DNS: funciona com o domínio do cliente em qualquer lugar. No Safari a medição pode durar menos.',
  },
  completo: {
    label: 'Completo',
    help: 'Melhor precisão. Exige o domínio do cliente na conta da Cloudflare de quem instalou o sistema e o comando pnpm dominio para ligar o endereço.',
  },
};

/** Nome do modo de um site (os registros antigos em CNAME e Sem DNS aparecem com o nome que têm). */
export function modeLabel(x: Pick<ClientSite, 'hostname' | 'mode'>): string {
  if (isAutoHostname(x.hostname)) return 'Automático';
  return x.mode === 'completo' ? 'Completo' : x.mode === 'sem_dns' ? 'Sem DNS' : x.mode === 'cname' ? 'CNAME' : '';
}

/** Onde o script está, para mostrar: "endereço automático" ou o hostname. */
export function hostLabel(hostname: string): string {
  return isAutoHostname(hostname) ? 'endereço automático' : hostname;
}

// ---------- Ícones (Lucide, MIT) ----------

const ICONS = {
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  list: '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>',
  flask: '<path d="M10 2v7.527a2 2 0 0 1-.211.896L4.72 20.55a1 1 0 0 0 .9 1.45h12.76a1 1 0 0 0 .9-1.45l-5.069-10.127A2 2 0 0 1 14 9.527V2"/><path d="M8.5 2h7"/><path d="M7 16h10"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  x: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  minus: '<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/>',
  menu: '<line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="18" y2="18"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  alert: '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
  key: '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5"/>',
  cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
} as const;
type IconName = keyof typeof ICONS;

function icon(name: IconName, cls = ''): H {
  return html`<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${raw(ICONS[name])}</svg>`;
}

// ---------- Estrutura ----------

function head(title: string): H {
  return html`<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} | ${PRODUCT.name} ${PRODUCT.tagline}</title>
<link rel="preload" href="/vendor/fonts/albert-sans-400.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/vendor/fonts/albert-sans-600.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${PANEL_CSS_PATH}">
<script src="${TAILWIND_PATH}" integrity="${TAILWIND_SRI}"></script>
<script src="/app.js" defer></script>`;
}

/** Telas sem barra lateral (entrar, mensagens): cartão pequeno no centro. */
export function layout(title: string, body: H): H {
  return html`<!doctype html>
<html lang="pt-BR">
<head>
${head(title)}
</head>
<body class="app center">
<main class="narrow">
  <a class="brand-dark" href="/"><b>${PRODUCT.name}</b><span>${PRODUCT.tagline}</span></a>
  ${body}
</main>
</body>
</html>`;
}

export type Health = 'live' | 'idle' | 'failed';
export type NavClient = { id: string; name: string; health: Health };
export type Section = 'plataformas' | 'instalacao' | 'webhooks' | 'eventos' | 'acompanhamento';
export type NavCtx = {
  clients: NavClient[];
  email: string;
  /** Onde o usuário está: a lista, o cadastro ou uma seção de um cliente. */
  at: { page: 'lista' } | { page: 'novo' } | { page: 'geral' } | { page: 'cliente'; id: string; section: Section };
};

const HEALTH_TEXT: Record<Health, string> = {
  live: 'recebendo eventos nas últimas 24 horas',
  idle: 'sem eventos nas últimas 24 horas',
  failed: 'o último evento falhou ao ser entregue',
};

export const SECTIONS: { key: Section; label: string; path: string; icon: IconName }[] = [
  // Ordem do desenho aprovado. A antiga "Visão geral" (/clientes/:id) virou o Acompanhamento.
  { key: 'plataformas', label: 'Plataformas', path: '/plataformas', icon: 'key' },
  { key: 'eventos', label: 'Eventos', path: '/eventos', icon: 'list' },
  { key: 'acompanhamento', label: 'Acompanhamento', path: '/acompanhamento', icon: 'chart' },
  { key: 'instalacao', label: 'Instalação', path: '/instalacao', icon: 'code' },
  { key: 'webhooks', label: 'Webhooks', path: '/webhooks', icon: 'cart' },
];

export const sectionHref = (id: string, s: Section) => `/clientes/${id}${SECTIONS.find((x) => x.key === s)?.path ?? ''}`;

const cur = (on: boolean) => (on ? raw(' aria-current="page"') : '');

function navContent(nav: NavCtx): H {
  const at = nav.at;
  const items = nav.clients.map((cl) => {
    const open = at.page === 'cliente' && at.id === cl.id;
    return html`<li>
  <a class="nav-client" href="${sectionHref(cl.id, 'acompanhamento')}"${open ? raw(' aria-current="true"') : ''}>
    <span class="hdot ${cl.health}" title="${HEALTH_TEXT[cl.health]}"></span><span class="name">${cl.name}</span><span class="sr">, ${HEALTH_TEXT[cl.health]}</span>
  </a>
  ${open
    ? html`<ul class="sub-nav">${SECTIONS.map(
        (s) => html`<li><a href="${sectionHref(cl.id, s.key)}"${cur(at.section === s.key)}>${icon(s.icon)}${s.label}</a></li>`,
      )}</ul>`
    : ''}
</li>`;
  });
  return html`<nav class="nav" aria-label="Clientes">
  <a class="nav-label" href="/"${cur(at.page === 'lista')}>Clientes</a>
  <ul>${items}</ul>
  <a class="nav-new" href="/clientes/novo"${cur(at.page === 'novo')}>${icon('plus', 'i-sm')}Novo cliente</a>
</nav>
<div class="nav-foot">
  <a class="nav-geral" href="/geral"${cur(at.page === 'geral')}>Configurações gerais</a>
  <span class="who" title="${nav.email}">${nav.email}</span>
  <form method="post" action="/sair"><button>${icon('logout', 'i-sm')}Sair</button></form>
</div>`;
}

/** Telas com login: barra lateral fixa (no celular, barra no topo com menu). */
export function shell(title: string, nav: NavCtx, body: H): H {
  const brand = html`<a class="brand" href="/"><b>${PRODUCT.name}</b><span>${PRODUCT.tagline}</span></a>`;
  return html`<!doctype html>
<html lang="pt-BR">
<head>
${head(title)}
</head>
<body class="app">
<div class="shell">
  <header class="topbar">
    <div class="topbar-row">
      ${brand}
      <details class="menu">
        <summary>${icon('menu', 'i-sm')}Menu</summary>
        <div class="menu-panel">${navContent(nav)}</div>
      </details>
    </div>
  </header>
  <aside class="side">${brand}${navContent(nav)}</aside>
  <main class="main"><div class="content">${body}</div></main>
</div>
</body>
</html>`;
}

export function banner(flash: Flash): H | string {
  if (!flash) return '';
  const cls = flash.kind === 'ok' ? 'is-ok' : flash.kind === 'warn' ? 'is-warn' : 'is-error';
  return html`<div class="banner ${cls}" role="${flash.kind === 'ok' ? 'status' : 'alert'}">${icon(
    flash.kind === 'ok' ? 'check' : 'alert',
  )}<span>${flash.text}</span></div>`;
}

function fieldError(msg: string | undefined): H | string {
  return msg ? html`<span class="err">${msg}</span>` : '';
}

const invalid = (msg: string | undefined) => (msg ? raw(' aria-invalid="true"') : '');

// ---------- Entrar ----------

export function loginPage(opts: { error?: string; email?: string } = {}): H {
  return layout(
    'Entrar',
    html`<div class="card">
  <h1>Entrar</h1>
  <p class="muted small" style="margin-top:4px">Cadastro e acompanhamento dos clientes.</p>
  ${banner(opts.error ? { kind: 'error', text: opts.error } : null)}
  <form method="post" action="/entrar">
    <label class="field"><span class="lbl">E-mail</span>
      <input class="input" type="email" name="email" autocomplete="username" required value="${opts.email ?? ''}">
    </label>
    <label class="field"><span class="lbl">Senha</span>
      <input class="input" type="password" name="password" autocomplete="current-password" required>
    </label>
    <div class="actions"><button class="btn btn-block btn-lg">Entrar</button></div>
  </form>
</div>`,
  );
}

export function messagePage(title: string, text: string, _loggedIn = false): H {
  return layout(
    title,
    html`<div class="card">
  <h1>${title}</h1>
  <p class="muted" style="margin-top:8px">${text}</p>
  <div class="actions"><a class="btn btn-quiet" href="/">Voltar para Clientes</a></div>
</div>`,
  );
}

// ---------- Tempo ----------

const shortFmt = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });

const valid = (iso: string) => !Number.isNaN(new Date(iso).getTime());

/** "há 2 min", "há 3 h", "há 2 dias". */
export function ago(iso: string, now: number): string {
  if (!valid(iso)) return 'em horário desconhecido';
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'agora há pouco';
  const m = Math.round(s / 60);
  if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'há 1 dia' : `há ${d} dias`;
}

export const DAY_MS = 24 * 60 * 60 * 1000;

export function healthOf(last: RecentEvent | undefined, now: number): Health {
  if (!last) return 'idle';
  if (last.status === 'failed') return 'failed';
  return valid(last.time) && now - new Date(last.time).getTime() < DAY_MS ? 'live' : 'idle';
}

// ---------- Status de entrega ----------

const STATUS: Record<EventStatus, { text: string; long: string; cls: string; icon: IconName }> = {
  sent: { text: 'enviado', long: 'enviado', cls: 'st-sent', icon: 'check' },
  failed: { text: 'falhou', long: 'falhou ao enviar', cls: 'st-failed', icon: 'x' },
  pending: { text: 'na fila', long: 'na fila para envio', cls: 'st-pending', icon: 'clock' },
  skipped: { text: 'pulado (sem código de teste)', long: 'pulado (sem código de teste)', cls: 'st-other', icon: 'minus' },
  none: { text: 'sem envio', long: 'sem envio', cls: 'st-other', icon: 'minus' },
};

/** Nome do evento para leigos: chaves da config (page_view, lead) e a compra dos webhooks. */
export function eventLabel(name: string): string {
  const map: Record<string, string> = { page_view: 'PageView', pageview: 'PageView', lead: 'Lead', whatsapp: 'Contato (WhatsApp)', purchase: 'Compra' };
  return map[name.toLowerCase()] ?? name;
}

// ---------- Lista de clientes ----------

export type ClientRow = ClientSummary & { last: RecentEvent | undefined };

export function clientsPage(nav: NavCtx, clients: ClientRow[], flash: Flash, now: number): H {
  const rows = clients.map((c) => {
    const h = healthOf(c.last, now);
    const state = !c.last
      ? 'Nenhum evento ainda'
      : h === 'failed'
        ? `Último evento falhou, ${ago(c.last.time, now)}`
        : `Último evento ${ago(c.last.time, now)}`;
    return html`<li><a class="client-row" href="/clientes/${c.id}">
  <span class="hdot ${h}" aria-hidden="true"></span>
  <span><b>${c.name}</b><br><span class="host">${c.hostname ? hostLabel(c.hostname) : 'sem domínio de traqueamento'}</span></span>
  <span class="state ${h === 'failed' ? 'bad' : ''}">${state}</span>
</a></li>`;
  });
  return shell(
    'Clientes',
    nav,
    html`<h1 class="h-page">Clientes</h1>
${banner(flash)}
<div class="surface">
${clients.length === 0
  ? html`<div class="empty">
  <h2>Nenhum cliente ainda</h2>
  <p>Cadastre o primeiro cliente com o site, o Pixel e o token da Meta. Em seguida o painel mostra a linha do script para colar no site.</p>
  <a class="btn btn-lg" href="/clientes/novo">${icon('plus', 'i-sm')}Novo cliente</a>
</div>`
  : html`<ul class="client-list">${rows}</ul>`}
</div>`,
  );
}

// ---------- Novo cliente ----------

export type NewClientValues = {
  name: string;
  site: string;
  pixelId: string;
  testEventCode: string;
  // Configuração avançada: vazio = derivado do site
  hostname: string;
  origins: string;
  mode: string;
  leadFormSelector: string;
  leadPageContains: string;
  /** "manual" (formulário de sempre) ou "ia" (cria e já analisa o site). */
  modo?: 'manual' | 'ia' | undefined;
  /** Opção IA: ler o GTM instalado na página (padrão: marcado). */
  readGtm?: boolean | undefined;
};

export const EMPTY_NEW_CLIENT: NewClientValues = {
  name: '',
  site: '',
  pixelId: '',
  testEventCode: '',
  hostname: '',
  origins: '',
  mode: '',
  leadFormSelector: '',
  leadPageContains: '',
};

const ADVANCED_TEXT_FIELDS = ['hostname', 'origins', 'leadFormSelector', 'leadPageContains'] as const;

/** Escolha "Cadastrar manualmente" / "Configurar com IA". Sem chave de IA salva, a opção IA fica desligada. */
function newClientChoice(v: NewClientValues, aiReady: boolean, error?: string): H {
  const ia = v.modo === 'ia' && aiReady;
  return html`<fieldset class="field">
    <legend class="lbl">Como cadastrar</legend>
    <div class="modes">
      <label class="mode"><input type="radio" name="modo" value="manual"${ia ? '' : raw(' checked')}><span><b>Cadastrar manualmente</b>Você informa o Pixel da Meta (se houver) e cadastra o resto em Plataformas.</span></label>
      <label class="mode${aiReady ? '' : ' off'}"><input type="radio" name="modo" value="ia"${ia ? raw(' checked') : ''}${aiReady ? '' : raw(' disabled')}><span><b>Configurar com IA: ler o site e sugerir tudo</b>${aiReady
        ? 'Cria o cliente, lê a página inicial do site e mostra as plataformas e os eventos encontrados. Você aprova um por um.'
        : html`<a href="/geral">Cole a sua chave em Configurações gerais</a> para usar esta opção.`}</span></label>
    </div>
    ${fieldError(error)}
  </fieldset>`;
}

/** O token nunca é devolvido no formulário: se houver erro, o usuário digita de novo. */
export function newClientPage(nav: NavCtx, v: NewClientValues, errors: Record<string, string>, flash: Flash, aiReady = false): H {
  const modeValue = v.mode || 'auto';
  const modes = (Object.keys(NEW_CLIENT_MODES) as NewClientMode[]).map((m) => {
    const info = NEW_CLIENT_MODES[m];
    return html`<label class="mode">
  <input type="radio" name="mode" value="${m}" ${modeValue === m ? 'checked' : ''}>
  <span><b>${info.label}</b>${info.help}</span>
</label>`;
  });
  const hasErrors = Object.keys(errors).length > 0;
  const openAdvanced =
    Boolean(errors.mode) || modeValue !== 'auto' || ADVANCED_TEXT_FIELDS.some((k) => Boolean(errors[k]) || v[k] !== '');
  return shell(
    'Novo cliente',
    nav,
    html`<h1 class="h-page">Novo cliente</h1>
<p class="lead" style="margin-top:6px">Nome e site e pronto. O painel monta o resto, publica e mostra a linha do script.</p>
${banner(flash)}
${hasErrors ? banner({ kind: 'error', text: v.modo === 'ia' ? 'Corrija os campos marcados.' : 'Corrija os campos marcados. Por segurança, digite o token de novo.' }) : ''}
<form method="post" action="/clientes/novo" enctype="multipart/form-data">
<div class="surface"><div class="section">
  <label class="field"><span class="lbl">Nome do cliente</span>
    <input class="input" name="name" required value="${v.name}" placeholder="Clínica Exemplo"${invalid(errors.name)}>
    ${fieldError(errors.name)}
  </label>
  <label class="field"><span class="lbl">Site do cliente</span>
    <input class="input" name="site" required value="${v.site}" placeholder="cliente.com.br" autocapitalize="off" spellcheck="false"${invalid(errors.site)}>
    <span class="help">Só o domínio, como aparece no navegador. Pode colar com https:// e www.</span>
    ${fieldError(errors.site)}
  </label>
  ${newClientChoice(v, aiReady, errors.modo)}
  <div class="so-ia">
    <label class="field"><span class="lbl">Arquivo exportado do GTM <span class="opt">(opcional)</span></span>
      <input class="input" type="file" name="gtm_file" accept=".json,application/json"${invalid(errors.gtm_file)}>
      <span class="help">No GTM: Admin → Exportar contêiner. Até 500 KB.</span>
      ${fieldError(errors.gtm_file)}
    </label>
    <label class="ia-check"><input type="checkbox" name="read_gtm" value="1"${v.readGtm === false ? '' : raw(' checked')}> Ler o GTM instalado na página, se houver</label>
  </div>
  <div class="so-manual">
  <p class="ajuda" style="margin:16px 0 12px">Deixe em branco se o cliente não usa Meta. Dá para adicionar depois em Plataformas.</p>
  <label class="field"><span class="lbl">ID do Pixel <span class="opt">(opcional)</span></span>
    <input class="input num" name="pixelId" inputmode="numeric" value="${v.pixelId}" placeholder="1234567890123456"${invalid(errors.pixelId)}>
    <span class="help">No Gerenciador de Eventos da Meta, é o número do conjunto de dados (Pixel).</span>
    ${fieldError(errors.pixelId)}
  </label>
  <label class="field"><span class="lbl">Token da API de Conversões <span class="opt">(opcional)</span></span>
    <input class="input" type="password" name="token" autocomplete="off" placeholder="EAA..."${invalid(errors.token)}>
    <span class="help">Fica guardado no cofre do banco. Depois de salvo, só aparecem o início, os 4 últimos caracteres e quando foi salvo.</span>
    ${fieldError(errors.token)}
  </label>
  <label class="field"><span class="lbl">Código de teste <span class="opt">(opcional)</span></span>
    <input class="input" name="testEventCode" value="${v.testEventCode}" placeholder="TEST12345"${invalid(errors.testEventCode)}>
    <span class="help warn">Use só para testar e apague depois. Com ele, os eventos aparecem em Testar eventos, no Gerenciador de Eventos, e continuam contando na Meta. Para testar sem misturar com campanhas, use um Pixel só de teste.</span>
    ${fieldError(errors.testEventCode)}
  </label>
  </div>
</div>
<div class="section">
  <details ${openAdvanced ? 'open' : ''}>
    <summary>Configuração avançada <span class="muted" style="font-weight:400">(em branco usa o padrão)</span></summary>
    <div style="margin-top:16px">
      <fieldset>
        <legend>Modo</legend>
        <div class="modes">${modes}</div>
        ${fieldError(errors.mode)}
      </fieldset>
      <label class="field" style="margin-top:18px"><span class="lbl">Domínio do traqueamento</span>
        <input class="input" name="hostname" value="${v.hostname}" placeholder="t.(site do cliente)" autocapitalize="off" spellcheck="false"${invalid(errors.hostname)}>
        <span class="help">Em branco: endereço automático, funciona com o domínio do cliente em qualquer lugar. Só preencha para usar o modo Completo.</span>
        ${fieldError(errors.hostname)}
      </label>
      <label class="field"><span class="lbl">Origens permitidas</span>
        <input class="input" name="origins" value="${v.origins}" placeholder="https://(site), https://www.(site)" autocapitalize="off" spellcheck="false"${invalid(errors.origins)}>
        <span class="help">Em branco: https://site e https://www.site. Preencha só se o site também abre por outro endereço (ex.: https://loja.cliente.com.br), separando por vírgula.</span>
        ${fieldError(errors.origins)}
      </label>
      <label class="field"><span class="lbl">Lead: seletor do formulário</span>
        <input class="input" name="leadFormSelector" value="${v.leadFormSelector}" placeholder="#form-contato"${invalid(errors.leadFormSelector)}>
        <span class="help">Em branco: qualquer formulário com e-mail ou telefone vira Lead. Para contar um formulário só, escreva # e o id dele (ex.: #form-contato). Para achar o id: clique com o botão direito no formulário, Inspecionar, e procure id= na linha &lt;form.</span>
        ${fieldError(errors.leadFormSelector)}
      </label>
      <label class="field"><span class="lbl">Lead: só nas páginas que contêm</span>
        <input class="input" name="leadPageContains" value="${v.leadPageContains}" placeholder="/contato"${invalid(errors.leadPageContains)}>
        <span class="help">Em branco: todas as páginas. Ex.: /contato.</span>
        ${fieldError(errors.leadPageContains)}
      </label>
    </div>
  </details>
</div></div>
<div class="actions">
  <button class="btn btn-lg so-manual">Criar e publicar</button>
  ${aiReady ? html`<button class="btn btn-lg btn-ia so-ia">Criar e analisar</button>` : ''}
  <a class="btn btn-quiet" href="/">Cancelar</a>
</div>
</form>`,
  );
}

// ---------- Página do cliente ----------

export type DetailErrors = { platforms?: string; lead?: string; simulate?: string; delete?: string; events?: string };
/** Resultado de "Testar conexão" e de "Simular compra", mostrado no bloco certo. */
export type Results = { simulate?: CheckResult };

export type ClientView = {
  nav: NavCtx;
  client: ClientDetail;
  /** Mais novo primeiro (até 20). */
  events: RecentEvent[];
  now: number;
  motorHost: string;
  testOrigin: string;
  flash: Flash;
  errors: DetailErrors;
  results?: Results;
  /** E-mail digitado em "Simular compra" (volta no campo). */
  simulateEmail?: string;
  /** Tela Plataformas: o que está aberto (galeria, formulário) e o resultado do Testar conexão. */
  ui?: PlatformsUi;
  /** Tela Eventos: lista, evento novo ou um evento aberto no editor. */
  eventsUi?: EventsUi;
  /** Tela Acompanhamento: corpo pronto (montado em acompanhamento.ts). */ page?: H;
  /** Instalação: "+ Adicionar site" com o que foi digitado e os erros (formulário aberto). */
  siteForm?: { values: { site: string; hostname: string }; errors: Record<string, string> };
  /** Instalação: cliente recém-criado (mostra os 3 passos no topo). */
  justCreated?: boolean;
  /** Instalação: "Trocar endereço" de um site (`from`) com o que foi digitado e o erro (formulário aberto). */
  swapForm?: { from: string; hostname: string; error: string };
};

const SIGNAL_SIZE = 20;
const COUNT_PLURAL = { sent: 'enviados', pending: 'na fila', failed: 'falharam' } as const;

function eventLine(e: RecentEvent): string {
  const t = valid(e.time) ? shortFmt.format(new Date(e.time)) : '';
  return `${eventLabel(e.name)}${t ? ` às ${t}` : ''}, ${STATUS[e.status].long}`;
}

const X_MARK = raw('<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3 3 9"/></svg>');

/** O "Sinal": os últimos 20 eventos em ordem de chegada (o mais novo à direita) e uma frase de status. */
function signal(v: ClientView): H {
  const { events, now, client } = v;
  const ordered = events.slice(0, SIGNAL_SIZE).reverse();
  const empty = Array.from({ length: SIGNAL_SIZE - ordered.length }, () => html`<li class="d-empty"></li>`);
  const dots = ordered.map((e, i) => {
    const cls = e.status === 'sent' ? 'd-sent' : e.status === 'pending' ? 'd-pending' : e.status === 'failed' ? 'd-failed' : 'd-other';
    const isNew = i === ordered.length - 1 ? ' d-new' : '';
    return html`<li class="${cls}${isNew}" title="${eventLine(e)}">${e.status === 'failed' ? X_MARK : ''}</li>`;
  });
  const last = events[0];
  const health = healthOf(last, now);
  let text: H;
  if (!last) {
    text = html`<p class="signal-text is-idle">Nenhum evento ainda. Instale a linha do script${canTest(client) ? ' ou use Testar agora' : ' no site do cliente'}.</p>`;
  } else if (health === 'failed') {
    text = html`<p class="signal-text is-failed">${icon('x', 'i-sm')}O último evento não foi entregue (${ago(last.time, now)}). Confira as Plataformas.</p>`;
  } else if (health === 'live') {
    text = html`<p class="signal-text">Recebendo eventos, o último ${ago(last.time, now)}.</p>`;
  } else {
    text = html`<p class="signal-text is-idle">Sem eventos nas últimas 24 horas. O último chegou ${ago(last.time, now)}.</p>`;
  }
  const counts = (['sent', 'pending', 'failed'] as const)
    .map((s) => [s, events.slice(0, SIGNAL_SIZE).filter((e) => e.status === s).length] as const)
    .filter(([, n]) => n > 0)
    .map(([s, n]) => `${n} ${n === 1 ? STATUS[s].text : COUNT_PLURAL[s]}`)
    .join(', ');
  return html`<div class="signal">
  <div class="signal-live" data-ao-vivo="sinal">
  <ol class="dots" aria-hidden="true">${empty}${dots}</ol>
  ${text}
  ${counts ? html`<span class="sr">Últimos ${Math.min(events.length, SIGNAL_SIZE)} eventos: ${counts}.</span>` : ''}
  </div>
  ${liveBar(now)}
</div>`;
}

const clockFmt = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', second: '2-digit' });

/**
 * "Atualizar" + hora + "Atualizar sozinho" (o /ao-vivo.js troca os blocos `data-ao-vivo` a cada 15 s).
 * Sem JS: "Atualizar" é um link para a própria página; o interruptor e o aviso de erro ficam escondidos.
 */
function liveBar(now: number): H {
  return html`<div class="ao-vivo" data-ao-vivo-barra>
    <a class="btn-mini" href="" data-atualizar>Atualizar</a>
    <span class="ao-vivo-hora" data-hora>Atualizado às ${clockFmt.format(new Date(now))}</span>
    <label class="ao-vivo-sozinho" data-sozinho hidden><input type="checkbox" checked> Atualizar sozinho</label>
    <span class="ao-vivo-erro" data-erro role="alert" hidden>Não foi possível atualizar. Recarregue a página.</span>
  </div>`;
}

/** Domínio do site a partir das origens permitidas (a primeira https:// que não é a página de teste). */
function originSite(origins: string[]): string | null {
  const o = origins.find((x) => x.startsWith('https://') && !x.includes('teste.')) ?? origins[0];
  return o ? o.replace(/^https?:\/\//, '') : null;
}

/** Site principal (o mais antigo): página de teste, "Testar agora" e "Testar este evento" usam este. */
function siteOf(c: ClientDetail): string | null {
  return originSite(c.allowedOrigins);
}

/** Sites do cliente, o principal primeiro (sem a lista: só o principal). */
export function clientSites(c: ClientDetail): ClientSite[] {
  if (c.sites?.length) return c.sites;
  return c.hostname ? [{ hostname: c.hostname, mode: c.mode, allowedOrigins: c.allowedOrigins }] : [];
}

/** Domínio de cada site do cliente, na mesma ordem (o principal primeiro). O endereço novo de uma troca não conta como outro site. */
export function clientDomains(c: ClientDetail): string[] {
  return clientSites(c)
    .filter((x) => !x.replaces)
    .map((x) => originSite(x.allowedOrigins) ?? x.hostname);
}

/** Instalação → Teste de um cliente sem Pixel da Meta: a página de teste abre sem código de teste. */
function noMetaTest(v: ClientView): H {
  return html`<p class="lead">${NO_META_TEST} ${realTestWarning(false)}</p>
    <ol class="steps">
      <li><span>Clique em <b>Testar agora</b>. Abre em outra aba.</span></li>
      <li><span>Preencha e envie o formulário da página de teste.</span></li>
      <li><span>Volte aqui: o Sinal mostra o PageView e o Lead.</span></li>
    </ol>
    <div class="actions">${testButton(v, 'btn')}</div>`;
}

function testButton(v: ClientView, cls = 'btn btn-lg'): H {
  return html`<a class="${cls}" href="${v.testOrigin}/teste/${v.client.id}" target="_blank" rel="noopener">${icon('external', 'i-sm')}Testar agora</a>`;
}

function clientHead(v: ClientView): H {
  const c = v.client;
  const site = siteOf(c);
  const domains = clientDomains(c);
  return html`<div class="page-head">
  <div>
    <h1>${c.name}</h1>
    <p class="where">${domains.length > 1
      ? html`<span>${domains.join(' · ')}</span>`
      : html`${site ? html`<span>${site}</span>` : ''}${c.hostname ? html`<span>Script em ${hostLabel(c.hostname)}</span>` : ''}`}</p>
  </div>
  ${canTest(c)
    ? testButton(v)
    : html`<a class="head-link" href="${sectionHref(c.id, 'plataformas')}">Adicione um código de teste</a>`}
</div>
${signal(v)}`;
}

/** Cliente com algum Pixel da Meta cadastrado (ligado ou não). */
export const hasMeta = (c: Pick<ClientDetail, 'platforms'>): boolean => c.platforms.some((p) => p.kind === 'meta');
/** A página de teste abre: com código de teste em todos os pixels da Meta, ou sem Pixel da Meta. */
export const canTest = (c: Pick<ClientDetail, 'platforms' | 'testEventCode'>): boolean => Boolean(c.testEventCode) || !hasMeta(c);
/** O teste é um evento de verdade: GA4 e Google Ads não têm marca de teste; a Meta conta mesmo com o código. */
export function realTestWarning(meta: boolean): string {
  return `O teste é um evento de verdade: conta no GA4 e no Google Ads deste cliente${meta ? ', e na Meta mesmo com o código de teste' : ''}. Para testar sem misturar com campanhas, use plataformas só de teste.`;
}
export const NO_META_TEST = 'Este cliente não tem Pixel da Meta: o teste mostra os eventos só no painel e nas plataformas do navegador.';
/** Simular compra/lead vai para a Meta com a marca de teste: sem Pixel com código de teste, não simula. */
export const SIMULATE_NEEDS_PIXEL = 'Para simular, cadastre um Pixel da Meta com código de teste em Plataformas.';

export const TEST_CODE_WARNING = 'Código de teste ativo: os eventos aparecem em Testar eventos, no Gerenciador de Eventos, e continuam contando na Meta. Remova quando terminar de testar.';

export function testCodeWarning(c: ClientDetail): H | string {
  return c.testCodeActive ? banner({ kind: 'warn', text: TEST_CODE_WARNING }) : '';
}

export function clientShell(v: ClientView, title: string, body: H): H {
  return shell(`${title}: ${v.client.name}`, v.nav, html`${clientHead(v)}${banner(v.flash)}${body}<script src="${AO_VIVO_JS_PATH}" defer></script>`);
}

/** "Zona de perigo" (excluir cliente), no fim do Acompanhamento. */
export function dangerZone(c: ClientDetail, error: string | undefined): H {
  return html`<details class="danger" ${error ? 'open' : ''}>
  <summary>Zona de perigo</summary>
  <h2>Excluir cliente</h2>
  <p class="muted" style="margin-top:4px">Apaga o cliente, o domínio, as chaves guardadas e os webhooks. Não dá para desfazer.</p>
  ${banner(error ? { kind: 'error', text: error } : null)}
  <form method="post" action="/clientes/${c.id}/excluir" style="margin-top:14px">
    <label class="field"><span class="lbl">Para confirmar, digite o nome do cliente: ${c.name}</span>
      <input class="input" name="confirmName" autocomplete="off" required>
    </label>
    <div class="actions"><button class="btn btn-danger">Excluir cliente</button></div>
  </form>
</details>`;
}

// ---------- Plataformas (desenho aprovado) ----------

/** Endereço de cada tipo na URL (/plataformas/adicionar/google-ads). */
export const KIND_SLUGS: Record<PlatformKind, string> = { meta: 'meta', ga4: 'ga4', google_ads: 'google-ads', openai: 'openai' };
export const LOGOS: Record<PlatformKind, string> = { meta: 'meta', ga4: 'googleanalytics', google_ads: 'googleads', openai: 'openai' };
/** Logos oficiais servidos pelo próprio painel (img-src 'self'). */
export const LOGO_FILES = ['meta', 'googleanalytics', 'googleads', 'openai', 'tiktok', 'linkedin', 'taboola', 'outbrain', 'pinterest'] as const;
export const logoSrc = (name: string) => `/vendor/logos/${name}.svg`;

/**
 * Confirmação de remover: null = há outra plataforma ativa do mesmo tipo; senão, os eventos que perdem o
 * destino (o tipo sai de todos os eventos ao republicar).
 */
function losingEvents(c: ClientDetail, p: ClientPlatform): string[] | null {
  if (c.platforms.some((q) => q.id !== p.id && q.kind === p.kind && q.enabled)) return null;
  return c.eventList.filter((e) => e.destinations[p.kind]?.enabled).map(eventDisplayName);
}

/** Nome dos eventos que usam cada conversão ("AW-…/rótulo" → nomes), pela config publicada. */
function conversionUses(c: ClientDetail): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const e of c.eventList) {
    const ads = e.destinations.google_ads;
    if (!ads?.enabled) continue;
    for (const to of ads.send_to ?? []) out.set(to, [...(out.get(to) ?? []), eventDisplayName(e)]);
  }
  return out;
}

/** Valores digitados que voltam no formulário quando há erro (nunca o token nem a chave secreta). */
export type FormValues = Record<string, string>;
export type PlatformsUi =
  | { open: 'lista' }
  | { open: 'galeria' }
  | { open: 'adicionar'; kind: PlatformKind; values?: FormValues; error?: string; volta?: string | undefined }
  | { open: 'editar'; id: string; values?: FormValues; error?: string }
  | { open: 'conversao'; id: string; convId: string | null; values?: FormValues; error?: string }
  | { open: 'resultado'; id: string; result: CheckResult };

const OK_DOT = raw(
  '<svg class="okdot" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="7.25" fill="#0aac23"/><path d="M4.7 8.3l2.2 2.2 4.4-4.7" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
);

const savedDayFmt = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });

/** "03/12 às 15:58" no horário de Brasília; null se a data não for válida. */
export function savedAtText(iso: string | null | undefined): string | null {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t)) return null;
  return `${savedDayFmt.format(t)} às ${shortFmt.format(t)}`;
}

function platformDetails(p: ClientPlatform): string {
  switch (p.kind) {
    case 'meta': {
      // Quase todo token da Meta termina igual (…ZDZD): a data de quando foi salvo mostra a troca.
      const saved = savedAtText(p.tokenSavedAt);
      const token = p.tokenHint ? `token ${p.tokenHint}${saved ? ` · salvo em ${saved}` : ''}` : '';
      return [`Pixel ${p.pixelId}`, token, p.testEventCode ? `código de teste ${p.testEventCode}` : ''].filter(Boolean).join(' · ');
    }
    case 'ga4':
      return [`ID de métricas ${p.measurementId}`, p.secretHint ? `chave secreta ${p.secretHint}` : ''].filter(Boolean).join(' · ');
    case 'google_ads':
      return `ID de conversão ${p.conversionId}`;
    default:
      return `Pixel ${p.pixelId}`;
  }
}

function platformState(p: ClientPlatform): H {
  if (!p.enabled) return html`<span class="conectado muted">Desligado</span>`;
  const incomplete = (p.kind === 'meta' && !p.tokenHint) || (p.kind === 'ga4' && !p.secretHint);
  return incomplete ? html`<span class="conectado warn">Incompleto</span>` : html`<span class="conectado">${OK_DOT}Conectado</span>`;
}

function field(o: { name: string; label: string; value?: string; optional?: boolean; help?: H | string; warn?: boolean; placeholder?: string; type?: string; mono?: boolean; required?: boolean; max: number }): H {
  return html`<label class="field"><span class="lbl">${o.label}${o.optional ? html` <span class="opt">(opcional)</span>` : ''}</span>
  <input class="input${o.mono ? ' mono' : ''}" name="${o.name}" ${o.type ? raw(`type="${o.type}" autocomplete="off"`) : ''} value="${o.value ?? ''}" placeholder="${o.placeholder ?? ''}" maxlength="${o.max}" spellcheck="false" autocapitalize="off"${o.required ? raw(' required') : ''}>
  ${o.help ? html`<span class="help${o.warn ? ' warn' : ''}">${o.help}</span>` : ''}
</label>`;
}

/** Campos de cada tipo; na edição o segredo em branco mantém o atual. */
function platformFields(kind: PlatformKind, current: ClientPlatform | null, v: FormValues): H {
  const val = (k: string, fallback: string | null | undefined) => v[k] ?? fallback ?? '';
  const name = field({ name: 'label', label: 'Nome', optional: true, value: val('label', current?.label), placeholder: kind === 'meta' ? 'ex.: Pixel de contingência' : `ex.: ${PLATFORM_NAMES[kind]} do site`, max: 60 });
  if (kind === 'meta') {
    const p = current?.kind === 'meta' ? current : null;
    return html`${name}
${field({ name: 'pixelId', label: 'ID do Pixel (conjunto de dados)', value: val('pixelId', p?.pixelId), placeholder: '1234567890123456', mono: true, required: true, max: 20 })}
${field({ name: 'token', label: 'Token da API de Conversões', type: 'password', placeholder: p?.tokenHint ? `Em branco mantém o atual (${p.tokenHint})` : 'EAA...', required: !p, max: 4096, help: 'Fica guardado no cofre. Depois de salvo, só aparecem o início, os 4 últimos caracteres e quando foi salvo.' })}
${field({ name: 'testEventCode', label: 'Código de teste', optional: true, value: val('testEventCode', p?.testEventCode), placeholder: 'TEST12345', max: 100, warn: true, help: 'Use só para testar e apague depois. Com ele, os eventos deste pixel aparecem em Testar eventos, no Gerenciador de Eventos, e continuam contando na Meta. Para testar sem misturar com campanhas, use um Pixel só de teste.' })}
${whereToFind([
  html`Abra o <b>Gerenciador de Eventos</b> da Meta.`,
  html`Escolha o <b>conjunto de dados</b> (Pixel). O número dele é o ID do Pixel.`,
  html`Vá em <b>Configurações</b> e desça até <b>API de Conversões</b>.`,
  html`Clique em <b>Gerar token de acesso</b> e copie o token.`,
  html`Código de teste: aba <b>Testar eventos</b>, copie o código (TEST…).`,
])}`;
  }
  if (kind === 'ga4') {
    const p = current?.kind === 'ga4' ? current : null;
    return html`${name}
${field({ name: 'measurementId', label: 'ID de métricas', value: val('measurementId', p?.measurementId), placeholder: 'G-AB12CD34EF', mono: true, required: true, max: 30 })}
${field({ name: 'apiSecret', label: 'Chave secreta da API (Measurement Protocol)', type: 'password', placeholder: p?.secretHint ? `Em branco mantém a atual (${p.secretHint})` : 'Cole a chave secreta', required: !p, max: 200, help: 'Usada só para mandar as compras ao GA4. Fica guardada no cofre.' })}
${whereToFind([
  html`No Google Analytics, clique em <b>Administrador</b> (engrenagem, no canto de baixo).`,
  html`Abra <b>Fluxos de dados</b> e clique no fluxo <b>Web</b> do site.`,
  html`Copie o <b>ID de métricas</b> (começa com G-).`,
  html`Ainda no fluxo, abra <b>Chaves secretas da API do Measurement Protocol</b>, clique em <b>Criar</b> e copie o valor.`,
])}`;
  }
  if (kind === 'google_ads') {
    const p = current?.kind === 'google_ads' ? current : null;
    return html`${name}
${field({ name: 'conversionId', label: 'ID de conversão', value: val('conversionId', p?.conversionId), placeholder: 'AW-123456789', mono: true, required: true, max: 120, help: 'Começa com AW-. As conversões (nome e rótulo) você adiciona depois, no cartão da conta.' })}
${whereToFind([
  html`No Google Ads, abra <b>Metas</b> → <b>Conversões</b> e clique em <b>Nova ação de conversão</b>.`,
  html`Escolha <b>Site</b>, informe o domínio e clique em <b>configurar manualmente</b>.`,
  html`Em <b>Configuração da tag</b>, copie o <b>ID de conversão</b> (AW-…).`,
])}`;
  }
  const p = current?.kind === 'openai' ? current : null;
  return html`${name}
${field({ name: 'pixelId', label: 'ID do pixel', value: val('pixelId', p?.pixelId), placeholder: 'ID do pixel da OpenAI', mono: true, required: true, max: 64 })}`;
}

function conversionForm(base: string, p: ClientPlatform & { kind: 'google_ads' }, conv: AdsConversion | null, ui: { values?: FormValues; error?: string }): H {
  const v = ui.values ?? {};
  const action = conv ? `${base}/${p.id}/conversoes/${conv.id}` : `${base}/${p.id}/conversoes`;
  return html`<form class="pform" method="post" action="${action}" id="conv-form">
  ${banner(ui.error ? { kind: 'error', text: ui.error } : null)}
  <h3>${conv ? 'Editar conversão' : 'Adicionar conversão'}</h3>
  ${field({ name: 'name', label: 'Nome', value: v.name ?? conv?.name ?? '', placeholder: 'ex.: Lead', required: true, max: 60 })}
  ${field({ name: 'label', label: 'Rótulo', value: v.label ?? conv?.label ?? '', placeholder: 'AbCdEfGhIjK', mono: true, required: true, max: 140, help: 'Pode colar como aparece no Google (AW-123456789/rótulo): o painel aproveita o rótulo.' })}
  <div class="actions">
    <button class="btn">Salvar</button>
    <a class="btn btn-quiet" href="${base}#p-${p.id}">Cancelar</a>
    ${conv ? html`<button class="btn btn-quiet bad-text" formaction="${base}/${p.id}/conversoes/${conv.id}/remover" formnovalidate>Remover conversão</button>` : ''}
  </div>
</form>`;
}

function conversionsBlock(base: string, p: ClientPlatform & { kind: 'google_ads' }, ui: PlatformsUi, uses: Map<string, string[]>): H {
  const open = ui.open === 'conversao' && ui.id === p.id ? ui : null;
  const lines = p.conversions.map((c) => {
    const editing = open?.convId === c.id;
    return html`<div class="lin" id="conv-${p.id}-${c.id}">
  <span>${c.name}<small class="uso">${(() => {
    const names = uses.get(`${p.conversionId}/${c.label}`) ?? [];
    return names.length ? `usada no evento: ${names.join(', ')}` : 'ainda não usada em nenhum evento';
  })()}</small></span>
  <span>rótulo <code>${c.label}</code></span>
  <a class="btn-mini" href="${base}/${p.id}/conversoes/${c.id}/editar#conv-form">Editar</a>
</div>${editing && open ? conversionForm(base, p, c, open) : ''}`;
  });
  return html`<div class="conv">
  <b>Conversões desta conta</b>
  ${p.conversions.length === 0 ? html`<p class="ajuda">Nenhuma conversão ainda.</p>` : lines}
  ${open && open.convId === null ? conversionForm(base, p, null, open) : html`<a class="mais" href="${base}/${p.id}/conversoes/nova#conv-form">+ Adicionar conversão</a>`}
  <p class="ajuda">Você dá um nome e cola o rótulo. Depois, em <a href="${base.replace(/\/plataformas$/, '/eventos')}">Eventos</a>, escolhe qual evento dispara cada conversão.</p>
</div>`;
}

function platformCard(base: string, p: ClientPlatform, ui: PlatformsUi, uses: Map<string, string[]>, losing: string[] | null = null): H {
  const editing = ui.open === 'editar' && ui.id === p.id ? ui : null;
  const result = ui.open === 'resultado' && ui.id === p.id ? ui.result : null;
  const canTest = p.kind === 'meta' || p.kind === 'ga4';
  return html`<section class="pcard" id="p-${p.id}" aria-label="${PLATFORM_NAMES[p.kind]}${p.label ? ` · ${p.label}` : ''}">
  <div class="plat">
    <div class="logo"><img src="${logoSrc(LOGOS[p.kind])}" alt="${PLATFORM_NAMES[p.kind]}" width="24" height="24"></div>
    <div><div class="nome">${PLATFORM_NAMES[p.kind]}${p.label ? html` <span class="det">· ${p.label}</span>` : ''}</div><div class="det">${platformDetails(p)}</div></div>
    <div class="pacts">
      ${platformState(p)}
      ${canTest ? html`<form method="post" action="${base}/${p.id}/testar"><button class="btn-mini">Testar conexão</button></form>` : ''}
      ${editing ? '' : html`<a class="btn-mini" href="${base}/${p.id}/editar#p-${p.id}">Editar</a>`}
    </div>
  </div>
  ${result ? html`<div class="presult">${banner({ kind: result.ok ? 'ok' : 'error', text: result.message })}</div>` : ''}
  ${editing
    ? html`<form class="pform" method="post" action="${base}/${p.id}">
  ${banner(editing.error ? { kind: 'error', text: editing.error } : null)}
  ${platformFields(p.kind, p, editing.values ?? {})}
  <div class="actions"><button class="btn">Salvar</button><a class="btn btn-quiet" href="${base}#p-${p.id}">Cancelar</a></div>
</form>
<details class="remover">
  <summary>Remover plataforma</summary>
  <p class="muted small">Os dados deste cliente deixam de ir para ${p.kind === 'meta' ? 'este pixel' : 'esta plataforma'}${p.kind === 'meta' || p.kind === 'ga4' ? ' e a chave guardada é apagada' : ''}. Não dá para desfazer.</p>
  ${losing
    ? html`<p class="small warn">É a última plataforma ${PLATFORM_NAMES[p.kind]} do cliente: ela sai de todos os eventos${losing.length ? ` (${losing.join(', ')})` : ''}.${p.kind === 'google_ads' ? '' : ' Se cadastrar outra depois, ela volta para a Visita, o Lead e o Contato pelo WhatsApp.'}</p>`
    : ''}
  <form method="post" action="${base}/${p.id}/remover"><button class="btn btn-danger">Sim, remover</button></form>
</details>`
    : ''}
  ${p.kind === 'google_ads' ? conversionsBlock(base, p, ui, uses) : ''}
</section>`;
}

type Tile = { kind?: PlatformKind; name: string; logo: string | null; how: string };
const GALLERY: Tile[] = [
  { kind: 'meta', name: 'Meta', logo: 'meta', how: 'navegador + servidor' },
  { kind: 'ga4', name: 'Google Analytics 4', logo: 'googleanalytics', how: 'navegador + servidor nos webhooks' },
  { kind: 'google_ads', name: 'Google Ads', logo: 'googleads', how: 'navegador' },
  { name: 'TikTok', logo: 'tiktok', how: 'navegador' },
  { name: 'LinkedIn', logo: 'linkedin', how: 'navegador' },
  { name: 'Taboola', logo: 'taboola', how: 'navegador' },
  { name: 'Outbrain', logo: 'outbrain', how: 'navegador' },
  { name: 'Pinterest', logo: 'pinterest', how: 'navegador' },
  { kind: 'openai', name: 'OpenAI Ads', logo: 'openai', how: 'navegador' },
  { name: 'Outra plataforma', logo: null, how: 'cola o código do pixel' },
];

function gallery(base: string): H {
  const tiles = GALLERY.map((t) => {
    const inner = html`<span class="lg">${t.logo ? html`<img src="${logoSrc(t.logo)}" alt="">` : html`<span class="plus" aria-hidden="true">+</span>`}</span><b>${t.name}</b><span class="how">${t.how}</span>`;
    return t.kind
      ? html`<li><a class="tile" href="${base}/adicionar/${KIND_SLUGS[t.kind]}#adicionar">${inner}</a></li>`
      : html`<li><div class="tile soon" aria-disabled="true">${inner}<span class="breve">em breve</span></div></li>`;
  });
  return html`<div class="painel" id="adicionar">
  <header><h2>Adicionar plataforma</h2><a class="fechar" href="${base}" aria-label="Fechar">×</a></header>
  <p class="ajuda" style="margin-top:0">Escolha a plataforma. Pode adicionar a mesma mais de uma vez (por exemplo, dois pixels da Meta).</p>
  <ul class="galeria">${tiles}</ul>
  <p class="ajuda">"Navegador" quer dizer que o pixel da plataforma dispara na página. "Servidor" quer dizer que o sistema também envia direto para a plataforma, o que melhora a qualidade. No Google Analytics 4, o servidor só envia a compra ou o lead que chega por webhook e se liga a uma visita com GA4; o resto vai pelo navegador. TikTok, LinkedIn, Taboola, Outbrain, Pinterest e OpenAI começam só pelo navegador.</p>
</div>`;
}

function addPanel(base: string, ui: { kind: PlatformKind; values?: FormValues; error?: string; volta?: string | undefined }): H {
  const name = PLATFORM_NAMES[ui.kind];
  // Aberto a partir de uma análise da IA: salvar e Voltar levam de volta para ela.
  const back = ui.volta ? `${base.replace(/\/plataformas$/, '/eventos')}/ia/${ui.volta}` : null;
  return html`<div class="painel" id="adicionar">
  <header><h2><span class="logo sm"><img src="${logoSrc(LOGOS[ui.kind])}" alt="" width="20" height="20"></span>Adicionar ${name}</h2><a class="fechar" href="${base}" aria-label="Fechar">×</a></header>
  ${banner(ui.error ? { kind: 'error', text: ui.error } : null)}
  <form method="post" action="${base}/adicionar/${KIND_SLUGS[ui.kind]}${ui.volta ? `?volta=${ui.volta}` : ''}" style="margin-top:14px">
    ${platformFields(ui.kind, null, ui.values ?? {})}
    <div class="actions"><button class="btn">Salvar</button><a class="btn btn-quiet" href="${back ?? `${base}/adicionar#adicionar`}">Voltar</a></div>
  </form>
</div>`;
}

export function platformsPage(v: ClientView): H {
  const c = v.client;
  const base = `/clientes/${c.id}/plataformas`;
  const ui: PlatformsUi = v.ui ?? { open: 'lista' };
  return clientShell(
    v,
    'Plataformas',
    html`${testCodeWarning(c)}${banner(v.errors.platforms ? { kind: 'error', text: v.errors.platforms } : null)}
<div class="plat-top">
  <div><h2>Plataformas</h2><p class="lead">Para onde os dados deste cliente são enviados. Adicione quantas quiser.</p></div>
  <a class="btn" href="${base}/adicionar#adicionar">+ Adicionar plataforma</a>
</div>
${c.platforms.length === 0 ? html`<p class="muted" style="margin-top:14px">Nenhuma plataforma ainda.</p>` : c.platforms.map((p) => platformCard(base, p, ui, conversionUses(c), losingEvents(c, p)))}
${ui.open === 'galeria' ? gallery(base) : ui.open === 'adicionar' ? addPanel(base, ui) : ''}`,
  );
}

/** "Onde pegar": passos curtos, abertos sob demanda. */
export function whereToFind(steps: (string | H)[]): H {
  return html`<details class="where">
  <summary>Onde pegar</summary>
  <ol class="steps">${steps.map((s) => html`<li><span>${s}</span></li>`)}</ol>
</details>`;
}

function result(r: CheckResult | undefined): H | string {
  return r ? banner({ kind: r.ok ? 'ok' : 'error', text: r.message }) : '';
}

// ---------- Instalação ----------

/** Nota do modo de um site, na mesma linguagem do cadastro. */
function dnsNote(c: Pick<ClientSite, 'hostname' | 'mode'>, motorHost: string): H {
  if (isAutoHostname(c.hostname)) {
    return html`<b>Nada a configurar no DNS: cole a linha e pronto.</b><br><span class="small">Medição sem cookies do servidor: no Safari pode durar menos. Para o modo Completo, use Trocar endereço quando o domínio do cliente estiver na Cloudflare de quem instalou o sistema.</span>`;
  }
  const host = c.hostname || 't.cliente.com.br';
  const sub = host.split('.')[0] ?? 't';
  switch (c.mode) {
    case 'completo':
      // O endereço da instalação já nasce ligado; os outros são ligados ao motor por quem instalou (pnpm dominio).
      if (host === motorHost) return html`Modo Completo: este endereço já foi ligado ao motor na instalação.`;
      return html`Modo Completo: ligue este endereço ao motor com o comando <code>pnpm dominio ${host}</code>. O domínio do site precisa estar na conta da Cloudflare de quem instalou o sistema.`;
    case 'cname':
      return html`Modo CNAME: no DNS do cliente, o registro <code>CNAME ${sub}</code> aponta para <code>${motorHost}</code>. No Safari os cookies duram só 7 dias neste modo.`;
    case 'sem_dns':
      return html`Modo Sem DNS: nada a configurar no DNS do cliente. Só os cookies criados pelo navegador são usados.`;
    default:
      return html``;
  }
}

/** Passo de fora do painel do modo Completo, em uma frase (opcional: o automático já funciona). */
function completoStep(host?: string): string {
  const cmd = host ? `pnpm dominio ${host}` : 'pnpm dominio seguido do endereço novo';
  return `Opcional, fora do painel: ligue ${host ?? 'o endereço novo'} ao motor com o comando ${cmd} (o domínio do cliente precisa estar na conta da Cloudflare de quem instalou o sistema).`;
}

/** "Trocar endereço" de um site: para o automático (um clique) ou para o Completo (endereço t.<site>). */
function swapForm(v: ClientView, x: ClientSite, domain: string): H {
  const f = v.swapForm?.from === x.hostname ? v.swapForm : null;
  const clean = domain.replace(/^www\./, '');
  const root = siteRootDomain(clean);
  const value = f ? f.hostname : isAutoHostname(x.hostname) || x.mode === 'sem_dns' ? `t.${clean}` : '';
  const action = `${sectionHref(v.client.id, 'instalacao')}/sites/${x.hostname}/trocar`;
  return html`<details class="troca-form"${f ? raw(' open') : ''}>
  <summary>Trocar endereço</summary>
  ${f?.error ? banner({ kind: 'error', text: f.error }) : ''}
  ${isAutoHostname(x.hostname)
    ? ''
    : html`<form method="post" action="${action}">
    <input type="hidden" name="destino" value="auto">
    <p><b>Automático</b>: nada a configurar no DNS; cole a linha nova no site e pronto. No Safari a medição pode durar menos.</p>
    <div class="actions"><button class="btn">Trocar para o endereço automático</button></div>
  </form>`}
  <form method="post" action="${action}">
    <p><b>Completo</b>${isAutoHostname(x.hostname) ? '' : ' (outro endereço)'}: melhor precisão.</p>
    <label class="field"><span class="lbl">Endereço novo do traqueamento</span>
      <input class="input" name="hostname" required value="${value}" placeholder="t.${root}" maxlength="253" autocapitalize="off" spellcheck="false"${invalid(f?.error)}>
      <span class="help">Use um endereço terminado em ${root} (ex.: t.${root}). ${completoStep()}</span>
    </label>
    <div class="actions"><button class="btn">Criar endereço novo</button></div>
  </form>
  <p class="note small">O endereço atual continua funcionando até você remover. Nenhuma visita se perde na troca.</p>
</details>`;
}

/** Troca pendente: endereço novo, a linha nova com Copiar, os passos, "Remover endereço antigo" e "Cancelar troca". */
function swapBlock(v: ClientView, from: ClientSite, next: ClientSite, id: string): H {
  const base = `${sectionHref(v.client.id, 'instalacao')}/sites/${from.hostname}/trocar`;
  const auto = isAutoHostname(next.hostname);
  return html`<div class="troca">
  <p><b>Endereço novo: ${auto ? 'automático' : `${next.hostname} (${modeLabel(next)})`}</b>, aguardando a troca da linha no site.</p>
  <div class="code-line">
    <code id="${id}">${buildScriptTag(next.hostname, v.motorHost)}</code>
    <button type="button" class="btn" data-copy="${id}">${icon('copy', 'i-sm')}Copiar linha</button>
  </div>
  <ol class="steps">
    ${auto ? '' : html`<li><span>${completoStep(next.hostname)}</span></li>`}
    <li><span>Troque a linha no site: tire a linha antiga (${hostLabel(from.hostname)}) e cole a linha nova acima, no cabeçalho de todas as páginas.</span></li>
    <li><span>Abra o site e confira em <a href="${sectionHref(v.client.id, 'acompanhamento')}">Acompanhamento</a> se os eventos chegam.</span></li>
    <li><span>Remova o endereço antigo.</span></li>
  </ol>
  <details class="remover"><summary>Remover endereço antigo</summary><p>Remover ${hostLabel(from.hostname)}? A linha antiga para de funcionar nas páginas que ainda a usam. Faça isso só depois de conferir que os eventos chegam pela linha nova.</p>
    <form method="post" action="${base}/concluir"><button class="btn btn-danger">Sim, remover endereço antigo</button></form></details>
  <form method="post" action="${base}/cancelar" class="cancelar"><button class="btn btn-quiet">Cancelar troca</button></form>
</div>`;
}

/** Um site: domínio, "script em", a linha com Copiar e a nota do modo dele; os outros têm Remover. */
function siteBlock(v: ClientView, x: ClientSite, i: number, next: ClientSite | undefined): H {
  const id = i === 0 ? 'script-line' : `script-line-${i + 1}`;
  const domain = originSite(x.allowedOrigins) ?? x.hostname;
  return html`<li class="site">
  <div class="site-cab"><b>${domain}</b><span class="muted">script em ${hostLabel(x.hostname)}</span>${i === 0 ? html`<span class="muted small">principal</span>` : ''}</div>
  <div class="code-line">
    <code id="${id}">${buildScriptTag(x.hostname, v.motorHost)}</code>
    <button type="button" class="btn" data-copy="${id}">${icon('copy', 'i-sm')}Copiar linha</button>
  </div>
  <p class="note small">${dnsNote(x, v.motorHost)}</p>
  ${next ? swapBlock(v, x, next, `${id}-novo`) : swapForm(v, x, domain)}
  ${i === 0 || next
    ? ''
    : html`<details class="remover"><summary>Remover</summary><p>Remover ${domain}? A linha do script para de funcionar nas páginas dele.</p>
    <form method="post" action="${sectionHref(v.client.id, 'instalacao')}/sites/${x.hostname}/remover"><button class="btn btn-danger">Sim, remover</button></form></details>`}
</li>`;
}

/** Sites da lista: o endereço novo de uma troca aparece dentro do site que ele substitui. */
function siteList(v: ClientView): H[] {
  const all = clientSites(v.client);
  return all
    .filter((x) => !x.replaces || !all.some((y) => y.hostname === x.replaces))
    .map((x, i) => siteBlock(v, x, i, all.find((y) => y.replaces === x.hostname)));
}

/** "+ Adicionar site": site e endereço do traqueamento (opcional, padrão t.<site>). Sem JS: <details>. */
function addSiteForm(v: ClientView): H {
  const f = v.siteForm;
  const e = f?.errors ?? {};
  return html`<details class="add-site" id="site-novo"${f ? raw(' open') : ''}>
  <summary class="mais">+ Adicionar site</summary>
  ${e.form ? banner({ kind: 'error', text: e.form }) : ''}
  <form method="post" action="${sectionHref(v.client.id, 'instalacao')}/sites">
    <label class="field"><span class="lbl">Endereço do site</span>
      <input class="input" name="site" required value="${f?.values.site ?? ''}" placeholder="outrosite.com.br" maxlength="253" autocapitalize="off" spellcheck="false"${invalid(e.site)}>
      ${fieldError(e.site)}
    </label>
    <label class="field"><span class="lbl">Endereço do traqueamento <span class="opt">(opcional)</span></span>
      <input class="input" name="hostname" value="${f?.values.hostname ?? ''}" placeholder="t.(site)" maxlength="253" autocapitalize="off" spellcheck="false"${invalid(e.hostname)}>
      <span class="help">Em branco: endereço automático, nada a configurar no DNS. Só preencha para usar o modo Completo.</span>
      ${fieldError(e.hostname)}
    </label>
    <div class="actions"><button class="btn">Adicionar site</button></div>
  </form>
</details>`;
}

/** Logo depois de "Criar e publicar": os 3 passos, tudo dentro do painel. */
function createdSteps(v: ClientView): H {
  const first = clientSites(v.client)[0];
  return html`<div class="pronto">
  <ol class="steps">
    <li><span>Copie a linha abaixo.</span></li>
    <li><span>Cole no cabeçalho do site do cliente (antes de &lt;/head&gt;), em todas as páginas.</span></li>
    <li><span>Abra o site e volte aqui: a Visita aparece em <a href="${sectionHref(v.client.id, 'acompanhamento')}">Acompanhamento</a>.</span></li>
  </ol>
  ${first
    ? html`<div class="code-line">
    <code id="script-line-pronto">${buildScriptTag(first.hostname, v.motorHost)}</code>
    <button type="button" class="btn" data-copy="script-line-pronto">${icon('copy', 'i-sm')}Copiar linha</button>
  </div>`
    : ''}
</div>`;
}

export function installPage(v: ClientView): H {
  const c = v.client;
  return clientShell(
    v,
    'Instalação',
    html`<div class="surface">
  <div class="section">
    <h2>1. Cole o script no site</h2>
    <p class="lead">Uma linha só, no cabeçalho de todas as páginas, antes de fechar o &lt;/head&gt;. Ela cuida das plataformas cadastradas: Meta, GA4, Google Ads e OpenAI Ads.</p>
    ${v.justCreated ? createdSteps(v) : ''}
    <h3 class="sites-h">Sites deste cliente</h3>
    <ul class="sites">${siteList(v)}</ul>
    ${addSiteForm(v)}
  </div>
  <div class="section">
    <h2>2. Teste</h2>
    ${!hasMeta(c)
      ? noMetaTest(v)
      : c.testEventCode
      ? html`<p class="lead">Uma página com o script deste cliente, só para gerar eventos de teste. Eles vão para a Meta com o código ${c.testEventCode}, aparecem em Testar eventos. ${realTestWarning(true)}</p>
    <ol class="steps">
      <li><span>Clique em <b>Testar agora</b>. Abre em outra aba.</span></li>
      <li><span>Preencha e envie o formulário da página de teste. Guarde o e-mail que você usou.</span></li>
      <li><span>Volte aqui: o Sinal mostra o PageView e o Lead. Na Meta, veja em Gerenciador de Eventos → Testar eventos.</span></li>
      <li><span>Quer testar a compra? Em <a href="${sectionHref(c.id, 'webhooks')}">Webhooks</a>, use Simular compra com o mesmo e-mail.</span></li>
    </ol>
    <div class="actions">${testButton(v, 'btn')}</div>`
      : html`<p class="lead">Para testar, adicione um código de teste ${c.platforms.filter((p) => p.kind === 'meta').length > 1 ? 'em cada pixel da Meta' : 'no pixel da Meta'} em <a href="${sectionHref(c.id, 'plataformas')}">Plataformas</a>. Ele fica no Gerenciador de Eventos, em Testar eventos. Sem o código, a página de teste não abre. Com ele, o Lead de teste aparece em Testar eventos e continua contando na Meta: para testar sem misturar com campanhas, use um Pixel só de teste.</p>`}
  </div>
</div>`,
  );
}

// ---------- Webhooks (Hotmart e Kiwify) ----------

const WEBHOOK_HELP: Record<Platform, { name: string; steps: (string | H)[] }> = {
  hotmart: {
    name: 'Hotmart',
    steps: [
      html`Na Hotmart, abra <b>Ferramentas</b> → <b>Webhook (API e notificações)</b> → <b>Cadastrar webhook</b>.`,
      html`Cole a URL acima, escolha a versão <b>2.0.0</b> e o produto (ou todos).`,
      html`Marque o evento <b>Compra aprovada</b> e salve.`,
    ],
  },
  kiwify: {
    name: 'Kiwify',
    steps: [
      html`Na Kiwify, abra <b>Apps</b> → <b>Webhooks</b> → <b>Criar webhook</b>.`,
      html`Cole a URL acima e escolha o produto (ou todos).`,
      html`Marque o evento <b>Compra aprovada</b> e salve.`,
    ],
  },
};

/** GoHighLevel: o formulário fica num iframe, então o lead chega pelo webhook de um workflow. */
function ghlBlock(motorHost: string, token: string): H {
  return html`<div class="surface">
  <div class="section">
    <h2>GoHighLevel (formulário)</h2>
    <p class="lead">O formulário do GoHighLevel fica dentro de um quadro (iframe) na página: o script não consegue ler o que a pessoa digita. Por isso o Lead vem do próprio GoHighLevel, por esta URL, e vira Lead na Meta (e no GA4, quando se liga a uma visita).</p>
    <div class="code-line">
      <code id="wh-ghl">${webhookUrl(motorHost, 'ghl', token)}</code>
      <button type="button" class="btn" data-copy="wh-ghl">${icon('copy', 'i-sm')}Copiar</button>
    </div>
    <ol class="steps">
      <li><span>No formulário do GoHighLevel, adicione um <b>campo oculto</b> (Hidden field) ligado a um campo personalizado com a chave <code>tk_vid</code> (em “Query key”, também <code>tk_vid</code>). O script preenche esse campo sozinho: é ele que liga o lead à visita (anúncio, UTMs, navegador).</span></li>
      <li><span>Abra <b>Automação</b> → <b>Workflow</b> → crie um com o gatilho <b>Form Submitted</b> (escolha o formulário) → adicione a ação <b>Webhook</b> → cole a URL acima (método POST) → <b>Salvar</b> e <b>Publicar</b>.</span></li>
      <li><span>Se o formulário do GoHighLevel tiver o <b>Pixel da Meta</b> configurado nele, remova: senão o Lead conta em dobro.</span></li>
    </ol>
  </div>
</div>`;
}

export function webhooksPage(v: ClientView): H {
  const c = v.client;
  const token = c.webhookToken;
  const blocks = token
    ? (['hotmart', 'kiwify'] as const).map((p) => {
        const info = WEBHOOK_HELP[p];
        return html`<div class="section">
    <h2>${info.name}</h2>
    <div class="code-line">
      <code id="wh-${p}">${webhookUrl(v.motorHost, p, token)}</code>
      <button type="button" class="btn" data-copy="wh-${p}">${icon('copy', 'i-sm')}Copiar</button>
    </div>
    <ol class="steps">${info.steps.map((s) => html`<li><span>${s}</span></li>`)}</ol>
  </div>`;
      })
    : [html`<div class="section"><p class="lead">A URL dos webhooks ainda não foi criada para este cliente. Atualize o banco e recarregue a página.</p></div>`];
  const r = v.results?.simulate;
  return clientShell(
    v,
    'Webhooks',
    html`<div class="surface">
  <div class="section">
    <h2>Compras da Hotmart e da Kiwify</h2>
    <p class="lead">Cada compra aprovada vira um Purchase na Meta. No GA4, só quando a compra se liga a uma visita com GA4. As URLs são deste cliente: não publique.</p>
  </div>
  ${blocks}
</div>
${token ? ghlBlock(v.motorHost, token) : ''}
${token
  ? html`<div class="surface" id="simular">
  <div class="section">
    <h2>Simular compra ou lead</h2>
    <p class="lead">Manda uma compra de teste (R$ 197) como se viesse da plataforma, ou um lead de teste como se viesse do formulário do GoHighLevel. Use o mesmo e-mail do Lead da página de teste: assim se liga à visita.</p>
    ${banner(v.errors.simulate ? { kind: 'error', text: v.errors.simulate } : null)}${result(r)}
    <form method="post" action="/clientes/${c.id}/webhooks/simular" style="margin-top:16px">
      <label class="field"><span class="lbl">E-mail do comprador</span>
        <input class="input" type="email" name="email" required value="${v.simulateEmail ?? ''}" placeholder="o mesmo do Lead de teste" autocomplete="off">
      </label>
      <fieldset>
        <legend>Plataforma</legend>
        <div class="choice">
          <label><input type="radio" name="platform" value="hotmart" checked> Hotmart</label>
          <label><input type="radio" name="platform" value="kiwify"> Kiwify</label>
        </div>
      </fieldset>
      <div class="actions">${c.testEventCode
        ? html`<button class="btn">${icon('cart', 'i-sm')}Simular compra</button><button class="btn" formaction="/clientes/${c.id}/webhooks/simular-lead">Simular lead (GHL)</button><span class="muted small">Vai com o código de teste: aparece em Testar eventos e continua contando na Meta. Para testar sem misturar com campanhas, use um Pixel só de teste.</span>`
        : html`<button class="btn" disabled>${icon('cart', 'i-sm')}Simular compra</button><button class="btn" disabled>Simular lead (GHL)</button>${hasMeta(c)
          ? html`<span class="small warn">Para simular, adicione um código de teste no pixel da Meta em <a href="${sectionHref(c.id, 'plataformas')}">Plataformas</a>. Sem ele, a compra de teste não chega à Meta.</span>`
          : html`<span class="small warn">Para simular, cadastre um Pixel da Meta com código de teste em <a href="${sectionHref(c.id, 'plataformas')}">Plataformas</a>.</span>`}`}</div>
    </form>
  </div>
</div>`
  : ''}`,
  );
}

// ---------- Eventos (construtor, desenho aprovado) ----------

export type EventsUi =
  | { open: 'lista' }
  | { open: 'novo'; values?: EventFormValues; errors?: Record<string, string>; error?: string }
  | { open: 'editar'; key: string; values?: EventFormValues; errors?: Record<string, string>; error?: string };

const SHORT_NAMES: Record<PlatformKind, string> = { meta: 'Meta', ga4: 'GA4', google_ads: 'Google Ads', openai: 'OpenAI' };

function when(parts: WhenPart[]): H {
  return html`${parts.map((p) => (typeof p === 'string' ? p : html`<code>${p.code}</code>`))}`;
}

function chip(kind: PlatformKind, text: string): H {
  return html`<span class="chip"><img src="${logoSrc(LOGOS[kind])}" alt="" width="14" height="14">${SHORT_NAMES[kind]}: ${text}</span>`;
}

/** O que vai para cada plataforma: "Meta: Lead", "GA4: generate_lead", "Google Ads: <conversão>", "OpenAI: …". */
function eventChips(e: EventDefinition, c: ClientDetail): H {
  const d = e.destinations;
  const kinds = activeKinds(c.platforms);
  const ads = adsSendToOptions(c.platforms);
  const out: H[] = [];
  if (d.meta?.enabled) out.push(chip('meta', `${d.meta.event_name}${metaIsCustom(e) ? ' (personalizado)' : ''}`));
  if (e.key === VISIT_KEY && kinds.includes('ga4')) out.push(chip('ga4', 'page_view'));
  else if (d.ga4?.enabled) out.push(chip('ga4', d.ga4.event_name));
  if (d.google_ads?.enabled) for (const to of d.google_ads.send_to ?? []) out.push(chip('google_ads', ads.get(to) ?? to.split('/')[1] ?? to));
  if (d.openai?.enabled) out.push(chip('openai', d.openai.event_name));
  return out.length ? html`<div class="chips">${out}</div>` : html`<p class="chips-vazio">Não envia para nenhuma plataforma.</p>`;
}

function evSwitch(base: string, e: EventDefinition, name: string): H {
  const on = e.enabled !== false;
  return html`<form method="post" action="${base}/${e.key}/interruptor">
  <input type="hidden" name="enabled" value="${on ? '0' : '1'}">
  <button class="sw${on ? ' on' : ''}" role="switch" aria-checked="${on ? 'true' : 'false'}" aria-label="${name}: ${on ? 'ligado (clique para desligar)' : 'desligado (clique para ligar)'}" title="${on ? 'Ligado' : 'Desligado'}"></button>
</form>`;
}

type EdField = { name: string; label: string; value: string; placeholder?: string; help?: H | string; mono?: boolean; max: number; err?: string | undefined; when?: string; sub?: string; selector?: boolean };

function edInput(o: EdField): H {
  const id = `ev-${o.name}`;
  return html`<div class="campo"${o.when ? raw(` data-when="${o.when}"`) : ''}${o.sub ? raw(` data-sub="${o.sub}"`) : ''}>
  <label for="${id}">${o.label}</label>
  <div><input class="input${o.mono ? ' mono' : ''}" id="${id}" name="${o.name}" value="${o.value}" placeholder="${o.placeholder ?? ''}" maxlength="${o.max}" spellcheck="false" autocapitalize="off" autocomplete="off"${o.selector ? raw(' data-selector') : ''}${invalid(o.err)}>
  ${o.help ? html`<span class="help">${o.help}</span>` : ''}${fieldError(o.err)}</div>
</div>`;
}

function options(list: Array<[string, string]>, current: string): H {
  return html`${list.map(([v, t]) => html`<option value="${v}"${v === current ? raw(' selected') : ''}>${t}</option>`)}`;
}

/** Ajuda de cada plataforma no editor de eventos, para quem nunca configurou traqueamento. */
const DEST_HELP: Partial<Record<PlatformKind, H>> = {
  meta: html`Escolha um evento padrão. Guia rápido: formulário = <b>Lead</b>; WhatsApp = <b>Contact</b>; agendamento = <b>Schedule</b>; cadastro = <b>CompleteRegistration</b>; página de obrigado = Personalizado <b>TypView</b>. Personalizado: só se precisar de um nome próprio.`,
  ga4: html`Nome em minúsculas, sem espaço (use _). Guia: formulário = <code>generate_lead</code>; WhatsApp = <code>contact</code>; agendamento = <code>schedule</code>; página de obrigado = <code>typ_view</code>.`,
  google_ads: html`Escolha a conversão (cadastrada em Plataformas &gt; Google Ads). Só envie as conversões que você otimiza nas campanhas.`,
  openai: html`Guia: formulário = <code>registration_completed</code>; WhatsApp = <code>contactwpp</code>.`,
};

/** "Disparar quando": o que é, exemplo e como preencher. Sem JS, aparecem todas; com JS, só a escolhida. */
const TRIGGER_HELP: Record<TriggerChoice, { what: H; example: H; fill: H; warn?: H }> = {
  page: {
    what: html`Quando alguém abre uma página.`,
    example: html`página de obrigado (na Meta vira <b>TypView</b>, nunca Lead).`,
    fill: html`escolha a página em "Em quais páginas" (ex.: <code>/obrigado</code>).`,
  },
  form: {
    what: html`Quando alguém envia um formulário.`,
    example: html`formulário de contato ou de orçamento.`,
    fill: html`"Qualquer um com e-mail ou telefone" serve para a maioria dos sites. Formulário específico: # + id do formulário (botão direito no formulário &gt; Inspecionar &gt; procure <code>id=</code> na linha <code>&lt;form</code>).`,
    warn: html`Formulário dentro de um quadro de outra ferramenta (iframe, um pedaço de outro site dentro da página) não é visto.`,
  },
  link: {
    what: html`Quando alguém clica num link que contém um texto.`,
    example: html`<code>wa.me</code> para WhatsApp, <code>/checkout</code> para ir ao pagamento.`,
    fill: html`escreva o texto em "O endereço do link contém".`,
  },
  element: {
    what: html`Quando alguém clica num botão específico.`,
    example: html`o botão "Agendar" do site.`,
    fill: html`escreva # + id do botão (botão direito no botão &gt; Inspecionar &gt; procure <code>id=</code>).`,
  },
  datalayer: {
    what: html`Para sites que já mandam avisos ao Google Tag Manager.`,
    example: html`<code>schedule</code>.`,
    fill: html`escreva o nome exato do aviso. Se não sabe o que é, não use: peça para a IA analisar o site.`,
  },
};

function triggerHelp(): H {
  return html`<div class="help gatilho-ajuda" data-trigger-help>
  <p class="gatilho-tit">O que cada opção quer dizer:</p>
  <ul>${TRIGGER_CHOICES.map((t) => {
    const h = TRIGGER_HELP[t];
    return html`<li data-for="${t}"><b>${TRIGGER_LABELS[t]}:</b> ${h.what} <span class="gl">Exemplo:</span> ${h.example} <span class="gl">Como preencher:</span> ${h.fill}${h.warn ? html` <span class="warn">Atenção: ${h.warn}</span>` : ''}</li>`;
  })}</ul>
</div>`;
}

/** Linha de destino: logo, nome, campo e ×. Sem JS, a caixa "enviar" decide. */
function destRow(kind: PlatformKind, label: H | string, on: boolean, control: H, err: string | undefined): H {
  return html`<div class="dest" data-kind="${kind}">
  <img src="${logoSrc(LOGOS[kind])}" alt="" width="20" height="20">
  <label class="dname"><input type="checkbox" class="dest-on" name="to_${kind}" value="1"${on ? raw(' checked') : ''}><span>${label}</span></label>
  <div class="dctl">${control}${fieldError(err)}${DEST_HELP[kind] ? html`<span class="help">${DEST_HELP[kind]}</span>` : ''}</div>
  <button type="button" class="x" data-remove hidden aria-label="Não enviar este evento para ${PLATFORM_NAMES[kind]}">×</button>
</div>`;
}

function destinationsStep(c: ClientDetail, v: EventFormValues, errors: Record<string, string>, visit: boolean, currentKey: string | null): H {
  const kinds = activeKinds(c.platforms);
  const val = (k: string) => v[k] ?? '';
  const rows: H[] = [];
  const metaCount = c.platforms.filter((p) => p.kind === 'meta' && p.enabled).length;
  if (kinds.includes('meta')) {
    const cur = val('meta_event');
    rows.push(
      destRow(
        'meta',
        html`Meta${metaCount > 1 ? html` <small>(${metaCount} pixels)</small>` : ''}`,
        val('to_meta') === '1',
        html`<select class="input" name="meta_event" aria-label="Evento na Meta"${invalid(errors.meta)}>
  ${cur === '' ? html`<option value="" selected>Escolha o evento…</option>` : ''}
  ${options(META_STANDARD_EVENTS.map((n) => [n, `${n} (evento padrão)`]), cur)}
  <option value="custom"${cur === 'custom' ? raw(' selected') : ''}>Personalizado…</option>
</select>
<input class="input mono" name="meta_custom" data-sub="meta-custom" value="${val('meta_custom')}" placeholder="nome exato, ex.: TypView" maxlength="64" aria-label="Nome do evento personalizado na Meta" spellcheck="false" autocomplete="off">`,
        errors.meta,
      ),
    );
  }
  if (kinds.includes('ga4')) {
    rows.push(
      visit
        ? html`<div class="dest"><img src="${logoSrc(LOGOS.ga4)}" alt="" width="20" height="20"><span class="dname">GA4</span><div class="dctl muted">automático (vem da tag do GA4)</div><span></span></div>`
        : destRow(
            'ga4',
            'GA4',
            val('to_ga4') === '1',
            html`<input class="input mono" name="ga4_event" value="${val('ga4_event')}" placeholder="ex.: generate_lead" maxlength="40" aria-label="Nome do evento no GA4" spellcheck="false" autocomplete="off"${invalid(errors.ga4)}>`,
            errors.ga4,
          ),
    );
  }
  if (kinds.includes('google_ads')) {
    const ads = adsSendToOptions(c.platforms);
    const accounts = new Set([...ads.keys()].map((k) => k.split('/')[0]));
    const picked = val('ads_send_to').split('\n').filter((x) => x !== '');
    // Conversões que outro evento já manda: aviso no próprio item (evita contar em dobro sem querer).
    const used = conversionUses({ ...c, eventList: c.eventList.filter((e) => e.key !== currentKey) });
    const list: Array<[string, string]> = [
      ['', 'não enviar'],
      ...[...ads].map(([to, name]): [string, string] => {
        const by = used.get(to);
        return [to, `Conversão: ${name}${accounts.size > 1 ? ` (${to.split('/')[0]})` : ''}${by?.length ? ` (já usada em: ${by.join(', ')})` : ''}`];
      }),
    ];
    const selects = (picked.length ? picked : ['']).map(
      (cur) => html`<select class="input" name="ads_send_to" aria-label="Conversão do Google Ads"${invalid(errors.google_ads)}>${options(list, cur)}</select>`,
    );
    rows.push(
      destRow(
        'google_ads',
        'Google Ads',
        val('to_google_ads') === '1',
        ads.size === 0 ? html`<span class="muted small">Nenhuma conversão ainda. Adicione em <a href="${sectionHref(c.id, 'plataformas')}">Plataformas</a>.</span>` : html`${selects}`,
        errors.google_ads,
      ),
    );
  }
  if (kinds.includes('openai')) {
    rows.push(
      destRow(
        'openai',
        'OpenAI Ads',
        val('to_openai') === '1',
        html`<select class="input" name="openai_kind" aria-label="Tipo do evento na OpenAI">${options([['standard', 'Padrão'], ['custom', 'Personalizado']], val('openai_kind') || 'custom')}</select>
<input class="input mono" name="openai_name" value="${val('openai_name')}" placeholder="nome, ex.: contactwpp" maxlength="64" aria-label="Nome do evento na OpenAI" spellcheck="false" autocomplete="off"${invalid(errors.openai)}>`,
        errors.openai,
      ),
    );
  }
  const removable = kinds.filter((k) => !(visit && k === 'ga4'));
  return html`<div class="passo"><div class="passo-num">2</div><div>
  <h3>Enviar para</h3>
  <p class="ajuda passo-ajuda">Para cada plataforma, o nome do evento que ela vai receber. <span class="so-js">O × tira a plataforma deste evento.</span><span class="sem-js">Desmarque a caixa para tirar a plataforma deste evento.</span></p>
  ${rows.length ? rows : html`<p class="muted small">Nenhuma plataforma ativa. Adicione em <a href="${sectionHref(c.id, 'plataformas')}">Plataformas</a>.</p>`}
  ${removable.length
    ? html`<button type="button" class="mais" data-add hidden aria-expanded="false">+ Adicionar destino</button>
  <div class="add-menu" data-menu hidden>${removable.map(
    (k) => html`<button type="button" class="btn-mini" data-kind="${k}"><img src="${logoSrc(LOGOS[k])}" alt="" width="16" height="16">${PLATFORM_NAMES[k]}</button>`,
  )}<span class="muted small" data-none hidden>Todas as plataformas ativas já estão neste evento. Para outra, adicione em <a href="${sectionHref(c.id, 'plataformas')}">Plataformas</a>.</span></div>`
    : ''}
</div></div>`;
}

function whenStep(v: EventFormValues, errors: Record<string, string>, visit: boolean, advanced: boolean): H {
  const val = (k: string) => v[k] ?? '';
  if (visit) {
    return html`<div class="passo"><div class="passo-num">1</div><div>
  <h3>Quando acontece</h3>
  <div class="campo"><span class="clbl">Disparar quando</span><div><b>Uma página é aberta</b> <span class="muted small">(qualquer página; a Visita é sempre assim)</span></div></div>
</div></div>`;
  }
  const trigger = val('trigger');
  const pages = val('pages') === 'some' ? 'some' : 'all';
  return html`<div class="passo"><div class="passo-num">1</div><div>
  <h3>Quando acontece</h3>
  <div class="campo"><label for="ev-trigger">Disparar quando</label><div><select class="input" id="ev-trigger" name="trigger"${invalid(errors.trigger)}>${options(
    [...(trigger === '' ? ([['', 'Escolha…']] as Array<[string, string]>) : []), ...TRIGGER_CHOICES.map((t): [string, string] => [t, TRIGGER_LABELS[t]])],
    trigger,
  )}</select>${fieldError(errors.trigger)}${triggerHelp()}</div></div>
  <div class="campo" data-when="form"><label for="ev-form_which">Qual formulário</label><div><select class="input" id="ev-form_which" name="form_which">${options(
    [
      ['any', 'Qualquer um com e-mail ou telefone'],
      ['specific', 'Um formulário específico'],
    ],
    val('form_which') === 'specific' ? 'specific' : 'any',
  )}</select></div></div>
  ${edInput({ name: 'form_selector', label: 'Seletor do formulário', value: val('form_selector'), placeholder: '#form-inscricao', mono: true, max: 512, err: errors.form_selector, when: 'form', sub: 'form-specific', selector: true, help: html`O id da tag <code>&lt;form&gt;</code> com # na frente (botão direito no formulário → <b>Inspecionar</b> → suba até a tag <code>&lt;form&gt;</code>).` })}
  ${edInput({ name: 'link_contains', label: 'O endereço do link contém', value: val('link_contains'), placeholder: 'wa.me/, api.whatsapp.com/', mono: true, max: 4200, err: errors.link_contains, when: 'link', help: 'Ex.: wa.me para WhatsApp. Separe por vírgula. Vale se o link tiver qualquer um.' })}
  ${edInput({ name: 'element_selector', label: 'Seletor do botão', value: val('element_selector'), placeholder: '#botao-agendar', mono: true, max: 512, err: errors.element_selector, when: 'element', selector: true, help: html`No site, clique com o botão direito no botão → <b>Inspecionar</b> → copie o id e escreva <code>#id</code>.` })}
  ${edInput({ name: 'datalayer_event', label: 'Nome do evento', value: val('datalayer_event'), placeholder: 'ex.: schedule', mono: true, max: 128, err: errors.datalayer_event, when: 'datalayer', help: 'O nome exato que o site manda no dataLayer.' })}
  ${advanced ? html`<p class="help warn" data-advanced>Este evento tem regras de página avançadas; edite com cuidado. Se não mexer nos campos de página, elas ficam como estão.</p>` : ''}
  <div class="campo"><label for="ev-pages">Em quais páginas</label><div><div class="lado"><select class="input" id="ev-pages" name="pages" data-sub="pages-select">${options(
    [
      ['all', 'Todas as páginas'],
      ['some', 'Só as que contêm…'],
    ],
    pages,
  )}</select><input class="input mono" name="pages_contains" data-sub="pages-some" value="${val('pages_contains')}" placeholder="ex.: /inscricao" maxlength="2048" aria-label="Trecho do endereço das páginas" spellcheck="false" autocomplete="off"${invalid(errors.pages_contains)}></div><span class="help">Todas as páginas: vale no site inteiro. Só as que contêm: escreva um pedaço do endereço (ex.: <code>/contato</code>).</span>${fieldError(errors.pages_contains)}${fieldError(errors.pages_advanced)}${errors.pages_advanced ? html`<input type="hidden" name="confirm_pages" value="1">` : ''}</div></div>
  ${edInput({ name: 'never_pages', label: 'Nunca nestas páginas', value: val('never_pages'), placeholder: 'opcional, ex.: /cadastro-obrigado', mono: true, max: 4200, err: errors.never_pages, help: html`Pedaços de endereço separados por vírgula, para não contar ali (ex.: <code>/obrigado</code>).` })}
</div></div>`;
}

/** Cartão expandido do desenho: nome, 1 — Quando acontece, 2 — Enviar para e os botões. */
function editor(base: string, c: ClientDetail, e: EventDefinition | null, ui: { values?: EventFormValues; errors?: Record<string, string>; error?: string }): H {
  const visit = e?.key === VISIT_KEY;
  const v = ui.values ?? (e ? eventToForm(e) : newEventForm(activeKinds(c.platforms)));
  const errors = ui.errors ?? {};
  const site = siteOf(c);
  const action = e ? `${base}/${e.key}` : `${base}/novo`;
  const count = Object.keys(errors).length;
  return html`<form class="editor" method="post" action="${action}" id="editor" novalidate>
  ${banner(ui.error ? { kind: 'error', text: ui.error } : count ? { kind: 'error', text: count === 1 ? 'Confira o campo marcado.' : `Confira os ${count} campos marcados.` } : null)}
  <div class="ev-guia">
    <p><b>Como funciona:</b> um evento é uma coisa que a pessoa faz no site (enviar um formulário, clicar no WhatsApp, agendar). Você escolhe quando ele acontece e para quais plataformas ele vai.</p>
    <p>Exemplo: quando alguém envia o formulário de contato, mandar <b>Lead</b> para a Meta e <code>generate_lead</code> para o GA4.</p>
    <p class="regra"><b>Não conte o mesmo Lead duas vezes:</b> se já existe um evento Lead para formulários, não crie outro igual.</p>
  </div>
  ${edInput({ name: 'name', label: 'Nome do evento', value: v.name ?? '', placeholder: 'ex.: Agendamento', max: 60, err: errors.name, help: 'Um nome para você reconhecer na lista. Ex.: Agendamento, Orçamento enviado.' })}
  ${whenStep(v, errors, visit, Boolean(e && !visit && hasAdvancedPages(e)))}
  ${destinationsStep(c, v, errors, visit, e?.key ?? null)}
  <div class="actions">
    <button class="btn">Salvar e publicar</button>
    ${site ? html`<a class="btn btn-quiet" href="https://${site}/?tk_debug=1" target="_blank" rel="noopener" data-test-event>Testar este evento</a>` : ''}
    ${e && !visit
      ? html`<details class="excluir"><summary class="btn btn-quiet bad-text">Excluir</summary><span class="confirma">Excluir este evento? Ele para de ser medido no site. <button class="btn btn-danger" formaction="${base}/${e.key}/excluir" formnovalidate>Sim, excluir</button></span></details>`
      : ''}
  </div>
  ${site ? html`<p class="ajuda">Testar este evento: abre o site do cliente para você fazer a ação e conferir em Acompanhamento. Conta de verdade nas plataformas.</p>` : ''}
  ${c.testEventCode
    ? html`<p class="ajuda" data-test-hint hidden>Abriu a página inicial do site principal em outra aba, com o modo de depuração ligado (o script mostra o que fez no console do navegador). Vá até a página do evento e faça a ação. É um evento de verdade: conta nas plataformas, mesmo com o código de teste. Na Meta, confira em Testar eventos, no Gerenciador de Eventos.</p>`
    : html`<p class="ajuda warn" data-test-hint hidden>Abriu a página inicial do site principal em outra aba, com o modo de depuração ligado (o script mostra o que fez no console do navegador). Vá até a página do evento e faça a ação. Atenção: é um evento de verdade e conta nas plataformas. Confira em Acompanhamento → Últimos eventos.</p>`}
</form>`;
}

function eventCard(base: string, c: ClientDetail, e: EventDefinition, ui: EventsUi): H {
  const name = eventDisplayName(e);
  const open = ui.open === 'editar' && ui.key === e.key ? ui : null;
  const off = e.enabled === false;
  return html`<section class="pcard ev${open ? ' aberto' : ''}${off ? ' desligado' : ''}" id="ev-${e.key}" aria-label="${name}">
  <div class="cab">
    <div><div class="nome">${name}${off ? html` <span class="tag-off">desligado</span>` : ''}</div><div class="quando">Quando: ${when(describeWhen(e))}</div></div>
    <div class="pacts">${evSwitch(base, e, name)}${open ? html`<a class="btn-mini" href="${base}#ev-${e.key}">Fechar</a>` : html`<a class="btn-mini" href="${base}/${e.key}#ev-${e.key}">Editar</a>`}</div>
  </div>
  ${open ? editor(base, c, e, open) : eventChips(e, c)}
</section>`;
}

function newCard(base: string, c: ClientDetail, ui: { values?: EventFormValues; errors?: Record<string, string>; error?: string }): H {
  return html`<section class="pcard ev aberto" id="ev-novo" aria-label="Novo evento">
  <div class="cab"><div><div class="nome">Novo evento</div><div class="quando">Escolha quando ele acontece e para onde vai.</div></div><div class="pacts"><a class="btn-mini" href="${base}">Fechar</a></div></div>
  ${editor(base, c, null, ui)}
</section>`;
}

/** Compra: vem dos webhooks; só leitura aqui. */
function purchaseCard(c: ClientDetail): H {
  const kinds = activeKinds(c.platforms);
  return html`<section class="pcard ev fixo" aria-label="Compra">
  <div class="cab">
    <div><div class="nome">Compra</div><div class="quando">Quando: a Hotmart ou a Kiwify avisa uma compra aprovada</div></div>
    <div class="pacts"><a class="small" href="${sectionHref(c.id, 'webhooks')}">configurado em Webhooks</a></div>
  </div>
  <div class="chips">${chip('meta', 'Purchase')}${kinds.includes('ga4') ? chip('ga4', 'purchase') : ''}</div>
</section>`;
}

export function eventsPage(v: ClientView): H {
  const c = v.client;
  const base = sectionHref(c.id, 'eventos');
  const ui: EventsUi = v.eventsUi ?? { open: 'lista' };
  return clientShell(
    v,
    'Eventos',
    html`${banner(v.errors.events ? { kind: 'error', text: v.errors.events } : c.configInvalid ? { kind: 'error', text: CONFIG_INVALID } : null)}
<div class="plat-top">
  <div><h2>Eventos</h2><p class="lead">O que é medido no site e para onde cada coisa vai. Nada dispara fora desta lista.</p></div>
  ${ui.open === 'novo' || c.configInvalid ? '' : html`<div class="ev-acoes"><a class="btn btn-ia" href="${base}/ia">Configurar com IA</a><a class="btn" href="${base}/novo#ev-novo">+ Novo evento</a></div>`}
</div>
${ui.open === 'novo' && !c.configInvalid ? newCard(base, c, ui) : ''}
${c.eventList.map((e) => eventCard(base, c, e, c.configInvalid ? { open: 'lista' } : ui))}
${purchaseCard(c)}
${ui.open === 'lista' ? '' : html`<script src="${EVENTOS_JS_PATH}" defer></script>`}`,
  );
}

export const SECTION_PAGES: Record<Section, (v: ClientView) => H> = {
  plataformas: platformsPage,
  instalacao: installPage,
  webhooks: webhooksPage,
  eventos: eventsPage,
  acompanhamento: (v) => clientShell(v, 'Acompanhamento', v.page ?? html``),
};

// ---------- Página de teste (pública) ----------

/**
 * Página pública (host de teste) com o script do cliente em modo de teste (`data-tk-test`: sem Pixel do
 * navegador) e um formulário. Não mostra nada além do nome. Sem Tailwind: CSS próprio, inline.
 */
export function testPage(c: { name: string; scriptSrc: string; noMeta?: boolean }): H {
  return html`<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Teste do traqueamento: ${c.name}</title>
<style>
  body { margin: 0; background: #F5F7FB; color: #253048; font: 15px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 28rem; margin: 0 auto; padding: 2.5rem 1rem; }
  .tag { color: #0B7568; font-size: .87rem; font-weight: 600; margin: 0; }
  h1 { font-size: 1.5rem; margin: .25rem 0 .5rem; color: #14213D; }
  .muted { color: #5B6478; font-size: .9rem; }
  form, .ok { margin-top: 1.5rem; background: #fff; border: 1px solid #E3E8F0; border-radius: .85rem; padding: 1.25rem; }
  label { display: block; font-size: .93rem; font-weight: 600; color: #14213D; margin-bottom: 1rem; }
  input { display: block; box-sizing: border-box; width: 100%; margin-top: .35rem; padding: .6rem .75rem; border: 1px solid #CBD3E0; border-radius: .55rem; font: inherit; }
  input:focus { outline: 2px solid #0E8F7E; outline-offset: 0; border-color: #0E8F7E; }
  button { width: 100%; padding: .7rem; border: 0; border-radius: .55rem; background: #0B7568; color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
  button:focus-visible { outline: 2px solid #0E8F7E; outline-offset: 2px; }
  .ok { border-color: #C4E6D0; background: #ECF7F0; color: #14532D; }
  .ok b.big { display: block; font-size: 1.15rem; }
</style>
<script async data-tk-test src="${c.scriptSrc}"></script>
<script src="/teste.js" defer></script>
</head>
<body>
<main>
  <p class="tag">Página de teste do traqueamento</p>
  <h1>${c.name}</h1>
  <p class="muted">Esta página já carregou o script do cliente (PageView). Preencha e envie o formulário para gerar um Lead de teste.</p>
  ${c.noMeta ? html`<p class="muted">${NO_META_TEST}</p>` : ''}
  <p class="muted">${realTestWarning(!c.noMeta)}</p>
  <form id="form-teste" method="post" action="javascript:void 0">
    <label>Nome <input name="nome" autocomplete="name" required></label>
    <label>E-mail <input type="email" name="email" autocomplete="email" required></label>
    <label>WhatsApp <input type="tel" name="whatsapp" autocomplete="tel" placeholder="(11) 91234-5678" required></label>
    <button>Enviar</button>
  </form>
  <div id="obrigado" class="ok" hidden>
    <b class="big">Obrigado!</b>
    Lead enviado. Volte ao painel: o Sinal do cliente mostra o evento em alguns segundos.
  </div>
  <p class="muted">Na Meta, confira em Gerenciador de Eventos, Testar eventos.</p>
</main>
</body>
</html>`;
}
