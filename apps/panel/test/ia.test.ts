import { describe, expect, it } from 'vitest';
import { buildConfig, DEFAULT_LEAD_SELECTOR, readConfigEvents, type ClientPlatform } from '@tk/admin';
import { EXTRACT_MAX_CHARS as MAX_HTML, extractPage } from '@tk/ai';
import { createApp } from '../src/app';
import type { ClientDetail, Deps, Env } from '../src/deps';
import { analysisFlash, buildResult, createAiPort, decodeResult, MAX_TRANSPORT, storedResult, type AiPort, type IaResult, type SavedAnalysis } from '../src/ia';
import { memDb } from '../../../packages/admin/src/memdb.testutil';
import gtmExport from '../../../packages/ai/test/fixtures/gtm-export.json';
import publicJs from '../../../packages/ai/test/fixtures/gtm-public.js.txt?raw';

const CLIENT = '123e4567-e89b-42d3-a456-426614174000';
const ORIGIN = 'http://localhost';
const AI_KEY = ['sk', 'ant', 'api03', 'CHAVE', 'FALSA', 'QUE', 'NUNCA', 'APARECE', 'wxyz'].join('-'); // montada aqui: check-secrets
const ENV: Env = {
  SUPABASE_URL: 'x',
  SUPABASE_ANON_KEY: 'x',
  SUPABASE_SERVICE_KEY: 'x',
  MOTOR_HOST: 't.motor.test',
  PANEL_ORIGIN: ORIGIN,
  TEST_HOST: 'teste.test',
  ASSETS: { fetch: async () => new Response('') } as unknown as Fetcher,
};
const EVIL = '<script>alert(1)</script>"><img src=x>';

const PLATFORMS: ClientPlatform[] = [
  { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', kind: 'meta', label: null, enabled: true, pixelId: '1234567890', tokenHint: 'EAA…7777', testEventCode: null },
  { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', kind: 'ga4', label: null, enabled: true, measurementId: 'G-ABC1234', secretHint: '…9z8y' },
];
const detail: ClientDetail = {
  id: CLIENT,
  name: 'Clínica Teste',
  hostname: 't.clinica.com.br',
  mode: 'cname',
  pixelId: '1234567890',
  publishedVersion: 3,
  allowedOrigins: ['https://clinica.com.br', 'https://www.clinica.com.br', 'http://teste.test'],
  tokenHint: 'EAA…7777',
  testEventCode: null,
  testCodeActive: false,
  leadFormSelector: DEFAULT_LEAD_SELECTOR,
  leadPageContains: '',
  ga4: { measurementId: 'G-ABC1234', secretHint: '…9z8y' },
  googleAds: null,
  platforms: PLATFORMS,
  webhookToken: 'wh0123456789abcdef0123456789abcdef',
  events: { lead: true, whatsapp: true },
  eventList: readConfigEvents(
    buildConfig({ clientId: CLIENT, ddi: '55', leadFormSelector: DEFAULT_LEAD_SELECTOR, leadPageContains: '', platforms: { metaPixelIds: ['1234567890'], measurementIds: ['G-ABC1234'], adsAccounts: [], openaiPixelIds: [] } }),
  ),
};

/** Página do cliente: formulário com id, WhatsApp, GTM e Pixel instalados por fora, quadro do GoHighLevel, sem o nosso script. */
const PAGE = `<!doctype html><html><head><title>Diagnóstico</title>
<script>(function(w,d,s,l,i){w[l]=w[l]||[];})(window,document,'script','dataLayer','GTM-PUB1234');</script>
<script>fbq('init', '222333444555666');</script>
</head><body>
<form id="form-diag"><input name="nome"><input name="email" type="email"><button>Quero meu diagnóstico</button></form>
<a href="https://wa.me/5511999999999">Falar no WhatsApp</a>
<iframe src="https://api.leadconnectorhq.com/widget/form/AbC123xyz"></iframe>
</body></html>`;

const AI_OUTPUT = {
  suggestions: [
    {
      title: `Formulário "Quero meu diagnóstico" ${EVIL}`,
      why: 'Sugestão: evento Lead quando ele for enviado.',
      selected: true,
      event: { label: 'Lead do diagnóstico', trigger: { type: 'form_submit', form_selector: '#form-diag' }, meta: { event_name: 'Lead', custom: false }, ga4: { event_name: 'generate_lead' } },
    },
    {
      title: 'Botão "Falar no WhatsApp"',
      why: 'Sugestão: evento Contato pelo WhatsApp.',
      selected: true,
      event: { label: 'Contato pelo WhatsApp', trigger: { type: 'link_click', url_contains: ['wa.me'] }, meta: { event_name: 'Contact', custom: false }, ga4: { event_name: 'contact' } },
    },
    { title: 'Formulário dentro de um quadro do GoHighLevel', why: 'O script não enxerga dentro do quadro.', selected: false, needs_user_step: 'Formulário dentro de um quadro do GoHighLevel: precisa do aviso (webhook) do GHL' },
  ],
  warnings: [`A página tem dois formulários ${EVIL}`],
};

type Net = { status?: number; page?: string; aiStatus?: number; redirectTo?: string; gtm404?: boolean };

type Stored = SavedAnalysis & { clientId: string; result: unknown };

function setup(opts: { noKey?: boolean; approveFails?: string; vaultDown?: boolean; client?: ClientDetail; aiOutput?: unknown; linkFails?: string } = {}, net: Net = {}) {
  const calls = { fetch: [] as Array<{ url: string; key: string | null }>, approve: [] as unknown[], add: [] as unknown[], republish: [] as unknown[], link: [] as unknown[] };
  const analyses: Stored[] = [];
  const client = opts.client ?? detail;
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.fetch.push({ url, key: new Headers(init?.headers).get('x-api-key') });
    const u = new URL(url);
    if (u.hostname === 'api.anthropic.com') {
      if (net.aiStatus) return new Response('{"error":{"message":"detalhe interno"}}', { status: net.aiStatus });
      return Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(opts.aiOutput ?? AI_OUTPUT) }] });
    }
    if (u.hostname === 'www.googletagmanager.com') {
      return net.gtm404 ? new Response('', { status: 404 }) : new Response(publicJs, { headers: { 'content-type': 'application/javascript' } });
    }
    if (net.redirectTo) return new Response(null, { status: 302, headers: { location: net.redirectTo } });
    return new Response(net.page ?? PAGE, { status: net.status ?? 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  }) as typeof fetch;
  const ai: AiPort = {
    keyHint: async () => (opts.noKey ? null : 'sk-…wxyz'),
    readKey: async () => {
      if (opts.vaultDown) throw new Error('vault_failed');
      return opts.noKey ? null : AI_KEY;
    },
    saveKey: async () => 'ok',
    removeKey: async () => 'ok',
    fetch: fakeFetch,
    async approve(input) {
      calls.approve.push(input);
      return opts.approveFails ? { ok: false, message: opts.approveFails } : { ok: true, version: 7, created: input.items.length };
    },
    async addPlatform(input) {
      calls.add.push(input);
      return { ok: true, id: '99999999-9999-4999-8999-999999999999', conversions: input.conversions?.length ?? 0, discarded: 0 };
    },
    async linkConversion(input) {
      calls.link.push(input);
      return opts.linkFails ? { ok: false, message: opts.linkFails } : { ok: true, version: 9, created: true, conversionName: input.name, eventName: 'x' };
    },
    async saveAnalysis(input) {
      const id = crypto.randomUUID();
      analyses.unshift({ id, clientId: input.clientId, pageUrl: input.pageUrl, source: input.source, createdAt: '2026-12-02T15:04:00Z', result: structuredClone(input.result) });
      return id;
    },
    listAnalyses: async (clientId) => analyses.filter((a) => a.clientId === clientId).map(({ id, pageUrl, source, createdAt }) => ({ id, pageUrl, source, createdAt })),
    getAnalysis: async (clientId, id) => analyses.find((a) => a.clientId === clientId && a.id === id) ?? null,
    async deleteAnalysis(clientId, id) {
      const i = analyses.findIndex((a) => a.clientId === clientId && a.id === id);
      if (i >= 0) analyses.splice(i, 1);
      return true;
    },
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
      listClients: async () => [client],
      getClient: async (id) => (id === CLIENT ? client : null),
      recentEvents: async () => [],
      lastEvents: async () => new Map(),
      panelNav: async () => ({ clients: [client], last: new Map() }),
      hostnameTaken: async () => false,
      slugTaken: async () => false,
    },
    admin: {
      async republish(input: { clientId: string }) {
        calls.republish.push(input);
        return { ok: true, version: 8 };
      },
      createPlatform: async () => ({ ok: true, id: '66666666-6666-4666-8666-666666666666' }),
    } as unknown as Deps['admin'],
    ai,
  };
  let t = Date.parse('2026-12-02T12:00:00Z');
  const app = createApp(() => deps, { now: () => t });
  const req = (path: string, init: RequestInit = {}) => app.request(path, init, ENV);
  const cookie = { cookie: '__Host-tk_at=AT1' };
  const analyzeRaw = (fields: Record<string, string | File>, headers: Record<string, string> = { origin: ORIGIN }) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.append(k, v);
    return req(`/clientes/${CLIENT}/eventos/ia`, { method: 'POST', body, headers: { ...cookie, ...headers } });
  };
  /** Analisa e, com sucesso (303), abre a análise salva. */
  const analyze = async (fields: Record<string, string | File>, headers?: Record<string, string>) => {
    const res = await analyzeRaw(fields, headers);
    const to = res.status === 303 ? res.headers.get('location') : null;
    return to ? req(to, { headers: cookie }) : res;
  };
  /** Resultado da última análise salva. */
  const last = () => analyses[0]!;
  const post = (path: string, form: URLSearchParams | Record<string, string>, headers: Record<string, string> = { origin: ORIGIN }) =>
    req(path, { method: 'POST', body: form instanceof URLSearchParams ? form : new URLSearchParams(form), headers: { ...cookie, ...headers } });
  return { req, analyze, analyzeRaw, post, calls, cookie, analyses, last, advance: (ms: number) => (t += ms) };
}

