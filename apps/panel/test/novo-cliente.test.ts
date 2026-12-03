/**
 * Cliente sem Meta (só Google, por exemplo): cadastro com a Meta opcional, Plataformas sem a trava do
 * último Pixel e as telas que antes supunham um Pixel (teste, simulação, Acompanhamento, IA).
 */
import { describe, expect, it } from 'vitest';
import { buildConfig, DEFAULT_LEAD_SELECTOR, readConfigEvents, type ClientPlatform, type SeedInput } from '@tk/admin';
import { createApp } from '../src/app';
import type { ClientDetail, Deps, Env } from '../src/deps';
import { NO_META_TEST, SIMULATE_NEEDS_PIXEL } from '../src/views';
import type { AiPort, SavedAnalysis } from '../src/ia';

export const CLIENT = '123e4567-e89b-42d3-a456-426614174000';
export const ORIGIN = 'http://localhost';
export const TOKEN = 'EAA-token-que-nunca-pode-aparecer-7777';
export const ENV: Env = {
  SUPABASE_URL: 'x',
  SUPABASE_ANON_KEY: 'x',
  SUPABASE_SERVICE_KEY: 'x',
  MOTOR_HOST: 't.motor.test',
  PANEL_ORIGIN: ORIGIN,
  TEST_HOST: 'teste.test',
  ASSETS: { fetch: async () => new Response('') } as unknown as Fetcher,
};
const META_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const GA4_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const META: ClientPlatform = { id: META_ID, kind: 'meta', label: null, enabled: true, pixelId: '1234567890', tokenHint: 'EAA…7777', testEventCode: null };
const GA4: ClientPlatform = { id: GA4_ID, kind: 'ga4', label: null, enabled: true, measurementId: 'G-ABC1234', secretHint: '…9z8y' };

/** Cliente só com GA4 (sem Meta): eventos padrão publicados sem destino Meta. */
export function clientOf(platforms: ClientPlatform[], over: Partial<ClientDetail> = {}): ClientDetail {
  const metas = platforms.flatMap((p) => (p.kind === 'meta' ? [p] : []));
  const cfg = buildConfig({
    clientId: CLIENT,
    ddi: '55',
    leadFormSelector: DEFAULT_LEAD_SELECTOR,
    leadPageContains: '',
    platforms: { metaPixelIds: metas.map((m) => m.pixelId), measurementIds: platforms.flatMap((p) => (p.kind === 'ga4' ? [p.measurementId] : [])), adsAccounts: [], openaiPixelIds: [] },
  });
  return {
    id: CLIENT,
    name: 'Clínica Só Google',
    hostname: 't.clinica.com.br',
    mode: 'completo',
    pixelId: metas[0]?.pixelId ?? null,
    publishedVersion: 1,
    allowedOrigins: ['https://clinica.com.br', 'https://www.clinica.com.br', 'http://teste.test'],
    tokenHint: metas[0]?.tokenHint ?? null,
    testEventCode: metas.length > 0 && metas.every((m) => m.testEventCode) ? (metas[0]?.testEventCode ?? null) : null,
    testCodeActive: metas.some((m) => m.testEventCode),
    leadFormSelector: DEFAULT_LEAD_SELECTOR,
    leadPageContains: '',
    ga4: null,
    googleAds: null,
    platforms,
    webhookToken: 'wh0123456789abcdef0123456789abcdef',
    events: { lead: true, whatsapp: true },
    eventList: readConfigEvents(cfg, platforms),
    ...over,
  };
}

const EVIL = '<script>alert(1)</script>"><img src=x>';
const AI_KEY = ['sk', 'ant', 'api03', 'CHAVE', 'FALSA', 'NOVO', 'CLIENTE', 'wxyz'].join('-'); // montada aqui: check-secrets
/** Página inicial do cliente novo: Pixel e GA4 instalados por fora, formulário e WhatsApp. */
const HOME = `<!doctype html><html><head><title>Nova</title>
<script>fbq('init', '222333444555666');</script>
<script async src="https://www.googletagmanager.com/gtag/js?id=G-NOVA1234"></script>
</head><body><form id="contato"><input name="email" type="email"><button>Enviar</button></form>
<a href="https://wa.me/5511999999999">WhatsApp</a></body></html>`;
const AI_OUTPUT = {
  suggestions: [
    {
      title: `Formulário de contato ${EVIL}`,
      why: 'Sugestão: evento Lead quando ele for enviado.',
      selected: true,
      event: { label: 'Lead do contato', trigger: { type: 'form_submit', form_selector: '#contato' }, meta: { event_name: 'Lead', custom: false }, ga4: { event_name: 'generate_lead' } },
    },
  ],
  warnings: [],
};
type Stored = SavedAnalysis & { clientId: string; result: unknown };

