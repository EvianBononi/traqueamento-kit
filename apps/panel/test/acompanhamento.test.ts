import { describe, expect, it } from 'vitest';
import type { ClientPlatform, EventDefinition } from '@tk/admin';
import { createApp } from '../src/app';
import { chartSvg, destName, explainFailure, niceMax, parseSummary, periodRange, platformCell, selectEvent } from '../src/acompanhamento';
import type { ClientDetail, Deps, Env, RecentEvent } from '../src/deps';

const CLIENT = '123e4567-e89b-42d3-a456-426614174000';
const OTHER_CLIENT = '223e4567-e89b-42d3-a456-426614174000';
const ORIGIN = 'http://localhost';
const ENV: Env = {
  SUPABASE_URL: 'x',
  SUPABASE_ANON_KEY: 'x',
  SUPABASE_SERVICE_KEY: 'x',
  MOTOR_HOST: 't.motor.test',
  PANEL_ORIGIN: ORIGIN,
  TEST_HOST: 'teste.test',
  ASSETS: { fetch: async () => new Response('') } as unknown as Fetcher,
};
const META_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const META2_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const GA4_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ADS_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
/** Destino de outro cliente. */
const FOREIGN_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const EVIL = '<script>alert(1)</script>"><img src=x>';

const PLATFORMS: ClientPlatform[] = [
  { id: META_ID, kind: 'meta', label: 'Pixel principal', enabled: true, pixelId: '1234567890', tokenHint: 'EAA…7777', testEventCode: null },
  { id: META2_ID, kind: 'meta', label: 'Pixel de contingência', enabled: true, pixelId: '111222333444555', tokenHint: 'EAA…9xQ2', testEventCode: null },
  { id: GA4_ID, kind: 'ga4', label: null, enabled: true, measurementId: 'G-ABC1234', secretHint: '…9z8y' },
  { id: ADS_ID, kind: 'google_ads', label: null, enabled: true, conversionId: 'AW-123456789', conversions: [] },
];
const AGENDAMENTO: EventDefinition = {
  key: 'agendamento',
  label: 'Agendamento',
  kind: 'custom',
  trigger: { type: 'datalayer_event', event: 'schedule' },
  conditions: [],
  destinations: { meta: { enabled: true, event_name: 'Schedule', custom: false } },
};
const detail: ClientDetail = {
  id: CLIENT,
  name: 'Clínica Teste',
  hostname: 't.clinica.com.br',
  mode: 'cname',
  pixelId: '1234567890',
  publishedVersion: 3,
  allowedOrigins: ['https://clinica.com.br'],
  tokenHint: 'EAA…7777',
  testEventCode: null,
  testCodeActive: false,
  leadFormSelector: '#f',
  leadPageContains: '',
  ga4: { measurementId: 'G-ABC1234', secretHint: '…9z8y' },
  googleAds: { conversionId: 'AW-123456789' },
  platforms: PLATFORMS,
  webhookToken: null,
  events: { lead: true, whatsapp: true },
  eventList: [AGENDAMENTO],
};

/** Quarta, 02/12/2026 09:02 em Brasília. */
const NOW = Date.parse('2026-12-02T12:02:05Z');