const IA = `/clientes/${CLIENT}/eventos/ia`;
const URL_OK = 'https://www.clinica.com.br/diagnostico';

const stored = (r: unknown) => storedResult(r);

describe('Configurar com IA: acesso', () => {
  it('sem sessão vai para /entrar; POST sem Origin (inclusive upload) é recusado', async () => {
    const { req, analyze, post } = setup();
    const res = await req(IA);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/entrar');
    expect((await analyze({ url: URL_OK }, {})).status).toBe(403);
    expect((await analyze({ url: URL_OK, gtm_file: new File(['{}'], 'gtm.json') }, { origin: 'https://evil.test' })).status).toBe(403);
    const aid = '11111111-1111-4111-8111-111111111111';
    for (const path of ['aprovar', 'plataforma', 'excluir', 'conversao']) {
      expect((await post(`${IA}/${aid}/${path}`, { sel: '0' }, {})).status).toBe(403);
      expect((await post(`${IA}/${aid}/${path}`, { sel: '0' }, { origin: 'https://evil.test' })).status).toBe(403);
    }
  });

  it('botão na tela Eventos; sem chave, página curta apontando para Configurações gerais', async () => {
    const { req, cookie, calls } = setup({ noKey: true });
    const ev = await (await req(`/clientes/${CLIENT}/eventos`, { headers: cookie })).text();
    expect(ev).toContain(`href="${IA}"`);
    expect(ev).toContain('Configurar com IA');
    const res = await req(IA, { headers: cookie });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('Para usar a IA, cole a sua chave em <a href="/geral">Configurações gerais</a>');
    expect(body).not.toContain('Analisar página');
    expect(calls.fetch).toHaveLength(0);
  });

  it('cliente de outro id ou inválido: 404', async () => {
    const { req, cookie } = setup();
    expect((await req('/clientes/123e4567-e89b-42d3-a456-426614174999/eventos/ia', { headers: cookie })).status).toBe(404);
    expect((await req('/clientes/nao-e-uuid/eventos/ia', { headers: cookie })).status).toBe(404);
  });

  it('com chave: formulário do desenho (endereço, arquivo do GTM, caixa marcada)', async () => {
    const { req, cookie } = setup();
    const body = await (await req(IA, { headers: cookie })).text();
    expect(body).toContain('Endereço da página');
    expect(body).toContain('enctype="multipart/form-data"');
    expect(body).toContain('No GTM: Admin → Exportar contêiner. Até 500 KB.'); // o mesmo limite do MAX_GTM_FILE
    expect(body).toMatch(/name="read_gtm" value="1" checked/);
    expect(body).toContain('Analisar página');
    expect(body).not.toContain(AI_KEY);
  });
});

