import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { ClientDetail, Deps, Env, RecentEvent } from '../src/deps';
import { SESSION_MAX, SESSION_TTL_MS, SessionCache, tokenExpiry, tokenKey, unverifiedSub } from '../src/session';

const CLIENT = '123e4567-e89b-42d3-a456-426614174000';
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
const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
/** isMember falha (erro de banco) para este id. */
const U3 = '33333333-3333-4333-8333-333333333333';
const b64u = (o: unknown) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const jwt = (sub: string, n = 0) => `${b64u({ alg: 'HS256' })}.${b64u({ sub, n })}.assinatura`;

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
  testCodeActive: true,
  leadFormSelector: '#form',
  leadPageContains: '',
  ga4: null,
  googleAds: null,
  platforms: [],
  webhookToken: 'wh0123456789abcdef0123456789abcdef',
  events: { lead: true, whatsapp: true },
  eventList: [],
};

/** Portas falsas que contam cada chamada (cada uma é uma ida ao Supabase no Worker real). */
function setup() {
  let clock = Date.parse('2026-12-02T12:00:00Z');
  const log: string[] = [];
  const revoked = new Set<string>();
  const members = new Set([U1]);
  const users: Record<string, { id: string; email: string }> = {
    AT1: { id: U1, email: 'dono@x.com' },
    AT2: { id: U2, email: 'intruso@x.com' },
    [jwt(U1)]: { id: U1, email: 'dono@x.com' },
    [jwt(U2)]: { id: U2, email: 'intruso@x.com' },
    // token cujo `sub` não confere com o usuário que o Auth devolve
    [jwt(U2, 1)]: { id: U1, email: 'dono@x.com' },
    [jwt(U3, 1)]: { id: U3, email: 'erro@x.com' },
  };
  let gate: Promise<void> | null = null;
  const ev: RecentEvent = { time: '2026-12-02T11:59:00Z', name: 'lead', status: 'sent', source: 'web', meta: 'sent', ga4: 'none' };
  const deps: Deps = {
    motorHost: 't.motor.test',
    auth: {
      async signIn(email, password) {
        log.push('signIn');
        return email === 'dono@x.com' && password === 'certa' ? { userId: U1, email, accessToken: 'AT-login', refreshToken: 'RT-login' } : null;
      },
      async getUser(at) {
        log.push('getUser');
        if (gate) await gate;
        if (revoked.has(at)) return null;
        return at === 'AT-login' ? { id: U1, email: 'dono@x.com' } : (users[at] ?? null);
      },
      async refresh(rt) {
        log.push('refresh');
        return rt === 'RT1' ? { userId: U1, email: 'dono@x.com', accessToken: 'AT1-novo', refreshToken: 'RT1-novo' } : null;
      },
      async isMember(id) {
        log.push(`isMember:${id}`);
        if (id === U3) throw new Error('db_failed');
        return members.has(id);
      },
      async signOut(at) {
        log.push('signOut');
        revoked.add(at);
      },
    },
    data: {
      async listClients() {
        log.push('listClients');
        return [detail];
      },
      async getClient(id) {
        log.push('getClient');
        return id === CLIENT ? detail : null;
      },
      async recentEvents() {
        log.push('recentEvents');
        return [ev];
      },
      async lastEvents() {
        log.push('lastEvents');
        return new Map([[CLIENT, ev]]);
      },
      async panelNav() {
        log.push('panelNav');
        return { clients: [detail], last: new Map([[CLIENT, ev]]) };
      },
      hostnameTaken: async () => false,
      slugTaken: async () => false,
    },
    admin: {} as Deps['admin'],
  };
  const app = createApp(() => deps, { now: () => clock });
  const get = (path: string, at: string, rt?: string) =>
    app.request(path, { headers: { cookie: `__Host-tk_at=${at}${rt ? `; __Host-tk_rt=${rt}` : ''}` } }, ENV);
  const post = (path: string, body: Record<string, string>, cookie = '') =>
    app.request(path, { method: 'POST', body: new URLSearchParams(body), headers: { origin: ORIGIN, cookie } }, ENV);
  const take = () => log.splice(0);
  return {
    get,
    post,
    take,
    members,
    advance: (ms: number) => {
      clock += ms;
    },
    hold: () => {
      let release = () => {};
      gate = new Promise<void>((r) => {
        release = r;
      });
      return () => {
        gate = null;
        release();
      };
    },
    log,
  };
}

const isAuth = (c: string) => c === 'getUser' || c.startsWith('isMember') || c === 'refresh';