export function setup(opts: { platforms?: ClientPlatform[]; noKey?: boolean; pageStatus?: number } = {}) {
  const calls = {
    register: [] as SeedInput[],
    remove: [] as unknown[],
    republish: [] as unknown[],
    simulate: [] as unknown[],
    create: [] as unknown[],
    approve: [] as unknown[],
    fetch: [] as string[],
  };
  let client = clientOf(opts.platforms ?? [GA4]);
  const analyses: Stored[] = [];
  const ai: AiPort = {
    keyHint: async () => (opts.noKey ? null : 'sk-…wxyz'),
    readKey: async () => (opts.noKey ? null : AI_KEY),
    saveKey: async () => 'ok',
    removeKey: async () => 'ok',
    fetch: (async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      calls.fetch.push(url);
      const host = new URL(url).hostname;
      if (host === 'api.anthropic.com') return Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(AI_OUTPUT) }] });
      if (host === 'www.googletagmanager.com') return new Response('', { status: 404 });
      return new Response(HOME, { status: opts.pageStatus ?? 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
    }) as typeof fetch,
    async approve(input) {
      calls.approve.push(input);
      return { ok: true, version: 3, created: input.items.length };
    },
    addPlatform: async () => ({ ok: true, id: '99999999-9999-4999-8999-999999999999', conversions: 0, discarded: 0 }),
    linkConversion: async () => ({ ok: false, message: 'x' }),
    async saveAnalysis(input) {
      const id = crypto.randomUUID();
      analyses.unshift({ id, clientId: input.clientId, pageUrl: input.pageUrl, source: input.source, createdAt: '2026-12-03T12:00:00Z', result: structuredClone(input.result) });
      return id;
    },
    listAnalyses: async (clientId) => analyses.filter((a) => a.clientId === clientId),
    getAnalysis: async (clientId, id) => analyses.find((a) => a.clientId === clientId && a.id === id) ?? null,
    deleteAnalysis: async () => true,
  };
  const deps: Deps = {
    motorHost: 't.motor.test',
    auth: {
      signIn: async () => null,
      getUser: async (at) => (at === 'AT1' ? { id: 'u1', email: 'dono@x.com' } : null),
      refresh: async () => null,
      isMember: async (id) => id === 'u1',
      signOut: async () => {},
    },
    data: {
      panelSummary: async () => ({ events: {}, server: {}, browser: {}, failures: [] }),
      retryDeliveries: async () => 0,
      listClients: async () => [client],
      getClient: async (id) => (id === CLIENT ? client : null),
      recentEvents: async () => [],
      lastEvents: async () => new Map(),
      panelNav: async () => ({ clients: [client], last: new Map() }),
      hostnameTaken: async () => false,
      slugTaken: async () => false,
    },
    ai,
    admin: {
      async registerClient(input: SeedInput) {
        calls.register.push(input);
        // Cliente recém-criado: sem plataformas, com o site do cadastro.
        client = clientOf([], { name: input.name, hostname: input.hostname, allowedOrigins: input.allowedOrigins, publishedVersion: 1 });
        return { ok: true, clientId: CLIENT };
      },
      async createPlatform(input: { kind: string }) {
        calls.create.push(input);
        if (input.kind === 'meta') client = clientOf([...client.platforms, { ...META, pixelId: '222333444555666' } as ClientPlatform], { name: client.name, allowedOrigins: client.allowedOrigins });
        return { ok: true, id: '66666666-6666-4666-8666-666666666666' };
      },
      async republish(input: unknown) {
        calls.republish.push(input);
        return { ok: true, version: 2 };
      },
      async removePlatform(clientId: string, id: string) {
        calls.remove.push([clientId, id]);
        const p = client.platforms.find((x) => x.id === id);
        client = clientOf(client.platforms.filter((x) => x.id !== id));
        return { ok: true, kind: p?.kind ?? 'meta' };
      },
      async simulatePurchase(input: unknown) {
        calls.simulate.push(input);
        return { ok: true, message: 'ok' };
      },
      async simulateGhlLead(input: unknown) {
        calls.simulate.push(input);
        return { ok: true, message: 'ok' };
      },
    } as unknown as Deps['admin'],
  };
  const app = createApp(() => deps, { now: () => Date.parse('2026-12-03T12:00:00Z') });
  const cookie = { cookie: '__Host-tk_at=AT1' };
  const req = (path: string, init: RequestInit = {}) => app.request(path, init, ENV);
  const get = (path: string) => req(path, { headers: cookie });
  const post = (path: string, form: Record<string, string>) => req(path, { method: 'POST', body: new URLSearchParams(form), headers: { ...cookie, origin: ORIGIN } });
  /** POST multipart (como o navegador manda o formulário com arquivo). */
  const postForm = (path: string, fields: Record<string, string | File>, headers: Record<string, string> = { origin: ORIGIN }) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.append(k, v);
    return req(path, { method: 'POST', body, headers: { ...cookie, ...headers } });
  };
  const setClient = (c: ClientDetail) => {
    client = c;
  };
  return { req, get, post, postForm, calls, analyses, client: () => client, setClient };
}