const SUMMARY = {
  events: {
    page_view: { received: 8912, by_day: [{ day: '2026-12-01', count: 4000 }, { day: '2026-12-02', count: 4912 }] },
    lead: {
      received: 207,
      by_day: [
        { day: '2026-11-26', count: 28 },
        { day: '2026-11-27', count: 34 },
        { day: '2026-11-28', count: 19 },
        { day: '2026-11-29', count: 15 },
        { day: '2026-11-30', count: 41 },
        { day: '2026-12-01', count: 33 },
        { day: '2026-12-02', count: 37 },
      ],
    },
    agendamento: { received: 58, by_day: [{ day: '2026-12-01', count: 58 }] },
    purchase: { received: 19, by_day: [{ day: '2026-11-30', count: 19 }] },
  },
  server: {
    lead: [
      { destination_id: META_ID, kind: 'meta', label: 'Pixel principal', sent: 207, failed: 0, pending: 0, skipped: 0, expired: 0 },
      { destination_id: META2_ID, kind: 'meta', label: 'Pixel de contingência', sent: 205, failed: 2, pending: 0, skipped: 0, expired: 0 },
    ],
  },
  browser: { lead: [{ kind: 'ga4', fired: 207 }, { kind: 'google_ads', fired: 207 }] },
  failures: [
    {
      destination_id: META2_ID,
      kind: 'meta',
      label: 'Pixel de contingência',
      event_key: 'lead',
      count: 2,
      last_at: '2026-12-02T13:31:00Z',
      last_status: 400,
      message: '{"error":{"message":"Error validating access token: Session has expired","type":"OAuthException","code":190}}',
    },
    { destination_id: META_ID, kind: 'meta', label: null, event_key: 'lead', count: 1, last_at: '2026-12-01T13:00:00Z', last_status: 400, message: EVIL },
  ],
};

const RECENT: RecentEvent[] = [
  { time: '2026-12-02T12:00:05Z', name: 'lead', status: 'sent', source: 'web', meta: 'sent', ga4: 'none', metaCount: { total: 2, failed: 0 }, page: 'https://clinica.com.br/teste-lead?x=1', fired: ['ga4', 'google_ads'] },
  { time: '2026-12-02T12:00:00Z', name: 'page_view', status: 'sent', source: 'web', meta: 'sent', ga4: 'none', metaCount: { total: 2, failed: 0 }, page: 'https://clinica.com.br/teste-lead', fired: ['ga4'] },
  { time: '2026-12-02T10:31:00Z', name: 'lead', status: 'failed', source: 'web', meta: 'failed', ga4: 'none', metaCount: { total: 2, failed: 1 }, page: EVIL, fired: ['ga4', 'google_ads'] },
];

/** Lead na config publicada com GA4 e Google Ads ligados (o navegador envia; o painel pode não ter confirmação). */
const LEAD_DEF: EventDefinition = {
  key: 'lead',
  label: 'Lead',
  kind: 'standard',
  trigger: { type: 'form_submit', form_selector: '#f' },
  conditions: [],
  destinations: {
    meta: { enabled: true, event_name: 'Lead', custom: false },
    ga4: { enabled: true, event_name: 'generate_lead' },
    google_ads: { enabled: true, send_to: ['AW-123456789/abc'] },
    openai: { enabled: true, event_name: 'lead', kind: 'standard' },
  },
};
const withLead: ClientDetail = { ...detail, eventList: [LEAD_DEF, AGENDAMENTO] };

function setup(opts: { empty?: boolean; client?: ClientDetail; summary?: unknown; recent?: RecentEvent[] } = {}) {
  const client = opts.client ?? detail;
  const calls = { summary: [] as unknown[][], retry: [] as unknown[][] };
  const deps: Deps = {
    motorHost: 't.motor.test',
    auth: {
      signIn: async () => null,
      getUser: async (at) => (at === 'AT1' ? { id: 'u1', email: 'dono@x.com' } : at === 'AT2' ? { id: 'u2', email: 'intruso@x.com' } : null),
      refresh: async () => null,
      isMember: async (id) => id === 'u1',
      signOut: async () => {},
    },
    data: {
      async panelSummary(...args) {
        calls.summary.push(args);
        return opts.empty ? { events: {}, server: {}, browser: {}, failures: [] } : (opts.summary ?? SUMMARY);
      },
      async retryDeliveries(...args) {
        calls.retry.push(args);
        return 2;
      },
      listClients: async () => [client],
      getClient: async (id) => (id === CLIENT ? client : null),
      recentEvents: async () => (opts.empty ? [] : (opts.recent ?? RECENT)),
      lastEvents: async () => new Map(),
      panelNav: async () => ({ clients: [client], last: new Map() }),
      hostnameTaken: async () => false,
      slugTaken: async () => false,
    },
    admin: {} as Deps['admin'],
  };
  const app = createApp(() => deps, { now: () => NOW });
  const get = (path: string, at = 'AT1') => app.request(path, { headers: { cookie: `__Host-tk_at=${at}` } }, ENV);
  const post = (path: string, form: Record<string, string>, headers: Record<string, string> = { origin: ORIGIN }) =>
    app.request(path, { method: 'POST', body: new URLSearchParams(form), headers: { cookie: '__Host-tk_at=AT1', ...headers } }, ENV);
  return { get, post, calls };
}