describe('cache de sessão (unidade)', () => {
  it('acerta dentro de 30 s e expira exatamente aos 30 s', () => {
    const cache = new SessionCache();
    cache.set('k', { userId: U1, email: 'a@x.com', member: true }, 1000);
    expect(cache.get('k', 1000 + SESSION_TTL_MS - 1)).toEqual({ userId: U1, email: 'a@x.com', member: true });
    expect(cache.get('k', 1000 + SESSION_TTL_MS)).toBeNull();
    expect(cache.size).toBe(0);
  });

  it('nunca dura mais que o próprio token (exp)', () => {
    const cache = new SessionCache();
    cache.set('k', { userId: U1, email: '', member: true }, 1000, 6000);
    expect(cache.get('k', 5999)).not.toBeNull();
    expect(cache.get('k', 6000)).toBeNull();
    cache.set('vencido', { userId: U1, email: '', member: true }, 1000, 1000);
    expect(cache.get('vencido', 1000)).toBeNull();
    expect(tokenExpiry(`${b64u({})}.${b64u({ exp: 1700000000 })}.x`)).toBe(1700000000000);
    expect(tokenExpiry('AT1')).toBeNull();
  });

  it('limitado a 500 entradas: sai a mais antiga', () => {
    const cache = new SessionCache();
    for (let i = 0; i <= SESSION_MAX; i++) cache.set(`k${i}`, { userId: U1, email: '', member: true }, 0);
    expect(cache.size).toBe(SESSION_MAX);
    expect(cache.get('k0', 1)).toBeNull();
    expect(cache.get(`k${SESSION_MAX}`, 1)).not.toBeNull();
  });

  it('nunca guarda quem não é membro', () => {
    const cache = new SessionCache();
    cache.set('k', { userId: U2, email: '', member: false } as unknown as { userId: string; email: string; member: true }, 0);
    expect(cache.get('k', 1)).toBeNull();
  });

  it('chave é o SHA-256 do token (o token não aparece)', async () => {
    const k = await tokenKey('meu-token');
    expect(k).toMatch(/^[0-9a-f]{64}$/);
    expect(k).not.toContain('meu-token');
    expect(await tokenKey('meu-token')).toBe(k);
  });

  it('sub sem verificar: só UUID; lixo vira null', () => {
    expect(unverifiedSub(jwt(U1))).toBe(U1);
    expect(unverifiedSub('AT1')).toBeNull();
    expect(unverifiedSub('a.!!!.b')).toBeNull();
    expect(unverifiedSub(jwt('nao-uuid'))).toBeNull();
  });
});

describe('cache de sessão no painel', () => {
  it('segunda página com o mesmo token não revalida (acerto)', async () => {
    const t = setup();
    expect((await t.get('/', 'AT1')).status).toBe(200);
    expect(t.take().filter(isAuth)).toEqual(['getUser', `isMember:${U1}`]);
    expect((await t.get('/', 'AT1')).status).toBe(200);
    expect(t.take().filter(isAuth)).toEqual([]);
  });

  it('expira aos 30 s: valida de novo', async () => {
    const t = setup();
    await t.get('/', 'AT1');
    t.take();
    t.advance(SESSION_TTL_MS - 1);
    await t.get('/', 'AT1');
    expect(t.take().filter(isAuth)).toEqual([]);
    t.advance(1);
    await t.get('/', 'AT1');
    expect(t.take().filter(isAuth)).toEqual(['getUser', `isMember:${U1}`]);
  });

  it('membro removido continua só até o cache vencer', async () => {
    const t = setup();
    await t.get('/', 'AT1');
    t.members.delete(U1);
    t.advance(SESSION_TTL_MS);
    const res = await t.get('/', 'AT1');
    expect(res.status).toBe(403);
  });

  it('sair tira o token do cache: a próxima página revalida e manda para /entrar', async () => {
    const t = setup();
    await t.get('/', 'AT1');
    await t.post('/sair', {}, '__Host-tk_at=AT1');
    t.take();
    const res = await t.get('/', 'AT1');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/entrar');
    expect(t.take()).toContain('getUser');
  });

  it('quem não é membro nunca fica no cache', async () => {
    const t = setup();
    const first = await t.get('/', 'AT2');
    expect(first.status).toBe(403);
    expect(t.take().filter(isAuth)).toEqual(['getUser', `isMember:${U2}`]);
    // A sessão foi encerrada no 403; mesmo assim, nada no cache: o token é validado de novo.
    for (let i = 0; i < 2; i++) {
      expect((await t.get('/', 'AT2')).status).not.toBe(200);
      expect(t.take()).toContain('getUser');
    }
    // Com o sub no token (consulta de membro em paralelo) também não.
    const t2 = setup();
    for (let i = 0; i < 2; i++) {
      expect((await t2.get('/', jwt(U2))).status).not.toBe(200);
      expect(t2.take().filter(isAuth).sort()).toEqual(['getUser', `isMember:${U2}`]);
    }
  });

  it('token inválido nunca fica no cache', async () => {
    const t = setup();
    for (let i = 0; i < 2; i++) {
      expect((await t.get('/', 'INVALIDO')).status).toBe(302);
      expect(t.take()).toContain('getUser');
    }
  });

  it('renovação segue igual: o token novo valida na próxima página', async () => {
    const t = setup();
    const res = await t.get('/', 'VENCIDO', 'RT1');
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie().some((c) => c.startsWith('__Host-tk_at=AT1-novo'))).toBe(true);
    expect(t.take().filter(isAuth)).toEqual(['getUser', 'refresh', `isMember:${U1}`]);
    // O token vencido não entrou no cache.
    await t.get('/', 'VENCIDO', 'RT1');
    expect(t.take().filter(isAuth)).toEqual(['getUser', 'refresh', `isMember:${U1}`]);
  });

  it('login já deixa a sessão no cache: a primeira página não revalida', async () => {
    const t = setup();
    const res = await t.post('/entrar', { email: 'dono@x.com', password: 'certa' });
    expect(res.status).toBe(302);
    expect(t.take()).toEqual(['signIn', `isMember:${U1}`]);
    expect((await t.get('/', 'AT-login')).status).toBe(200);
    expect(t.take()).toEqual(['panelNav']);
  });
});