describe('Configurar com IA: análise', () => {
  it('resultado em quatro partes, na ordem, e rede só para a página, o GTM e a Anthropic', async () => {
    const { analyze, calls } = setup();
    const res = await analyze({ url: URL_OK, read_gtm: '1' });
    expect(res.status).toBe(200);
    const body = await res.text();
    const parts = ['Plataformas encontradas', 'Eventos sugeridos', 'Avisos', 'O que falta'].map((p) => body.indexOf(`>${p}<`));
    expect(parts.every((i) => i > 0)).toBe(true);
    expect([...parts].sort((a, b) => a - b)).toEqual(parts);
    // Rede: página do cliente, GTM público e Anthropic (só ela recebe a chave).
    expect(calls.fetch.map((f) => new URL(f.url).hostname)).toEqual(['www.clinica.com.br', 'www.googletagmanager.com', 'api.anthropic.com']);
    expect(calls.fetch.filter((f) => f.key !== null)).toEqual([{ url: 'https://api.anthropic.com/v1/messages', key: AI_KEY }]);
    expect(body).not.toContain(AI_KEY);
    // Plataformas: Pixel achado e não cadastrado abre o formulário (nova aba) com o id; Google Ads do GTM tem "Adicionar".
    expect(body).toContain(`/clientes/${CLIENT}/plataformas/adicionar/meta?pixelId=222333444555666&amp;volta=`);
    expect(body).toContain('value="google_ads:AW-555666777"');
    expect(body).toContain('encontrado, mas ainda sem suporte');
    // Sugestões: caixas, selo do passo, botão sem JS.
    expect(body).toContain('name="sel" value="0"');
    expect(body).toContain('precisa de 1 passo seu');
    expect(body).toContain('Aprovar os selecionados');
    expect(body).toContain('src="/ia.js"');
    // O que falta (montado por código).
    expect(body).toContain('Cadastre o Pixel <code>222333444555666</code>');
    expect(body).toContain('instale a linha do script');
    expect(body).toContain('pause as tags antigas');
    expect(body).toContain('Webhooks → GoHighLevel');
    expect(body).toContain('contêiner do servidor');
    expect(body).toContain('adicione um código de teste');
    // Avisos já cobertos pelo "O que falta" não se repetem.
    expect(body).not.toContain('já tem o Pixel 222333444555666 instalado por fora');
  });

  it('tudo o que veio da IA, da página, do GTM e do banco é escapado', async () => {
    const { analyze, req, cookie, analyses, last } = setup();
    const body = await (await analyze({ url: URL_OK })).text();
    expect(body).not.toContain('<script>alert(1)');
    expect(body).not.toContain('<img src=x>');
    expect(stored(last().result)?.url).toBe(URL_OK);
    // Análise salva com texto hostil em todo campo (título, frase, passo, aviso, plataforma, id, servidor, endereço).
    const evil: IaResult = {
      url: URL_OK,
      suggestions: [{ title: EVIL, why: EVIL, selected: true, needs_user_step: EVIL, event: { label: EVIL, trigger: { type: 'element_click', selector: EVIL }, duplicates_existing_key: EVIL } }],
      warnings: [EVIL],
      found: { meta_pixel_ids: [EVIL.slice(0, 30)], ga4_ids: [], google_ads: [{ conversion_id: EVIL.slice(0, 30), conversions: [{ name: EVIL, label: EVIL }] }], openai_pixel_ids: [], other: [{ name: EVIL, hint: EVIL }] },
      facts: { our_script: false, installed: { meta: [EVIL.slice(0, 30)], gtm: [], ga4: [], ads: [] }, ghl: true, server: EVIL },
    };
    const id = '22222222-2222-4222-8222-222222222222';
    analyses.unshift({ id, clientId: CLIENT, pageUrl: `${URL_OK}"><script>alert(1)</script>`, source: 'pagina', createdAt: '2026-12-02T15:00:00Z', result: evil });
    const html = await (await req(`${IA}/${id}`, { headers: cookie })).text();
    expect(html).not.toContain('<script>alert(1)');
    expect(html).not.toContain('<img src=x>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    const list = await (await req(IA, { headers: cookie })).text();
    expect(list).not.toContain('<script>alert(1)');
  });

  it('endereço fora do site do cliente, http e lixo: erro fixo, nada sai do Worker, o digitado fica', async () => {
    const { analyze, calls } = setup();
    for (const url of ['https://evil.com/x', 'https://clinica.com.br.evil.com/', 'https://teste.test/teste', 'https://localhost/', 'https://localhost/x']) {
      const body = await (await analyze({ url })).text();
      expect(body).toContain('Use uma página do site deste cliente.');
    }
    const http = await (await analyze({ url: 'http://clinica.com.br/' })).text();
    expect(http).toContain('Endereço inválido');
    expect(http).toContain('value="http://clinica.com.br/"');
    expect(await (await analyze({ url: 'nada' })).text()).toContain('Endereço inválido');
    expect(calls.fetch).toHaveLength(0);
    // Subdomínio do site vale.
    expect((await analyze({ url: 'https://lp.clinica.com.br/a' })).status).toBe(200);
  });

  it('redirecionamento para outro domínio ou porta não é seguido', async () => {
    for (const to of ['https://evil.com/', 'https://www.clinica.com.br:8443/x']) {
      const { analyze, calls } = setup({}, { redirectTo: to });
      const body = await (await analyze({ url: URL_OK })).text();
      expect(body).toContain('Esta página redireciona para outro site; use o endereço final.');
      expect(calls.fetch.map((f) => f.url)).toEqual([URL_OK]);
    }
  });

  it('redirecionamento para o mesmo site sem https: mensagem própria', async () => {
    const { analyze } = setup({}, { redirectTo: 'http://www.clinica.com.br/diagnostico' });
    const body = await (await analyze({ url: URL_OK })).text();
    expect(body).toContain('Esta página redireciona para um endereço sem https; use o endereço com https.');
    const other = setup({}, { redirectTo: 'http://evil.com/' });
    expect(await (await other.analyze({ url: URL_OK })).text()).toContain('Esta página redireciona para outro site; use o endereço final.');
  });

  it('upload em fluxo, sem Content-Length, acima do limite: recusado e o endereço digitado continua', async () => {
    const { req, cookie, calls } = setup();
    const boundary = 'xYzLimite';
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="url"\r\n\r\n${URL_OK}\r\n--${boundary}\r\nContent-Disposition: form-data; name="gtm_file"; filename="g.json"\r\nContent-Type: application/json\r\n\r\n`;
    const enc = new TextEncoder();
    const chunk = new Uint8Array(64 * 1024).fill(32);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(ctrl) {
        if (sent === 0) ctrl.enqueue(enc.encode(head));
        else if (sent < 40) ctrl.enqueue(chunk); // ~2,5 MB no total
        else {
          ctrl.enqueue(enc.encode(`\r\n--${boundary}--\r\n`));
          ctrl.close();
        }
        sent++;
      },
    });
    const res = await req(IA, {
      method: 'POST',
      body: stream,
      headers: { ...cookie, origin: ORIGIN, 'content-type': `multipart/form-data; boundary=${boundary}` },
      // @ts-expect-error: corpo em fluxo (duplex) não está em todos os tipos de RequestInit
      duplex: 'half',
    });
    const body = await res.text();
    expect(res.status).toBe(413);
    expect(body).toContain('Arquivo grande demais; exporte só o contêiner web.');
    expect(body).toContain(`value="${URL_OK}"`);
    expect(calls.fetch).toHaveLength(0);
  });

  it('cofre fora do ar: mensagem própria (não "cole a sua chave"), a IA não é chamada', async () => {
    const { analyze, calls } = setup({ vaultDown: true });
    const body = await (await analyze({ url: URL_OK })).text();
    expect(body).toContain('Não foi possível ler a chave de IA agora; tente de novo.');
    expect(body).not.toContain('cole a sua chave');
    expect(calls.fetch.some((f) => f.url.includes('anthropic'))).toBe(false);
  });

  it('erros da página e da IA: mensagens fixas, sem detalhes, nada criado', async () => {
    const page = setup({}, { status: 500 });
    expect(await (await page.analyze({ url: URL_OK })).text()).toContain('Não foi possível abrir a página.');
    const key = setup({}, { aiStatus: 401 });
    const body = await (await key.analyze({ url: URL_OK })).text();
    expect(body).toContain('A chave da IA foi recusada');
    expect(body).not.toContain('detalhe interno');
    expect(body).toContain(`value="${URL_OK}"`);
    const down = setup({}, { aiStatus: 529 });
    expect(await (await down.analyze({ url: URL_OK })).text()).toContain('A IA não respondeu agora');
    expect(key.calls.approve).toHaveLength(0);
  });

  it('página enorme: lê depois de tirar <svg>/<style>; se ainda passar do limite, avisa', async () => {
    const svg = `<svg viewBox="0 0 9 9"><path d="${'M1 1L2 2 '.repeat(500)}"/></svg>`;
    let junk = '';
    while (junk.length < 400_000) junk += svg;
    const fat = setup({}, { page: `<html><body>${junk}<a href="https://wa.me/5511999999999">Falar no WhatsApp</a></body></html>` });
    const body = await (await fat.analyze({ url: URL_OK })).text();
    // A sugestão de WhatsApp só passa na validação se o link (depois de 400 KB de svg) entrou no resumo.
    expect(stored(fat.last().result)?.suggestions.some((sg) => sg.title.includes('Falar no WhatsApp'))).toBe(true);
    expect(body).not.toContain('Página muito grande');
    const huge = setup({}, { page: `<html><body>${'<p>texto de verdade</p>'.repeat(20_000)}</body></html>` });
    expect(await (await huge.analyze({ url: URL_OK })).text()).toContain('Página muito grande: só a primeira parte foi lida.');
  });

  it('GTM público não encontrado vira aviso; a análise continua', async () => {
    const { analyze } = setup({}, { gtm404: true });
    const body = await (await analyze({ url: URL_OK, read_gtm: '1' })).text();
    expect(body).toContain('Não deu para ler o GTM GTM-PUB1234');
    expect(body).toContain('Eventos sugeridos');
  });

  it('arquivo do GTM: vale o arquivo (sem buscar o público); inválido e grande dão erro', async () => {
    const ok = setup();
    const file = new File([JSON.stringify(gtmExport)], 'GTM-EXPORT.json', { type: 'application/json' });
    const res = await ok.analyze({ url: URL_OK, read_gtm: '1', gtm_file: file });
    expect(res.status).toBe(200);
    expect(ok.calls.fetch.map((f) => new URL(f.url).hostname)).toEqual(['www.clinica.com.br', 'api.anthropic.com']);
    const bad = setup();
    expect(await (await bad.analyze({ url: URL_OK, gtm_file: new File(['{"nao":"é gtm"}'], 'x.json') })).text()).toContain('O arquivo não parece uma exportação do Google Tag Manager.');
    expect(await (await bad.analyze({ url: URL_OK, gtm_file: new File(['<html>'], 'x.json') })).text()).toContain('O arquivo não parece');
    expect(await (await bad.analyze({ url: URL_OK, gtm_file: new File(['{}'], 'foto.png', { type: 'image/png' }) })).text()).toContain('O arquivo não parece');
    // Acima de 500 KB: mensagem clara e o endereço digitado continua (dentro e fora do limite do corpo).
    for (const size of [510 * 1024, 2 * 1024 * 1024]) {
      const big = new File([new Uint8Array(size)], 'g.json');
      const res = await bad.analyze({ url: URL_OK, gtm_file: big });
      const body = await res.text();
      expect(body).toContain('Arquivo grande demais; exporte só o contêiner web.');
      expect(body).toContain(`value="${URL_OK}"`);
    }
    expect(bad.calls.fetch).toHaveLength(0);
  });

  it('limite: 10 análises por cliente a cada 10 minutos', async () => {
    const { analyze, advance } = setup();
    for (let i = 0; i < 10; i++) expect((await analyze({ url: URL_OK })).status).toBe(200);
    const res = await analyze({ url: URL_OK });
    expect(res.status).toBe(429);
    expect(await res.text()).toContain('Muitas análises seguidas; aguarde alguns minutos');
    advance(10 * 60_000 + 1);
    expect((await analyze({ url: URL_OK })).status).toBe(200);
  });
});

describe('Configurar com IA: análises salvas', () => {
  async function result(opts: Parameters<typeof setup>[0] = {}) {
    const s = setup(opts);
    const res = await s.analyzeRaw({ url: URL_OK, read_gtm: '1' });
    expect(res.status).toBe(303);
    const aid = s.last().id;
    expect(res.headers.get('location')).toBe(`${IA}/${aid}`);
    return { ...s, aid };
  }

  it('salva o mesmo resultado (sem chave nem HTML) e abre de novo sem chamar a IA', async () => {
    const { req, cookie, calls, aid, last } = await result();
    const r = last();
    expect(r.source).toBe('gtm_publico');
    expect(r.pageUrl).toBe(URL_OK);
    const json = JSON.stringify(r.result);
    expect(json).not.toContain(AI_KEY);
    expect(json).not.toContain('<form');
    expect(stored(r.result)).not.toBeNull();
    const before = calls.fetch.length;
    const body = await (await req(`${IA}/${aid}`, { headers: cookie })).text();
    expect(calls.fetch.length).toBe(before);
    expect(body).toContain('Analisar de novo');
    expect(body).toContain('usa a IA de novo');
    expect(body).toContain('tags: GTM instalado no site');
    expect(body).toContain('Eventos sugeridos');
  });

  it('lista "Análises salvas" com Abrir e Excluir; excluir pede confirmação e apaga', async () => {
    const { req, cookie, post, aid, analyses } = await result();
    const list = await (await req(IA, { headers: cookie })).text();
    expect(list).toContain('Análises salvas');
    expect(list).toContain(`href="${IA}/${aid}">Abrir</a>`);
    expect(list).toContain('Excluir esta análise?');
    expect(list).toContain(`action="${IA}/${aid}/excluir"`);
    const res = await post(`${IA}/${aid}/excluir`, {});
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${IA}?ok=excluida`);
    expect(analyses).toHaveLength(0);
    expect(await (await req(`${IA}?ok=excluida`, { headers: cookie })).text()).toContain('Análise excluída.');
  });

  it('análise de outro cliente, id inválido ou resultado estragado no banco: 404', async () => {
    const { req, cookie, post, analyses, aid } = await result();
    analyses.push({ id: '33333333-3333-4333-8333-333333333333', clientId: 'outro', pageUrl: URL_OK, source: 'pagina', createdAt: '', result: analyses[0]!.result });
    analyses.push({ id: '44444444-4444-4444-8444-444444444444', clientId: CLIENT, pageUrl: URL_OK, source: 'pagina', createdAt: '', result: { url: 'x', suggestions: 'nada' } });
    for (const id of ['33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444', 'nao-e-uuid']) {
      expect((await req(`${IA}/${id}`, { headers: cookie })).status).toBe(404);
      expect((await post(`${IA}/${id}/aprovar`, { sel: '0' })).status).toBe(404);
    }
    expect((await req(`/clientes/123e4567-e89b-42d3-a456-426614174999/eventos/ia/${aid}`, { headers: cookie })).status).toBe(404);
  });

  it('estados recalculados ao abrir: o que o cliente já tem aparece como "já existe" e desmarcado', async () => {
    const withWa = { ...detail, eventList: readConfigEvents(buildConfig({ clientId: CLIENT, ddi: '55', leadFormSelector: DEFAULT_LEAD_SELECTOR, leadPageContains: '', events: { lead: false, whatsapp: true }, platforms: { metaPixelIds: ['1234567890'], measurementIds: ['G-ABC1234'], adsAccounts: [], openaiPixelIds: [] } })) };
    const { req, cookie, aid } = await result({ client: withWa });
    const body = await (await req(`${IA}/${aid}`, { headers: cookie })).text();
    expect(body).toMatch(/Falar no WhatsApp[^]*?já existe/);
    expect(body).not.toMatch(/name="sel" value="1" aria-label="[^"]*" checked/);
  });

  it('aprovar: lê as sugestões do banco, só as marcadas; volta para a análise com a mensagem', async () => {
    const { post, calls, req, cookie, aid } = await result();
    const form = new URLSearchParams();
    for (const i of ['0', '1', '2', '99', 'x']) form.append('sel', i);
    // Um JSON vindo do formulário é ignorado: o servidor só lê o banco.
    form.append('dados', JSON.stringify({ suggestions: [{ title: 'forjado', event: { label: 'forjado' } }] }));
    const res = await post(`${IA}/${aid}/aprovar`, form);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${IA}/${aid}?ok=eventos&n=2&v=7`);
    const sent = calls.approve[0] as { clientId: string; items: Array<{ title: string; event: { label: string } }> };
    expect(sent.clientId).toBe(CLIENT);
    expect(sent.items.map((i) => i.event.label)).toEqual(['Lead do diagnóstico', 'Contato pelo WhatsApp']);
    const page = await (await req(res.headers.get('location') ?? '', { headers: cookie })).text();
    expect(page).toContain('2 eventos criados e versão 7 publicada.');
  });

  it('nada marcado, erro da revalidação e corpo grande: nada criado, caixas como o usuário deixou', async () => {
    const { post, calls, aid } = await result();
    const none = await post(`${IA}/${aid}/aprovar`, {});
    expect(none.status).toBe(422);
    expect(await none.text()).toContain('Marque pelo menos um evento.');
    const huge = await post(`${IA}/${aid}/aprovar`, { sel: '0', x: 'x'.repeat(MAX_TRANSPORT + 1) });
    expect(huge.status).toBe(413);
    expect(calls.approve).toHaveLength(0);
    const fails = await result({ approveFails: `"${EVIL}" não pôde ser criado: Seletor incompleto.` });
    const body = await (await fails.post(`${IA}/${fails.aid}/aprovar`, { sel: '1' })).text();
    expect(body).toContain('não pôde ser criado');
    expect(body).not.toContain('<script>alert(1)');
    expect(body).toMatch(/name="sel" value="1" aria-label="[^"]*" checked/);
    expect(body).not.toMatch(/name="sel" value="0" aria-label="[^"]*" checked/);
  });

  it('adicionar Google Ads achado no GTM: cria com as conversões, publica e volta para a análise', async () => {
    const { post, calls, aid, req, cookie } = await result();
    const res = await post(`${IA}/${aid}/plataforma`, { add: 'google_ads:AW-555666777', sel: '0' });
    expect(res.status).toBe(303);
    const add = calls.add[0] as { clientId: string; kind: string; id: string; conversions: Array<{ label: string }> };
    expect(add).toMatchObject({ clientId: CLIENT, kind: 'google_ads', id: 'AW-555666777' });
    // GTM público não tem nomes: nenhuma conversão vai sem nome (ficam para as linhas da conta, depois).
    expect(add.conversions).toEqual([]);
    expect(calls.republish).toEqual([{ clientId: CLIENT }]);
    const body = await (await req(res.headers.get('location') ?? '', { headers: cookie })).text();
    expect(body).toContain('Google Ads adicionado e versão 8 publicada.');
    expect(analysisFlash((k) => ({ ok: 'plat', k: 'google_ads', c: '2', d: '1', v: '8' })[k])?.text).toBe('Google Ads adicionado com 2 conversões (1 descartada: nome ou rótulo inválido) e versão 8 publicada.');
    // Id fora da análise ou tipo que precisa de segredo: nada é criado.
    for (const v of ['google_ads:AW-111111111', 'meta:222333444555666', 'openai:', 'x']) {
      const r = await post(`${IA}/${aid}/plataforma`, { add: v });
      expect(r.status).toBe(422);
    }
    expect(calls.add).toHaveLength(1);
  });

  it('formulário da Meta já com o Pixel achado (só no formato certo)', async () => {
    const { req, cookie } = setup();
    const ok = await (await req(`/clientes/${CLIENT}/plataformas/adicionar/meta?pixelId=222333444555666`, { headers: cookie })).text();
    expect(ok).toContain('value="222333444555666"');
    const ga4 = await (await req(`/clientes/${CLIENT}/plataformas/adicionar/ga4?measurementId=g-pubteste01`, { headers: cookie })).text();
    expect(ga4).toContain('value="G-PUBTESTE01"');
    const evil = await (await req(`/clientes/${CLIENT}/plataformas/adicionar/meta?pixelId=${encodeURIComponent(EVIL)}&volta=${encodeURIComponent(EVIL)}`, { headers: cookie })).text();
    expect(evil).not.toContain('alert(1)');
    // Aberto a partir de uma análise: o formulário guarda a volta (só uuid) e o Voltar leva para a análise.
    const aid = '55555555-5555-4555-8555-555555555555';
    const back = await (await req(`/clientes/${CLIENT}/plataformas/adicionar/meta?pixelId=222333444555666&volta=${aid}`, { headers: cookie })).text();
    expect(back).toContain(`action="/clientes/${CLIENT}/plataformas/adicionar/meta?volta=${aid}"`);
    expect(back).toContain(`href="${IA}/${aid}">Voltar</a>`);
  });
});

describe('Conversões do Google Ads na análise', () => {
  const ADS: ClientPlatform = {
    id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    kind: 'google_ads',
    label: null,
    enabled: true,
    conversionId: 'AW-123456789',
    conversions: [{ id: 'lead', name: 'Lead', label: 'LeadLabel_abc', event_key: 'lead' }],
  };
  const withAds: ClientDetail = {
    ...detail,
    platforms: [...PLATFORMS, ADS],
    eventList: readConfigEvents(
      buildConfig({
        clientId: CLIENT,
        ddi: '55',
        leadFormSelector: DEFAULT_LEAD_SELECTOR,
        leadPageContains: '',
        platforms: { metaPixelIds: ['1234567890'], measurementIds: ['G-ABC1234'], adsAccounts: [{ conversionId: 'AW-123456789', conversions: ADS.conversions }], openaiPixelIds: [] },
      }),
    ),
  };
  const aiWithSchedule = {
    ...AI_OUTPUT,
    suggestions: [...AI_OUTPUT.suggestions, { title: 'Agendamento confirmado', why: 'O site avisa schedule.', selected: true, event: { label: 'Agendamento', trigger: { type: 'datalayer_event', event: 'schedule' }, meta: { event_name: 'Schedule', custom: false } } }],
  };
  async function open() {
    const s = setup({ client: withAds, aiOutput: aiWithSchedule });
    const file = new File([JSON.stringify(gtmExport)], 'GTM.json', { type: 'application/json' });
    const res = await s.analyzeRaw({ url: URL_OK, gtm_file: file });
    expect(res.status).toBe(303);
    const aid = s.last().id;
    const body = await (await s.req(`${IA}/${aid}`, { headers: s.cookie })).text();
    return { ...s, aid, body };
  }

  it('arquivo do GTM: nome da tag (sem "Google Ads - ") e uma linha por conversão, com o estado de cada uma', async () => {
    const { body, last } = await open();
    const r = stored(last().result)!;
    expect(r.found.google_ads[0]!.conversions.map((x) => [x.name, x.label, x.hint?.kind])).toEqual([
      ['Lead', 'LeadLabel_abc', 'form'],
      ['Contato', 'ContatoLabel_xyz', 'link'],
      ['Agendamento', 'LiteralLabel9', 'datalayer'],
    ]);
    // Já cadastrada e usada.
    expect(body).toMatch(/LeadLabel_abc<\/code><\/span><span class="conectado">já cadastrada ✓ · dispara no evento Lead</);
    // Nova: nome sugerido, rótulo, evento pré-escolhido pela pista (link de WhatsApp) e "Adicionar conversão".
    expect(body).toContain('name="nome" value="Contato"');
    expect(body).toMatch(/ContatoLabel_xyz[^]*?<option value="whatsapp" selected>Contato pelo WhatsApp<\/option>[^]*?Adicionar conversão/);
    // Pista do dataLayer sem evento no cliente, mas com sugestão: vai junto ao aprovar a sugestão.
    expect(body).toMatch(/<b>Agendamento<\/b> <code>LiteralLabel9<\/code><\/span><span class="muted small">será ligada ao aprovar a sugestão Agendamento confirmado/);
    expect(body).not.toContain('LiteralLabel9 (LiteralLabel9)');
  });

  it('aprovar a sugestão leva a conversão (google_ads_new)', async () => {
    const { post, calls, aid, last } = await open();
    const i = stored(last().result)!.suggestions.findIndex((sg) => sg.title === 'Agendamento confirmado');
    await post(`${IA}/${aid}/aprovar`, { sel: String(i) });
    const sent = calls.approve[0] as { items: Array<{ event: { google_ads_new?: unknown } }> };
    expect(sent.items[0]!.event.google_ads_new).toEqual({ conversion_id: 'AW-123456789', name: 'Agendamento', label: 'LiteralLabel9' });
  });

  it('adicionar conversão: só conta e rótulo da análise e evento do cliente; volta com a mensagem', async () => {
    const { post, calls, aid } = await open();
    const res = await post(`${IA}/${aid}/conversao`, { conta: 'AW-123456789', rotulo: 'ContatoLabel_xyz', nome: 'Contato', evento: 'whatsapp' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${IA}/${aid}?ok=conv&r=ContatoLabel_xyz&e=whatsapp&nova=1&v=9`);
    expect(calls.link).toEqual([{ clientId: CLIENT, conversionId: 'AW-123456789', label: 'ContatoLabel_xyz', name: 'Contato', eventKey: 'whatsapp' }]);
    for (const bad of [{ conta: 'AW-999999999', rotulo: 'ContatoLabel_xyz' }, { conta: 'AW-123456789', rotulo: 'Forjado' }]) {
      const r = await post(`${IA}/${aid}/conversao`, { ...bad, nome: 'X', evento: '' });
      expect(r.status).toBe(422);
      expect(await r.text()).toContain('Conversão não encontrada nesta análise.');
    }
    const ev = await post(`${IA}/${aid}/conversao`, { conta: 'AW-123456789', rotulo: 'ContatoLabel_xyz', nome: 'X', evento: 'nao_existe' });
    expect(ev.status).toBe(422);
    expect(calls.link).toHaveLength(1);
  });

  it('erro da gravação aparece ao lado da linha da conversão', async () => {
    const s = setup({ client: withAds, linkFails: `O evento Lead já envia a conversão ${EVIL}; troque em Eventos.` });
    const file = new File([JSON.stringify(gtmExport)], 'GTM.json', { type: 'application/json' });
    await s.analyzeRaw({ url: URL_OK, gtm_file: file });
    const res = await s.post(`${IA}/${s.last().id}/conversao`, { conta: 'AW-123456789', rotulo: 'ContatoLabel_xyz', nome: 'Contato', evento: 'lead' });
    expect(res.status).toBe(422);
    const body = await res.text();
    expect(body).toMatch(/ContatoLabel_xyz[^]*?<span class="err">O evento Lead já envia a conversão &lt;script&gt;/);
    expect(body).not.toContain('<script>alert(1)');
  });

  it('mensagem de sucesso com os nomes do cliente (nunca do endereço)', () => {
    const q = (o: Record<string, string>) => (k: string) => o[k];
    expect(analysisFlash(q({ ok: 'conv', r: 'LeadLabel_abc', e: 'lead', nova: '1', v: '9' }), withAds)).toEqual({
      kind: 'ok',
      text: 'Conversão Lead adicionada e ligada ao evento Lead; versão 9 publicada.',
    });
    expect(analysisFlash(q({ ok: 'conv', r: 'LeadLabel_abc', v: '9' }), withAds)?.text).toBe('Conversão Lead adicionada; versão 9 publicada.');
    expect(analysisFlash(q({ ok: 'conv', r: '<script>', v: '9' }), withAds)).toBeNull();
  });
});

