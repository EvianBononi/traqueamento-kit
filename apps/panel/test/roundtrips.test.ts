import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import type { Env } from '../src/deps';
import { createDeps } from '../src/supabase';

/**
 * Idas ao Supabase por página, com o createDeps de verdade (supabase-js) e um fetch falso.
 * `requests` = requisições HTTP ao Supabase; `depth` = idas em sequência (o que soma latência):
 * cada requisição tem profundidade 1 + a maior profundidade entre as que já tinham terminado quando ela saiu.
 */
const CLIENT = '123e4567-e89b-42d3-a456-426614174000';
const U1 = '11111111-1111-4111-8111-111111111111';
const ORIGIN = 'http://localhost';
const ENV: Env = {
  SUPABASE_URL: 'http://sb.test',
  SUPABASE_ANON_KEY: 'anon',
  SUPABASE_SERVICE_KEY: 'service',
  MOTOR_HOST: 't.motor.test',
  PANEL_ORIGIN: ORIGIN,
  TEST_HOST: 'teste.test',
  ASSETS: { fetch: async () => new Response('') } as unknown as Fetcher,
};
const b64u = (o: unknown) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const JWT = `${b64u({ alg: 'HS256' })}.${b64u({ sub: U1 })}.assinatura`;

const user = { id: U1, email: 'dono@x.com', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
const hostnames = [{ hostname: 't.clinica.com.br', mode: 'cname', allowed_origins: ['https://clinica.com.br'] }];
const metaDest = { id: '22222222-2222-4222-8222-222222222222', kind: 'meta', label: 'Meta', public_config: { pixel_id: '1234567890', token_hint: 'EAA…7777' }, enabled: true };
const ROUTES: Record<string, () => unknown> = {
  '/auth/v1/user': () => user,
  '/auth/v1/token': () => ({ access_token: JWT, refresh_token: 'RT', expires_in: 3600, expires_at: 9_999_999_999, token_type: 'bearer', user }),
  '/rest/v1/app_members': () => [{ user_id: U1 }],
  '/rest/v1/rpc/tk_panel_nav': () => [
    {
      id: CLIENT,
      name: 'Clínica Teste',
      published_version: 3,
      client_hostnames: [{ hostname: 't.clinica.com.br', mode: 'cname' }],
      destinations: [metaDest],
      last_event_name: 'lead',
      last_event_time: '2026-12-02T12:00:05+00:00',
      last_statuses: ['sent'],
    },
  ],
  '/rest/v1/clients': () => [
    {
      id: CLIENT,
      name: 'Clínica Teste',
      published_version: 3,
      webhook_token: 'wh0123456789abcdef0123456789abcdef',
      client_hostnames: hostnames,
      destinations: [metaDest],
      config_versions: [{ version: 3, config: { version: 3, events: { lead: true, whatsapp: true } } }],
    },
  ],
  '/rest/v1/config_versions': () => [{ config: { version: 3 } }],
  '/rest/v1/rpc/tk_panel_summary': () => ({ events: {}, server: {}, browser: {}, failures: [] }),
  '/rest/v1/events': () => [{ client_id: CLIENT, event_id: 'e1', event_name: 'lead', source: 'web', created_at: '2026-12-02T12:00:05+00:00' }],
  '/rest/v1/deliveries': () => [{ client_id: CLIENT, event_id: 'e1', status: 'sent', destinations: { kind: 'meta' } }],
};

let navMissing = false;
/** HTML da lista com a tk_panel_nav (comparado com o da consulta antiga). */
let listWithRpc = '';
let requests: string[] = [];
let maxDoneDepth = 0;
let depth = 0;

function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const d = maxDoneDepth + 1;
  depth = Math.max(depth, d);
  requests.push(`${init?.method ?? (input instanceof Request ? input.method : 'GET')} ${url.pathname}`);
  return new Promise((resolve) =>
    setTimeout(() => {
      maxDoneDepth = Math.max(maxDoneDepth, d);
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      if (url.pathname === '/rest/v1/rpc/tk_panel_nav' && navMissing) {
        resolve(json(404, { code: 'PGRST202', message: 'Could not find the function', details: null, hint: null }));
        return;
      }
      const route = ROUTES[url.pathname];
      resolve(route ? json(200, route()) : json(404, { message: 'not found' }));
    }, 3),
  );
}

function reset() {
  requests = [];
  maxDoneDepth = 0;
  depth = 0;
}

async function measure(app: ReturnType<typeof createApp>, path: string, init: RequestInit) {
  reset();
  const res = await app.request(path, init, ENV);
  return { status: res.status, requests: requests.length, depth, paths: [...requests] };
}

const cookie = { headers: { cookie: `__Host-tk_at=${JWT}` } };
const PAGES: [string, string][] = [
  ['lista', '/'],
  ['acompanhamento', `/clientes/${CLIENT}/acompanhamento`],
  ['plataformas', `/clientes/${CLIENT}/plataformas`],
  ['instalação', `/clientes/${CLIENT}/instalacao`],
  ['webhooks', `/clientes/${CLIENT}/webhooks`],
  ['eventos', `/clientes/${CLIENT}/eventos`],
  ['novo cliente', '/clientes/novo'],
];