describe('membro consultado em paralelo com o getUser', () => {
  it('as duas consultas saem juntas quando o token traz o sub', async () => {
    const t = setup();
    const release = t.hold(); // segura o getUser
    const pending = t.get('/', jwt(U1));
    await new Promise((r) => setTimeout(r, 10));
    expect([...t.log].sort()).toEqual(['getUser', `isMember:${U1}`]); // isMember saiu antes do getUser responder
    release();
    expect((await pending).status).toBe(200);
    expect(t.take().filter(isAuth).sort()).toEqual(['getUser', `isMember:${U1}`]);
  });

  it('sub que não confere com o usuário validado: consulta de novo pelo id certo', async () => {
    const t = setup();
    const res = await t.get('/', jwt(U2, 1)); // sub = U2 (não membro), Auth diz U1 (membro)
    expect(res.status).toBe(200);
    const calls = t.take().filter(isAuth);
    expect(calls.slice(0, 2).sort()).toEqual(['getUser', `isMember:${U2}`]);
    expect(calls[2]).toBe(`isMember:${U1}`);
  });

  it('token com sub de membro mas rejeitado pelo Auth: não entra', async () => {
    const t = setup();
    const forged = `${b64u({ alg: 'none' })}.${b64u({ sub: U1 })}.x`;
    const res = await t.get('/', forged);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/entrar');
  });

  it('erro na consulta adiantada com token inválido: vai para /entrar (não 500)', async () => {
    const t = setup();
    const res = await t.get('/', jwt(U3));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/entrar');
  });

  it('erro na consulta de membro com token válido: 500 como antes, nada no cache', async () => {
    const t = setup();
    expect((await t.get('/', jwt(U3, 1))).status).toBe(500);
    t.take();
    expect((await t.get('/', jwt(U3, 1))).status).toBe(500);
    expect(t.take()).toContain('getUser');
  });

  it('não membro com sub no token: 403 e deslogado', async () => {
    const t = setup();
    const res = await t.get('/', jwt(U2));
    expect(res.status).toBe(403);
    expect(t.take()).toContain('signOut');
  });
});

describe('chamadas ao banco por página (cache de sessão quente)', () => {
  // /clientes/:id redireciona para o Acompanhamento (que também lê o resumo; testado em acompanhamento.test.ts).
  const pages = ['/plataformas', '/instalacao', '/webhooks', '/eventos'];

  it('lista de clientes: 1 chamada (tk_panel_nav)', async () => {
    const t = setup();
    await t.get('/', 'AT1');
    t.take();
    await t.get('/', 'AT1');
    expect(t.take()).toEqual(['panelNav']);
  });

  it('páginas do cliente: cliente, barra lateral e eventos, sem auth (≤ 4)', async () => {
    const t = setup();
    await t.get('/', 'AT1');
    t.take();
    for (const p of pages) {
      const res = await t.get(`/clientes/${CLIENT}${p}`, 'AT1');
      expect(res.status).toBe(200);
      const calls = t.take();
      expect(calls.filter(isAuth)).toEqual([]);
      expect([...calls].sort()).toEqual(['getClient', 'panelNav', 'recentEvents']);
      expect(calls.length).toBeLessThanOrEqual(4);
    }
  });

  it('cliente inexistente continua 404', async () => {
    const t = setup();
    const res = await t.get('/clientes/00000000-0000-4000-8000-000000000000/plataformas', 'AT1');
    expect(res.status).toBe(404);
  });
});
