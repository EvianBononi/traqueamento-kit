import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  activeKinds,
  adsSendToOptions,
  CONFIG_INVALID,
  DEFAULT_LEAD_SELECTOR,
  parseEventForm,
  VISIT_KEY,
  type EventDefinition,
  type EventFormValues,
  deriveFromSite,
  normalizeSite,
  parseOrigins,
  siteMode,
  isAutoHostname,
  newAutoSite,
  scriptSrc,
  validSiteHostname,
  slugify,
  MAX_SITES,
  SWAP_GONE,
  validateHostname,
  validateLeadSelector,
  validateLeadPage,
  validateName,
  validateOrigins,
  validatePixelId,
  PLATFORM_KINDS,
  PLATFORMS,
  type Platform,
  type PlatformFields,
  type PlatformKind,
} from '@tk/admin';
import type { Deps, Env, Session } from './deps';
import { RateLimiter } from './ratelimit';
import { SessionCache, tokenExpiry, tokenKey, unverifiedSub } from './session';
import { mountAcompanhamento } from './acompanhamento';
import { mountGeral } from './geral';
import { analysisBack, analysisHref, formFields, GTM_TOO_BIG, IA_OK_MESSAGES, MAX_UPLOAD_BODY, mountIa, platformPrefill, readCapped, readGtmFile } from './ia';
import type { GtmSummary } from '@tk/ai';
import { EVENTOS_JS, EVENTOS_JS_PATH } from './eventos-js';
import { PANEL_CSS, PANEL_CSS_PATH } from './styles';
import {
  canTest,
  clientSites,
  clientsPage,
  hasMeta,
  type ClientView,
  EMPTY_NEW_CLIENT,
  healthOf,
  KIND_SLUGS,
  LOGO_FILES,
  loginPage,
  messagePage,
  newClientPage,
  SECTION_PAGES,
  sectionHref,
  SIMULATE_NEEDS_PIXEL,
  testPage,
  TAILWIND_PATH,
  type DetailErrors,
  type EventsUi,
  type Flash,
  type NavCtx,
  type NewClientValues,
  type PlatformsUi,
  type Results,
  type Section,
} from './views';

type AppEnv = { Bindings: Env; Variables: { deps: Deps; accessToken: string; email: string } };
type C = Context<AppEnv>;

export const NOT_MEMBER = 'Seu usuário não tem acesso a este painel.';
export const TOO_MANY = 'Muitas tentativas, aguarde alguns minutos.';

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'", // o Tailwind (Play CDN, servido daqui) injeta <style>
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "object-src 'none'",
].join('; ');

// Prefixo __Host-: só HTTPS, Path=/ e sem Domain (o cookie não vaza para outros subdomínios).
export const AT_COOKIE = '__Host-tk_at';
export const RT_COOKIE = '__Host-tk_rt';
const COOKIE_MAX_AGE = 60 * 60 * 24 * 14;
const cookieOpts = { httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: COOKIE_MAX_AGE } as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Limites de tamanho dos campos livres (nunca um 500 por entrada grande).
const MAX_SITE = 253;
const MAX_ORIGINS = 2048;
const MAX_TEST_CODE = 100;
const MAX_TOKEN = 4096;
const MAX_EMAIL = 320;
const MAX_PASSWORD = 1024;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const tooLong = (n: number) => `Use no máximo ${n} caracteres.`;

const OK_MESSAGES: Record<string, (version: string) => string> = {
  criado: () => 'Cliente criado e publicado.',
  meta: (v) => `Pixel da Meta salvo e ${v} publicada. Chega ao site em até 1 minuto.`,
  'meta-token': (v) => `Token novo salvo. ${v[0]?.toUpperCase()}${v.slice(1)} publicada. Chega ao site em até 1 minuto.`,
  ga4: (v) => `Google Analytics 4 salvo e ${v} publicada. Chega ao site em até 1 minuto.`,
  ads: (v) => `Google Ads salvo e ${v} publicada. Chega ao site em até 1 minuto.`,
  openai: (v) => `OpenAI Ads salvo e ${v} publicada. Chega ao site em até 1 minuto.`,
  removido: (v) => `Plataforma removida e ${v} publicada. Chega ao site em até 1 minuto.`,
  conversao: (v) => `Conversão salva e ${v} publicada. Chega ao site em até 1 minuto.`,
  'conversao-removida': (v) => `Conversão removida e ${v} publicada. Chega ao site em até 1 minuto.`,
  publicado: (v) => `${v[0]?.toUpperCase()}${v.slice(1)} publicada. Chega ao site em até 1 minuto.`,
  evento: (v) => `Evento salvo e ${v} publicada. Chega ao site em até 1 minuto.`,
  'evento-ligado': (v) => `Evento ligado e ${v} publicada. Chega ao site em até 1 minuto.`,
  'evento-desligado': (v) => `Evento desligado e ${v} publicada. Chega ao site em até 1 minuto.`,
  'evento-excluido': (v) => `Evento excluído e ${v} publicada. Chega ao site em até 1 minuto.`,
  excluido: () => 'Cliente excluído.',
  'site-removido': () => 'Site removido.',
  'troca-criada': () => 'Endereço novo criado. O antigo continua funcionando. Siga os passos abaixo do site.',
  'troca-cancelada': () => 'Troca cancelada. O site continua com o endereço de antes.',
  'troca-concluida': () => 'Endereço antigo removido. O site agora usa só o endereço novo.',
  ...IA_OK_MESSAGES,
};

function okFlash(c: C): Flash {
  if (c.req.query('msg') === 'site') {
    const site = normalizeSite(c.req.query('s') ?? '');
    return { kind: 'ok', text: `Site adicionado. Instale a linha do script nas páginas de ${site ?? 'novo site'}.` };
  }
  const msg = OK_MESSAGES[c.req.query('msg') ?? ''];
  if (!msg) return null;
  const v = c.req.query('v') ?? '';
  return { kind: 'ok', text: msg(/^\d{1,9}$/.test(v) ? `versão ${v}` : 'nova versão') };
}

function setSession(c: C, s: Session): void {
  setCookie(c, AT_COOKIE, s.accessToken, cookieOpts);
  setCookie(c, RT_COOKIE, s.refreshToken, cookieOpts);
}

function clearSession(c: C): void {
  deleteCookie(c, AT_COOKIE, { path: '/', secure: true, httpOnly: true, sameSite: 'Lax' });
  deleteCookie(c, RT_COOKIE, { path: '/', secure: true, httpOnly: true, sameSite: 'Lax' });
}

async function form(c: C): Promise<(key: string) => string> {
  const body = await c.req.parseBody();
  return (key) => {
    const v = body[key];
    return typeof v === 'string' ? v : '';
  };
}

/** Origem da página de teste: mesmo esquema do painel, host TEST_HOST. */
export function testOrigin(env: Env): string {
  return `${new URL(env.PANEL_ORIGIN).protocol}//${env.TEST_HOST}`;
}