const FORM = { name: 'Clínica Nova', site: 'nova.com.br', pixelId: '', token: '', testEventCode: '', hostname: '', origins: '', mode: '', leadFormSelector: '', leadPageContains: '' };

describe('Novo cliente: Meta opcional', () => {
  it('formulário: Pixel, token e código de teste opcionais, com a frase de como deixar em branco', async () => {
    const body = await (await setup().get('/clientes/novo')).text();
    expect(body).toContain('Deixe em branco se o cliente não usa Meta. Dá para adicionar depois em Plataformas.');
    expect(body).toMatch(/ID do Pixel <span class="opt">\(opcional\)<\/span>/);
    expect(body).toMatch(/Token da API de Conversões <span class="opt">\(opcional\)<\/span>/);
    expect(body).not.toMatch(/name="pixelId"[^>]*required/);
    expect(body).not.toMatch(/name="token"[^>]*required/);
  });

  it('só com Google (sem Meta): cria sem Pixel nem token', async () => {
    const { post, calls } = setup();
    const res = await post('/clientes/novo', FORM);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`/clientes/${CLIENT}/instalacao?msg=criado`);
    expect(calls.register).toHaveLength(1);
    expect(calls.register[0]).toMatchObject({ name: 'Clínica Nova', hostname: expect.stringMatching(/^[a-z0-9]{12}@auto$/), pixelId: undefined, token: undefined, testEventCode: undefined });
  });

  it('com Meta: como antes (Pixel, token e código de teste)', async () => {
    const { post, calls } = setup();
    const res = await post('/clientes/novo', { ...FORM, pixelId: '1234567890123', token: TOKEN, testEventCode: 'TEST1' });
    expect(res.status).toBe(302);
    expect(calls.register[0]).toMatchObject({ pixelId: '1234567890123', token: TOKEN, testEventCode: 'TEST1' });
  });

  it('par incompleto: erro ao lado do campo e nada gravado (nem o token volta na página)', async () => {
    const { post, calls } = setup();
    const semToken = await post('/clientes/novo', { ...FORM, pixelId: '1234567890123' });
    expect(semToken.status).toBe(422);
    expect(await semToken.text()).toMatch(/name="token"[^>]*aria-invalid[\s\S]*Cole o token da API de Conversões deste Pixel/);
    const semPixel = await post('/clientes/novo', { ...FORM, token: TOKEN });
    expect(semPixel.status).toBe(422);
    const b2 = await semPixel.text();
    expect(b2).toContain('Informe o ID do Pixel deste token');
    expect(b2).not.toContain(TOKEN);
    const codigo = await post('/clientes/novo', { ...FORM, testEventCode: 'TEST1' });
    expect(codigo.status).toBe(422);
    expect(await codigo.text()).toContain('O código de teste é do Pixel da Meta');
    expect(calls.register).toEqual([]);
  });
});

describe('Plataformas: o último Pixel pode sair', () => {
  it('confirmação diz que a Meta sai de todos os eventos; remover publica de novo', async () => {
    const { get, post, calls, client } = setup({ platforms: [META, GA4] });
    const page = await (await get(`/clientes/${CLIENT}/plataformas/${META_ID}/editar`)).text();
    expect(page).toContain('É a última plataforma Meta do cliente: ela sai de todos os eventos (Visita, Lead, Contato pelo WhatsApp)');
    expect(page).toContain('Se cadastrar outra depois, ela volta para a Visita, o Lead e o Contato pelo WhatsApp.');
    const res = await post(`/clientes/${CLIENT}/plataformas/${META_ID}/remover`, {});
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`/clientes/${CLIENT}/plataformas?msg=removido&v=2`);
    expect(calls.remove).toEqual([[CLIENT, META_ID]]);
    expect(calls.republish).toHaveLength(1);
    expect(client().platforms.map((p) => p.kind)).toEqual(['ga4']);
  });
});

