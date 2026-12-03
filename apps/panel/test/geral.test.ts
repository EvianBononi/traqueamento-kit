import { describe, expect, it } from 'vitest';
import type { AdminDb } from '@tk/admin';
import { createApp } from '../src/app';
import type { Deps, Env } from '../src/deps';
import { createAiPort, maskAiKey, testAiKey, type AiPort } from '../src/ia';

const ORIGIN = 'http://localhost';
const KEY = ['sk', 'ant', 'api03', 'CHAVE', 'FALSA', 'QUE', 'NUNCA', 'APARECE', 'wxyz'].join('-'); // montada aqui: check-secrets
const ENV: Env = {
  SUPABASE_URL: 'x',
  SUPABASE_ANON_KEY: 'x',
  SUPABASE_SERVICE_KEY: 'x',
  MOTOR_HOST: 't.motor.test',
  PANEL_ORIGIN: ORIGIN,
  TEST_HOST: 'teste.test',
  ASSETS: { fetch: async () => new Response('') } as unknown as Fetcher,
};

function setup(opts: { hint?: string | null; saveFails?: boolean; hintFails?: boolean; vaultDown?: boolean; apiStatus?: number } = {}) {
  let hint = opts.hint === undefined ? null : opts.hint;
  let stored: string | null = hint ? KEY : null;
  const calls = { save: [] as string[], remove: 0, fetch: [] as Array<{ url: string; key: string | null }> };
  const ai: AiPort = {
    keyHint: async () => hint,
    readKey: async () => {
      if (opts.vaultDown) throw new Error('vault_failed');
      return stored;
    },
    async saveKey(key) {
      calls.save.push(key);
      if (opts.saveFails) return 'falhou';
      stored = key;
      if (opts.hintFails) return 'dica';
      hint = maskAiKey(key);
      return 'ok';
    },
    async removeKey() {
      calls.remove++;
      stored = null;
      if (opts.hintFails) return 'dica';
      hint = null;
      return 'ok';
    },
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.fetch.push({ url: String(input), key: new Headers(init?.headers).get('x-api-key') });
      return new Response('{"error":{"message":"detalhe interno"}}', { status: opts.apiStatus ?? 200 });
    }) as typeof fetch,
    approve: async () => ({ ok: false, message: 'x' }),
    addPlatform: async () => ({ ok: false, message: 'x' }),
    saveAnalysis: async () => null,
    listAnalyses: async () => [],
    getAnalysis: async () => null,
    deleteAnalysis: async () => true,
    linkConversion: async () => ({ ok: false, message: 'x' }),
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
      listClients: async () => [],
      getClient: async () => null,
      recentEvents: async () => [],
      lastEvents: async () => new Map(),
      panelNav: async () => ({ clients: [], last: new Map() }),
      hostnameTaken: async () => false,
      slugTaken: async () => false,
    },
    admin: {} as Deps['admin'],
    ai,
  };
  const app = createApp(() => deps);
  const cookie = { cookie: '__Host-tk_at=AT1' };
  const req = (path: string, init: RequestInit = {}) => app.request(path, init, ENV);
  const post = (path: string, form: Record<string, string>, headers: Record<string, string> = { origin: ORIGIN }) =>
    req(path, { method: 'POST', body: new URLSearchParams(form), headers: { ...cookie, ...headers } });
  return { req, post, calls, cookie };
}