const APP_JS = `// Um envio por formulário: o segundo clique (ou Enter) não manda de novo.
document.addEventListener('submit', function (e) {
  var f = e.target;
  if (!f || f.tagName !== 'FORM' || f.getAttribute('method') !== 'post') return;
  if (f.dataset.enviado) { e.preventDefault(); return; }
  f.dataset.enviado = '1';
  setTimeout(function () { f.querySelectorAll('button').forEach(function (b) { b.disabled = true; }); }, 0);
});
document.addEventListener('click', function (e) {
  var b = e.target.closest && e.target.closest('[data-copy]');
  if (!b) return;
  var el = document.getElementById(b.getAttribute('data-copy'));
  if (!el) return;
  var done = function () { var t = b.textContent; b.textContent = 'Copiado'; setTimeout(function () { b.textContent = t; }, 1500); };
  if (navigator.clipboard) navigator.clipboard.writeText(el.textContent).then(done);
  else { var r = document.createRange(); r.selectNodeContents(el); var s = getSelection(); s.removeAllRanges(); s.addRange(r); document.execCommand('copy'); done(); }
});
`;

const TEST_JS = `document.addEventListener('DOMContentLoaded', function () {
  var f = document.getElementById('form-teste');
  if (!f) return;
  // O script do traqueamento escuta o submit antes (fase de captura); aqui só evitamos sair da página.
  f.addEventListener('submit', function (e) {
    e.preventDefault();
    f.hidden = true;
    document.getElementById('obrigado').hidden = false;
  });
});
`;

/**
 * CSP da página de teste: o script e a coleta do motor do cliente e, só aqui, o gtag do Google
 * (GA4/Google Ads; o SDK não o carrega no modo de teste, mas a página não quebra se carregar).
 * O Pixel do navegador fica desligado no modo de teste. form-action 'none': se o JS falhar, o
 * formulário não sai da página.
 */
