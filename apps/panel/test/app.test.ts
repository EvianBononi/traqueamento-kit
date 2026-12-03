import { describe, expect, it } from 'vitest';
import { buildConfig, DEFAULT_LEAD_SELECTOR, readConfigEvents, type ClientPlatform, type EventDefinition, type SeedInput } from '@tk/admin';
import { createApp } from '../src/app';
import { eventLabel } from '../src/views';
import type { ClientDetail, Deps, Env } from '../src/deps';

const CLIENT = '123e4567-e89b-42d3-a456-426614174000';
const TOKEN = 'EAA-token-que-nunca-pode-aparecer-7777';
const ORIGIN = 'http://localhost';
const TEST_ORIGIN = 'http://teste.test';
const ENV: Env = {
  SUPABASE_URL: 'x',
  SUPABASE_ANON_KEY: 'x',
  SUPABASE_SERVICE_KEY: 'x',
  MOTOR_HOST: 't.motor.test',
  PANEL_ORIGIN: ORIGIN,
  TEST_HOST: 'teste.test',
  ASSETS: { fetch: async () => new Response('/* tailwind */', { headers: { 'content-type': 'text/javascript' } }) } as unknown as Fetcher,
};

const META_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const META2_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const GA4_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ADS_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const OAI_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
/** Destino de outro cliente: nunca está na lista deste. */
const FOREIGN_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const NEW_ID = '99999999-9999-4999-8999-999999999999';
const PLATFORMS: ClientPlatform[] = [
  { id: META_ID, kind: 'meta', label: 'Pixel principal', enabled: true, pixelId: '1234567890', tokenHint: 'EAA…7777', testEventCode: 'TEST42' },
  { id: GA4_ID, kind: 'ga4', label: null, enabled: true, measurementId: 'G-ABC1234', secretHint: '…9z8y' },
  {
    id: ADS_ID,
    kind: 'google_ads',
    label: null,
    enabled: true,
    conversionId: 'AW-123456789',
    conversions: [
      { id: 'lead', name: 'Lead', label: 'AbCdEfGhIjKlMn', event_key: 'lead' },
      { id: 'c0a1b2c3d4e', name: 'Lead do formulário', label: 'XyZ12AbCdEfG' },
    ],
  },
];
const META2: ClientPlatform = { id: META2_ID, kind: 'meta', label: 'Pixel de contingência', enabled: true, pixelId: '111222333444555', tokenHint: 'EAA…9xQ2', testEventCode: null, tokenSavedAt: '2026-12-03T18:58:00.000Z' };
const OPENAI: ClientPlatform = { id: OAI_ID, kind: 'openai', label: null, enabled: true, pixelId: 'oai_pixel_123' };

/** Eventos publicados: os 3 padrão (Lead com a conversão "Lead") e um personalizado do dataLayer. */
const AGENDAMENTO: EventDefinition = {
  key: 'agendamento',
  label: 'Agendamento',
  kind: 'custom',
  trigger: { type: 'datalayer_event', event: 'schedule' },
  conditions: [{ field: 'page_url', op: 'contains', value: '/form-' }],
  destinations: { meta: { enabled: true, event_name: 'Schedule', custom: false }, ga4: { enabled: true, event_name: 'schedule' } },
};
const EVENT_LIST: EventDefinition[] = [
  ...readConfigEvents(
    buildConfig({
      clientId: CLIENT,
      ddi: '55',
      leadFormSelector: DEFAULT_LEAD_SELECTOR,
      leadPageContains: '',
      events: { lead: true, whatsapp: false },
      platforms: { metaPixelIds: ['1234567890'], measurementIds: ['G-ABC1234'], adsAccounts: [{ conversionId: 'AW-123456789', conversions: [{ id: 'lead', name: 'Lead', label: 'AbCdEfGhIjKlMn', event_key: 'lead' }] }], openaiPixelIds: [] },
    }),
  ),
  AGENDAMENTO,
];

/** Config do cliente em produção hoje: Google Ads no formato antigo (`label` no evento, `lead_label` no topo). */
function prodConfig() {
  const cfg = buildConfig({
    clientId: CLIENT,
    ddi: '55',
    leadFormSelector: DEFAULT_LEAD_SELECTOR,
    leadPageContains: '',
    platforms: { metaPixelIds: ['1234567890'], measurementIds: ['G-ABC1234'], adsAccounts: [], openaiPixelIds: [] },
  });
  const [pv, lead, wa] = cfg.events as [EventDefinition, EventDefinition, EventDefinition];
  pv.destinations.google_ads = { enabled: false };
  lead.destinations.google_ads = { label: 'AbCdEfGhIjKlMn', enabled: true };
  wa.destinations.google_ads = { enabled: false };
  cfg.google_ads = { conversion_id: 'AW-123456789', lead_label: 'AbCdEfGhIjKlMn' };
  return cfg;
}

const detail: ClientDetail = {
  id: CLIENT,
  name: 'Clínica Teste',
  hostname: 't.clinica.com.br',
  mode: 'cname',
  pixelId: '1234567890',
  publishedVersion: 3,
  allowedOrigins: ['https://clinica.com.br'],
  tokenHint: 'EAA…7777',
  testEventCode: 'TEST42',
  leadFormSelector: '#form-inscricao',
  leadPageContains: '/inscricao',
  testCodeActive: true,
  ga4: { measurementId: 'G-ABC1234', secretHint: '…9z8y' },
  googleAds: { conversionId: 'AW-123456789' },
  platforms: PLATFORMS,
  webhookToken: 'wh0123456789abcdef0123456789abcdef',
  // WhatsApp desligado: toda republicação precisa manter os interruptores atuais.
  events: { lead: true, whatsapp: false },
  eventList: EVENT_LIST,
};
const GA4_SECRET = 'ga4-segredo-NAO-PODE-VAZAR-9z8y';

function setup(
  opts: { registerFails?: boolean; noTestCode?: boolean; noEvents?: boolean; evilName?: boolean; noWebhook?: boolean; publishFails?: boolean; evilAds?: boolean; twoPixels?: boolean; openai?: boolean; removeFails?: boolean; partialMeta?: boolean; evilEvent?: boolean; configInvalid?: boolean; prodAds?: boolean; auto?: boolean } = {},
) {
  const calls = {
    register: [] as SeedInput[],
    publish: [] as unknown[],
    del: [] as string[],
    signOut: [] as string[],
    create: [] as unknown[],
    updatePlatform: [] as unknown[],
    remove: [] as unknown[],
    conv: [] as unknown[],
    convRemove: [] as unknown[],
    check: [] as unknown[],
    simulate: [] as unknown[],
    simulateLead: [] as unknown[],
    events: [] as unknown[],
  };
  const deps: Deps = {
    motorHost: 't.motor.test',
    auth: {
      async signIn(email, password) {
        if (password !== 'senha-certa') return null;
        if (email === 'dono@x.com') return { userId: 'u1', email, accessToken: 'AT1', refreshToken: 'RT1' };
        if (email === 'intruso@x.com') return { userId: 'u2', email, accessToken: 'AT2', refreshToken: 'RT2' };
        return null;
      },
      getUser: async (at: string) => {
        const id = ({ AT1: 'u1', AT1b: 'u1', AT2: 'u2' } as Record<string, string>)[at];
        return id ? { id, email: id === 'u1' ? 'dono@x.com' : 'intruso@x.com' } : null;
      },
      refresh: async (rt) => (rt === 'RT1' ? { userId: 'u1', email: 'dono@x.com', accessToken: 'AT1b', refreshToken: 'RT1b' } : null),
      isMember: async (id) => id === 'u1',
      signOut: async (at) => {
        calls.signOut.push(at);
      },
    },
    data: {
      panelSummary: async () => ({ events: {}, server: {}, browser: {}, failures: [] }),
      retryDeliveries: async () => 0,
      listClients: async () => [{ ...detail, ...(opts.evilName ? { name: EVIL } : {}) }],
      getClient: async (id) =>
        id === CLIENT
          ? {
              ...detail,
              ...(opts.noTestCode ? { testEventCode: null, testCodeActive: false } : {}),
              ...(opts.evilName ? { name: EVIL } : {}),
              ...(opts.noWebhook ? { webhookToken: null } : {}),
              ...(opts.evilEvent ? { eventList: [...EVENT_LIST, EVIL_EVENT] } : {}),
              ...(opts.configInvalid ? { eventList: [], configInvalid: true } : {}),
              ...(opts.prodAds ? { eventList: readConfigEvents(prodConfig(), PLATFORMS) } : {}),
              ...(opts.auto ? { hostname: 'abc123def456@auto', mode: 'sem_dns' as const, sites: undefined } : {}),
              platforms: [
                ...PLATFORMS.map((p) =>
                  opts.evilAds && p.kind === 'google_ads'
                    ? { ...p, label: EVIL, conversions: [{ id: 'cx', name: '"><script>x(1)</script>', label: 'Lead_1' }] }
                    : opts.evilAds && p.kind === 'meta'
                      ? { ...p, label: EVIL }
                      : p,
                ),
                ...(opts.twoPixels ? [META2] : []),
                ...(opts.openai ? [OPENAI] : []),
              ],
            }
          : null,
      lastEvents: async (ids) =>
        new Map(ids.filter((id) => id === CLIENT && !opts.noEvents).map((id) => [id, { time: '2026-12-02T12:00:05Z', name: 'Lead', status: 'sent' as const }])),
      async panelNav() {
        const clients = await this.listClients();
        return { clients, last: await this.lastEvents(clients.map((x) => x.id)) };
      },
      recentEvents: async (id) =>
        opts.partialMeta
          ? [
              { time: '2026-12-02T12:00:05Z', name: 'lead', status: 'failed', source: 'web', meta: 'failed', ga4: 'none', metaCount: { total: 2, failed: 1 } },
              { time: '2026-12-02T12:00:00Z', name: 'page_view', status: 'sent', source: 'web', meta: 'sent', ga4: 'none', metaCount: { total: 2, failed: 0 } },
            ]
          : id === CLIENT && !opts.noEvents
          ? [
              { time: '2026-12-02T12:00:05Z', name: 'lead', status: 'sent', source: 'web', meta: 'sent', ga4: 'none' },
              { time: '2026-12-02T12:00:00Z', name: 'page_view', status: 'failed', source: 'web', meta: 'failed', ga4: 'none' },
              { time: '2026-12-02T11:59:00Z', name: 'page_view', status: 'pending', source: 'web', meta: 'pending', ga4: 'none' },
              { time: '2026-12-02T11:58:00Z', name: 'purchase', status: 'sent', source: 'webhook:hotmart', meta: 'sent', ga4: 'failed' },
              { time: '2026-12-02T11:57:00Z', name: 'purchase', status: 'skipped', source: 'webhook:kiwify', meta: 'skipped', ga4: 'none' },
              { time: '2026-12-02T11:56:00Z', name: 'lead', status: 'sent', source: 'webhook:ghl', meta: 'sent', ga4: 'none' },
            ]
          : [],
      hostnameTaken: async (h) => h === 't.ocupado.com.br',
      slugTaken: async (s) => s === 'ja-existe',
    },
    admin: {
      async registerClient(input) {
        calls.register.push(input);
        if (opts.registerFails) return { ok: false, message: 'Falha ao cadastrar o hostname do traqueamento. Nada foi mantido: o cadastro foi desfeito.' };
        return { ok: true, clientId: CLIENT };
      },
      async republish(input) {
        calls.publish.push(input);
        if (opts.publishFails) return { ok: false, message: 'Não foi possível salvar agora.' };
        return { ok: true, version: 4 };
      },
      async saveEvent(input) {
        calls.events.push(['save', input]);
        if (opts.publishFails) return { ok: false, message: 'Não foi possível salvar agora. Tente de novo em instantes.' };
        return { ok: true, version: 5, key: input.originalKey ?? 'novo_evento' };
      },
      async setEventEnabled(input) {
        calls.events.push(['enabled', input]);
        return { ok: true, version: 5 };
      },
      async deleteEvent(input) {
        calls.events.push(['delete', input]);
        return input.key === 'page_view' ? { ok: false, message: 'A Visita não pode ser excluída. Dá para desligar ou mudar os destinos.' } : { ok: true, version: 5 };
      },
      async createPlatform(input) {
        calls.create.push(input);
        if (input.kind === 'meta' && !/^\d{10,20}$/.test(input.fields.pixelId ?? '')) return { ok: false, message: 'O Pixel ID deve ter de 10 a 20 dígitos.' };
        return { ok: true, id: NEW_ID };
      },
      async updatePlatform(input) {
        calls.updatePlatform.push(input);
        const kind = PLATFORMS.find((p) => p.id === input.id)?.kind ?? 'meta';
        if (kind === 'ga4' && !(input.fields.measurementId ?? '').startsWith('G-')) return { ok: false, message: 'O ID de métricas do GA4 começa com G-.' };
        return { ok: true, kind, renames: [] };
      },
      async removePlatform(clientId, id) {
        calls.remove.push([clientId, id]);
        if (opts.removeFails) return { ok: false, message: 'Este é o único pixel da Meta do cliente. Adicione outro antes de remover este.' };
        return { ok: true, kind: PLATFORMS.find((p) => p.id === id)?.kind ?? 'meta' };
      },
      async saveConversion(input) {
        calls.conv.push(input);
        return input.label.includes(' ') ? { ok: false, message: 'O rótulo tem só letras, números, - e _ (até 100).' } : { ok: true, renames: input.conversionId === 'lead' ? [['AW-123456789/AbCdEfGhIjKlMn', `AW-123456789/${input.label}`]] : [] };
      },
      async removeConversion(input) {
        calls.convRemove.push(input);
        return { ok: true };
      },
      async checkPlatform(clientId, id) {
        calls.check.push([clientId, id]);
        return id === META_ID ? { ok: true, message: 'Conexão com a Meta OK: Pixel “Pixel X” encontrado.' } : { ok: false, message: 'O Google recusou o envio de teste.' };
      },
      async simulatePurchase(input) {
        calls.simulate.push(input);
        return { ok: true, message: 'Compra de teste (Hotmart) enviada. Ela aparece em Eventos em alguns segundos.' };
      },
      async simulateGhlLead(input) {
        calls.simulateLead.push(input);
        return { ok: true, message: 'Lead de teste (GoHighLevel): enviado para a Meta (veja em Testar eventos).' };
      },
      async deleteClient(id) {
        calls.del.push(id);
        return { ok: true };
      },
      addSite: async () => ({ ok: true }),
      removeSite: async () => ({ ok: true }),
      startSwap: async () => ({ ok: true }),
      cancelSwap: async () => ({ ok: true }),
      finishSwap: async () => ({ ok: true }),
    },
  };
  const app = createApp(() => deps, { now: () => NOW });
  const req = (path: string, init: RequestInit = {}) => app.request(path, init, ENV);
  const post = (path: string, form: Record<string, string>, headers: Record<string, string> = {}) =>
    req(path, { method: 'POST', body: new URLSearchParams(form), headers: { origin: ORIGIN, cookie: '__Host-tk_at=AT1', ...headers } });
  return { app, req, post, calls };
}