const PAGE = `/clientes/${CLIENT}/acompanhamento`;
const RETRY = `${PAGE}/reenviar`;

describe('Acompanhamento: acesso', () => {
  it('sem sessão: vai para /entrar; quem não é membro: 403', async () => {
    const { get } = setup();
    const res = await get(PAGE, 'NADA');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/entrar');
    expect((await get(PAGE, 'AT2')).status).toBe(403);
  });

  it('cliente inexistente ou id inválido: 404', async () => {
    const { get, calls } = setup();
    expect((await get(`/clientes/${OTHER_CLIENT}/acompanhamento`)).status).toBe(404);
    expect((await get('/clientes/xyz/acompanhamento')).status).toBe(404);
    // O resumo só é pedido com o id da URL (nunca outro cliente).
    expect(calls.summary.every((c) => c[0] === OTHER_CLIENT)).toBe(true);
  });

  it('menu lateral: "Acompanhamento" logo depois de "Eventos", marcado como página atual', async () => {
    const body = await (await setup().get(PAGE)).text();
    expect(body).toMatch(/Eventos<\/a><\/li><li><a href="\/clientes\/[^"]+\/acompanhamento" aria-current="page">/);
  });
});

describe('Acompanhamento: tela', () => {
  it('7 dias (padrão): pede o período em dias de Brasília e mostra totais, gráfico, fluxo, erros e últimos eventos', async () => {
    const { get, calls } = setup();
    const res = await get(PAGE);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(calls.summary).toEqual([[CLIENT, '2026-11-26T03:00:00.000Z', '2026-12-03T03:00:00.000Z']]);
    // Filtro
    expect(body).toMatch(/aria-current="page">7 dias</);
    // Totais (ordem do desenho, extra antes de Compras)
    expect(body).toContain('<div class="v">8.912</div><div class="r">Visitas</div>');
    const order = ['Visitas', 'Leads', 'Contatos WhatsApp', 'Agendamento', 'Compras'].map((t) => body.indexOf(`<div class="r">${t}</div>`));
    expect(order.every((x, i) => x > 0 && (i === 0 || x > (order[i - 1] ?? 0)))).toBe(true);
    // Gráfico de Leads: colunas com <title>, rótulo da maior e da última, tabela
    expect(body).toContain('<h2>Leads por dia</h2>');
    expect(body).toContain('<title>Seg 30: 41</title>');
    expect(body).toContain('<title>Hoje: 37</title>');
    expect(body).toContain('aria-label="Leads por dia nos últimos 7 dias. O maior foi segunda 30, com 41. Hoje, 37."');
    expect(body.match(/class="val"/g)?.length).toBe(2);
    expect(body).toContain('Ver os números em tabela');
    // Fluxo: aba Lead ativa, caixa de origem, pixels pelo servidor e navegador
    expect(body).toMatch(/aria-current="true">Lead</);
    expect(body).toContain('<div class="v">207</div><div class="n">Lead</div>');
    expect(body).toContain('Meta · Pixel de contingência');
    expect(body).toContain('205 aceitos');
    expect(body).toContain('2 falharam');
    expect(body).toContain('class="dnode erro"');
    expect(body).toContain('207 disparos');
    expect(body).toContain('/vendor/logos/googleads.svg');
    expect(body).toContain('stroke="#dc3c3d"');
    // Erros: título, explicação e botões
    expect(body).toContain('Lead não aceito pela Meta (Pixel de contingência)</b> · 2 vezes, última hoje às 10:31');
    expect(body).toContain('A Meta respondeu "token expirado ou inválido". Gere um token novo no Gerenciador de Eventos e atualize em Plataformas.');
    expect(body).toContain(`href="/clientes/${CLIENT}/plataformas/${META2_ID}/editar#p-${META2_ID}">Atualizar token</a>`);
    expect(body).toContain('>Reenviar as falhas</button>');
    expect(body).not.toContain('Reenviar os');
    // Últimos eventos: uma coluna por plataforma ativa
    expect(body).toMatch(/<th scope="col">Meta<\/th><th scope="col">GA4<\/th><th scope="col">Google Ads<\/th>/);
    expect(body).toContain('/teste-lead');
    expect(body).toContain('1 de 2 falhou');
    expect(body).toContain('disparou');
    expect(body).toContain('não envia');
  });

  it('mensagens vindas da plataforma e páginas são escapadas', async () => {
    const body = await (await setup().get(PAGE)).text();
    expect(body).not.toContain('<script>alert(1)</script>');
    expect(body).not.toContain('<img src=x>');
    expect(body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('30 dias e outro evento (?e=): período e aba seguem os links', async () => {
    const { get, calls } = setup();
    const body = await (await get(`${PAGE}?p=30d&e=purchase`)).text();
    expect(calls.summary[0]).toEqual([CLIENT, '2026-11-03T03:00:00.000Z', '2026-12-03T03:00:00.000Z']);
    expect(body).toContain('<h2>Compras por dia</h2>');
    expect(body).toMatch(/aria-current="true">Compra</);
    expect(body).toContain('Este evento não foi enviado para nenhuma plataforma.');
    // ?e= inválido ou sem registro: volta para Lead
    const b2 = await (await get(`${PAGE}?e=${encodeURIComponent(EVIL)}`)).text();
    expect(b2).toContain('<h2>Leads por dia</h2>');
  });

  it('Hoje: sem gráfico, só os totais', async () => {
    const { get, calls } = setup();
    const body = await (await get(`${PAGE}?p=hoje`)).text();
    expect(calls.summary[0]).toEqual([CLIENT, '2026-12-02T03:00:00.000Z', '2026-12-03T03:00:00.000Z']);
    expect(body).not.toContain('por dia</h2>');
    expect(body).toContain('<div class="r">Leads</div>');
  });

  it('período vazio: zeros, frase de instalação e "Nenhum erro no período."', async () => {
    const body = await (await setup({ empty: true }).get(PAGE)).text();
    expect(body).toContain('<div class="v">0</div><div class="r">Visitas</div>');
    // Sem código de teste não há "Testar agora": a frase não o oferece.
    expect(body).toContain('Nenhum evento neste período. Instale a linha do script no site do cliente.');
    // Nunca recebeu nada: aviso no topo com Instalação e Plataformas.
    expect(body).toContain('Este cliente ainda não recebeu nenhum evento.');
    expect(body).toContain(`<a href="/clientes/${CLIENT}/instalacao">Instale a linha do script</a>`);
    expect(body).toContain(`<a href="/clientes/${CLIENT}/plataformas">Cadastre as plataformas</a>`);
    expect(body).toContain('Nenhum erro no período.');
    expect(body).toContain('aria-label="Leads por dia nos últimos 7 dias: nenhum no período."');
  });
});

describe('Acompanhamento: reenviar', () => {
  it('sem Origin ou de outra origem: 403 e nada é reenviado', async () => {
    const { post, calls } = setup();
    expect((await post(RETRY, { destination_id: META2_ID }, {})).status).toBe(403);
    expect((await post(RETRY, { destination_id: META2_ID }, { origin: 'https://evil.test' })).status).toBe(403);
    expect(calls.retry).toEqual([]);
  });

  it('destino de outro cliente, id inválido ou cliente inexistente: 404', async () => {
    const { post, calls } = setup();
    expect((await post(RETRY, { destination_id: FOREIGN_ID })).status).toBe(404);
    expect((await post(RETRY, { destination_id: 'nao-e-uuid' })).status).toBe(404);
    expect((await post(`/clientes/${OTHER_CLIENT}/acompanhamento/reenviar`, { destination_id: META2_ID })).status).toBe(404);
    expect(calls.retry).toEqual([]);
  });

  it('destino do cliente: reenvia desde o início do período e volta com a mensagem', async () => {
    const { post, get, calls } = setup();
    const res = await post(RETRY, { destination_id: META2_ID, p: '30d', e: 'lead' });
    expect(res.status).toBe(302);
    expect(calls.retry).toEqual([[CLIENT, META2_ID, '2026-11-03T03:00:00.000Z']]);
    const loc = res.headers.get('location') ?? '';
    expect(loc).toBe(`${PAGE}?p=30d&e=lead&reenviados=2`);
    expect(await (await get(loc)).text()).toContain('2 eventos voltaram para a fila.');
  });
});

describe('Acompanhamento: envio pelo navegador sem confirmação', () => {
  const ev = (name: string, fired: string[] = []): RecentEvent => ({ time: '2026-12-02T12:00:05Z', name, status: 'sent', meta: 'sent', ga4: 'none', fired });
  const cell = (e: RecentEvent, k: 'ga4' | 'google_ads' | 'openai', c: ClientDetail = withLead) => String(platformCell(e, k, c));

  it('com browser_fired: "disparou" se a plataforma está na lista, "não envia" se não está', () => {
    expect(cell(ev('lead', ['ga4']), 'ga4')).toContain('disparou');
    expect(cell(ev('lead', ['ga4']), 'google_ads')).toContain('não envia');
  });

  it('sem browser_fired: segue a config publicada ("pelo navegador"; Visita: "automático" e "remarketing")', () => {
    const lead = cell(ev('lead'), 'ga4');
    expect(lead).toContain('#i-nav');
    expect(lead).toContain('pelo navegador');
    expect(lead).toContain('title="Enviado pelo navegador da pessoa; o painel não recebe confirmação"');
    expect(cell(ev('lead'), 'google_ads')).toContain('pelo navegador');
    const visitaGa4 = cell(ev('page_view'), 'ga4');
    expect(visitaGa4).toContain('automático');
    expect(visitaGa4).toContain('title="O GA4 registra a visita sozinho"');
    const visitaAds = cell(ev('page_view'), 'google_ads');
    expect(visitaAds).toContain('remarketing');
    expect(visitaAds).toContain('title="Visitas vão para o Google Ads só como remarketing; conversão é nos outros eventos"');
  });

  it('sem browser_fired e sem destino daquela plataforma no evento (ou plataforma não cadastrada): "não envia"', () => {
    expect(cell(ev('agendamento'), 'ga4')).toContain('não envia');
    expect(cell(ev('lead'), 'openai')).toContain('não envia'); // OpenAI ligada no evento, mas o cliente não tem a plataforma
    const semAds = { ...withLead, platforms: withLead.platforms.filter((p) => p.kind !== 'google_ads') };
    expect(cell(ev('page_view'), 'google_ads', semAds)).toContain('não envia');
  });

  it('tabela da tela: visita sem browser_fired mostra automático e remarketing, não "não envia"', async () => {
    const body = await (await setup({ client: withLead, recent: [ev('page_view'), ev('lead')] }).get(PAGE)).text();
    const rows = body.slice(body.indexOf('<table class="events ultimos">'));
    expect(rows).toContain('automático');
    expect(rows).toContain('remarketing');
    expect(rows).toContain('pelo navegador');
    expect(rows).not.toContain('não envia');
  });

  it('"Para onde foi": confirmados menos que recebidos = "enviado pelo navegador" (· N confirmados); senão "N disparos"', async () => {
    const summary = {
      ...SUMMARY,
      browser: { lead: [{ kind: 'ga4', fired: 50 }], page_view: [{ kind: 'ga4', fired: 8912 }] },
    };
    const { get } = setup({ client: withLead, summary });
    const lead = await (await get(PAGE)).text();
    expect(lead).toContain('<span class="dn">GA4</span><span class="sts"><span class="st2" title="Enviado pelo navegador da pessoa; o painel não recebe confirmação">');
    expect(lead).toContain('enviado pelo navegador · 50 confirmados');
    expect(lead).toMatch(/<span class="dn">Google Ads<\/span><span class="sts"><span class="st2"[^>]*>[^]*?enviado pelo navegador<\/span>/);
    expect(lead).not.toContain('<span class="dn">OpenAI</span>'); // plataforma não cadastrada: sem bloco
    expect(lead).toContain('"Pelo navegador" = enviado sem confirmação (acontece na primeira página de cada visita).');
    const visita = await (await get(`${PAGE}?e=page_view`)).text();
    expect(visita).toContain('8.912 disparos'); // GA4 confirmado em todas
    expect(visita).toMatch(/<span class="dn">Google Ads<\/span>[^]*?enviado pelo navegador/); // remarketing, sem confirmação
    // Evento sem destino de navegador na config e sem disparos: nenhum bloco de navegador.
    const ag = await (await get(`${PAGE}?e=agendamento`)).text();
    expect(ag).not.toContain('<span class="dn">GA4</span>');
  });
});

describe('Acompanhamento: regras', () => {
  it('nome do destino: rótulo vazio ou igual ao da plataforma mostra só o nome', () => {
    expect(destName('meta', 'Meta')).toBe('Meta');
    expect(destName('meta', ' meta ')).toBe('Meta');
    expect(destName('meta', null)).toBe('Meta');
    expect(destName('ga4', 'GA4')).toBe('GA4');
    expect(destName('meta', 'Pixel principal')).toBe('Meta · Pixel principal');
  });

  it('periodRange: dias de Brasília, do mais antigo para hoje', () => {
    const r = periodRange('7d', NOW);
    expect(r.days).toEqual(['2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
    // 01:00 em Brasília ainda é o mesmo dia (UTC já virou).
    expect(periodRange('hoje', Date.parse('2026-12-03T02:30:00Z')).days).toEqual(['2026-12-02']);
  });

  it('niceMax: máximo redondo com meio inteiro', () => {
    expect(niceMax(41)).toBe(50);
    expect(niceMax(3)).toBe(4);
    expect(niceMax(0)).toBe(2);
    expect(niceMax(100)).toBe(100);
    expect(niceMax(130)).toBe(200);
  });

  it('parseSummary: formato estranho vira vazio, nunca erro', () => {
    for (const raw of [null, 'x', [], { events: 1, server: [], failures: {} }]) {
      const s = parseSummary(raw);
      expect(s.events.size + s.server.size + s.browser.size + s.failures.length).toBe(0);
    }
    expect(selectEvent(parseSummary({ events: { whatsapp: { received: 3, by_day: [] } } }), undefined)).toBe('whatsapp');
  });

  it('gráfico: colunas com topo arredondado e base reta, até 24 px; zero = sem coluna', () => {
    const svg = String(chartSvg('Leads', ['2026-12-01', '2026-12-02'], [0, 10], '2026-12-02'));
    expect(svg.match(/class="bar"/g)?.length).toBe(1);
    expect(svg).toMatch(/d="M\d+(\.\d+)?,170 v-\d+(\.\d+)? q0,-4 4,-4 h16 q4,0 4,4/);
  });

  it('explicação das falhas', () => {
    const m = (message: string, kind = 'meta') => explainFailure({ kind, message, lastStatus: 400 }).said;
    expect(m('{"error":{"message":"x","code":190}}')).toBe('token expirado ou inválido');
    expect(m('Invalid OAuth access token')).toBe('token expirado ou inválido');
    expect(m('{"error":{"message":"Permissions error","code":200}}')).toBe('o token não tem permissão para este pixel');
    expect(m('{"error":{"message":"x","code":10}}')).toBe('o token não tem permissão para este pixel');
    expect(m('Object with ID 123 does not exist')).toBe('o ID do Pixel não existe ou foi digitado errado');
    // GA4: só fala em chave recusada quando o Google recusa a credencial; o resto mostra a mensagem original.
    const g = (message: string, lastStatus: number | null) => explainFailure({ kind: 'ga4', message, lastStatus }).said;
    expect(g('', 401)).toBe('a chave secreta do GA4 foi recusada');
    expect(g('', 403)).toBe('a chave secreta do GA4 foi recusada');
    expect(g('Invalid api_secret', 400)).toBe('a chave secreta do GA4 foi recusada');
    expect(g('Evento antigo demais', 400)).toBe('Evento antigo demais');
    expect(g('', 400)).toBe('erro 400');
    expect(g('', null)).toBe('erro sem detalhes');
    expect(m('{"error":{"message":"Outra coisa","code":1}}')).toBe('Outra coisa');
    expect(m('a'.repeat(500))).toHaveLength(200);
  });

  it('célula da plataforma: ícone + texto, nunca só cor', () => {
    const e: RecentEvent = { time: '', name: 'lead', status: 'sent', meta: 'sent', ga4: 'none', fired: ['ga4'] };
    expect(String(platformCell(e, 'meta'))).toContain('#i-ok');
    expect(String(platformCell(e, 'meta'))).toContain('aceito');
    expect(String(platformCell(e, 'ga4'))).toContain('disparou');
    expect(String(platformCell(e, 'google_ads'))).toContain('não envia');
    expect(String(platformCell({ ...e, meta: 'failed', metaCount: { total: 2, failed: 1 } }, 'meta'))).toContain('1 de 2 falhou');
  });
});

describe('Acompanhamento: ao vivo', () => {
  it('Sinal e Acompanhamento marcados com data-ao-vivo; "Atualizar" é um link para a própria página', async () => {
    const res = await setup().get(`${PAGE}?p=30d&e=agendamento`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('<div class="signal-live" data-ao-vivo="sinal">');
    expect(body).toContain('<div class="acomp" data-ao-vivo="acompanhamento">');
    expect(body).toContain('<a class="btn-mini" href="" data-atualizar>Atualizar</a>');
    // Hora em Brasília; o interruptor e o aviso de erro só aparecem com JS.
    expect(body).toContain('Atualizado às 09:02:05');
    expect(body).toMatch(/<label class="ao-vivo-sozinho" data-sozinho hidden><input type="checkbox" checked> Atualizar sozinho<\/label>/);
    expect(body).toMatch(/data-erro role="alert" hidden>Não foi possível atualizar\. Recarregue a página\.</);
    // O conteúdo continua o mesmo sem JS (filtros, abas, tabela).
    expect(body).toMatch(/aria-current="page">30 dias</);
    expect(body).toContain('Últimos eventos');
  });

  it('o JS vem de /ao-vivo.js (sem script inline; CSP igual) e é servido como JavaScript', async () => {
    const { get } = setup();
    const page = await get(PAGE);
    const body = await page.text();
    expect(body).toContain('<script src="/ao-vivo.js" defer></script>');
    for (const tag of body.match(/<script\b[^>]*>/g) ?? []) expect(tag).toMatch(/\bsrc="/);
    expect(page.headers.get('content-security-policy')).toContain("script-src 'self';");
    expect(page.headers.get('content-security-policy')).toContain("connect-src 'self'");
    const js = await get('/ao-vivo.js');
    expect(js.status).toBe(200);
    expect(js.headers.get('content-type')).toBe('application/javascript; charset=utf-8');
    const src = await js.text();
    expect(() => new Function(src)).not.toThrow(); // sintaxe válida
    for (const s of ['data-ao-vivo', 'visibilitychange', 'localStorage', "redirect: 'manual'", 'details[open]', '15000']) expect(src).toContain(s);
    // Sem sessão o JS não é servido.
    expect((await get('/ao-vivo.js', 'NADA')).status).toBe(302);
  });
});