describe('Cliente sem Meta: telas que supunham um Pixel', () => {
  it('página de teste abre e explica que não há Pixel da Meta', async () => {
    const { req } = setup();
    const res = await req(`http://teste.test/teste/${CLIENT}`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain(NO_META_TEST);
    expect(body).toContain('O teste é um evento de verdade: conta no GA4 e no Google Ads deste cliente. Para testar sem misturar com campanhas, use plataformas só de teste.');
  });

  it('com Pixel sem código de teste: a página de teste continua fechada', async () => {
    const { req } = setup({ platforms: [META] });
    expect((await req(`http://teste.test/teste/${CLIENT}`)).status).toBe(404);
  });

  it('com Pixel e código de teste: a página de teste avisa que conta no GA4, no Google Ads e na Meta', async () => {
    const { req } = setup({ platforms: [{ ...META, testEventCode: 'TEST1' } as ClientPlatform] });
    const body = await (await req(`http://teste.test/teste/${CLIENT}`)).text();
    expect(body).toContain('O teste é um evento de verdade: conta no GA4 e no Google Ads deste cliente, e na Meta mesmo com o código de teste. Para testar sem misturar com campanhas, use plataformas só de teste.');
    expect(body).not.toContain(NO_META_TEST);
  });

  it('Instalação e Acompanhamento oferecem "Testar agora"; nada de "undefined" nas telas', async () => {
    const { get } = setup();
    const inst = await (await get(`/clientes/${CLIENT}/instalacao`)).text();
    expect(inst).toContain(NO_META_TEST);
    expect(inst).toContain('O teste é um evento de verdade: conta no GA4 e no Google Ads deste cliente. Para testar');
    expect(inst).toContain(`href="http://teste.test/teste/${CLIENT}"`);
    expect(inst).not.toContain('Adicione um código de teste');
    for (const s of ['acompanhamento', 'plataformas', 'instalacao', 'webhooks', 'eventos']) {
      const res = await get(`/clientes/${CLIENT}/${s}`);
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).not.toContain('undefined');
      expect(body).not.toContain('Pixel null');
    }
  });

  it('simular compra e lead: dizem que precisa de um Pixel com código de teste', async () => {
    const { get, post, calls } = setup();
    expect(await (await get(`/clientes/${CLIENT}/webhooks`)).text()).toContain('Para simular, cadastre um Pixel da Meta com código de teste em');
    for (const path of ['simular', 'simular-lead']) {
      const res = await post(`/clientes/${CLIENT}/webhooks/${path}`, { email: 'a@b.co', platform: 'hotmart' });
      expect(res.status).toBe(422);
      expect(await res.text()).toContain(SIMULATE_NEEDS_PIXEL);
    }
    expect(calls.simulate).toEqual([]);
  });
});

// ---------- Novo cliente com IA ----------

const IA_FORM = { ...FORM, modo: 'ia', read_gtm: '1' };
const ORDER = '1. Adicione as plataformas encontradas (os tokens você cola na tela da plataforma). 2. Depois aprove os eventos.';
const NO_PLATFORM = 'Cadastre pelo menos uma plataforma acima: os eventos vão para as plataformas que o cliente tiver.';
const text = (html: string) => html.replace(/<[^>]+>/g, '');