describe('Configurações gerais: chave de IA', () => {
  it('sessão e Origin em tudo', async () => {
    const { req, post, calls } = setup();
    const res = await req('/geral');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/entrar');
    for (const path of ['/geral/chave', '/geral/chave/testar', '/geral/chave/remover']) {
      expect((await post(path, { key: KEY }, {})).status).toBe(403);
      expect((await post(path, { key: KEY }, { origin: 'https://evil.test' })).status).toBe(403);
    }
    expect(calls.save).toHaveLength(0);
    expect(calls.remove).toBe(0);
  });

  it('link no rodapé do menu; sem chave: campo de senha, onde pegar e cobrança na conta do usuário', async () => {
    const { req, cookie } = setup();
    const body = await (await req('/geral', { headers: cookie })).text();
    expect(body).toContain('<a class="nav-geral" href="/geral" aria-current="page">Configurações gerais</a>');
    expect(body).toContain('Chave de API da Anthropic');
    expect(body).toContain('type="password" name="key"');
    expect(body).toContain('cobrado na sua conta da Anthropic');
    expect(body).toContain('API Keys');
    expect(body).toContain('adicione crédito');
    expect(body).not.toContain('Testar chave');
    const lista = await (await req('/', { headers: cookie })).text();
    expect(lista).toContain('href="/geral"');
  });

  it('salvar: vai ao cofre, mostra só a dica; a chave nunca volta no HTML nem na URL', async () => {
    const { req, post, calls, cookie } = setup();
    const res = await post('/geral/chave', { key: `  ${KEY}  ` });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/geral?ok=salva');
    expect(calls.save).toEqual([KEY]);
    const body = await (await req('/geral?ok=salva', { headers: cookie })).text();
    expect(body).toContain('Chave salva');
    expect(body).toContain('<code>sk-…wxyz</code>');
    expect(body).toContain('Testar chave');
    expect(body).toContain('Remover chave');
    expect(body).not.toContain(KEY);
  });

  it('chave inválida ou cofre falhando: erro fixo, a chave digitada não volta', async () => {
    const { post, calls } = setup();
    for (const key of ['', 'abc', 'sk-ant curta', `<script>alert(1)</script>${KEY}`]) {
      const res = await post('/geral/chave', { key });
      expect(res.status).toBe(422);
      const body = await res.text();
      expect(body).not.toContain('<script>alert(1)');
      expect(body).not.toContain(KEY);
    }
    expect(calls.save).toHaveLength(0);
    // Corpo acima de 8 KB: recusado antes de ler o formulário.
    const huge = await post('/geral/chave', { key: 'x'.repeat(10_000) });
    expect(huge.status).toBe(413);
    expect(await huge.text()).toContain('A chave é longa demais');
    const fails = setup({ saveFails: true });
    const res = await fails.post('/geral/chave', { key: KEY });
    expect(res.status).toBe(422);
    const body = await res.text();
    expect(body).toContain('Não foi possível guardar a chave no cofre');
    expect(body).not.toContain(KEY);
  });

  it('testar: uma chamada barata só à API da Anthropic; erro fixo sem detalhes', async () => {
    const ok = setup({ hint: 'sk-…wxyz' });
    const body = await (await ok.post('/geral/chave/testar', {})).text();
    expect(body).toContain('Chave funcionando.');
    expect(ok.calls.fetch).toEqual([{ url: 'https://api.anthropic.com/v1/models?limit=1', key: KEY }]);
    expect(body).not.toContain(KEY);
    const bad = setup({ hint: 'sk-…wxyz', apiStatus: 401 });
    const badBody = await (await bad.post('/geral/chave/testar', {})).text();
    expect(badBody).toContain('A chave da IA foi recusada');
    expect(badBody).not.toContain('detalhe interno');
    const none = setup();
    expect(await (await none.post('/geral/chave/testar', {})).text()).toContain('Salve a chave antes de testar.');
    expect(none.calls.fetch).toHaveLength(0);
  });

  it('cofre aceitou mas a dica falhou: mensagem verdadeira; cofre fora do ar ao testar: mensagem própria', async () => {
    const a = setup({ hintFails: true });
    const res = await a.post('/geral/chave', { key: KEY });
    expect(res.headers.get('location')).toBe('/geral?ok=salva-dica');
    expect(await (await a.req('/geral?ok=salva-dica', { headers: a.cookie })).text()).toContain('A chave foi salva, mas a tela pode mostrar a dica antiga.');
    const b = setup({ hint: 'sk-…wxyz', hintFails: true });
    expect((await b.post('/geral/chave/remover', {})).headers.get('location')).toBe('/geral?ok=removida-dica');
    const v = setup({ hint: 'sk-…wxyz', vaultDown: true });
    const body = await (await v.post('/geral/chave/testar', {})).text();
    expect(body).toContain('Não foi possível ler a chave de IA agora; tente de novo.');
    expect(v.calls.fetch).toHaveLength(0);
  });

  it('remover', async () => {
    const { post, req, calls, cookie } = setup({ hint: 'sk-…wxyz' });
    const res = await post('/geral/chave/remover', {});
    expect(res.headers.get('location')).toBe('/geral?ok=removida');
    expect(calls.remove).toBe(1);
    const body = await (await req('/geral?ok=removida', { headers: cookie })).text();
    expect(body).toContain('Chave removida.');
    expect(body).not.toContain('sk-…wxyz');
  });

  it('testAiKey não chama outro host', async () => {
    let called = 0;
    const f = (async () => {
      called++;
      return new Response('');
    }) as typeof fetch;
    expect((await testAiKey(f, KEY)).ok).toBe(true);
    expect(called).toBe(1);
  });
});

describe('createAiPort (cofre)', () => {
  function fakeDb() {
    const calls: unknown[] = [];
    let pub: Record<string, unknown> = {};
    let secret: string | null = null;
    const db = {
      from(table: string) {
        return {
          select: () => {
            const q = {
              eq: () => q,
              limit: () => q,
              order: () => q,
              then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [{ public: pub }], error: null }).then(ok),
            };
            return q;
          },
          update(row: Record<string, unknown>) {
            return {
              eq: (c: string, v: unknown) => {
                calls.push(['update', table, row, c, v]);
                pub = row.public as Record<string, unknown>;
                return Promise.resolve({ error: null });
              },
            };
          },
          insert: async () => ({ error: null }),
          delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
        };
      },
      async rpc(fn: string, args: Record<string, unknown>) {
        calls.push(['rpc', fn, args]);
        if (fn === 'tk_set_app_secret') secret = args.p_secret as string;
        return { data: fn === 'tk_get_app_secret' ? secret : null, error: null };
      },
    } as unknown as AdminDb;
    return { db, calls };
  }

  it('salva pelo RPC e grava só a dica; remover zera o segredo e a dica', async () => {
    const { db, calls } = fakeDb();
    const port = createAiPort(db, fetch);
    expect(await port.keyHint()).toBeNull();
    expect(await port.saveKey(KEY)).toBe('ok');
    expect(calls[0]).toEqual(['rpc', 'tk_set_app_secret', { p_name: 'ai_key', p_secret: KEY }]);
    expect(calls[1]).toEqual(['update', 'app_settings', { public: { hint: 'sk-…wxyz', provider: 'anthropic' } }, 'name', 'ai_key']);
    expect(await port.keyHint()).toBe('sk-…wxyz');
    expect(await port.readKey()).toBe(KEY);
    expect(await port.removeKey()).toBe('ok');
    expect(await port.keyHint()).toBeNull();
    expect(await port.readKey()).toBeNull();
  });
});