const GOOGLE_SCRIPT = 'https://www.googletagmanager.com';
const GOOGLE_CONNECT = [
  'https://www.googletagmanager.com',
  'https://www.google-analytics.com',
  'https://*.google-analytics.com',
  'https://*.analytics.google.com',
].join(' ');
function testCsp(hostname: string): string {
  const motor = `https://${hostname}`;
  return [
    "default-src 'none'",
    `script-src 'self' ${motor} ${GOOGLE_SCRIPT}`,
    "style-src 'unsafe-inline'",
    `img-src ${GOOGLE_CONNECT}`,
    `connect-src ${motor} ${GOOGLE_CONNECT}`,
    "form-action 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join('; ');
}

function js(c: C, body: string): Response {
  c.header('Content-Type', 'application/javascript; charset=utf-8');
  c.header('Cache-Control', 'public, max-age=300');
  return c.body(body);
}

export function createApp(makeDeps: (env: Env) => Deps, opts: { now?: () => number } = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const now = opts.now ?? Date.now;
  const loginLimiter = new RateLimiter(5, 10 * 60_000, 10_000); // por isolate
  const sessions = new SessionCache(); // por isolate: sessão de membro validada, até 30 s
  const userIds = new WeakMap<C, string>(); // id do membro logado, por requisição (Configurações gerais)

  app.onError((_err, c) => {
    console.error('panel_error'); // código fixo: sem detalhes nem dados nos logs
    return c.html(messagePage('Algo deu errado', 'Não foi possível concluir agora. Tente de novo em instantes.', false), 500);
  });
  app.notFound((c) => c.html(messagePage('Página não encontrada', 'Confira o endereço.', false), 404));

  // Cabeçalhos de segurança em todas as respostas.
  app.use('*', async (c, next) => {
    await next();
    if (!c.res.headers.has('Content-Security-Policy')) c.res.headers.set('Content-Security-Policy', CSP);
    c.res.headers.set('X-Frame-Options', 'DENY');
    c.res.headers.set('Referrer-Policy', 'same-origin');
    c.res.headers.set('X-Content-Type-Options', 'nosniff');
    c.res.headers.set('Strict-Transport-Security', 'max-age=31536000');
    if (!c.res.headers.has('Cache-Control')) c.res.headers.set('Cache-Control', 'no-store');
  });

  // Host da página de teste: só /teste/:id e /teste.js; nada de login, cookies ou rotas do painel.
  // No host do painel, /teste/* não existe (o script do cliente nunca roda na origem do painel).
  app.use('*', async (c, next) => {
    const url = new URL(c.req.url);
    const path = url.pathname;
    const isTestPath = path === '/teste.js' || path.startsWith('/teste/');
    if (url.hostname !== c.env.TEST_HOST) {
      if (isTestPath) return c.html(messagePage('Página não encontrada', 'Confira o endereço.', false), 404);
      return next();
    }
    const gone = () => c.text('Página não encontrada.', 404);
    if (c.req.method !== 'GET') return gone();
    if (path === '/teste.js') return js(c, TEST_JS);
    const id = /^\/teste\/([^/]+)$/.exec(path)?.[1] ?? '';
    if (!UUID_RE.test(id)) return gone();
    const client = await makeDeps(c.env).data.getClient(id);
    // Com Pixel da Meta, só com código de teste: sem ele, o Lead de teste iria para a Meta sem a marca de teste.
    // Sem Pixel da Meta, abre (nada vai para a Meta).
    if (!client || !client.hostname || !validSiteHostname(client.hostname) || !canTest(client)) return gone();
    // Endereço automático: o script e a coleta ficam no endereço do motor (com a chave do site).
    const src = scriptSrc(client.hostname, c.env.MOTOR_HOST);
    c.header('Content-Security-Policy', testCsp(new URL(src).hostname));
    return c.html(testPage({ name: client.name, scriptSrc: src, noMeta: !hasMeta(client) }));
  });

  // CSRF: todo POST precisa vir da origem configurada do painel.
  app.use('*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      const origin = c.req.header('origin');
      if (!origin || origin !== c.env.PANEL_ORIGIN) return c.text('Origem não permitida.', 403);
    }
    c.set('deps', makeDeps(c.env));
    await next();
  });

  app.get('/app.js', (c) => js(c, APP_JS));
  app.get(EVENTOS_JS_PATH, (c) => js(c, EVENTOS_JS));

  app.get(PANEL_CSS_PATH, (c) => {
    c.header('Content-Type', 'text/css; charset=utf-8');
    c.header('Cache-Control', 'public, max-age=300');
    return c.body(PANEL_CSS);
  });

  // Fonte Albert Sans (OFL), só os 4 pesos usados.
  app.get('/vendor/fonts/:file', async (c) => {
    if (!/^albert-sans-(400|500|600|700)\.woff2$/.test(c.req.param('file'))) return c.notFound();
    const res = await c.env.ASSETS.fetch(c.req.raw);
    if (!res.ok) return c.notFound();
    const out = new Response(res.body, res);
    out.headers.set('Cache-Control', 'public, max-age=86400');
    return out;
  });

  // Logos oficiais das plataformas (só os arquivos conhecidos).
  const LOGO_RE = new RegExp(`^(${LOGO_FILES.join('|')})\\.svg$`);
  app.get('/vendor/logos/:file', async (c) => {
    if (!LOGO_RE.test(c.req.param('file'))) return c.notFound();
    const res = await c.env.ASSETS.fetch(c.req.raw);
    if (!res.ok) return c.notFound();
    const out = new Response(res.body, res);
    out.headers.set('Content-Type', 'image/svg+xml');
    out.headers.set('Cache-Control', 'public, max-age=86400');
    return out;
  });

  app.get(TAILWIND_PATH, async (c) => {
    const res = await c.env.ASSETS.fetch(c.req.raw);
    return new Response(res.body, res); // cabeçalhos mutáveis
  });

  // ---------- Públicas ----------

  app.get('/entrar', (c) => c.html(loginPage()));

  app.post('/entrar', async (c) => {
    const { auth } = c.var.deps;
    const f = await form(c);
    const email = f('email').trim().toLowerCase();
    const password = f('password');
    const ip = c.req.header('cf-connecting-ip') ?? 'sem-ip';
    if (!loginLimiter.hit([`ip:${ip}`, `email:${email}`], now())) {
      return c.html(loginPage({ error: TOO_MANY, email: email.slice(0, MAX_EMAIL) }), 429);
    }
    const valid = email !== '' && password !== '' && email.length <= MAX_EMAIL && password.length <= MAX_PASSWORD;
    const session = valid ? await auth.signIn(email, password) : null;
    if (!session) return c.html(loginPage({ error: 'E-mail ou senha incorretos.', email: email.slice(0, MAX_EMAIL) }), 401);
    if (!(await auth.isMember(session.userId))) {
      await auth.signOut(session.accessToken);
      clearSession(c);
      return c.html(loginPage({ error: NOT_MEMBER, email }), 403);
    }
    loginLimiter.reset(`email:${email}`);
    // Token recém-emitido pelo Supabase Auth e membro confirmado: a primeira página não revalida.
    sessions.set(await tokenKey(session.accessToken), { userId: session.userId, email: session.email, member: true }, now(), tokenExpiry(session.accessToken));
    setSession(c, session);
    return c.redirect('/', 302);
  });

  // Sai em todos os dispositivos; com o access token vencido, renova antes para conseguir encerrar.
  app.post('/sair', async (c) => {
    const { auth } = c.var.deps;
    let at = getCookie(c, AT_COOKIE);
    const rt = getCookie(c, RT_COOKIE);
    if (at) sessions.delete(await tokenKey(at));
    if (!(at && (await auth.getUser(at)))) at = rt ? (await auth.refresh(rt))?.accessToken : undefined;
    if (at) await auth.signOut(at);
    clearSession(c);
    return c.redirect('/entrar', 302);
  });

  // ---------- Protegidas ----------

  app.use('*', async (c, next) => {
    const { auth } = c.var.deps;
    const at = getCookie(c, AT_COOKIE);
    const rt = getCookie(c, RT_COOKIE);
    const key = at ? await tokenKey(at) : null;
    const cached = key ? sessions.get(key, now()) : null;
    if (at && cached) {
      c.set('accessToken', at);
      c.set('email', cached.email);
      userIds.set(c, cached.userId);
      return next();
    }
    // Consulta de membro adiantada pelo `sub` do token, em paralelo com o getUser. Só vale se o
    // getUser validar o token e devolver o mesmo id; senão é descartada.
    const sub = at ? unverifiedSub(at) : null;
    const early = sub
      ? auth.isMember(sub).then(
          (member) => ({ ok: true as const, member }),
          (err: unknown) => ({ ok: false as const, err }),
        )
      : null;
    let user = at ? await auth.getUser(at) : null;
    let accessToken = at ?? '';
    const validatedAt = user ? at : undefined;
    if (!user && rt) {
      const s = await auth.refresh(rt);
      if (s) {
        setSession(c, s);
        user = { id: s.userId, email: s.email };
        accessToken = s.accessToken;
      }
    }
    if (!user) {
      clearSession(c);
      return c.redirect('/entrar', 302);
    }
    let member: boolean;
    if (early && user.id === sub) {
      const r = await early;
      if (!r.ok) throw r.err;
      member = r.member;
    } else {
      member = await auth.isMember(user.id);
    }
    if (!member) {
      await auth.signOut(accessToken);
      clearSession(c);
      return c.html(loginPage({ error: NOT_MEMBER }), 403);
    }
    // Só o token validado agora pelo getUser entra no cache (a renovação segue como antes).
    if (validatedAt && key) sessions.set(key, { userId: user.id, email: user.email, member: true }, now(), tokenExpiry(validatedAt));
    c.set('accessToken', accessToken);
    c.set('email', user.email);
    userIds.set(c, user.id);
    await next();
  });

  /** Barra lateral: todos os clientes com o ponto de status (último evento de cada um). */
  async function loadNav(c: C, at: NavCtx['at']) {
    const { clients, last } = await c.var.deps.data.panelNav();
    const t = now();
    const nav: NavCtx = {
      email: c.var.email,
      at,
      clients: clients.map((cl) => ({ id: cl.id, name: cl.name, health: healthOf(last.get(cl.id), t) })),
    };
    return { nav, clients, last };
  }

  app.get('/', async (c) => {
    const { nav, clients, last } = await loadNav(c, { page: 'lista' });
    const rows = clients.map((cl) => ({ ...cl, last: last.get(cl.id) }));
    return c.html(clientsPage(nav, rows, okFlash(c), now()));
  });

  /** Há chave de IA salva (a opção "Configurar com IA" do Novo cliente fica liberada). Erro do banco = não. */
  const aiReady = async (c: C) => {
    try {
      return Boolean(await c.var.deps.ai?.keyHint());
    } catch {
      return false;
    }
  };
  const newClient = async (c: C, v: NewClientValues, errors: Record<string, string>, flash: Flash, status: 200 | 413 | 422) => {
    const [{ nav }, ready] = await Promise.all([loadNav(c, { page: 'novo' }), aiReady(c)]);
    return c.html(newClientPage(nav, v, errors, flash, ready), status);
  };

  app.get('/clientes/novo', (c) => newClient(c, EMPTY_NEW_CLIENT, {}, null, 200));

  app.post('/clientes/novo', async (c) => {
    const { data, admin } = c.var.deps;
    // Corpo com no máximo o arquivo do GTM e os campos, contado no fluxo.
    const read = await readCapped(c.req.raw, MAX_UPLOAD_BODY);
    if (!read.ok) return newClient(c, { ...EMPTY_NEW_CLIENT, modo: 'ia' }, { gtm_file: `${GTM_TOO_BIG} Preencha o formulário de novo.` }, null, 413);
    const body = await formFields(c.req.url, c.req.raw.headers, read.bytes);
    const f = (k: string) => (typeof body[k] === 'string' ? (body[k] as string) : '');
    // O servidor ignora o que não pertence à opção escolhida (sem JS, as duas aparecem).
    const ia = f('modo') === 'ia';
    const v: NewClientValues = {
      name: f('name').trim(),
      site: f('site').trim(),
      pixelId: ia ? '' : f('pixelId').trim(),
      testEventCode: ia ? '' : f('testEventCode').trim(),
      hostname: f('hostname').trim().toLowerCase(),
      origins: f('origins').trim().toLowerCase(),
      mode: f('mode').trim(),
      leadFormSelector: f('leadFormSelector').trim(),
      leadPageContains: f('leadPageContains').trim(),
      modo: ia ? 'ia' : 'manual',
      readGtm: ia ? f('read_gtm') === '1' : true,
    };
    const token = ia ? '' : f('token').trim();
    const tOrigin = testOrigin(c.env);

    const errors: Record<string, string> = {};
    const check = (key: string, err: string | null) => {
      if (err) errors[key] = err;
    };
    check('name', validateName(v.name));
    const site = v.site.length > MAX_SITE ? null : normalizeSite(v.site);
    if (v.site.length > MAX_SITE) errors.site = tooLong(MAX_SITE);
    else if (!site) errors.site = 'Informe o site do cliente, por exemplo cliente.com.br.';
    // Meta é opcional, mas em par: Pixel e token juntos; código de teste só com Pixel.
    if (v.pixelId) check('pixelId', validatePixelId(v.pixelId));
    else if (token) errors.pixelId = 'Informe o ID do Pixel deste token, ou deixe o token em branco.';
    if (token.length > MAX_TOKEN) errors.token = tooLong(MAX_TOKEN);
    else if (v.pixelId && !token) errors.token = 'Cole o token da API de Conversões deste Pixel, ou deixe o Pixel em branco.';
    if (v.testEventCode.length > MAX_TEST_CODE) errors.testEventCode = tooLong(MAX_TEST_CODE);
    else if (v.testEventCode && !v.pixelId) errors.testEventCode = 'O código de teste é do Pixel da Meta: informe o Pixel ou deixe o código em branco.';
    // Configuração avançada: em branco = derivado do site.
    if (v.hostname) check('hostname', validateHostname(v.hostname));
    if (v.origins) check('origins', v.origins.length > MAX_ORIGINS ? tooLong(MAX_ORIGINS) : validateOrigins(v.origins));
    // Na tela só Automático (padrão) e Completo; CNAME e Sem DNS com endereço digitado exigem passo fora do painel.
    if (v.mode && v.mode !== 'auto' && v.mode !== 'completo') errors.mode = 'Escolha Automático ou Completo.';
    if (v.leadFormSelector) check('leadFormSelector', validateLeadSelector(v.leadFormSelector));
    check('leadPageContains', validateLeadPage(v.leadPageContains));
    for (const k of ['name', 'site', 'pixelId', 'hostname', 'mode', 'leadFormSelector', 'leadPageContains', 'testEventCode'] as const) {
      if (errors[k] && v[k].length > 2048) v[k] = ''; // não devolve entrada enorme
    }

    const derived = site ? deriveFromSite(site, tOrigin) : null;
    // Padrão: endereço automático (nada fora do painel). Completo: o domínio digitado ou t.<site>.
    const completo = v.mode === 'completo' || v.hostname !== '';
    const auto = completo ? null : newAutoSite();
    const hostname = auto ? auto.hostname : v.hostname || derived?.hostname || '';
    if (derived && !auto && !errors.hostname && (await data.hostnameTaken(hostname))) {
      errors[v.hostname ? 'hostname' : 'site'] = `O domínio ${hostname} já está em uso por outro cliente.`;
    }
    if (!errors.name && (await data.slugTaken(slugify(v.name)))) errors.name = 'Já existe um cliente com esse nome.';
    // Opção IA: chave salva e arquivo do GTM válido ANTES de criar o cliente.
    let gtm: GtmSummary | undefined;
    if (ia) {
      if (!(await aiReady(c))) errors.modo = 'Para usar a IA, cole a sua chave em Configurações gerais.';
      const file = await readGtmFile(body.gtm_file);
      if (file.ok) gtm = file.gtm;
      else errors.gtm_file = file.error;
    }
    if (Object.keys(errors).length > 0 || !derived || !site) return newClient(c, v, errors, null, 422);

    const origins = v.origins ? [...parseOrigins(v.origins), tOrigin] : derived.allowedOrigins;
    const res = await admin.registerClient({
      name: v.name,
      hostname,
      mode: auto ? auto.mode : siteMode(site, hostname),
      allowedOrigins: [...new Set(origins)],
      pixelId: v.pixelId || undefined,
      token: token || undefined,
      testEventCode: v.testEventCode || undefined,
      leadFormSelector: v.leadFormSelector || DEFAULT_LEAD_SELECTOR,
      leadPageContains: v.leadPageContains,
      ddi: '55',
    });
    if (!res.ok) return newClient(c, v, {}, { kind: 'error', text: `${res.message}${token ? ' Por segurança, digite o token de novo.' : ''}` }, 422);
    // Criado sem plataformas: a mesma análise do "Configurar com IA", sobre a página inicial do site.
    if (ia) return iaRoutes.analyzeNewClient(c, res.clientId, site, v.readGtm !== false, gtm);
    return c.redirect(`${sectionHref(res.clientId, 'instalacao')}?msg=criado`, 302);
  });

  async function loadClient(c: C) {
    const id = c.req.param('id') ?? '';
    if (!UUID_RE.test(id)) return null;
    return c.var.deps.data.getClient(id);
  }

  const notFound = (c: C) => c.html(messagePage('Cliente não encontrado', 'Ele pode ter sido excluído.', true), 404);
  type Client = NonNullable<Awaited<ReturnType<typeof loadClient>>>;
  type Extra = { results?: Results; simulateEmail?: string; ui?: PlatformsUi; eventsUi?: EventsUi; siteForm?: ClientView['siteForm']; swapForm?: ClientView['swapForm']; justCreated?: boolean };
  const render = async (c: C, client: Client, section: Section, flash: Flash, errors: DetailErrors, status: 200 | 422, extra: Extra = {}) => {
    const [{ nav }, events] = await Promise.all([
      loadNav(c, { page: 'cliente', id: client.id, section }),
      c.var.deps.data.recentEvents(client.id, 20),
    ]);
    return renderView(c, client, section, nav, events, flash, errors, status, extra);
  };
  type Events = Awaited<ReturnType<Deps['data']['recentEvents']>>;
  const renderView = (c: C, client: Client, section: Section, nav: NavCtx, events: Events, flash: Flash, errors: DetailErrors, status: 200 | 422, extra: Extra = {}) => {
    const view = { nav, client, events, now: now(), motorHost: c.var.deps.motorHost, testOrigin: testOrigin(c.env), flash, errors, ...extra };
    return c.html(SECTION_PAGES[section](view), status);
  };
  const SECTION_ROUTES: [string, Section][] = [
    ['/clientes/:id/plataformas', 'plataformas'],
    ['/clientes/:id/instalacao', 'instalacao'],
    ['/clientes/:id/webhooks', 'webhooks'],
    ['/clientes/:id/eventos', 'eventos'],
  ];
  for (const [path, section] of SECTION_ROUTES) {
    app.get(path, async (c) => {
      const id = c.req.param('id') ?? '';
      if (!UUID_RE.test(id)) return notFound(c);
      // Cliente, barra lateral e eventos ao mesmo tempo (antes: um depois do outro).
      const [client, { nav }, events] = await Promise.all([
        c.var.deps.data.getClient(id),
        loadNav(c, { page: 'cliente', id, section }),
        c.var.deps.data.recentEvents(id, 20),
      ]);
      if (!client) return notFound(c);
      const justCreated = section === 'instalacao' && c.req.query('msg') === 'criado';
      return renderView(c, client, section, { ...nav, at: { page: 'cliente', id: client.id, section } }, events, okFlash(c), {}, 200, justCreated ? { justCreated } : {});
    });
  }
  // Endereços da versão anterior do painel.
  for (const [old, section] of [['configuracoes', 'plataformas'], ['meta', 'plataformas'], ['teste', 'instalacao']] as const) {
    app.get(`/clientes/:id/${old}`, (c) => {
      const id = c.req.param('id');
      return UUID_RE.test(id) ? c.redirect(sectionHref(id, section), 302) : notFound(c);
    });
  }

  // ---------- Acompanhamento (acompanhamento.ts) ----------
  // A antiga "Visão geral" (/clientes/:id) virou o Acompanhamento.
  app.get('/clientes/:id', (c) => {
    const id = c.req.param('id');
    return UUID_RE.test(id) ? c.redirect(sectionHref(id, 'acompanhamento'), 302) : notFound(c);
  });
  const acompanhamento = mountAcompanhamento(app, { now, loadNav, testOrigin });

  // ---------- Plataformas ----------

  const KIND_BY_SLUG = new Map<string, PlatformKind>(PLATFORM_KINDS.map((k) => [KIND_SLUGS[k], k]));
  const CONV_RE = /^[a-z0-9_]{1,32}$/;
  const MAX_FIELD = 4096;
  const FLASH: Record<PlatformKind, string> = { meta: 'meta', ga4: 'ga4', google_ads: 'ads', openai: 'openai' };
  const platformsHref = (id: string) => sectionHref(id, 'plataformas');

  /** Lê o formulário de uma plataforma. Campos longos demais viram erro (nunca 500). */
  async function platformForm(c: C): Promise<{ label: string; fields: PlatformFields; values: Record<string, string>; tooLong: boolean }> {
    const f = await form(c);
    const keys = ['pixelId', 'token', 'testEventCode', 'measurementId', 'apiSecret', 'conversionId'] as const;
    const fields: PlatformFields = {};
    for (const k of keys) fields[k] = f(k);
    const label = f('label');
    const tooLong = label.length > MAX_FIELD || keys.some((k) => (fields[k] ?? '').length > MAX_FIELD);
    // O que volta no formulário quando há erro: nunca o token nem a chave secreta.
    const values: Record<string, string> = {};
    for (const k of ['label', 'pixelId', 'testEventCode', 'measurementId', 'conversionId'] as const) {
      const v = k === 'label' ? label : (fields[k] ?? '');
      values[k] = v.length > 200 ? '' : v;
    }
    return { label, fields, values, tooLong };
  }

  /** Cliente + plataforma pelo par (cliente, id do destino); outro cliente ou id inválido = null. */
  async function loadPlatform(c: C) {
    const client = await loadClient(c);
    const pid = c.req.param('pid') ?? '';
    const platform = client && UUID_RE.test(pid) ? client.platforms.find((p) => p.id === pid) : undefined;
    return client && platform ? { client, platform } : null;
  }

  const platformNotFound = (c: C) => c.html(messagePage('Plataforma não encontrada', 'Ela pode ter sido removida.', true), 404);

  /**
   * Republica a config (todas as plataformas ativas, os eventos como estão) e volta para Plataformas com a
   * versão. `renames`: conversões do Google Ads que mudaram de "AW-…/rótulo" (os eventos seguem).
   * Depois de uma remoção ou de uma troca de rótulo, tenta publicar duas vezes (com os mesmos `renames`).
   */
  async function republish(c: C, client: Client, msg: string, anchor: string, opts: { afterRemove?: boolean; renames?: Array<[string, string]>; backTo?: string } = {}) {
    const renamed = Boolean(opts.renames?.length);
    const publish = () => c.var.deps.admin.republish({ clientId: client.id, renames: renamed ? opts.renames : undefined });
    let pub = await publish();
    if (!pub.ok && (opts.afterRemove || renamed)) pub = await publish();
    if (!pub.ok) {
      const fresh = (await loadClient(c)) ?? client;
      const text = opts.afterRemove
        ? 'Plataforma removida, mas a nova versão não foi publicada. Salve qualquer plataforma para publicar.'
        : renamed
          ? 'O rótulo foi trocado, mas a nova versão não foi publicada. Confira em Eventos as conversões e salve de novo.'
          : `Dados salvos, mas a nova versão não foi publicada: ${pub.message} Tente salvar de novo.`;
      return render(c, fresh, 'plataformas', null, { platforms: text }, 422);
    }
    if (opts.backTo) return c.redirect(`${opts.backTo}&v=${pub.version}`, 302);
    return c.redirect(`${platformsHref(client.id)}?msg=${msg}&v=${pub.version}${anchor ? `#${anchor}` : ''}`, 302);
  }

  const showPlatforms = (c: C, client: Client, ui: PlatformsUi, status: 200 | 422 = 200) => render(c, client, 'plataformas', null, {}, status, { ui });

  app.get('/clientes/:id/plataformas/adicionar', async (c) => {
    const client = await loadClient(c);
    if (!client) return notFound(c);
    return showPlatforms(c, client, { open: 'galeria' });
  });

  app.get('/clientes/:id/plataformas/adicionar/:kind', async (c) => {
    const client = await loadClient(c);
    const kind = KIND_BY_SLUG.get(c.req.param('kind'));
    if (!client || !kind) return notFound(c);
    // Vindo do "Configurar com IA": o ID achado na página já vem preenchido (só no formato certo).
    const values = platformPrefill(kind, (k) => c.req.query(k));
    return showPlatforms(c, client, { open: 'adicionar', kind, ...(values ? { values } : {}), volta: analysisBack(c.req.query('volta')) });
  });

  app.post('/clientes/:id/plataformas/adicionar/:kind', async (c) => {
    const client = await loadClient(c);
    const kind = KIND_BY_SLUG.get(c.req.param('kind'));
    if (!client || !kind) return notFound(c);
    const f = await platformForm(c);
    const volta = analysisBack(c.req.query('volta'));
    const back = (error: string) => showPlatforms(c, client, { open: 'adicionar', kind, values: f.values, volta, error: `${error}${kind === 'meta' || kind === 'ga4' ? ' Por segurança, cole a chave de novo.' : ''}` }, 422);
    if (f.tooLong) return back(tooLong(MAX_FIELD));
    const res = await c.var.deps.admin.createPlatform({ clientId: client.id, kind, label: f.label, fields: f.fields });
    if (!res.ok) return back(res.message);
    // Aberto a partir de uma análise da IA: publica e volta para ela.
    if (volta) return republish(c, client, FLASH[kind], '', { backTo: `${analysisHref(client.id, volta)}?ok=plat&k=${kind}` });
    return republish(c, client, FLASH[kind], `p-${res.id}`);
  });

  app.get('/clientes/:id/plataformas/:pid/editar', async (c) => {
    const found = await loadPlatform(c);
    if (!found) return platformNotFound(c);
    return showPlatforms(c, found.client, { open: 'editar', id: found.platform.id });
  });

  app.post('/clientes/:id/plataformas/:pid', async (c) => {
    const found = await loadPlatform(c);
    if (!found) return platformNotFound(c);
    const { client, platform } = found;
    const f = await platformForm(c);
    const typedSecret = Boolean(f.fields.token?.trim() || f.fields.apiSecret?.trim());
    const back = (error: string) =>
      showPlatforms(c, client, { open: 'editar', id: platform.id, values: f.values, error: `${error}${typedSecret ? ' Por segurança, cole a chave de novo.' : ''}` }, 422);
    if (f.tooLong) return back(tooLong(MAX_FIELD));
    const res = await c.var.deps.admin.updatePlatform({ clientId: client.id, id: platform.id, label: f.label, fields: f.fields });
    if (!res.ok) return back(res.message);
    const msg = res.kind === 'meta' && f.fields.token?.trim() ? 'meta-token' : FLASH[res.kind];
    return republish(c, client, msg, `p-${platform.id}`, { renames: res.renames });
  });

  app.post('/clientes/:id/plataformas/:pid/remover', async (c) => {
    const found = await loadPlatform(c);
    if (!found) return platformNotFound(c);
    const res = await c.var.deps.admin.removePlatform(found.client.id, found.platform.id);
    if (!res.ok) return showPlatforms(c, found.client, { open: 'editar', id: found.platform.id, error: res.message }, 422);
    return republish(c, found.client, 'removido', '', { afterRemove: true });
  });

  app.post('/clientes/:id/plataformas/:pid/testar', async (c) => {
    const found = await loadPlatform(c);
    if (!found) return platformNotFound(c);
    const result = await c.var.deps.admin.checkPlatform(found.client.id, found.platform.id);
    return showPlatforms(c, found.client, { open: 'resultado', id: found.platform.id, result });
  });

  /** Conta do Google Ads do cliente e, se houver, a conversão do endereço. */
  async function loadConversion(c: C) {
    const found = await loadPlatform(c);
    if (!found || found.platform.kind !== 'google_ads') return null;
    const convId = c.req.param('cid');
    if (convId === undefined) return { ...found, convId: null };
    return CONV_RE.test(convId) && found.platform.conversions.some((x) => x.id === convId) ? { ...found, convId } : null;
  }

  for (const path of ['/clientes/:id/plataformas/:pid/conversoes/nova', '/clientes/:id/plataformas/:pid/conversoes/:cid/editar']) {
    app.get(path, async (c) => {
      const found = await loadConversion(c);
      if (!found) return platformNotFound(c);
      return showPlatforms(c, found.client, { open: 'conversao', id: found.platform.id, convId: found.convId });
    });
  }

  for (const path of ['/clientes/:id/plataformas/:pid/conversoes', '/clientes/:id/plataformas/:pid/conversoes/:cid']) {
    app.post(path, async (c) => {
      const found = await loadConversion(c);
      if (!found) return platformNotFound(c);
      const f = await form(c);
      const values = { name: f('name').slice(0, 200), label: f('label').slice(0, 200) };
      const back = (error: string) => showPlatforms(c, found.client, { open: 'conversao', id: found.platform.id, convId: found.convId, values, error }, 422);
      if (f('name').length > MAX_FIELD || f('label').length > MAX_FIELD) return back(tooLong(MAX_FIELD));
      const res = await c.var.deps.admin.saveConversion({
        clientId: found.client.id,
        destinationId: found.platform.id,
        conversionId: found.convId ?? undefined,
        name: f('name'),
        label: f('label'),
      });
      if (!res.ok) return back(res.message);
      return republish(c, found.client, 'conversao', `p-${found.platform.id}`, { renames: res.renames });
    });
  }

  app.post('/clientes/:id/plataformas/:pid/conversoes/:cid/remover', async (c) => {
    const found = await loadConversion(c);
    if (!found || !found.convId) return platformNotFound(c);
    const res = await c.var.deps.admin.removeConversion({ clientId: found.client.id, destinationId: found.platform.id, conversionId: found.convId });
    if (!res.ok) return showPlatforms(c, found.client, { open: 'conversao', id: found.platform.id, convId: found.convId, error: res.message }, 422);
    return republish(c, found.client, 'conversao-removida', `p-${found.platform.id}`);
  });

  // ---------- Configurar com IA e Configurações gerais (ia.ts, geral.ts) ----------
  // Antes de /clientes/:id/eventos/:key: "ia" não é a chave de um evento.
  const iaRoutes = mountIa(app, {
    now,
    testOrigin,
    clientView: async (c, client, flash = null) => {
      const [{ nav }, events] = await Promise.all([loadNav(c, { page: 'cliente', id: client.id, section: 'eventos' }), c.var.deps.data.recentEvents(client.id, 20)]);
      return { nav, client, events, now: now(), motorHost: c.var.deps.motorHost, testOrigin: testOrigin(c.env), flash, errors: {} };
    },
  });
  mountGeral(app, {
    loadNav,
    now,
    userId: (c) => {
      const id = userIds.get(c);
      if (!id) throw new Error('no_user_id'); // nunca segue sem saber quem está logado
      return id;
    },
    tokenKey,
    forgetUser: (userId, exceptKey) => sessions.deleteUser(userId, exceptKey),
  });

  // ---------- Eventos (construtor) ----------

  const EVENT_KEY_RE = /^[A-Za-z0-9_.-]{1,64}$/;
  const MAX_EVENT_FIELD = 4096;
  const eventsHref = (id: string) => sectionHref(id, 'eventos');
  const EVENT_FIELDS = [
    'name', 'trigger', 'form_which', 'form_selector', 'link_contains', 'element_selector', 'datalayer_event', 'pages', 'pages_contains', 'never_pages',
    'to_meta', 'meta_event', 'meta_custom', 'to_ga4', 'ga4_event', 'to_google_ads', 'to_openai', 'openai_kind', 'openai_name', 'confirm_pages',
  ] as const;

  /** Campos do editor; `ads_send_to` pode repetir (um select por conversão). Campo enorme = erro, nunca 500. */
  async function eventForm(c: C): Promise<{ values: EventFormValues; tooLong: boolean }> {
    const body = await c.req.parseBody({ all: true });
    const one = (k: string) => {
      const v = body[k];
      const x = Array.isArray(v) ? v[0] : v;
      return typeof x === 'string' ? x : '';
    };
    const values: EventFormValues = {};
    for (const k of EVENT_FIELDS) values[k] = one(k);
    const ads = body.ads_send_to;
    values.ads_send_to = (Array.isArray(ads) ? ads : [ads]).filter((x): x is string => typeof x === 'string').slice(0, 25).join('\n');
    const tooLong = Object.values(values).some((v) => v.length > MAX_EVENT_FIELD);
    if (tooLong) for (const k of Object.keys(values)) if ((values[k] ?? '').length > MAX_EVENT_FIELD) values[k] = '';
    return { values, tooLong };
  }

  /** Cliente + evento pelo par (cliente da URL, chave); chave inválida ou de outro cliente = null. */
  async function loadEvent(c: C) {
    const client = await loadClient(c);
    const key = c.req.param('key') ?? '';
    const event = client && EVENT_KEY_RE.test(key) ? client.eventList.find((e) => e.key === key) : undefined;
    return client && event ? { client, event } : null;
  }

  const eventNotFound = (c: C) => c.html(messagePage('Evento não encontrado', 'Ele pode ter sido excluído.', true), 404);
  const showEvents = (c: C, client: Client, ui: EventsUi, status: 200 | 422 = 200) => render(c, client, 'eventos', null, {}, status, { eventsUi: ui });
  const eventCtx = (client: Client, visit: boolean, original?: EventDefinition) => ({
    visit,
    kinds: activeKinds(client.platforms),
    adsSendTo: new Set(adsSendToOptions(client.platforms).keys()),
    original,
  });
  /** Config publicada fora do esquema: nada é salvo por cima (a tela mostra o erro). */
  const blocked = (c: C, client: Client) => render(c, client, 'eventos', null, { events: CONFIG_INVALID }, 422);

  app.get('/clientes/:id/eventos/novo', async (c) => {
    const client = await loadClient(c);
    if (!client) return notFound(c);
    return showEvents(c, client, { open: 'novo' });
  });

  app.post('/clientes/:id/eventos/novo', async (c) => {
    const client = await loadClient(c);
    if (!client) return notFound(c);
    if (client.configInvalid) return blocked(c, client);
    const { values, tooLong } = await eventForm(c);
    const back = (ui: { errors?: Record<string, string>; error?: string }) => showEvents(c, client, { open: 'novo', values, ...ui }, 422);
    if (tooLong) return back({ error: `Use no máximo ${MAX_EVENT_FIELD} caracteres em cada campo.` });
    const parsed = parseEventForm(values, eventCtx(client, false));
    if (!parsed.ok) return back({ errors: parsed.errors });
    const res = await c.var.deps.admin.saveEvent({ clientId: client.id, originalKey: null, event: parsed.event });
    if (!res.ok) return back({ error: res.message });
    return c.redirect(`${eventsHref(client.id)}?msg=evento&v=${res.version}#ev-${res.key}`, 302);
  });

  app.get('/clientes/:id/eventos/:key', async (c) => {
    const found = await loadEvent(c);
    if (!found) return eventNotFound(c);
    return showEvents(c, found.client, { open: 'editar', key: found.event.key });
  });

  app.post('/clientes/:id/eventos/:key', async (c) => {
    const found = await loadEvent(c);
    if (!found) return eventNotFound(c);
    const { client, event } = found;
    if (client.configInvalid) return blocked(c, client);
    const { values, tooLong } = await eventForm(c);
    const back = (ui: { errors?: Record<string, string>; error?: string }) => showEvents(c, client, { open: 'editar', key: event.key, values, ...ui }, 422);
    if (tooLong) return back({ error: `Use no máximo ${MAX_EVENT_FIELD} caracteres em cada campo.` });
    const parsed = parseEventForm(values, eventCtx(client, event.key === VISIT_KEY, event));
    if (!parsed.ok) return back({ errors: parsed.errors });
    const res = await c.var.deps.admin.saveEvent({ clientId: client.id, originalKey: event.key, event: parsed.event });
    if (!res.ok) return back({ error: res.message });
    return c.redirect(`${eventsHref(client.id)}?msg=evento&v=${res.version}#ev-${res.key}`, 302);
  });

  app.post('/clientes/:id/eventos/:key/interruptor', async (c) => {
    const found = await loadEvent(c);
    if (!found) return eventNotFound(c);
    if (found.client.configInvalid) return blocked(c, found.client);
    const enabled = (await form(c))('enabled') === '1';
    const res = await c.var.deps.admin.setEventEnabled({ clientId: found.client.id, key: found.event.key, enabled });
    if (!res.ok) return render(c, found.client, 'eventos', null, { events: res.message }, 422);
    return c.redirect(`${eventsHref(found.client.id)}?msg=${enabled ? 'evento-ligado' : 'evento-desligado'}&v=${res.version}#ev-${found.event.key}`, 302);
  });

  app.post('/clientes/:id/eventos/:key/excluir', async (c) => {
    const found = await loadEvent(c);
    if (!found) return eventNotFound(c);
    if (found.client.configInvalid) return blocked(c, found.client);
    const res = await c.var.deps.admin.deleteEvent({ clientId: found.client.id, key: found.event.key });
    if (!res.ok) return showEvents(c, found.client, { open: 'editar', key: found.event.key, error: res.message }, 422);
    return c.redirect(`${eventsHref(found.client.id)}?msg=evento-excluido&v=${res.version}`, 302);
  });

  app.post('/clientes/:id/webhooks/simular', async (c) => {
    const client = await loadClient(c);
    if (!client) return notFound(c);
    const f = await form(c);
    const email = f('email').trim().toLowerCase();
    const platform = f('platform');
    const back = (err: string) =>
      render(c, client, 'webhooks', null, { simulate: err }, 422, { simulateEmail: email.length <= MAX_EMAIL ? email : '' });
    if (email.length > MAX_EMAIL || !EMAIL_RE.test(email)) return back('Informe um e-mail válido.');
    if (!(PLATFORMS as readonly string[]).includes(platform)) return back('Escolha Hotmart ou Kiwify.');
    if (!client.webhookToken) return back('Este cliente ainda não tem URL de webhook.');
    if (!client.testEventCode) return back(hasMeta(client) ? 'Para simular, adicione um código de teste no pixel da Meta em Plataformas.' : SIMULATE_NEEDS_PIXEL);
    const res = await c.var.deps.admin.simulatePurchase({ platform: platform as Platform, webhookToken: client.webhookToken, email });
    return render(c, client, 'webhooks', null, {}, 200, { results: { simulate: res }, simulateEmail: email });
  });

  app.post('/clientes/:id/webhooks/simular-lead', async (c) => {
    const client = await loadClient(c);
    if (!client) return notFound(c);
    const f = await form(c);
    const email = f('email').trim().toLowerCase();
    const back = (err: string) =>
      render(c, client, 'webhooks', null, { simulate: err }, 422, { simulateEmail: email.length <= MAX_EMAIL ? email : '' });
    if (email.length > MAX_EMAIL || !EMAIL_RE.test(email)) return back('Informe um e-mail válido.');
    if (!client.webhookToken) return back('Este cliente ainda não tem URL de webhook.');
    if (!client.testEventCode) return back(hasMeta(client) ? 'Para simular, adicione um código de teste no pixel da Meta em Plataformas.' : SIMULATE_NEEDS_PIXEL);
    const res = await c.var.deps.admin.simulateGhlLead({ webhookToken: client.webhookToken, email });
    return render(c, client, 'webhooks', null, {}, 200, { results: { simulate: res }, simulateEmail: email });
  });

  // ---------- Sites do cliente (Instalação) ----------
  // Mesmas regras do cadastro: normalizeSite, validateHostname, deriveFromSite (t.<site> e as origens).
  // A config publicada não tem hostnames nem origens: adicionar/remover não republica.
  // Corpo pequeno em todo POST de sites (formulários de poucos campos).
  const sitesLimit = bodyLimit({
    maxSize: 4 * 1024,
    onError: (c) => c.html(messagePage('Pedido grande demais', 'Volte para a Instalação e tente de novo.', true), 413),
  });

  app.post('/clientes/:id/instalacao/sites', sitesLimit, async (c) => {
    const client = await loadClient(c);
    if (!client) return notFound(c);
    const f = await form(c);
    const typed = { site: f('site').trim(), hostname: f('hostname').trim().toLowerCase() };
    const values = { site: typed.site.length > MAX_SITE ? '' : typed.site, hostname: typed.hostname.length > MAX_SITE ? '' : typed.hostname };
    const errors: Record<string, string> = {};
    const back = () => render(c, client, 'instalacao', null, {}, 422, { siteForm: { values, errors } });
    const site = typed.site.length > MAX_SITE ? null : normalizeSite(typed.site);
    if (typed.site.length > MAX_SITE) errors.site = tooLong(MAX_SITE);
    else if (!site) errors.site = 'Informe o site do cliente, por exemplo cliente.com.br.';
    const hostErr = typed.hostname === '' ? null : typed.hostname.length > MAX_SITE ? tooLong(MAX_SITE) : validateHostname(typed.hostname);
    if (hostErr) errors.hostname = hostErr;
    if (!site || Object.keys(errors).length > 0) return back();
    const derived = deriveFromSite(site, testOrigin(c.env));
    // Em branco: endereço automático. Digitado: esse endereço (Completo no mesmo domínio do site).
    const hostname = typed.hostname || newAutoSite().hostname;
    if (clientSites(client).length >= MAX_SITES) {
      errors.form = `No máximo ${MAX_SITES} sites por cliente.`;
      return back();
    }
    if (typed.hostname && (await c.var.deps.data.hostnameTaken(hostname))) {
      errors.hostname = `O domínio ${hostname} já está em uso.`;
      return back();
    }
    const mode = typed.hostname ? siteMode(site, hostname) : 'sem_dns';
    const res = await c.var.deps.admin.addSite({ clientId: client.id, hostname, mode, allowedOrigins: derived.allowedOrigins });
    if (!res.ok) {
      errors.form = res.message;
      return back();
    }
    return c.redirect(`${sectionHref(client.id, 'instalacao')}?msg=site&s=${encodeURIComponent(site)}`, 302);
  });

  app.post('/clientes/:id/instalacao/sites/:host/remover', sitesLimit, async (c) => {
    const client = await loadClient(c);
    if (!client) return notFound(c);
    const host = c.req.param('host');
    const idx = validSiteHostname(host) ? clientSites(client).findIndex((x) => x.hostname === host) : -1;
    if (idx < 0) return c.html(messagePage('Site não encontrado', 'Ele pode ter sido removido.', true), 404);
    if (idx === 0) return render(c, client, 'instalacao', { kind: 'error', text: 'O site principal não pode ser removido.' }, {}, 422);
    const res = await c.var.deps.admin.removeSite(client.id, host);
    if (!res.ok) return render(c, client, 'instalacao', { kind: 'error', text: res.message }, {}, 422);
    return c.redirect(`${sectionHref(client.id, 'instalacao')}?msg=site-removido`, 302);
  });

  // ---------- Trocar o endereço de traqueamento de um site ----------
  // O endereço novo é uma linha nova (mesmas origens, ligada à antiga); as duas funcionam juntas até o dono
  // remover a antiga. Cliente sempre da URL; o site (:host) precisa ser deste cliente.
  /** Cliente da URL + o site dele (:host). null = cliente ou site não encontrado. */
  const loadSite = async (c: C) => {
    const client = await loadClient(c);
    if (!client) return null;
    const host = c.req.param('host') ?? '';
    const site = validSiteHostname(host) ? clientSites(client).find((x) => x.hostname === host) : undefined;
    return site ? { client, site } : null;
  };
  const siteNotFound = (c: C) => c.html(messagePage('Site não encontrado', 'Ele pode ter sido removido.', true), 404);
  const swapDone = (c: C, clientId: string, msg: string) => c.redirect(`${sectionHref(clientId, 'instalacao')}?msg=${msg}`, 302);

  app.post('/clientes/:id/instalacao/sites/:host/trocar', sitesLimit, async (c) => {
    const found = await loadSite(c);
    if (!found) return siteNotFound(c);
    const { client, site } = found;
    const f = await form(c);
    // destino=auto: trocar para o endereço automático (sem endereço digitado). Senão: o endereço digitado.
    const toAuto = f('destino') === 'auto';
    const typed = toAuto ? '' : f('hostname').trim().toLowerCase();
    const back = (error: string) =>
      render(c, client, 'instalacao', null, {}, 422, { swapForm: { from: site.hostname, hostname: typed.length > MAX_SITE ? '' : typed, error } });
    // Site já em troca: o formulário nem aparece na lista, o aviso vai no topo.
    const sites = clientSites(client);
    const blocked = site.replaces
      ? 'Este endereço já é o novo de uma troca. Conclua ou cancele essa troca antes.'
      : sites.some((x) => x.replaces === site.hostname)
        ? 'Este site já tem uma troca de endereço pendente.'
        : null;
    if (blocked) return render(c, client, 'instalacao', { kind: 'error', text: blocked }, {}, 422);
    if (toAuto) {
      if (isAutoHostname(site.hostname)) return back('Este site já usa o endereço automático.');
      if (sites.length >= MAX_SITES) return back(`No máximo ${MAX_SITES} endereços por cliente. Remova um site antes.`);
      const next = newAutoSite();
      const res = await c.var.deps.admin.startSwap({ clientId: client.id, from: site.hostname, hostname: next.hostname, mode: next.mode });
      if (!res.ok) return back(res.message);
      return swapDone(c, client.id, 'troca-criada');
    }
    const err = typed === '' ? 'Informe o endereço novo, por exemplo t.cliente.com.br.' : typed.length > MAX_SITE ? tooLong(MAX_SITE) : validateHostname(typed);
    if (err) return back(err);
    if (typed === site.hostname) return back('O endereço novo é igual ao atual.');
    if (sites.length >= MAX_SITES) return back(`No máximo ${MAX_SITES} endereços por cliente. Remova um site antes.`);
    if (await c.var.deps.data.hostnameTaken(typed)) return back(`O domínio ${typed} já está em uso.`);
    // Modo pelo domínio do site (o mesmo das origens deste site): Completo no mesmo domínio, senão Sem DNS.
    const domain = normalizeSite(site.allowedOrigins.find((o) => o.startsWith('https://')) ?? '') ?? site.hostname;
    const res = await c.var.deps.admin.startSwap({ clientId: client.id, from: site.hostname, hostname: typed, mode: siteMode(domain, typed) });
    if (!res.ok) return back(res.message);
    return swapDone(c, client.id, 'troca-criada');
  });

  app.post('/clientes/:id/instalacao/sites/:host/trocar/cancelar', sitesLimit, async (c) => {
    const found = await loadSite(c);
    if (!found) return siteNotFound(c);
    const res = await c.var.deps.admin.cancelSwap(found.client.id, found.site.hostname);
    if (!res.ok) return render(c, found.client, 'instalacao', { kind: 'error', text: res.message }, {}, 422);
    return swapDone(c, found.client.id, 'troca-cancelada');
  });

  app.post('/clientes/:id/instalacao/sites/:host/trocar/concluir', sitesLimit, async (c) => {
    const found = await loadSite(c);
    if (!found) return siteNotFound(c);
    if (!clientSites(found.client).some((x) => x.replaces === found.site.hostname)) {
      return render(c, found.client, 'instalacao', { kind: 'error', text: SWAP_GONE }, {}, 422);
    }
    const res = await c.var.deps.admin.finishSwap(found.client.id, found.site.hostname);
    if (!res.ok) return render(c, found.client, 'instalacao', { kind: 'error', text: res.message }, {}, 422);
    return swapDone(c, found.client.id, 'troca-concluida');
  });

  app.post('/clientes/:id/excluir', async (c) => {
    const client = await loadClient(c);
    if (!client) return notFound(c);
    const f = await form(c);
    if (f('confirmName').trim() !== client.name) {
      return acompanhamento.show(c, client, { delete: 'Digite o nome do cliente exatamente como aparece para confirmar.' });
    }
    const res = await c.var.deps.admin.deleteClient(client.id);
    if (!res.ok) return acompanhamento.show(c, client, { delete: res.message });
    return c.redirect('/?msg=excluido', 302);
  });

  return app;
}