describe('idas ao Supabase por página (supabase-js de verdade, fetch falso)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fakeFetch);
    navMissing = false;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('login, primeira página (cache frio) e páginas seguintes (cache quente)', async () => {
    const app = createApp(createDeps);
    const table: Record<string, { cold: string; warm: string }> = {};

    const login = await measure(app, '/entrar', {
      method: 'POST',
      headers: { origin: ORIGIN },
      body: new URLSearchParams({ email: 'dono@x.com', password: 'x' }),
    });
    expect(login.status).toBe(302);
    expect(login.depth).toBeLessThanOrEqual(2); // signIn e membro: um depende do outro
    table['POST /entrar'] = { cold: `${login.depth} seq / ${login.requests} req`, warm: '-' };

    for (const [name, path] of PAGES) {
      // Frio: outro app (isolate novo), mesmo token.
      const cold = await measure(createApp(createDeps), path, cookie);
      const warm = await measure(app, path, cookie);
      expect(cold.status).toBe(200);
      expect(warm.status).toBe(200);
      table[name] = { cold: `${cold.depth} seq / ${cold.requests} req`, warm: `${warm.depth} seq / ${warm.requests} req` };
      // Quente: nada de auth; a lista e o cadastro são 1 ida; as páginas do cliente, 2 (eventos -> entregas).
      expect(warm.paths.some((p) => p.includes('/auth/') || p.includes('app_members'))).toBe(false);
      const isClientPage = path.startsWith('/clientes/') && path !== '/clientes/novo';
      expect(warm.depth).toBeLessThanOrEqual(isClientPage ? 2 : 1);
      // O Acompanhamento lê também o resumo do período (tk_panel_summary), em paralelo.
      // O Novo cliente lê também se há chave de IA salva (opção "Configurar com IA"), em paralelo.
      expect(warm.requests).toBeLessThanOrEqual(isClientPage ? (name === 'acompanhamento' ? 5 : 4) : name === 'novo cliente' ? 2 : 1);
      // Frio: getUser e membro em paralelo (+1 ida).
      expect(cold.depth).toBeLessThanOrEqual(warm.depth + 1);
    }
    listWithRpc = await (await app.request('/', cookie, ENV)).text();
  });

  it('sem a função tk_panel_nav: cai nas consultas antigas e a página abre igual', async () => {
    navMissing = true;
    const app = createApp(createDeps);
    await measure(app, '/', cookie);
    const first = await measure(app, '/', cookie);
    expect(first.status).toBe(200);
    expect(first.paths).toContain('GET /rest/v1/clients');
    expect(first.paths).toContain('GET /rest/v1/events');
    // Depois de saber que a função falta, não tenta de novo a cada página (até 1 minuto).
    expect(first.paths).not.toContain('POST /rest/v1/rpc/tk_panel_nav');
    const res = await app.request('/', cookie, ENV);
    const body = await res.text();
    expect(body).toContain('Clínica Teste');
    expect(body).toContain('t.clinica.com.br');
    expect(listWithRpc).not.toBe('');
    expect(body).toBe(listWithRpc); // mesma página com a função ou com as consultas antigas
  });
});

describe('dois pixels da Meta (createDeps de verdade, fetch falso)', () => {
  const clientsRoute = ROUTES['/rest/v1/clients']!;
  const deliveriesRoute = ROUTES['/rest/v1/deliveries']!;
  beforeEach(() => vi.stubGlobal('fetch', fakeFetch));
  afterEach(() => {
    ROUTES['/rest/v1/clients'] = clientsRoute;
    ROUTES['/rest/v1/deliveries'] = deliveriesRoute;
    vi.unstubAllGlobals();
  });

  it('código de teste só vale com os dois pixels; o aviso aparece com um; cartões na ordem de criação', async () => {
    const meta2 = { id: '33333333-3333-4333-8333-333333333333', kind: 'meta', label: 'Contingência', enabled: true, public_config: { pixel_id: '111222333444555', created_at: '2026-12-02T10:00:00Z' } };
    const withCode = { ...metaDest, public_config: { ...metaDest.public_config, test_event_code: 'TEST42' } };
    ROUTES['/rest/v1/clients'] = () => [{ ...(clientsRoute() as Row[])[0], destinations: [meta2, withCode] }];
    const one = await createDeps(ENV).data.getClient(CLIENT);
    expect(one?.platforms.map((p) => p.id)).toEqual([metaDest.id, meta2.id]);
    expect(one?.testEventCode).toBeNull(); // o segundo pixel mandaria o teste sem a marca de teste
    expect(one?.testCodeActive).toBe(true);
    const both = { ...meta2, public_config: { ...meta2.public_config, test_event_code: 'TEST99' } };
    ROUTES['/rest/v1/clients'] = () => [{ ...(clientsRoute() as Row[])[0], destinations: [withCode, both] }];
    expect((await createDeps(ENV).data.getClient(CLIENT))?.testEventCode).toBe('TEST42');
  });

  it('entregas da Meta por pixel: total e falhas', async () => {
    ROUTES['/rest/v1/deliveries'] = () => [
      { client_id: CLIENT, event_id: 'e1', status: 'sent', destinations: { kind: 'meta' } },
      { client_id: CLIENT, event_id: 'e1', status: 'failed', destinations: { kind: 'meta' } },
    ];
    const [ev] = await createDeps(ENV).data.recentEvents(CLIENT, 20);
    expect(ev?.meta).toBe('failed');
    expect(ev?.metaCount).toEqual({ total: 2, failed: 1 });
  });
});

type Row = Record<string, unknown>;