describe('Novo cliente: "Cadastrar manualmente" ou "Configurar com IA"', () => {
  it('com chave: as duas opções (rádios), arquivo do GTM, caixa do GTM marcada e "Criar e analisar"', async () => {
    const body = await (await setup().get('/clientes/novo')).text();
    expect(body).toContain('enctype="multipart/form-data"');
    expect(body).toMatch(/<input type="radio" name="modo" value="manual" checked>/);
    expect(body).toMatch(/<input type="radio" name="modo" value="ia">/);
    expect(body).toContain('Cadastrar manualmente');
    expect(body).toContain('Configurar com IA: ler o site e sugerir tudo');
    expect(body).toContain('Arquivo exportado do GTM');
    expect(body).toContain('No GTM: Admin → Exportar contêiner. Até 500 KB.');
    expect(body).toMatch(/name="read_gtm" value="1" checked> Ler o GTM instalado na página, se houver/);
    expect(body).toContain('Criar e analisar');
    expect(body).toContain('Criar e publicar');
    // A configuração avançada continua igual.
    expect(body).toContain('Configuração avançada');
  });

  it('sem chave de IA: a opção aparece desligada com o link para Configurações gerais; enviar mesmo assim não cria', async () => {
    const { get, postForm, calls } = setup({ noKey: true });
    const body = await (await get('/clientes/novo')).text();
    expect(body).toMatch(/name="modo" value="ia" disabled>/);
    expect(body).toContain('<a href="/geral">Cole a sua chave em Configurações gerais</a>');
    expect(body).not.toContain('Criar e analisar');
    const res = await postForm('/clientes/novo', IA_FORM);
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('Para usar a IA, cole a sua chave em Configurações gerais.');
    expect(calls.register).toEqual([]);
  });

  it('criar e analisar: cria sem plataformas (ignora a Meta digitada), analisa a página inicial e abre a análise salva', async () => {
    const { postForm, get, calls, analyses } = setup();
    const res = await postForm('/clientes/novo', { ...IA_FORM, name: `Clínica Nova ${EVIL}`, pixelId: '1234567890123', token: TOKEN, testEventCode: 'TEST1' });
    expect(res.status).toBe(303);
    expect(calls.register).toHaveLength(1);
    expect(calls.register[0]).toMatchObject({ name: `Clínica Nova ${EVIL}`, hostname: expect.stringMatching(/^[a-z0-9]{12}@auto$/), pixelId: undefined, token: undefined, testEventCode: undefined });
    expect(analyses).toHaveLength(1);
    expect(res.headers.get('location')).toBe(`/clientes/${CLIENT}/eventos/ia/${analyses[0]!.id}`);
    expect(analyses[0]).toMatchObject({ clientId: CLIENT, pageUrl: 'https://nova.com.br/' });
    // Rede: só o site do cliente, o GTM público e a IA.
    expect(calls.fetch.map((u) => new URL(u).hostname).every((h) => ['nova.com.br', 'www.googletagmanager.com', 'api.anthropic.com'].includes(h))).toBe(true);
    expect(calls.fetch[0]).toBe('https://nova.com.br/');

    const page = await (await get(res.headers.get('location')!)).text();
    expect(text(page)).toContain(ORDER);
    expect(page).toMatch(/<button class="btn" data-aprovar data-bloqueado disabled>/);
    expect(page).toContain(NO_PLATFORM);
    // "Adicionar" da Meta e do GA4: cadastro da plataforma com o ID preenchido, voltando para a análise.
    const aid = analyses[0]!.id;
    expect(page).toContain(`href="/clientes/${CLIENT}/plataformas/adicionar/meta?pixelId=222333444555666&amp;volta=${aid}#adicionar"`);
    expect(page).toContain(`href="/clientes/${CLIENT}/plataformas/adicionar/ga4?measurementId=G-NOVA1234&amp;volta=${aid}#adicionar"`);
    // Tudo escapado (o nome do cliente e o que veio da IA).
    expect(page).not.toContain('<script>alert(1)');
    expect(page).toContain('Clínica Nova &lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('a análise falha (site fora do ar): o cliente fica criado e a tela da IA mostra o erro com o endereço preenchido', async () => {
    const { postForm, calls, analyses } = setup({ pageStatus: 500 });
    const res = await postForm('/clientes/novo', IA_FORM);
    expect(res.status).toBe(422);
    const body = await res.text();
    expect(calls.register).toHaveLength(1);
    expect(analyses).toEqual([]);
    expect(body).toContain('O cliente foi criado. A análise não deu certo:');
    expect(body).toMatch(/name="url"[^>]*value="https:\/\/nova\.com\.br\/"/);
    expect(body).toContain(`action="/clientes/${CLIENT}/eventos/ia"`);
  });

  it('limite geral de análises do cadastro com IA: o cliente é criado e a mensagem diz para aguardar', async () => {
    const { postForm, calls } = setup();
    let last: Response | null = null;
    for (let i = 0; i < 11; i++) last = await postForm('/clientes/novo', IA_FORM);
    expect(calls.register).toHaveLength(11);
    expect(last!.status).toBe(429);
    expect(await last!.text()).toContain('O cliente foi criado. A análise não deu certo: Muitas análises seguidas; aguarde alguns minutos.');
  });

  it('arquivo do GTM inválido: erro ao lado do campo e o cliente NÃO é criado', async () => {
    const { postForm, calls } = setup();
    const res = await postForm('/clientes/novo', { ...IA_FORM, gtm_file: new File(['não é json'], 'gtm.json', { type: 'application/json' }) });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('Envie o arquivo de novo.');
    expect(calls.register).toEqual([]);
  });

  it('opção manual ignora o arquivo do GTM e não chama a IA', async () => {
    const { postForm, calls } = setup();
    const res = await postForm('/clientes/novo', { ...FORM, modo: 'manual', gtm_file: new File(['não é json'], 'gtm.json') });
    expect(res.status).toBe(302);
    expect(calls.fetch).toEqual([]);
  });

  it('aprovar: bloqueado no servidor sem plataforma; liberado com uma', async () => {
    const { postForm, post, calls, analyses, setClient, client } = setup();
    await postForm('/clientes/novo', IA_FORM);
    const aid = analyses[0]!.id;
    const blocked = await post(`/clientes/${CLIENT}/eventos/ia/${aid}/aprovar`, { sel: '0' });
    expect(blocked.status).toBe(422);
    expect(await blocked.text()).toContain(NO_PLATFORM);
    expect(calls.approve).toEqual([]);
    setClient(clientOf([GA4], { allowedOrigins: client().allowedOrigins }));
    const ok = await post(`/clientes/${CLIENT}/eventos/ia/${aid}/aprovar`, { sel: '0' });
    expect(ok.status).toBe(303);
    expect(calls.approve).toHaveLength(1);
  });

  it('"Adicionar" da Meta a partir do cliente novo: ID preenchido, salva e volta para a análise', async () => {
    const { postForm, get, calls, analyses } = setup();
    await postForm('/clientes/novo', IA_FORM);
    const aid = analyses[0]!.id;
    const form = await (await get(`/clientes/${CLIENT}/plataformas/adicionar/meta?pixelId=222333444555666&volta=${aid}`)).text();
    expect(form).toMatch(/name="pixelId"[^>]*value="222333444555666"/);
    const action = /action="([^"]*\/plataformas\/adicionar\/meta[^"]*)"/.exec(form)?.[1]?.replace(/&amp;/g, '&');
    expect(action).toBe(`/clientes/${CLIENT}/plataformas/adicionar/meta?volta=${aid}`);
    const res = await postForm(action!, { label: '', pixelId: '222333444555666', token: TOKEN, testEventCode: '' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`/clientes/${CLIENT}/eventos/ia/${aid}?ok=plat&k=meta&v=2`);
    expect(calls.create).toHaveLength(1);
    expect(calls.republish).toHaveLength(1);
    // Com uma plataforma, o botão de aprovar volta a valer e a linha de ordem some.
    const page = await (await get(res.headers.get('location')!)).text();
    expect(text(page)).not.toContain(ORDER);
    expect(page).toContain('<button class="btn" data-aprovar>');
  });

  it('segurança: sessão, Origin, limite de corpo e análise só do cliente da URL', async () => {
    const { req, postForm, calls, analyses } = setup();
    expect((await req('/clientes/novo')).headers.get('location')).toBe('/entrar');
    expect((await postForm('/clientes/novo', IA_FORM, {})).status).toBe(403);
    expect((await postForm('/clientes/novo', IA_FORM, { origin: 'https://evil.test' })).status).toBe(403);
    const noSession = await req('/clientes/novo', { method: 'POST', body: new URLSearchParams(IA_FORM), headers: { origin: ORIGIN } });
    expect(noSession.status).toBe(302);
    expect(calls.register).toEqual([]);
    const big = await postForm('/clientes/novo', { ...IA_FORM, gtm_file: new File(['x'.repeat(600 * 1024)], 'gtm.json') });
    expect(big.status).toBe(413);
    expect(await big.text()).toContain('Arquivo grande demais');
    expect(calls.register).toEqual([]);
    await postForm('/clientes/novo', IA_FORM);
    const aid = analyses[0]!.id;
    const other = '223e4567-e89b-42d3-a456-426614174000';
    expect((await req(`/clientes/${other}/eventos/ia/${aid}`, { headers: { cookie: '__Host-tk_at=AT1' } })).status).toBe(404);
  });
});