const authed = { headers: { cookie: '__Host-tk_at=AT1' } };
const EVIL = '<script>alert(1)</script>"><img src=x>';
const EVIL_EVENT: EventDefinition = {
  key: 'evil',
  label: EVIL,
  kind: 'custom',
  trigger: { type: 'element_click', selector: EVIL },
  conditions: [{ field: 'page_path', op: 'starts_with', value: EVIL }],
  exclude_conditions: [{ field: 'page_url', op: 'contains', value: EVIL }],
  destinations: { meta: { enabled: true, event_name: EVIL, custom: true } },
};
/** 2 minutos depois do último evento falso. */
const NOW = Date.parse('2026-12-02T12:02:05Z');

function setCookies(res: Response): string[] {
  return res.headers.getSetCookie();
}

const newClientForm = {
  name: 'Clínica Nova',
  site: 'https://www.Nova.com.br/',
  pixelId: '1234567890123',
  token: TOKEN,
  testEventCode: '',
  // "Configuração avançada" vazia = valores derivados do site
  hostname: '',
  origins: '',
  mode: '',
  leadFormSelector: '',
  leadPageContains: '',
};

describe('autenticação', () => {
  it('sem sessão: redireciona para /entrar', async () => {
    const { req } = setup();
    for (const path of ['/', '/clientes/novo', `/clientes/${CLIENT}`]) {
      const res = await req(path);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/entrar');
    }
  });

  it('com sessão válida: lista os clientes com cabeçalhos de segurança', async () => {
    const { req } = setup();
    const res = await req('/', authed);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('Clínica Teste');
    expect(body).toContain('t.clinica.com.br');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('referrer-policy')).toBe('same-origin');
  });

  it('access token expirado: renova com o refresh token e regrava os cookies', async () => {
    const { req } = setup();
    const res = await req('/', { headers: { cookie: '__Host-tk_at=VENCIDO; __Host-tk_rt=RT1' } });
    expect(res.status).toBe(200);
    const cookies = setCookies(res);
    const at = cookies.find((c) => c.startsWith('__Host-tk_at=AT1b'));
    expect(at).toBeDefined();
    expect(at).toMatch(/HttpOnly/);
    expect(at).toMatch(/Secure/);
    expect(at).toMatch(/SameSite=Lax/);
    expect(at).toMatch(/Path=\//);
    expect(cookies.some((c) => c.startsWith('__Host-tk_rt=RT1b'))).toBe(true);
  });

  it('refresh inválido: apaga cookies e manda para /entrar', async () => {
    const { req } = setup();
    const res = await req('/', { headers: { cookie: '__Host-tk_at=VENCIDO; __Host-tk_rt=RUIM' } });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/entrar');
    expect(setCookies(res).some((c) => c.startsWith('__Host-tk_at=;'))).toBe(true);
  });

  it('usuário que não é membro: bloqueado e deslogado', async () => {
    const { req } = setup();
    const res = await req('/', { headers: { cookie: '__Host-tk_at=AT2' } });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('Seu usuário não tem acesso a este painel');
    expect(setCookies(res).some((c) => c.startsWith('__Host-tk_at=;'))).toBe(true);
  });

  it('POST /entrar correto: grava cookies httpOnly e vai para /', async () => {
    const { req } = setup();
    const res = await req('/entrar', {
      method: 'POST',
      headers: { origin: ORIGIN },
      body: new URLSearchParams({ email: 'dono@x.com', password: 'senha-certa' }),
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/');
    const at = setCookies(res).find((c) => c.startsWith('__Host-tk_at=AT1'));
    expect(at).toMatch(/HttpOnly/);
    expect(at).toMatch(/Secure/);
    expect(at).toMatch(/SameSite=Lax/);
  });

  it('POST /entrar com senha errada: mensagem em português, sem cookies', async () => {
    const { req } = setup();
    const res = await req('/entrar', {
      method: 'POST',
      headers: { origin: ORIGIN },
      body: new URLSearchParams({ email: 'dono@x.com', password: 'errada' }),
    });
    expect(res.status).toBe(401);
    expect(await res.text()).toContain('E-mail ou senha incorretos');
    expect(setCookies(res).some((c) => c.startsWith('__Host-tk_at=A'))).toBe(false);
  });

  it('POST /entrar de quem não é membro: bloqueado, sem cookies', async () => {
    const { req, calls } = setup();
    const res = await req('/entrar', {
      method: 'POST',
      headers: { origin: ORIGIN },
      body: new URLSearchParams({ email: 'intruso@x.com', password: 'senha-certa' }),
    });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('Seu usuário não tem acesso a este painel');
    expect(setCookies(res).some((c) => c.startsWith('__Host-tk_at=A'))).toBe(false);
    expect(calls.signOut).toEqual(['AT2']);
  });

  it('POST /sair apaga os cookies', async () => {
    const { post, calls } = setup();
    const res = await post('/sair', {});
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/entrar');
    const cookies = setCookies(res);
    expect(cookies.some((c) => c.startsWith('__Host-tk_at=;'))).toBe(true);
    expect(cookies.some((c) => c.startsWith('__Host-tk_rt=;'))).toBe(true);
    expect(calls.signOut).toEqual(['AT1']);
  });
});

describe('CSRF', () => {
  it('POST com Origin de outro site: 403 e nada é gravado', async () => {
    const { post, calls } = setup();
    const res = await post('/clientes/novo', newClientForm, { origin: 'https://atacante.com' });
    expect(res.status).toBe(403);
    expect(calls.register).toEqual([]);
  });

  it('POST sem Origin: 403', async () => {
    const { req, calls } = setup();
    const res = await req(`/clientes/${CLIENT}/excluir`, {
      method: 'POST',
      headers: { cookie: '__Host-tk_at=AT1' },
      body: new URLSearchParams({ confirmName: 'Clínica Teste' }),
    });
    expect(res.status).toBe(403);
    expect(calls.del).toEqual([]);
  });

  it('POST /entrar de outro site: 403', async () => {
    const { req } = setup();
    const res = await req('/entrar', {
      method: 'POST',
      headers: { origin: 'https://atacante.com' },
      body: new URLSearchParams({ email: 'dono@x.com', password: 'senha-certa' }),
    });
    expect(res.status).toBe(403);
  });
});

describe('novo cliente', () => {
  it('formulário em português com as três seções', async () => {
    const { req } = setup();
    const body = await (await req('/clientes/novo', authed)).text();
    for (const s of ['Nome do cliente', 'Site do cliente', 'ID do Pixel', 'Token da API de Conversões', 'Código de teste', 'Configuração avançada', 'Criar e publicar', 'type="password"']) {
      expect(body).toContain(s);
    }
  });

  it('caminho feliz: padrão é o endereço automático (Sem DNS, chave aleatória), redireciona para a Instalação', async () => {
    const { post, calls } = setup();
    const res = await post('/clientes/novo', newClientForm);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`/clientes/${CLIENT}/instalacao?msg=criado`);
    expect(calls.register).toEqual([
      {
        name: 'Clínica Nova',
        hostname: expect.stringMatching(/^[a-z0-9]{12}@auto$/),
        mode: 'sem_dns',
        allowedOrigins: ['https://nova.com.br', 'https://www.nova.com.br', TEST_ORIGIN],
        pixelId: '1234567890123',
        token: TOKEN,
        testEventCode: undefined,
        leadFormSelector: DEFAULT_LEAD_SELECTOR,
        leadPageContains: '',
        ddi: '55',
      },
    ]);
  });

  it('configuração avançada troca os valores derivados (a origem do painel continua)', async () => {
    const { post, calls } = setup();
    const res = await post('/clientes/novo', {
      ...newClientForm,
      hostname: 'Track.Nova.com.br',
      origins: 'HTTPS://LP.Nova.com.br',
      mode: 'completo',
      leadFormSelector: '#form',
      leadPageContains: '/obrigado',
    });
    expect(res.status).toBe(302);
    expect(calls.register[0]).toMatchObject({
      hostname: 'track.nova.com.br',
      mode: 'completo',
      allowedOrigins: ['https://lp.nova.com.br', TEST_ORIGIN],
      leadFormSelector: '#form',
      leadPageContains: '/obrigado',
    });
  });

  it('site inválido: erro em português', async () => {
    const { post, calls } = setup();
    const res = await post('/clientes/novo', { ...newClientForm, site: 'meu site' });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('Informe o site do cliente');
    expect(calls.register).toEqual([]);
  });

  it('dados inválidos: mostra os erros, não grava e não devolve o token', async () => {
    const { post, calls } = setup();
    const res = await post('/clientes/novo', { ...newClientForm, pixelId: '12', hostname: 'https://errado' });
    expect(res.status).toBe(422);
    const body = await res.text();
    expect(body).toContain('O Pixel ID deve ter de 10 a 20 dígitos');
    expect(body).toContain('Clínica Nova'); // mantém o que foi digitado
    expect(body).not.toContain(TOKEN);
    expect(calls.register).toEqual([]);
  });

  it('Completo sem domínio digitado: t.<site>', async () => {
    const { post, calls } = setup();
    expect((await post('/clientes/novo', { ...newClientForm, mode: 'completo' })).status).toBe(302);
    expect(calls.register[0]).toMatchObject({ hostname: 't.nova.com.br', mode: 'completo' });
  });

  it('CNAME e Sem DNS manual não estão mais na tela: recusados', async () => {
    for (const mode of ['cname', 'sem_dns']) {
      const { post, calls } = setup();
      const res = await post('/clientes/novo', { ...newClientForm, mode });
      expect(res.status).toBe(422);
      expect(await res.text()).toContain('Escolha Automático ou Completo.');
      expect(calls.register).toEqual([]);
    }
  });

  it('tela: modo Automático marcado por padrão, só Automático e Completo, ajuda em cada campo avançado', async () => {
    const { req } = setup();
    const body = await (await req('/clientes/novo', authed)).text();
    expect(body).toMatch(/value="auto"\s+checked/);
    expect(body).toContain('value="completo"');
    expect(body).not.toContain('value="cname"');
    expect(body).not.toContain('value="sem_dns"');
    for (const s of [
      'Em branco: endereço automático, funciona com o domínio do cliente em qualquer lugar. Só preencha para usar o modo Completo.',
      'Em branco: https://site e https://www.site.',
      'Em branco: qualquer formulário com e-mail ou telefone vira Lead.',
      'Em branco: todas as páginas. Ex.: /contato.',
    ]) expect(body).toContain(s);
  });

  it('domínio já usado (modo Completo): avisa e não grava', async () => {
    const { post, calls } = setup();
    const res = await post('/clientes/novo', { ...newClientForm, site: 'ocupado.com.br', mode: 'completo' });
    expect(res.status).toBe(422);
    const body = await res.text();
    expect(body).toContain('já está em uso');
    expect(body).not.toContain(TOKEN);
    expect(calls.register).toEqual([]);
  });

  it('falha ao gravar: mostra a mensagem e não devolve o token', async () => {
    const { post } = setup({ registerFails: true });
    const res = await post('/clientes/novo', newClientForm);
    expect(res.status).toBe(422);
    const body = await res.text();
    expect(body).toContain('Nada foi mantido');
    expect(body).not.toContain(TOKEN);
  });
});

describe('página do cliente', () => {
  it('Instalação: script, destino do DNS e Copiar; nunca o token', async () => {
    const { req } = setup();
    const res = await req(`/clientes/${CLIENT}/instalacao?msg=criado`, authed);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('&lt;script async src=&quot;https://t.clinica.com.br/s.js&quot;&gt;&lt;/script&gt;');
    expect(body).toContain('t.motor.test'); // destino do CNAME
    expect(body).toContain('Ela cuida das plataformas cadastradas: Meta, GA4, Google Ads e OpenAI Ads.');
    expect(body).toContain('aparecem em Testar eventos. O teste é um evento de verdade: conta no GA4 e no Google Ads deste cliente, e na Meta mesmo com o código de teste. Para testar sem misturar com campanhas, use plataformas só de teste.');
    expect(body).not.toContain('não entram nas campanhas');
    expect(body).toContain('Copiar');
    expect(body).toContain('Cliente criado');
    expect(body).not.toContain(TOKEN);
  });

  it('todas as seções respondem, com a barra lateral e o Sinal', async () => {
    const { req } = setup();
    for (const s of ['/acompanhamento', '/plataformas', '/instalacao', '/webhooks', '/eventos']) {
      const res = await req(`/clientes/${CLIENT}${s}`, authed);
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).toContain(`href="/clientes/${CLIENT}${s}" aria-current="page"`);
      expect(body).toContain('Recebendo eventos, o último há 2 min');
      expect(body).toContain('title="Lead às 09:00, enviado"');
      expect(body).toContain('dono@x.com');
      expect(body).not.toContain(TOKEN);
    }
  });

  it('a Visão geral virou o Acompanhamento: /clientes/:id redireciona; Testar agora e Zona de perigo ficam lá', async () => {
    const { req } = setup();
    const old = await req(`/clientes/${CLIENT}`, authed);
    expect(old.status).toBe(302);
    expect(old.headers.get('location')).toBe(`/clientes/${CLIENT}/acompanhamento`);
    const body = await (await req(`/clientes/${CLIENT}/acompanhamento`, authed)).text();
    expect(body).toContain('Testar agora');
    expect(body).toContain(`href="${TEST_ORIGIN}/teste/${CLIENT}"`);
    expect(body).toContain('Código de teste ativo');
    expect(body).toContain('Zona de perigo');
    expect(body).not.toContain('Primeiros passos');
    expect(body).not.toContain('Visão geral');
    expect(body).not.toContain('ainda não recebeu nenhum evento'); // já recebeu
    // Menu do cliente na ordem do desenho; o nome do cliente leva ao Acompanhamento.
    const menu = ['Plataformas', 'Eventos', 'Acompanhamento', 'Instalação', 'Webhooks'].map((t) => body.indexOf(`</svg>${t}</a>`));
    expect(menu.every((x, i) => x > 0 && (i === 0 || x > (menu[i - 1] ?? 0)))).toBe(true);
    expect(body).toContain(`<a class="nav-client" href="/clientes/${CLIENT}/acompanhamento" aria-current="true">`);
  });

  it('código de teste ativo: aviso claro no Acompanhamento e em Plataformas', async () => {
    const AVISO = 'Código de teste ativo: os eventos aparecem em Testar eventos, no Gerenciador de Eventos, e continuam contando na Meta. Remova quando terminar de testar.';
    const { req } = setup();
    for (const path of ['/acompanhamento', '/plataformas']) {
      const body = await (await req(`/clientes/${CLIENT}${path}`, authed)).text();
      expect(body).toContain(AVISO);
      expect(body).toContain('banner is-warn');
    }
    const sem = setup({ noTestCode: true });
    for (const path of ['/acompanhamento', '/plataformas']) expect(await (await sem.req(`/clientes/${CLIENT}${path}`, authed)).text()).not.toContain(AVISO);
  });

  it('Webhooks: URLs por plataforma com Copiar, instruções e Simular compra', async () => {
    const { req } = setup();
    const body = await (await req(`/clientes/${CLIENT}/webhooks`, authed)).text();
    expect(body).toContain(`https://t.motor.test/w/hotmart/${detail.webhookToken}`);
    expect(body).toContain(`https://t.motor.test/w/kiwify/${detail.webhookToken}`);
    expect(body).toContain('data-copy="wh-hotmart"');
    expect(body).toContain('Compra aprovada');
    expect(body).toContain('Cada compra aprovada vira um Purchase na Meta. No GA4, só quando a compra se liga a uma visita com GA4.');
    expect(body).toContain('Vai com o código de teste: aparece em Testar eventos e continua contando na Meta.');
    expect(body).not.toContain('não entra nas campanhas');
    expect(body).toContain(`action="/clientes/${CLIENT}/webhooks/simular"`);
    // GoHighLevel: URL, Copiar, os passos em português e o botão de simular lead
    expect(body).toContain('GoHighLevel (formulário)');
    expect(body).toContain(`<code id="wh-ghl">https://t.motor.test/w/ghl/${detail.webhookToken}</code>`);
    expect(body).toContain('data-copy="wh-ghl"');
    for (const s of ['<code>tk_vid</code>', 'Form Submitted', 'Webhook', 'Pixel da Meta']) expect(body).toContain(s);
    expect(body).toContain(`formaction="/clientes/${CLIENT}/webhooks/simular-lead"`);
    expect(body).toContain('Simular lead (GHL)');
    const none = await (await setup({ noWebhook: true }).req(`/clientes/${CLIENT}/webhooks`, authed)).text();
    expect(none).not.toContain('/w/hotmart/');
    expect(none).not.toContain('/w/ghl/');
    expect(none).not.toContain('Simular compra</button>');
  });

  it('endereços antigos /configuracoes, /meta e /teste levam às seções novas', async () => {
    const { req } = setup();
    const meta = await req(`/clientes/${CLIENT}/meta`, authed);
    expect(meta.status).toBe(302);
    expect(meta.headers.get('location')).toBe(`/clientes/${CLIENT}/plataformas`);
    const old = await req(`/clientes/${CLIENT}/configuracoes`, authed);
    expect(old.status).toBe(302);
    expect(old.headers.get('location')).toBe(`/clientes/${CLIENT}/plataformas`);
    expect((await req(`/clientes/${CLIENT}/teste`, authed)).headers.get('location')).toBe(`/clientes/${CLIENT}/instalacao`);
  });

  it('sem eventos: Sinal vazio com a frase de instalação e o aviso com Instalação e Plataformas', async () => {
    const { req } = setup({ noEvents: true });
    const body = await (await req(`/clientes/${CLIENT}/acompanhamento`, authed)).text();
    expect(body).toContain('Nenhum evento ainda. Instale a linha do script ou use Testar agora.');
    expect(body).toContain(`Este cliente ainda não recebeu nenhum evento. <a href="/clientes/${CLIENT}/instalacao">Instale a linha do script</a> · <a href="/clientes/${CLIENT}/plataformas">Cadastre as plataformas</a>`);
    const list = await (await req('/', authed)).text();
    expect(list).toContain('Nenhum evento ainda');
  });

  it('cliente inexistente: 404', async () => {
    const { req } = setup();
    expect((await req('/clientes/00000000-0000-4000-8000-000000000000/acompanhamento', authed)).status).toBe(404);
    expect((await req('/clientes/nao-e-uuid', authed)).status).toBe(404);
  });

  it('Instalação não tem mais o formulário do Lead (ele fica em Eventos)', async () => {
    const { req, post, calls } = setup();
    const body = await (await req(`/clientes/${CLIENT}/instalacao`, authed)).text();
    expect(body).not.toContain('name="leadFormSelector"');
    expect((await post(`/clientes/${CLIENT}/lead`, { leadFormSelector: '#novo', leadPageContains: '' })).status).toBe(404);
    expect(calls.publish).toEqual([]);
  });

  it('Excluir: nome errado não apaga; nome certo apaga', async () => {
    const { post, calls } = setup();
    const bad = await post(`/clientes/${CLIENT}/excluir`, { confirmName: 'outro' });
    expect(bad.status).toBe(422);
    const badBody = await bad.text();
    expect(badBody).toContain('Digite o nome do cliente exatamente');
    expect(badBody).toContain('<details class="danger" open');
    expect(calls.del).toEqual([]);
    const good = await post(`/clientes/${CLIENT}/excluir`, { confirmName: 'Clínica Teste' });
    expect(good.status).toBe(302);
    expect(good.headers.get('location')).toBe('/?msg=excluido');
    expect(calls.del).toEqual([CLIENT]);
  });
});