describe('Meta/GA4 abertos a partir da análise', () => {
  it('salvar a plataforma publica e volta para a análise com a mensagem', async () => {
    const { post } = setup();
    const aid = '55555555-5555-4555-8555-555555555555';
    const res = await post(`/clientes/${CLIENT}/plataformas/adicionar/meta?volta=${aid}`, { pixelId: '222333444555666', token: 'EAA-token-de-teste' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${IA}/${aid}?ok=plat&k=meta&v=8`);
    expect(analysisFlash((k) => new URL(`http://x${res.headers.get('location')}`).searchParams.get(k) ?? undefined)).toEqual({ kind: 'ok', text: 'Meta adicionado e versão 8 publicada.' });
    // Volta inválida é ignorada (fica na tela Plataformas).
    const plain = await post(`/clientes/${CLIENT}/plataformas/adicionar/meta?volta=../../x`, { pixelId: '222333444555666', token: 'EAA-token-de-teste' });
    expect(plain.headers.get('location')).toContain('/plataformas?msg=');
  });
});

describe('createAiPort: análises salvas', () => {
  it('até 10 por cliente (a 11ª apaga a mais antiga), sempre pelo par (cliente, id), nada acima de 64 KB', async () => {
    const mem = memDb({ ai_analyses: [] });
    const db = mem.db;
    // created_at crescente (o memDb ordena por número).
    let n = 0;
    const port = createAiPort(
      {
        ...db,
        from(table: string) {
          const q = db.from(table);
          return table === 'ai_analyses' ? { ...q, insert: (row: Record<string, unknown>) => q.insert({ ...row, created_at: ++n }) } : q;
        },
      } as typeof db,
      fetch,
    );
    const r = { url: URL_OK, suggestions: [], warnings: [], found: { meta_pixel_ids: [], ga4_ids: [], google_ads: [], openai_pixel_ids: [], other: [] }, facts: { our_script: true, installed: { meta: [], gtm: [], ga4: [], ads: [] }, ghl: false, server: null } } as IaResult;
    const ids: string[] = [];
    for (let i = 0; i < 11; i++) ids.push((await port.saveAnalysis({ clientId: CLIENT, pageUrl: URL_OK, source: 'pagina', result: r }))!);
    await port.saveAnalysis({ clientId: 'outro-cliente', pageUrl: URL_OK, source: 'pagina', result: r });
    const mine = (mem.tables.ai_analyses ?? []).filter((x) => x.client_id === CLIENT);
    expect(mine).toHaveLength(10);
    expect(mine.some((x) => x.id === ids[0])).toBe(false);
    expect((await port.listAnalyses(CLIENT)).map((a) => a.id)).toEqual([...ids].reverse().slice(0, 10));
    expect(await port.getAnalysis('outro-cliente', ids[5]!)).toBeNull();
    expect((await port.getAnalysis(CLIENT, ids[5]!))?.result).toEqual(r);
    await port.deleteAnalysis('outro-cliente', ids[5]!);
    expect(await port.getAnalysis(CLIENT, ids[5]!)).not.toBeNull();
    const big = { ...r, warnings: Array.from({ length: 200 }, () => 'x'.repeat(400)) } as IaResult;
    expect(await port.saveAnalysis({ clientId: CLIENT, pageUrl: URL_OK, source: 'pagina', result: big })).toBeNull();
  });
});

describe('custo de CPU', () => {
  it('extractPage de uma página de 300 KB (o corte) roda em poucos milissegundos', () => {
    const block = `<div class="sec"><h2>Seção</h2><p>${'Texto de vendas com bastante conteúdo. '.repeat(20)}</p><a href="https://wa.me/5511999999999">WhatsApp</a><img src="/x.png" alt=""></div>\n`;
    let html = `<!doctype html><html><head><title>LP</title><script>${'var a=1;'.repeat(5000)}</script></head><body><form id="f"><input name="email" type="email"></form>`;
    while (html.length < MAX_HTML) html += block;
    html = html.slice(0, MAX_HTML);
    const runs = 5;
    const t0 = performance.now();
    for (let i = 0; i < runs; i++) extractPage(html, URL_OK);
    const ms = (performance.now() - t0) / runs;
    console.log(`extractPage ${MAX_HTML / 1000} KB: ${ms.toFixed(2)} ms por execução`);
    expect(ms).toBeLessThan(50);
  });
});

describe('buildResult', () => {
  it('limites iguais aos da biblioteca (dataLayer 120, link 300) e o que não cabe sai: o resultado sempre pode ser aprovado', () => {
    const summary = extractPage(PAGE, URL_OK);
    const ev = (over: object) => ({ title: 't', why: 'w', selected: true, event: { label: 'x', trigger: { type: 'page_view' }, page_contains: '/a', ...over } });
    const r = buildResult(URL_OK, summary, undefined, {
      suggestions: [
        ev({ trigger: { type: 'datalayer_event', event: 'e'.repeat(120) } }),
        ev({ trigger: { type: 'link_click', url_contains: ['/'.padEnd(300, 'a')] } }),
        ev({ label: 'x'.repeat(500) }),
      ] as never,
      warnings: [],
      platforms_found: { meta_pixel_ids: [], ga4_ids: [], google_ads: [], openai_pixel_ids: [], other: [] },
    }, []);
    expect(r.suggestions).toHaveLength(2);
    expect(decodeResult(JSON.stringify(r))).toEqual(r);
    expect(encodeURIComponent(JSON.stringify(r)).length).toBeLessThan(MAX_TRANSPORT);
  });
});

describe('decodeResult', () => {
  it('aceita só o formato do resultado, até 64 KB', () => {
    const r: IaResult = {
      url: URL_OK,
      suggestions: [],
      warnings: [],
      found: { meta_pixel_ids: [], ga4_ids: [], google_ads: [], openai_pixel_ids: [], other: [] },
      facts: { our_script: true, installed: { meta: [], gtm: [], ga4: [], ads: [] }, ghl: false, server: null },
    };
    expect(decodeResult(JSON.stringify(r))).toEqual(r);
    expect(decodeResult(JSON.stringify({ ...r, url: 'x'.repeat(5000) }))).toBeNull();
    expect(decodeResult(JSON.stringify({ ...r, extra: { __proto__: 1 } }))).toEqual(r);
    expect(decodeResult('')).toBeNull();
  });
});