describe('Plataformas', () => {
  const P = `/clientes/${CLIENT}/plataformas`;
  /** Republicar a partir da versão mais nova: os eventos (e os interruptores) ficam como estão. */
  const KEEP = { clientId: CLIENT };

  it('lista igual ao desenho: um cartão por plataforma com logo, nome, detalhes mascarados, Conectado, Testar conexão e Editar', async () => {
    const { req } = setup({ twoPixels: true, openai: true });
    const res = await req(P, authed);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain(`href="${P}" aria-current="page"`);
    expect(body).toMatch(/aria-current="page">[^<]*<svg[^]*?<\/svg>Plataformas<\/a>/);
    expect(body).toContain('Para onde os dados deste cliente são enviados. Adicione quantas quiser.');
    expect(body).toContain(`href="${P}/adicionar#adicionar"`);
    expect(body.match(/class="pcard"/g)).toHaveLength(5);
    for (const logo of ['meta', 'googleanalytics', 'googleads', 'openai']) expect(body).toContain(`src="/vendor/logos/${logo}.svg"`);
    expect(body).toContain('Meta <span class="det">· Pixel principal</span>');
    expect(body).toContain('Meta <span class="det">· Pixel de contingência</span>');
    // Sem a data (token antigo): só a dica. Com a data: quando foi salvo, no horário de Brasília.
    expect(body).toContain('Pixel 1234567890 · token EAA…7777 · código de teste TEST42');
    expect(body).toContain('Pixel 111222333444555 · token EAA…9xQ2 · salvo em 03/12 às 15:58');
    expect(body).toContain('ID de métricas G-ABC1234 · chave secreta …9z8y');
    expect(body).toContain('ID de conversão AW-123456789');
    expect(body).toContain('OpenAI Ads');
    expect(body).toContain('Pixel oai_pixel_123');
    expect(body.match(/Conectado/g)).toHaveLength(5);
    // Testar conexão só na Meta e no GA4 (as funções que já existem).
    expect(body.match(/>Testar conexão</g)).toHaveLength(3);
    for (const id of [META_ID, META2_ID, GA4_ID]) expect(body).toContain(`action="${P}/${id}/testar"`);
    for (const id of [META_ID, META2_ID, GA4_ID, ADS_ID, OAI_ID]) expect(body).toContain(`href="${P}/${id}/editar#p-${id}"`);
    expect(body).not.toContain(TOKEN);
    expect(body).not.toContain(GA4_SECRET);
  });

  it('sem o bloco Eventos nem os rótulos por evento; sem formulário aberto', async () => {
    const body = await (await setup().req(P, authed)).text();
    expect(body).not.toContain('eventos/salvar');
    expect(body).not.toContain('role="switch"');
    for (const n of ['leadLabel', 'whatsappLabel', 'pageViewLabel']) expect(body).not.toContain(`name="${n}"`);
    expect(body).not.toContain('<form class="pform"');
    expect(body).not.toContain('id="adicionar"');
  });

  it('Google Ads: Conversões desta conta, com o evento em que cada uma é usada e o texto de ajuda', async () => {
    const body = await (await setup().req(P, authed)).text();
    expect(body).toContain('Conversões desta conta');
    expect(body).toMatch(/Lead<small class="uso">usada no evento: Lead<\/small>[^]*rótulo <code>AbCdEfGhIjKlMn<\/code>/);
    expect(body).toMatch(/Lead do formulário<small class="uso">ainda não usada em nenhum evento<\/small>[^]*rótulo <code>XyZ12AbCdEfG<\/code>/);
    expect(body).toContain(`href="${P}/${ADS_ID}/conversoes/lead/editar#conv-form"`);
    expect(body).toContain(`href="${P}/${ADS_ID}/conversoes/nova#conv-form">+ Adicionar conversão</a>`);
    expect(body).toContain(`Você dá um nome e cola o rótulo. Depois, em <a href="/clientes/${CLIENT}/eventos">Eventos</a>, escolhe qual evento dispara cada conversão.`);
  });

  it('galeria: Meta, GA4, Google Ads e OpenAI clicáveis; os outros com "em breve"', async () => {
    const res = await setup().req(`${P}/adicionar`, authed);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('<h2>Adicionar plataforma</h2>');
    expect(body).toContain('Pode adicionar a mesma mais de uma vez (por exemplo, dois pixels da Meta).');
    for (const [slug, name, how] of [
      ['meta', 'Meta', 'navegador + servidor'],
      ['ga4', 'Google Analytics 4', 'navegador + servidor nos webhooks'],
      ['google-ads', 'Google Ads', 'navegador'],
      ['openai', 'OpenAI Ads', 'navegador'],
    ]) {
      expect(body).toMatch(new RegExp(`<a class="tile" href="${P}/adicionar/${slug}#adicionar">[^]*?<b>${name}</b><span class="how">${(how ?? '').replace('+', '\\+')}</span></a>`));
    }
    for (const name of ['TikTok', 'LinkedIn', 'Taboola', 'Outbrain', 'Pinterest', 'Outra plataforma']) {
      expect(body).toMatch(new RegExp(`<div class="tile soon" aria-disabled="true">[^]*?<b>${name}</b>[^]*?<span class="breve">em breve</span></div>`));
    }
    expect(body.match(/<a class="tile"/g)).toHaveLength(4);
    expect(body).toContain('"Navegador" quer dizer que o pixel da plataforma dispara na página.');
  });

  it('adicionar: formulário de cada tipo com Nome opcional e Onde pegar; tipo sem tela é 404', async () => {
    const { req, post, calls } = setup();
    const meta = await (await req(`${P}/adicionar/meta`, authed)).text();
    expect(meta).toContain('Adicionar Meta');
    expect(meta).toContain(`action="${P}/adicionar/meta"`);
    for (const n of ['label', 'pixelId', 'token', 'testEventCode']) expect(meta).toContain(`name="${n}"`);
    expect(meta).toContain('Nome <span class="opt">(opcional)</span>');
    expect(meta).toContain('ex.: Pixel de contingência');
    expect(meta).toContain('<summary>Onde pegar</summary>');
    expect(await (await req(`${P}/adicionar/ga4`, authed)).text()).toContain('name="apiSecret"');
    expect(await (await req(`${P}/adicionar/google-ads`, authed)).text()).toContain('name="conversionId"');
    expect(await (await req(`${P}/adicionar/openai`, authed)).text()).toContain('Adicionar OpenAI Ads');
    expect((await req(`${P}/adicionar/tiktok`, authed)).status).toBe(404);
    expect((await post(`${P}/adicionar/tiktok`, { pixelId: '1' })).status).toBe(404);
    expect(calls.create).toEqual([]);
  });

  it('adicionar um segundo pixel: cria, republica mantendo os eventos e mostra a mensagem com a versão', async () => {
    const { post, calls } = setup();
    const res = await post(`${P}/adicionar/meta`, { label: 'Pixel de contingência', pixelId: '111222333444555', token: TOKEN, testEventCode: '' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${P}?msg=meta&v=4#p-${NEW_ID}`);
    expect(calls.create).toEqual([
      {
        clientId: CLIENT,
        kind: 'meta',
        label: 'Pixel de contingência',
        fields: { pixelId: '111222333444555', token: TOKEN, testEventCode: '', measurementId: '', apiSecret: '', conversionId: '' },
      },
    ]);
    expect(calls.publish).toEqual([KEEP]);
    const page = await (await setup().req(`${P}?msg=meta&v=4`, authed)).text();
    expect(page).toContain('Pixel da Meta salvo e versão 4 publicada. Chega ao site em até 1 minuto.');
  });

  it('adicionar com erro: 422 no formulário, valores de volta, token nunca volta e nada é publicado', async () => {
    const { post, calls } = setup();
    const res = await post(`${P}/adicionar/meta`, { label: 'Nome <b>x</b>', pixelId: '12ab', token: TOKEN });
    expect(res.status).toBe(422);
    const body = await res.text();
    expect(body).toContain('O Pixel ID deve ter de 10 a 20 dígitos. Por segurança, cole a chave de novo.');
    expect(body).toContain('value="12ab"');
    expect(body).toContain('value="Nome &lt;b&gt;x&lt;/b&gt;"');
    expect(body).not.toContain(TOKEN);
    expect(calls.publish).toEqual([]);
    const long = await post(`${P}/adicionar/openai`, { pixelId: 'a'.repeat(5000) });
    expect(long.status).toBe(422);
    expect(calls.create).toHaveLength(1);
  });

  it('editar: formulário dentro do cartão, com os valores salvos, Onde pegar e Remover plataforma com confirmação', async () => {
    const res = await setup().req(`${P}/${META_ID}/editar`, authed);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toMatch(new RegExp(`id="p-${META_ID}"[^]*<form class="pform" method="post" action="${P}/${META_ID}">`));
    expect(body).toContain('value="Pixel principal"');
    expect(body).toContain('value="1234567890"');
    expect(body).toContain('value="TEST42"');
    expect(body).toContain('placeholder="Em branco mantém o atual (EAA…7777)"');
    expect(body).toContain('<summary>Onde pegar</summary>');
    expect(body).toMatch(/<details class="remover">\s*<summary>Remover plataforma<\/summary>[^]*Não dá para desfazer\.[^]*Sim, remover/);
    expect(body).toContain(`action="${P}/${META_ID}/remover"`);
    expect(body).not.toContain(TOKEN);
  });

  it('salvar edição: pelo id do destino, republica e volta ao cartão', async () => {
    const { post, calls } = setup();
    const res = await post(`${P}/${GA4_ID}`, { label: 'GA4 do site', measurementId: 'G-NOVO999', apiSecret: GA4_SECRET });
    expect(res.headers.get('location')).toBe(`${P}?msg=ga4&v=4#p-${GA4_ID}`);
    expect(calls.updatePlatform).toEqual([
      { clientId: CLIENT, id: GA4_ID, label: 'GA4 do site', fields: { pixelId: '', token: '', testEventCode: '', measurementId: 'G-NOVO999', apiSecret: GA4_SECRET, conversionId: '' } },
    ]);
    expect(calls.publish).toEqual([KEEP]);
    const bad = await post(`${P}/${GA4_ID}`, { measurementId: 'UA-1', apiSecret: GA4_SECRET });
    expect(bad.status).toBe(422);
    const badBody = await bad.text();
    expect(badBody).toContain('começa com G-');
    expect(badBody).not.toContain(GA4_SECRET);
    expect(calls.publish).toHaveLength(1);
  });

  it('salvar token novo da Meta: a mensagem diz "Token novo salvo."; sem token, a mensagem de sempre', async () => {
    const { post } = setup();
    const res = await post(`${P}/${META_ID}`, { label: 'Pixel principal', pixelId: '1234567890', token: TOKEN, testEventCode: '' });
    expect(res.headers.get('location')).toBe(`${P}?msg=meta-token&v=4#p-${META_ID}`);
    const page = await (await setup().req(`${P}?msg=meta-token&v=4`, authed)).text();
    expect(page).toContain('Token novo salvo. Versão 4 publicada. Chega ao site em até 1 minuto.');
    const keep = await post(`${P}/${META_ID}`, { label: 'Pixel principal', pixelId: '1234567890', token: '  ', testEventCode: '' });
    expect(keep.headers.get('location')).toBe(`${P}?msg=meta&v=4#p-${META_ID}`);
  });

  it('remover: republica; o último pixel da Meta não sai (mensagem no cartão)', async () => {
    const { post, calls } = setup();
    const res = await post(`${P}/${ADS_ID}/remover`, {});
    expect(res.headers.get('location')).toBe(`${P}?msg=removido&v=4`);
    expect(calls.remove).toEqual([[CLIENT, ADS_ID]]);
    expect(calls.publish).toEqual([KEEP]);
    const page = await (await setup().req(`${P}?msg=removido&v=4`, authed)).text();
    expect(page).toContain('Plataforma removida e versão 4 publicada. Chega ao site em até 1 minuto.');
    const last = setup({ removeFails: true });
    const r2 = await last.post(`${P}/${META_ID}/remover`, {});
    expect(r2.status).toBe(422);
    expect(await r2.text()).toContain('Este é o único pixel da Meta do cliente.');
    expect(last.calls.publish).toEqual([]);
  });

  it('Testar conexão: resultado no cartão certo, sem o token', async () => {
    const { post, calls } = setup();
    const meta = await post(`${P}/${META_ID}/testar`, {});
    expect(meta.status).toBe(200);
    const body = await meta.text();
    expect(body).toMatch(new RegExp(`id="p-${META_ID}"[^]*Conexão com a Meta OK[^]*id="p-${GA4_ID}"`));
    expect(body).not.toContain(TOKEN);
    expect(await (await post(`${P}/${GA4_ID}/testar`, {})).text()).toContain('O Google recusou o envio de teste.');
    expect(calls.check).toEqual([
      [CLIENT, META_ID],
      [CLIENT, GA4_ID],
    ]);
  });

  it('conversões: adicionar, editar e remover pela conta e pelo id; republica', async () => {
    const { req, post, calls } = setup();
    const form = await (await req(`${P}/${ADS_ID}/conversoes/nova`, authed)).text();
    expect(form).toContain(`action="${P}/${ADS_ID}/conversoes"`);
    expect(form).toContain('Pode colar como aparece no Google (AW-123456789/rótulo)');
    const add = await post(`${P}/${ADS_ID}/conversoes`, { name: 'Lead do formulário 2', label: 'AW-123456789/Xyz_1' });
    expect(add.headers.get('location')).toBe(`${P}?msg=conversao&v=4#p-${ADS_ID}`);
    const edit = await (await req(`${P}/${ADS_ID}/conversoes/lead/editar`, authed)).text();
    expect(edit).toContain('value="AbCdEfGhIjKlMn"');
    expect(edit).toContain(`formaction="${P}/${ADS_ID}/conversoes/lead/remover"`);
    await post(`${P}/${ADS_ID}/conversoes/lead`, { name: 'Lead', label: 'Novo_1' });
    const rm = await post(`${P}/${ADS_ID}/conversoes/lead/remover`, {});
    expect(rm.headers.get('location')).toBe(`${P}?msg=conversao-removida&v=4#p-${ADS_ID}`);
    expect(calls.conv).toEqual([
      { clientId: CLIENT, destinationId: ADS_ID, conversionId: undefined, name: 'Lead do formulário 2', label: 'AW-123456789/Xyz_1' },
      { clientId: CLIENT, destinationId: ADS_ID, conversionId: 'lead', name: 'Lead', label: 'Novo_1' },
    ]);
    expect(calls.convRemove).toEqual([{ clientId: CLIENT, destinationId: ADS_ID, conversionId: 'lead' }]);
    expect(calls.publish).toHaveLength(3);
    const bad = await post(`${P}/${ADS_ID}/conversoes`, { name: 'X', label: 'tem espaço' });
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain('value="tem espaço"');
    expect(calls.publish).toHaveLength(3);
  });

  it('destino de outro cliente, id inválido ou conversão inexistente: 404 e nada é chamado', async () => {
    const { req, post, calls } = setup();
    for (const id of [FOREIGN_ID, 'nao-e-uuid']) {
      expect((await req(`${P}/${id}/editar`, authed)).status).toBe(404);
      for (const path of ['', '/remover', '/testar', '/conversoes']) expect((await post(`${P}/${id}${path}`, { pixelId: '1234567890', name: 'X', label: 'Y' })).status).toBe(404);
    }
    expect((await req(`${P}/${ADS_ID}/conversoes/nao-existe/editar`, authed)).status).toBe(404);
    expect((await post(`${P}/${ADS_ID}/conversoes/nao-existe`, { name: 'X', label: 'Y' })).status).toBe(404);
    expect((await post(`${P}/${GA4_ID}/conversoes`, { name: 'X', label: 'Y' })).status).toBe(404); // GA4 não tem conversões
    expect((await req(`/clientes/00000000-0000-4000-8000-000000000000/plataformas/${META_ID}/editar`, authed)).status).toBe(404);
    expect([calls.create, calls.updatePlatform, calls.remove, calls.conv, calls.convRemove, calls.check, calls.publish]).toEqual([[], [], [], [], [], [], []]);
  });

  it('removeu mas não publicou: tenta publicar duas vezes e avisa', async () => {
    const { post, calls } = setup({ publishFails: true });
    const res = await post(`${P}/${ADS_ID}/remover`, {});
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('Plataforma removida, mas a nova versão não foi publicada. Salve qualquer plataforma para publicar.');
    expect(calls.remove).toEqual([[CLIENT, ADS_ID]]);
    expect(calls.publish).toHaveLength(2);
  });

  it('app.js trava o envio repetido dos formulários', async () => {
    const js = await (await setup().req('/app.js')).text();
    expect(js).toContain("addEventListener('submit'");
    expect(js).toContain('b.disabled = true');
    expect(js).toContain('e.preventDefault()');
  });

  it('salvou mas não publicou: avisa na tela (422)', async () => {
    const { post } = setup({ publishFails: true });
    const res = await post(`${P}/${ADS_ID}/conversoes`, { name: 'Lead', label: 'AbCdEf' });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('Dados salvos, mas a nova versão não foi publicada');
  });

  it('nomes e conversões dados pelo usuário são escapados', async () => {
    const body = await (await setup({ evilAds: true }).req(P, authed)).text();
    expect(body).not.toContain('<script>x(1)');
    expect(body).not.toContain('<script>alert');
    expect(body).toContain('&quot;&gt;&lt;script&gt;x(1)&lt;/script&gt;');
    expect(body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('logos: só os arquivos conhecidos, como imagem, servidos pelo painel (CSP img-src self)', async () => {
    const { req } = setup();
    const ok = await req('/vendor/logos/meta.svg');
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/svg+xml');
    for (const bad of ['/vendor/logos/snapchat.svg', '/vendor/logos/..%2F..%2Fwrangler.toml', '/vendor/logos/meta.svg.js']) expect((await req(bad)).status).toBe(404);
    expect((await req(`${TEST_ORIGIN}/vendor/logos/meta.svg`)).status).toBe(404);
    expect((await req(P, authed)).headers.get('content-security-policy')).toContain("img-src 'self' data:");
  });

  it('últimos eventos com dois pixels: "1 de 2 falhou" quando só um falhou; "enviado" quando todos foram aceitos', async () => {
    const { req } = setup({ partialMeta: true });
    const body = await (await req(`/clientes/${CLIENT}/acompanhamento`, authed)).text();
    expect(body).toMatch(/#i-erro[^]*1 de 2 falhou/);
    expect(body).toMatch(/#i-ok[^]*aceito/);
  });

  it('nome do evento whatsapp aparece como Contato (WhatsApp)', () => {
    expect(eventLabel('whatsapp')).toBe('Contato (WhatsApp)');
  });
});

describe('Eventos (construtor)', () => {
  const E = `/clientes/${CLIENT}/eventos`;
  const cards = (body: string) => [...body.matchAll(/<section class="pcard ev[^"]*" id="([^"]*)"|aria-label="(Compra)"/g)].map((m) => m[1] ?? m[2]);

  it('lista igual ao desenho: Visita primeiro, frase "Quando", chips com logo, interruptor, Editar e a Compra no fim', async () => {
    const res = await setup().req(E, authed);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain(`href="${E}" aria-current="page"`);
    expect(body).toContain('O que é medido no site e para onde cada coisa vai. Nada dispara fora desta lista.');
    expect(body).toContain(`href="${E}/novo#ev-novo">+ Novo evento</a>`);
    expect(body).toContain(`href="${E}/ia">Configurar com IA</a>`);
    expect(cards(body)).toEqual(['ev-page_view', 'ev-lead', 'ev-whatsapp', 'ev-agendamento', 'Compra']);
    expect(body).toMatch(/<div class="nome">Visita<\/div><div class="quando">Quando: qualquer página é aberta<\/div>/);
    expect(body).toContain('Quando: um formulário é enviado');
    expect(body).toMatch(/Contato pelo WhatsApp <span class="tag-off">desligado<\/span>[^]*Quando: clique em um link de WhatsApp/);
    expect(body).toContain('Quando: o site avisa o evento <code>schedule</code>, nas páginas que contêm <code>/form-</code>');
    expect(body).toContain('<img src="/vendor/logos/meta.svg" alt="" width="14" height="14">Meta: PageView</span>');
    expect(body).toContain('<img src="/vendor/logos/googleanalytics.svg" alt="" width="14" height="14">GA4: page_view</span>');
    expect(body).toContain('GA4: generate_lead');
    expect(body).toContain('<img src="/vendor/logos/googleads.svg" alt="" width="14" height="14">Google Ads: Lead</span>');
    expect(body).toContain('Meta: Schedule</span>');
    // Interruptor: um formulário por evento (funciona sem JS); o WhatsApp está desligado.
    expect(body.match(/role="switch"/g)).toHaveLength(4);
    expect(body).toMatch(new RegExp(`action="${E}/whatsapp/interruptor">\\s*<input type="hidden" name="enabled" value="1">\\s*<button class="sw" role="switch" aria-checked="false"`));
    expect(body).toMatch(new RegExp(`action="${E}/lead/interruptor">\\s*<input type="hidden" name="enabled" value="0">\\s*<button class="sw on" role="switch" aria-checked="true"`));
    for (const k of ['page_view', 'lead', 'whatsapp', 'agendamento']) expect(body).toContain(`href="${E}/${k}#ev-${k}">Editar</a>`);
    expect(body).toMatch(/Compra<\/div><div class="quando">Quando: a Hotmart ou a Kiwify avisa uma compra aprovada[^]*configurado em Webhooks[^]*Meta: Purchase[^]*GA4: purchase/);
    expect(body).not.toContain('id="editor"');
    expect(body).not.toContain('/eventos.js');
    expect(body).not.toContain('<table class="events">'); // os últimos eventos ficam na Visão geral
  });

  it('Editar abre o cartão expandido do desenho: 1 Quando acontece, 2 Enviar para, botões', async () => {
    const res = await setup({ openai: true }).req(`${E}/lead`, authed);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toMatch(new RegExp(`id="ev-lead"[^]*href="${E}#ev-lead">Fechar</a>[^]*<form class="editor" method="post" action="${E}/lead" id="editor" novalidate>`));
    expect(body).toContain('name="name" value="Lead"');
    expect(body).toMatch(/<h3>Quando acontece<\/h3>[^]*<select class="input" id="ev-trigger" name="trigger">[^]*<option value="form" selected>Um formulário é enviado<\/option>/);
    for (const t of ['Uma página é aberta', 'Clique em link', 'Clique em botão ou elemento', 'O site avisa um evento (dataLayer)']) expect(body).toContain(`>${t}</option>`);
    expect(body).toContain('<option value="any" selected>Qualquer um com e-mail ou telefone</option>');
    expect(body).toContain('<option value="all" selected>Todas as páginas</option>');
    expect(body).toContain('placeholder="opcional, ex.: /cadastro-obrigado"');
    expect(body).toContain('copie o id e escreva <code>#id</code>');
    expect(body).toMatch(/<h3>Enviar para<\/h3>[^]*data-kind="meta"[^]*name="to_meta" value="1" checked[^]*<option value="Lead" selected>Lead \(evento padrão\)<\/option>/);
    expect(body).toContain('<option value="custom">Personalizado…</option>');
    expect(body).toMatch(/data-kind="ga4"[^]*name="to_ga4" value="1" checked[^]*name="ga4_event" value="generate_lead"/);
    expect(body).toMatch(/data-kind="google_ads"[^]*name="to_google_ads" value="1" checked[^]*<option value="AW-123456789\/AbCdEfGhIjKlMn" selected>Conversão: Lead<\/option>[^]*Conversão: Lead do formulário/);
    expect(body).toMatch(/data-kind="openai"[^]*name="to_openai" value="1"><span>OpenAI Ads/); // fora do evento: só sem JS aparece
    expect(body.match(/data-remove hidden/g)).toHaveLength(4);
    expect(body).toContain('+ Adicionar destino');
    expect(body).toContain('Salvar e publicar');
    expect(body).toContain('href="https://clinica.com.br/?tk_debug=1" target="_blank" rel="noopener" data-test-event>Testar este evento</a>');
    expect(body).toContain('Abriu a página inicial do site principal em outra aba, com o modo de depuração ligado');
    expect(body).toMatch(new RegExp(`<summary class="btn btn-quiet bad-text">Excluir</summary>[^]*formaction="${E}/lead/excluir"`));
    expect(body).toContain('<script src="/eventos.js" defer></script>');
    // Os outros cartões continuam fechados, com os chips.
    expect(body).toContain('Meta: Schedule</span>');
  });

  it('Meta com 2 pixels mostra "(2 pixels)"; Visita: gatilho fixo, GA4 automático e sem Excluir', async () => {
    const body = await (await setup({ twoPixels: true }).req(`${E}/page_view`, authed)).text();
    expect(body).toContain('Meta <small>(2 pixels)</small>');
    expect(body).not.toContain('id="ev-trigger"');
    expect(body).toContain('<b>Uma página é aberta</b>');
    expect(body).toContain('automático (vem da tag do GA4)');
    expect(body).not.toContain('name="ga4_event"');
    expect(body).not.toContain('/page_view/excluir');
  });

  it('novo evento: cartão aberto no topo, cria pelo servidor e volta com a versão', async () => {
    const { req, post, calls } = setup();
    const page = await (await req(`${E}/novo`, authed)).text();
    expect(page).toMatch(new RegExp(`id="ev-novo"[^]*action="${E}/novo"[^]*id="ev-page_view"`));
    expect(page).not.toContain('+ Novo evento</a>');
    const res = await post(`${E}/novo`, {
      name: 'Agendamento confirmado',
      trigger: 'element',
      element_selector: '#agendar',
      pages: 'some',
      pages_contains: '/agenda',
      never_pages: '/obrigado',
      to_meta: '1',
      meta_event: 'Schedule',
      to_ga4: '1',
      ga4_event: 'schedule',
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${E}?msg=evento&v=5#ev-novo_evento`);
    expect(calls.events).toEqual([
      [
        'save',
        {
          clientId: CLIENT,
          originalKey: null,
          event: {
            key: '',
            label: 'Agendamento confirmado',
            kind: 'standard',
            trigger: { type: 'element_click', selector: '#agendar' },
            conditions: [{ field: 'page_url', op: 'contains', value: '/agenda' }],
            exclude_conditions: [{ field: 'page_url', op: 'contains', value: '/obrigado' }],
            destinations: { meta: { enabled: true, event_name: 'Schedule', custom: false }, ga4: { enabled: true, event_name: 'schedule' } },
          },
        },
      ],
    ]);
    const done = await (await req(`${E}?msg=evento&v=5`, authed)).text();
    expect(done).toContain('Evento salvo e versão 5 publicada. Chega ao site em até 1 minuto.');
  });

  it('erros ao lado de cada campo, sem perder o que foi digitado; nada é publicado', async () => {
    const { post, calls } = setup();
    const res = await post(`${E}/novo`, { name: 'Obrigado <b>', trigger: 'page', pages: 'all', to_meta: '1', meta_event: 'custom', meta_custom: '', to_ga4: '1', ga4_event: 'tem espaço', to_google_ads: '1', ads_send_to: 'AW-1/de-outro-cliente' });
    expect(res.status).toBe(422);
    const body = await res.text();
    expect(body).toContain('Confira os 4 campos marcados.');
    expect(body).toContain('value="Obrigado &lt;b&gt;"');
    expect(body).toContain('<option value="page" selected>');
    expect(body).toContain('Sem ele, seria uma segunda Visita em toda página.');
    expect(body).toContain('Digite o nome exato do evento personalizado.');
    expect(body).toContain('value="tem espaço"');
    expect(body).toContain('No GA4: comece com letra');
    expect(body).toContain('Escolha uma conversão da lista.');
    expect(body).toContain('<option value="custom" selected>Personalizado…</option>');
    expect(calls.events).toEqual([]);
  });

  it('editar salva pela chave da URL; falha ao publicar mostra a mensagem e mantém o digitado', async () => {
    const { post, calls } = setup();
    const res = await post(`${E}/agendamento`, { name: 'Agendou', trigger: 'datalayer', datalayer_event: 'schedule', pages: 'all', to_meta: '1', meta_event: 'Schedule' });
    expect(res.headers.get('location')).toBe(`${E}?msg=evento&v=5#ev-agendamento`);
    expect(calls.events).toMatchObject([['save', { clientId: CLIENT, originalKey: 'agendamento', event: { label: 'Agendou', trigger: { type: 'datalayer_event', event: 'schedule' } } }]]);
    const fail = await setup({ publishFails: true }).post(`${E}/agendamento`, { name: 'Agendou 2', trigger: 'datalayer', datalayer_event: 'schedule' });
    expect(fail.status).toBe(422);
    const body = await fail.text();
    expect(body).toContain('Não foi possível salvar agora.');
    expect(body).toContain('value="Agendou 2"');
  });

  it('ligar, desligar e excluir republicam; a Visita não sai', async () => {
    const { req, post, calls } = setup();
    const off = await post(`${E}/lead/interruptor`, { enabled: '0' });
    expect(off.headers.get('location')).toBe(`${E}?msg=evento-desligado&v=5#ev-lead`);
    const on = await post(`${E}/whatsapp/interruptor`, { enabled: '1' });
    expect(on.headers.get('location')).toBe(`${E}?msg=evento-ligado&v=5#ev-whatsapp`);
    const del = await post(`${E}/agendamento/excluir`, {});
    expect(del.headers.get('location')).toBe(`${E}?msg=evento-excluido&v=5`);
    expect(calls.events).toEqual([
      ['enabled', { clientId: CLIENT, key: 'lead', enabled: false }],
      ['enabled', { clientId: CLIENT, key: 'whatsapp', enabled: true }],
      ['delete', { clientId: CLIENT, key: 'agendamento' }],
    ]);
    const visit = await post(`${E}/page_view/excluir`, {});
    expect(visit.status).toBe(422);
    expect(await visit.text()).toContain('A Visita não pode ser excluída.');
    for (const [m, t] of [['evento-desligado', 'Evento desligado e versão 5 publicada.'], ['evento-ligado', 'Evento ligado e versão 5'], ['evento-excluido', 'Evento excluído e versão 5']] as const) {
      expect(await (await req(`${E}?msg=${m}&v=5`, authed)).text()).toContain(t);
    }
  });

  it('segurança: chave inexistente, inválida ou de outro cliente = 404; POST sem Origin = 403; sem sessão = login', async () => {
    const { req, post, app, calls } = setup();
    const OTHER = '00000000-0000-4000-8000-000000000000';
    for (const path of [`${E}/nao_existe`, `${E}/..%2Fplataformas`, `${E}/a%20b`, `/clientes/${OTHER}/eventos/lead`, `/clientes/nao-e-uuid/eventos/lead`]) {
      expect((await req(path, authed)).status).toBe(404);
      for (const suffix of ['', '/interruptor', '/excluir']) expect((await post(`${path}${suffix}`, { name: 'X', enabled: '0' })).status).toBe(404);
    }
    expect((await post(`/clientes/${OTHER}/eventos/novo`, { name: 'X' })).status).toBe(404);
    const noOrigin = await app.request(`${E}/lead/excluir`, { method: 'POST', body: new URLSearchParams({}), headers: { cookie: '__Host-tk_at=AT1' } }, ENV);
    expect(noOrigin.status).toBe(403);
    const evil = await post(`${E}/lead/excluir`, {}, { origin: 'https://mal.example' });
    expect(evil.status).toBe(403);
    const anon = await app.request(E, {}, ENV);
    expect(anon.status).toBe(302);
    expect(anon.headers.get('location')).toBe('/entrar');
    const intruder = await app.request(`${E}/novo`, { method: 'POST', body: new URLSearchParams({ name: 'X' }), headers: { origin: ORIGIN, cookie: '__Host-tk_at=AT2' } }, ENV);
    expect(intruder.status).toBe(403);
    expect(calls.events).toEqual([]);
  });

  it('nomes, seletores e textos vindos da config são escapados', async () => {
    const { req } = setup({ evilEvent: true });
    for (const path of [E, `${E}/evil`]) {
      const body = await (await req(path, authed)).text();
      expect(body).not.toContain('<script>alert(1)');
      expect(body).not.toContain('<img src=x>');
      expect(body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    }
  });

  it('eventos.js: arquivo próprio, sem framework; o painel continua só com script-src self', async () => {
    const res = await setup().req('/eventos.js');
    expect(res.headers.get('content-type')).toBe('application/javascript; charset=utf-8');
    const js = await res.text();
    expect(js).toContain('data-remove');
    expect(js).toContain('data-test-hint');
    const page = await setup().req(`${E}/lead`, authed);
    expect(page.headers.get('content-security-policy')).toContain("script-src 'self';");
  });
});

describe('Eventos: correções da revisão', () => {
  const E = `/clientes/${CLIENT}/eventos`;
  const P = `/clientes/${CLIENT}/plataformas`;

  it('C2: cliente com o Google Ads no formato antigo: chip "Google Ads: Lead" e conversão já escolhida no Lead', async () => {
    const { req } = setup({ prodAds: true });
    const list = await (await req(E, authed)).text();
    expect(list).toMatch(/id="ev-lead"[^]*Google Ads: Lead<\/span>[^]*id="ev-whatsapp"/);
    const edit = await (await req(`${E}/lead`, authed)).text();
    expect(edit).toContain('<option value="AW-123456789/AbCdEfGhIjKlMn" selected>Conversão: Lead</option>');
    expect(edit).toMatch(/name="to_google_ads" value="1" checked/);
  });

  it('I2: evento novo começa sem gatilho ("Escolha…"); conversão já usada aparece no item', async () => {
    const { req, post, calls } = setup();
    const page = await (await req(`${E}/novo`, authed)).text();
    expect(page).toContain('<option value="" selected>Escolha…</option>');
    expect(page).toContain('Conversão: Lead (já usada em: Lead)</option>');
    expect(page).toContain('Conversão: Lead do formulário</option>');
    // No próprio Lead, a conversão dele não aparece como "já usada".
    const lead = await (await req(`${E}/lead`, authed)).text();
    expect(lead).toContain('>Conversão: Lead</option>');
    const res = await post(`${E}/novo`, { name: 'X', to_meta: '1', meta_event: 'Lead' });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('Escolha quando o evento dispara.');
    expect(calls.events).toEqual([]);
  });

  it('I1: seletores com dica e checagem no navegador; a dica do formulário fala da tag <form>', async () => {
    const { req, post } = setup();
    const page = await (await req(`${E}/novo`, authed)).text();
    expect(page).toContain('O id da tag <code>&lt;form&gt;</code> com # na frente');
    expect(page).toMatch(/name="form_selector"[^>]*data-selector/);
    expect(page).toMatch(/name="element_selector"[^>]*data-selector/);
    const res = await post(`${E}/novo`, { name: 'X', trigger: 'element', element_selector: 'botao', to_meta: '1', meta_event: 'Lead' });
    expect(await res.text()).toContain('faltou o # antes do id (#botao)');
    const js = await (await req('/eventos.js')).text();
    expect(js).toContain('document.querySelector(v)');
  });

  it('I5: "Testar este evento" avisa quando não há código de teste', async () => {
    const com = await (await setup().req(`${E}/lead`, authed)).text();
    expect(com).toContain('Vá até a página do evento e faça a ação. É um evento de verdade: conta nas plataformas, mesmo com o código de teste. Na Meta, confira em Testar eventos, no Gerenciador de Eventos.');
    const sem = await (await setup({ noTestCode: true }).req(`${E}/lead`, authed)).text();
    expect(sem).toContain('Vá até a página do evento e faça a ação. Atenção: é um evento de verdade e conta nas plataformas. Confira em Acompanhamento → Últimos eventos.');
    // Com ou sem código de teste, a tela não promete que o evento fica fora das campanhas.
    for (const body of [com, sem]) expect(body).not.toMatch(/não entra(m)? nas campanhas|entraria nas campanhas/);
  });

  it('ajuda para leigos: como funciona, cada opção do gatilho, páginas, plataformas, teste e a regra do Lead', async () => {
    const { req } = setup({ openai: true });
    for (const path of [`${E}/novo`, `${E}/lead`]) {
      const body = await (await req(path, authed)).text();
      expect(body).toContain('<b>Como funciona:</b> um evento é uma coisa que a pessoa faz no site');
      expect(body).toContain('mandar <b>Lead</b> para a Meta e <code>generate_lead</code> para o GA4');
      expect(body).toContain('<b>Não conte o mesmo Lead duas vezes:</b> se já existe um evento Lead para formulários, não crie outro igual.');
      expect(body).toContain('Um nome para você reconhecer na lista. Ex.: Agendamento, Orçamento enviado.');
      // Uma ajuda por opção do "Disparar quando", todas no HTML (sem JS aparecem em lista).
      const help = body.match(/<div class="help gatilho-ajuda" data-trigger-help>[^]*?<\/div>/)?.[0] ?? '';
      for (const t of ['page', 'form', 'link', 'element', 'datalayer']) expect(help).toMatch(new RegExp(`<li data-for="${t}"><b>[^<]+:</b> [^]*Exemplo:[^]*Como preencher:`));
      expect(help).not.toContain(' hidden');
      expect(help).toContain('<b>Uma página é aberta:</b> Quando alguém abre uma página.');
      expect(help).toContain('procure <code>id=</code> na linha <code>&lt;form</code>');
      expect(help).toContain('Atenção: Formulário dentro de um quadro de outra ferramenta (iframe');
      expect(help).toContain('<code>wa.me</code> para WhatsApp, <code>/checkout</code> para ir ao pagamento.');
      expect(help).toContain('Se não sabe o que é, não use: peça para a IA analisar o site.');
      expect(body).toContain('Todas as páginas: vale no site inteiro. Só as que contêm: escreva um pedaço do endereço');
      expect(body).toContain('Pedaços de endereço separados por vírgula, para não contar ali');
      expect(body).toContain('Para cada plataforma, o nome do evento que ela vai receber. <span class="so-js">O × tira a plataforma deste evento.</span>');
      expect(body).toMatch(/data-kind="meta"[^]*Guia rápido: formulário = <b>Lead<\/b>; WhatsApp = <b>Contact<\/b>; agendamento = <b>Schedule<\/b>/);
      expect(body).toMatch(/data-kind="ga4"[^]*Nome em minúsculas, sem espaço \(use _\)/);
      expect(body).toMatch(/data-kind="google_ads"[^]*Só envie as conversões que você otimiza nas campanhas\./);
      expect(body).toMatch(/data-kind="openai"[^]*formulário = <code>registration_completed<\/code>; WhatsApp = <code>contactwpp<\/code>/);
      expect(body).toContain('Testar este evento: abre o site do cliente para você fazer a ação e conferir em Acompanhamento. Conta de verdade nas plataformas.');
    }
    const js = await (await req('/eventos.js')).text();
    expect(js).toContain('[data-trigger-help]');
    expect(js).toContain("li.getAttribute('data-for') !== v");
  });

  it('ajuda sem JS: a página continua usável (caixas de marcar, todos os campos e a ajuda no HTML)', async () => {
    const body = await (await setup().req(`${E}/novo`, authed)).text();
    expect(body).toContain('<span class="sem-js">Desmarque a caixa para tirar a plataforma deste evento.</span>');
    expect(body).toMatch(/name="to_meta" value="1"/);
    for (const n of ['form_selector', 'link_contains', 'element_selector', 'datalayer_event', 'pages_contains', 'never_pages']) expect(body).toContain(`name="${n}"`);
    expect(body).toContain('<button class="btn">Salvar e publicar</button>');
  });

  it('I6: remover a última plataforma de um tipo lista os eventos que perdem o destino', async () => {
    const body = await (await setup().req(`${P}/${GA4_ID}/editar`, authed)).text();
    expect(body).toContain('É a última plataforma Google Analytics 4 do cliente: ela sai de todos os eventos (Lead, Contato pelo WhatsApp, Agendamento).');
    const two = await (await setup({ twoPixels: true }).req(`${P}/${META_ID}/editar`, authed)).text();
    expect(two).not.toContain('É a última plataforma Meta');
  });

  it('I3: rótulo trocado e a publicação falhou duas vezes: mensagem explícita', async () => {
    const { post, calls } = setup({ publishFails: true });
    const res = await post(`${P}/${ADS_ID}/conversoes/lead`, { name: 'Lead', label: 'Novo_1' });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('O rótulo foi trocado, mas a nova versão não foi publicada. Confira em Eventos as conversões e salve de novo.');
    expect(calls.publish).toEqual([
      { clientId: CLIENT, renames: [['AW-123456789/AbCdEfGhIjKlMn', 'AW-123456789/Novo_1']] },
      { clientId: CLIENT, renames: [['AW-123456789/AbCdEfGhIjKlMn', 'AW-123456789/Novo_1']] },
    ]);
  });

  it('I7: regras de página avançadas: aviso no editor; ao mudar, pede para salvar de novo (com confirmação)', async () => {
    const { req, post, calls } = setup({ evilEvent: true });
    const adv = await (await req(`${E}/evil`, authed)).text();
    expect(adv).toContain('Este evento tem regras de página avançadas; edite com cuidado.');
    const res = await post(`${E}/evil`, { name: 'Ok', trigger: 'element', element_selector: '#ok', pages: 'some', pages_contains: '/nova', never_pages: '', to_meta: '1', meta_event: 'Lead' });
    expect(res.status).toBe(422);
    const body = await res.text();
    expect(body).toContain('Para trocá-las pelas páginas acima, clique em Salvar e publicar de novo.');
    expect(body).toContain('<input type="hidden" name="confirm_pages" value="1">');
    expect(calls.events).toEqual([]);
    const ok = await post(`${E}/evil`, { name: 'Ok', trigger: 'element', element_selector: '#ok', pages: 'some', pages_contains: '/nova', to_meta: '1', meta_event: 'Lead', confirm_pages: '1' });
    expect(ok.status).toBe(302);
    expect(calls.events).toMatchObject([['save', { originalKey: 'evil', event: { conditions: [{ value: '/nova' }] } }]]);
  });

  it('M3: config publicada fora do esquema: erro claro e nada é salvo', async () => {
    const { req, post, calls } = setup({ configInvalid: true });
    const body = await (await req(E, authed)).text();
    expect(body).toContain('A configuração publicada deste cliente está com um problema');
    expect(body).not.toContain('+ Novo evento');
    expect((await post(`${E}/novo`, { name: 'X', trigger: 'page', pages_contains: '/x' })).status).toBe(422);
    expect(calls.events).toEqual([]);
  });

  it('a bolinha numerada do editor não vaza para a coluna de hora das tabelas', async () => {
    const css = await (await setup().req('/painel.css')).text();
    expect(css).toContain('.app .passo-num {');
    expect(css).not.toMatch(/\.app \.num \{[^}]*border-radius/);
    const page = await (await setup().req(`${E}/lead`, authed)).text();
    expect(page).toContain('<div class="passo-num">1</div>');
  });
});

describe('simular compra e lead', () => {
  it('Simular compra: manda o e-mail e a plataforma com o token do webhook', async () => {
    const { post, calls } = setup();
    const res = await post(`/clientes/${CLIENT}/webhooks/simular`, { email: ' Ana@Teste.com ', platform: 'hotmart' });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Compra de teste (Hotmart) enviada');
    expect(calls.simulate).toEqual([{ platform: 'hotmart', webhookToken: detail.webhookToken, email: 'ana@teste.com' }]);
  });

  it('Simular lead (GHL): manda o e-mail com o token do webhook; inválido ou sem código de teste não envia', async () => {
    const { post, calls } = setup();
    const res = await post(`/clientes/${CLIENT}/webhooks/simular-lead`, { email: ' Ana@Teste.com ', platform: 'hotmart' });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Lead de teste (GoHighLevel): enviado para a Meta');
    expect(calls.simulateLead).toEqual([{ webhookToken: detail.webhookToken, email: 'ana@teste.com' }]);
    expect(calls.simulate).toEqual([]);
    const bad = await post(`/clientes/${CLIENT}/webhooks/simular-lead`, { email: 'nao-e-email' });
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain('Informe um e-mail válido.');
    const noCode = setup({ noTestCode: true });
    expect((await noCode.post(`/clientes/${CLIENT}/webhooks/simular-lead`, { email: 'a@b.co' })).status).toBe(422);
    expect(noCode.calls.simulateLead).toEqual([]);
  });

  it('Simular compra exige código de teste (botão desligado e 422 no servidor)', async () => {
    const { req, post, calls } = setup({ noTestCode: true });
    const page = await (await req(`/clientes/${CLIENT}/webhooks`, authed)).text();
    expect(page).toMatch(/<button class="btn" disabled>[^]*Simular compra<\/button>/);
    expect(page).toContain('Para simular, adicione um código de teste');
    const res = await post(`/clientes/${CLIENT}/webhooks/simular`, { email: 'a@b.co', platform: 'hotmart' });
    expect(res.status).toBe(422);
    expect(calls.simulate).toEqual([]);
  });

  it('Simular compra: e-mail ou plataforma inválidos não enviam nada', async () => {
    const { post, calls } = setup();
    const bad = await post(`/clientes/${CLIENT}/webhooks/simular`, { email: 'nao-e-email', platform: 'hotmart' });
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain('Informe um e-mail válido.');
    expect((await post(`/clientes/${CLIENT}/webhooks/simular`, { email: 'a@b.co', platform: 'outra' })).status).toBe(422);
    expect((await post(`/clientes/${CLIENT}/webhooks/simular`, { email: `${'a'.repeat(400)}@b.co`, platform: 'kiwify' })).status).toBe(422);
    expect(calls.simulate).toEqual([]);
  });

  it('novas ações exigem a origem do painel (CSRF) e login', async () => {
    const { post, req, calls } = setup();
    for (const path of [
      'plataformas/adicionar/meta',
      `plataformas/${META_ID}`,
      `plataformas/${META_ID}/remover`,
      `plataformas/${META_ID}/testar`,
      `plataformas/${ADS_ID}/conversoes`,
      `plataformas/${ADS_ID}/conversoes/lead`,
      `plataformas/${ADS_ID}/conversoes/lead/remover`,
      'webhooks/simular',
      'webhooks/simular-lead',
    ]) {
      const res = await post(`/clientes/${CLIENT}/${path}`, { email: 'a@b.co', platform: 'hotmart', pixelId: '1234567890', name: 'X', label: 'Y' }, { origin: 'https://atacante.com' });
      expect(res.status).toBe(403);
      const anon = await req(`/clientes/${CLIENT}/${path}`, { method: 'POST', headers: { origin: ORIGIN }, body: new URLSearchParams({}) });
      expect(anon.status).toBe(302);
      expect(anon.headers.get('location')).toBe('/entrar');
    }
    expect([calls.create, calls.updatePlatform, calls.remove, calls.conv, calls.convRemove, calls.check, calls.simulate, calls.publish]).toEqual([[], [], [], [], [], [], [], []]);
  });

  it('CSP: Google só na página de teste, nunca no painel', async () => {
    const { req } = setup();
    const panel = (await req(`/clientes/${CLIENT}/plataformas`, authed)).headers.get('content-security-policy') ?? '';
    expect(panel).not.toContain('google');
    const test = (await req(`${TEST_ORIGIN}/teste/${CLIENT}`)).headers.get('content-security-policy') ?? '';
    expect(test).toContain('script-src \'self\' https://t.clinica.com.br https://www.googletagmanager.com');
    expect(test).toContain('https://www.google-analytics.com');
  });
});

describe('página de teste pública (host separado)', () => {
  const testUrl = (path: string) => `${TEST_ORIGIN}${path}`;

  it('sem login, no host de teste: script do cliente em modo de teste, CSP só com o motor, sem cookies', async () => {
    const { req } = setup();
    const res = await req(testUrl(`/teste/${CLIENT}`));
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('<script async data-tk-test src="https://t.clinica.com.br/s.js"></script>');
    expect(body).toContain('type="email"');
    expect(body).toContain('action="javascript:void 0"');
    expect(body).toContain('Testar eventos');
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain('https://t.clinica.com.br');
    expect(csp).toContain("form-action 'none'");
    expect(csp).not.toContain('facebook');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.getSetCookie()).toEqual([]);
    // nada de segredo nem de dado de configuração
    expect(body).not.toContain('EAA…7777');
    expect(body).not.toContain('TEST42');
    expect(body).not.toContain(TOKEN);
    expect((await req(testUrl('/teste.js'))).status).toBe(200);
  });

  it('endereço automático: o script e a coleta no endereço do motor com a chave', async () => {
    const { req } = setup({ auto: true });
    const res = await req(testUrl(`/teste/${CLIENT}`));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<script async data-tk-test src="https://t.motor.test/s.js?c=abc123def456"></script>');
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("script-src 'self' https://t.motor.test ");
    expect(csp).toContain('connect-src https://t.motor.test ');
  });

  it('host do painel não serve /teste/*', async () => {
    const { req } = setup();
    expect((await req(`/teste/${CLIENT}`, authed)).status).toBe(404);
    expect((await req('/teste.js', authed)).status).toBe(404);
  });

  it('host de teste não serve o painel (nem login, nem estáticos, nem POST)', async () => {
    const { req } = setup();
    for (const path of ['/', '/entrar', '/clientes/novo', `/clientes/${CLIENT}`, '/app.js', '/vendor/tailwind-3.4.17.js']) {
      const res = await req(testUrl(path), authed);
      expect(res.status).toBe(404);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    const post = await req(testUrl('/entrar'), {
      method: 'POST',
      headers: { origin: TEST_ORIGIN },
      body: new URLSearchParams({ email: 'dono@x.com', password: 'senha-certa' }),
    });
    expect(post.status).toBe(404);
  });

  it('cliente inexistente ou sem código de teste: 404 sem dados', async () => {
    const { req } = setup();
    for (const id of ['00000000-0000-4000-8000-000000000000', 'nao-e-uuid']) {
      const res = await req(testUrl(`/teste/${id}`));
      expect(res.status).toBe(404);
      const body = await res.text();
      expect(body).not.toContain('EAA');
      expect(body).not.toContain('TEST42');
      expect(body).not.toContain('s.js');
    }
    const semCodigo = setup({ noTestCode: true });
    expect((await semCodigo.req(testUrl(`/teste/${CLIENT}`))).status).toBe(404);
  });
});

describe('endurecimento', () => {
  it('HSTS e Tailwind local com SRI, sem CDN externo', async () => {
    const { req } = setup();
    const res = await req('/', authed);
    expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000');
    const body = await res.text();
    expect(body).toMatch(/<script src="\/vendor\/tailwind-3\.4\.17\.js" integrity="sha384-[A-Za-z0-9+/=]{64}"><\/script>/);
    expect(body).not.toContain('cdn.tailwindcss.com');
    expect(res.headers.get('content-security-policy')).not.toContain('cdn.tailwindcss.com');
    const tw = await req('/vendor/tailwind-3.4.17.js');
    expect(tw.status).toBe(200);
  });

  it('CSS e fontes locais: font-src self; só os arquivos de fonte conhecidos', async () => {
    const { req } = setup();
    const res = await req('/', authed);
    expect(res.headers.get('content-security-policy')).toContain("font-src 'self'");
    const css = await req('/painel.css');
    expect(css.status).toBe(200);
    expect(css.headers.get('content-type')).toContain('text/css');
    expect(await css.text()).toContain("font-family: 'Albert Sans'");
    expect((await req('/vendor/fonts/albert-sans-600.woff2')).status).toBe(200);
    expect((await req('/vendor/fonts/..%2F..%2Fwrangler.toml')).status).toBe(404);
    expect((await req('/vendor/fonts/outra.woff2')).status).toBe(404);
    expect((await req(`${TEST_ORIGIN}/painel.css`)).status).toBe(404);
    expect((await req(`${TEST_ORIGIN}/vendor/fonts/albert-sans-600.woff2`)).status).toBe(404);
  });

  it('nome do cliente é escapado na barra lateral, no título e na lista', async () => {
    const { req } = setup({ evilName: true });
    for (const path of ['/', `/clientes/${CLIENT}/acompanhamento`, `/clientes/${CLIENT}/plataformas`, `/clientes/${CLIENT}/webhooks`]) {
      const body = await (await req(path, authed)).text();
      expect(body).not.toContain('<script>alert');
      expect(body).not.toContain('<img src=x>');
      expect(body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    }
  });

  it('sem código de teste: em vez do botão, pede para adicionar um', async () => {
    const { req } = setup({ noTestCode: true });
    const body = await (await req(`/clientes/${CLIENT}/acompanhamento`, authed)).text();
    expect(body).not.toContain('Testar agora');
    expect(body).toContain('Adicione um código de teste');
  });

  it('login: 6ª tentativa em 10 min (mesmo e-mail) recebe 429', async () => {
    const { req } = setup();
    const tryLogin = (email: string, ip: string) =>
      req('/entrar', {
        method: 'POST',
        headers: { origin: ORIGIN, 'cf-connecting-ip': ip },
        body: new URLSearchParams({ email, password: 'errada' }),
      });
    for (let i = 0; i < 5; i++) expect((await tryLogin('dono@x.com', `10.0.0.${i}`)).status).toBe(401);
    const blocked = await tryLogin('Dono@X.com', '10.0.0.99');
    expect(blocked.status).toBe(429);
    expect(await blocked.text()).toContain('Muitas tentativas, aguarde alguns minutos');
  });

  it('login: 6ª tentativa do mesmo IP (e-mails diferentes) recebe 429', async () => {
    const { req } = setup();
    const tryLogin = (email: string) =>
      req('/entrar', {
        method: 'POST',
        headers: { origin: ORIGIN, 'cf-connecting-ip': '10.9.9.9' },
        body: new URLSearchParams({ email, password: 'errada' }),
      });
    for (let i = 0; i < 5; i++) expect((await tryLogin(`u${i}@x.com`)).status).toBe(401);
    expect((await tryLogin('outro@x.com')).status).toBe(429);
  });

  it('sair com access token vencido: renova e encerra a sessão global', async () => {
    const { req, calls } = setup();
    const res = await req('/sair', { method: 'POST', headers: { origin: ORIGIN, cookie: '__Host-tk_at=VENCIDO; __Host-tk_rt=RT1' } });
    expect(res.status).toBe(302);
    expect(calls.signOut).toEqual(['AT1b']);
  });

  it('CSRF compara com PANEL_ORIGIN, não com o host da requisição', async () => {
    const { req, calls } = setup();
    const res = await req('https://outro-host.test/clientes/novo', {
      method: 'POST',
      headers: { origin: 'https://outro-host.test', cookie: '__Host-tk_at=AT1' },
      body: new URLSearchParams(newClientForm),
    });
    expect(res.status).toBe(403);
    expect(calls.register).toEqual([]);
  });

  it('campos longos demais: erro no campo (422), nunca 500', async () => {
    const { post, calls } = setup();
    const r1 = await post('/clientes/novo', { ...newClientForm, name: 'a'.repeat(121) });
    expect(r1.status).toBe(422);
    expect(await r1.text()).toContain('no máximo 120');
    const r2 = await post('/clientes/novo', { ...newClientForm, site: `${'a'.repeat(300)}.com` });
    expect(r2.status).toBe(422);
    const r3 = await post('/clientes/novo', { ...newClientForm, leadFormSelector: 'a'.repeat(513) });
    expect(r3.status).toBe(422);
    const r4 = await post('/clientes/novo', { ...newClientForm, leadPageContains: 'a'.repeat(2049) });
    expect(r4.status).toBe(422);
    expect(calls.register).toEqual([]);
    const r5 = await post(`/clientes/${CLIENT}/eventos/novo`, { name: 'X', trigger: 'element', element_selector: 'a'.repeat(5000) });
    expect(r5.status).toBe(422);
    expect(await r5.text()).toContain('Use no máximo 4096 caracteres em cada campo.');
    expect(calls.events).toEqual([]);
  });
});
