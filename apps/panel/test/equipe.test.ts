import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createApp } from '../src/app';
import type { Deps, Env } from '../src/deps';
import { createTeamPort, type TeamPort } from '../src/equipe';
import { CLOUDFLARE_NOTE, MSG } from '../src/geral';
import type { AiPort } from '../src/ia';
import { SessionCache } from '../src/session';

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
const U3 = '33333333-3333-4333-8333-333333333333';
const SENHA = 'SenhaAtual-Falsa-123';
const NOVA = 'SenhaNova-Falsa-456';
const INICIAL = 'SenhaInicial-Falsa-789';

type Opts = { removeResult?: 'ultimo' | 'falhou'; members?: string[]; users?: Record<string, string>; setFails?: 'senha-fraca' | 'mesma' | 'falhou'; addFails?: boolean };

function setup(opts: Opts = {}) {
  const users: Record<string, string> = opts.users ?? { [U1]: 'dono@x.com', [U2]: 'ana@x.com' };
  const passwords: Record<string, string> = { [U1]: SENHA, [U2]: 'outra-senha-1' };
  let members = new Set(opts.members ?? [U1, U2]);
  /** Tokens válidos no "Supabase": token -> usuário. */
  const tokens = new Map<string, string>([
    ['AT1', U1],
    ['AT1b', U1],
    ['AT2', U2],
  ]);
  const calls = { check: [] as string[], set: [] as Array<{ userId: string; keep: string }>, add: [] as string[], remove: [] as string[], getUser: 0 };
  const team: TeamPort = {
    listMembers: async () => [...members].map((id) => ({ userId: id, email: users[id] ?? '' })).sort((a, b) => a.email.localeCompare(b.email)),
    async checkPassword(email, password) {
      calls.check.push(email);
      const id = Object.keys(users).find((k) => users[k] === email);
      return Boolean(id && passwords[id] === password);
    },
    async setPassword(userId, password, keep) {
      calls.set.push({ userId, keep });
      if (opts.setFails) return opts.setFails;
      passwords[userId] = password;
      // "others": encerra as outras sessões do usuário no Supabase.
      for (const [t, u] of tokens) if (u === userId && t !== keep) tokens.delete(t);
      return 'ok';
    },
    async addMember(email) {
      calls.add.push(email);
      if (opts.addFails) return 'falhou';
      let id = Object.keys(users).find((k) => users[k] === email);
      if (id && members.has(id)) return 'ja-membro';
      const existed = Boolean(id);
      id ??= U3;
      users[id] = email;
      members.add(id);
      return existed ? 'ja-existia' : 'criado';
    },
    async removeMember(id) {
      calls.remove.push(id);
      if (opts.removeResult) return opts.removeResult;
      if (!members.has(id)) return 'nao-membro';
      if (members.size <= 1) return 'ultimo';
      members = new Set([...members].filter((m) => m !== id));
      return 'ok';
    },
  };
  const ai = { keyHint: async () => null } as unknown as AiPort;
  const deps: Deps = {
    motorHost: 't.motor.test',
    auth: {
      signIn: async () => null,
      getUser: async (at) => {
        calls.getUser++;
        const id = tokens.get(at);
        return id ? { id, email: users[id] ?? '' } : null;
      },
      refresh: async () => null,
      isMember: async (id) => members.has(id),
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
    team,
  };
  const app = createApp(() => deps);
  const as = (at: string) => ({ cookie: `__Host-tk_at=${at}` });
  const req = (path: string, init: RequestInit = {}) => app.request(path, init, ENV);
  const post = (path: string, form: Record<string, string>, opts2: { at?: string; headers?: Record<string, string> } = {}) =>
    req(path, { method: 'POST', body: new URLSearchParams(form), headers: { ...as(opts2.at ?? 'AT1'), ...(opts2.headers ?? { origin: ORIGIN }) } });
  const page = async (path = '/geral', at = 'AT1') => (await req(path, { headers: as(at) })).text();
  return { req, post, page, calls, as, tokens, members: () => members };
}

const troca = (current: string, nova: string, confirm = nova) => ({ current, new: nova, confirm });

describe('Configurações gerais: acesso', () => {
  it('sem sessão: /geral manda para o login; POST sem Origin certo é recusado e nada acontece', async () => {
    const { req, post, calls } = setup();
    const res = await req('/geral');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/entrar');
    for (const path of ['/geral/senha', '/geral/equipe', '/geral/equipe/remover']) {
      const form = { ...troca(SENHA, NOVA), email: 'novo@x.com', password: INICIAL, id: U2 };
      expect((await post(path, form, { headers: {} })).status).toBe(403);
      expect((await post(path, form, { headers: { origin: 'https://evil.test' } })).status).toBe(403);
      // Sem cookie de sessão: login.
      const anon = await req(path, { method: 'POST', body: new URLSearchParams(form), headers: { origin: ORIGIN } });
      expect(anon.status).toBe(302);
      expect(anon.headers.get('location')).toBe('/entrar');
    }
    expect(calls.check).toHaveLength(0);
    expect(calls.add).toHaveLength(0);
    expect(calls.remove).toHaveLength(0);
  });

  it('quem não é membro não entra', async () => {
    const { req } = setup({ members: [U1] });
    const res = await req('/geral', { headers: { cookie: '__Host-tk_at=AT2' } });
    expect(res.status).toBe(403);
  });

  it('corpo acima do limite é recusado antes de ler o formulário', async () => {
    const { post, calls } = setup();
    const big = 'x'.repeat(10_000);
    const a = await post('/geral/senha', troca(big, NOVA));
    expect(a.status).toBe(413);
    expect(await a.text()).not.toContain(big);
    expect((await post('/geral/equipe', { email: 'a@x.com', password: big })).status).toBe(413);
    expect((await post('/geral/equipe/remover', { id: big })).status).toBe(413);
    expect(calls.check).toHaveLength(0);
    expect(calls.add).toHaveLength(0);
    expect(calls.remove).toHaveLength(0);
  });
});

describe('Configurações gerais: tela', () => {
  it('blocos Minha senha, Equipe (com "você") e o texto da Cloudflare, sem campo de credencial da Cloudflare', async () => {
    const body = await setup().page();
    expect(body).toContain('Minha senha');
    expect(body).toContain('Senha atual');
    expect(body).toContain('Senha nova');
    expect(body).toContain('Repita a senha nova');
    expect(body).toContain('Todo membro vê e edita todos os clientes.');
    expect(body).toContain('+ Adicionar membro');
    expect(body).toContain('Passe a senha para a pessoa por um canal seguro; ela pode trocar em Minha senha.');
    expect(body).toMatch(/dono@x\.com <span class="ia-tag cinza">você<\/span>/);
    expect(body).toContain('ana@x.com');
    expect(body).toContain(CLOUDFLARE_NOTE);
    expect(body).not.toMatch(/name="[^"]*cloudflare[^"]*"/i);
    // "Remover" só para os outros.
    expect(body.match(/name="id" value="/g)).toHaveLength(1);
    expect(body).toContain(`name="id" value="${U2}"`);
    expect(body).not.toContain(`name="id" value="${U1}"`);
  });

  it('único membro: nenhum botão Remover', async () => {
    const body = await setup({ members: [U1] }).page();
    expect(body).not.toContain('name="id"');
  });

  it('e-mail na lista sai escapado', async () => {
    const body = await setup({ users: { [U1]: 'dono@x.com', [U2]: '<b>x</b>@x.com' } }).page();
    expect(body).not.toContain('<b>x</b>');
    expect(body).toContain('&lt;b&gt;x&lt;/b&gt;@x.com');
  });
});

describe('Minha senha', () => {
  it('troca: confere a senha atual com o e-mail da sessão, troca e mantém só a sessão atual', async () => {
    const s = setup();
    // AT1b (outro computador) entra no cache antes da troca.
    expect((await s.req('/geral', { headers: s.as('AT1b') })).status).toBe(200);
    const res = await s.post('/geral/senha', troca(SENHA, NOVA));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/geral?ok=senha#minha-senha');
    expect(res.headers.get('location')).not.toContain(NOVA);
    expect(s.calls.check).toEqual(['dono@x.com']);
    expect(s.calls.set).toEqual([{ userId: U1, keep: 'AT1' }]);
    const ok = await s.page('/geral?ok=senha');
    expect(ok).toContain('Senha trocada.');
    expect(ok).not.toContain(NOVA);
    // A outra sessão sai do cache na hora e o Supabase já não a aceita: volta para o login.
    const other = await s.req('/geral', { headers: s.as('AT1b') });
    expect(other.status).toBe(302);
    expect(other.headers.get('location')).toBe('/entrar');
    // A sessão atual continua.
    expect((await s.req('/geral', { headers: s.as('AT1') })).status).toBe(200);
  });

  it('mensagens de erro; as senhas nunca voltam na resposta', async () => {
    const cases: Array<[Record<string, string>, string]> = [
      [troca('errada-123456', NOVA), MSG.senhaAtual],
      [troca(SENHA, NOVA, `${NOVA}x`), MSG.senhaDiferentes],
      [troca(SENHA, 'curta12'), MSG.senhaCurta],
      [troca(SENHA, 'a'.repeat(73)), MSG.senhaLonga],
      [troca('', NOVA), MSG.senhaAtual],
      [troca(SENHA, SENHA), MSG.senhaMesma],
    ];
    for (const [form, msg] of cases) {
      const s = setup();
      const res = await s.post('/geral/senha', form);
      expect(res.status).toBe(422);
      const body = await res.text();
      expect(body).toContain(msg);
      for (const v of Object.values(form)) if (v) expect(body).not.toContain(v);
      expect(s.calls.set).toHaveLength(0);
    }
    for (const [fail, msg] of [
      ['senha-fraca', MSG.senhaFraca],
      ['mesma', MSG.senhaMesma],
      ['falhou', MSG.senhaFalhou],
    ] as const) {
      const s = setup({ setFails: fail });
      const body = await (await s.post('/geral/senha', troca(SENHA, NOVA))).text();
      expect(body).toContain(msg);
      expect(body).not.toContain(NOVA);
      expect(body).not.toContain(SENHA);
    }
  });

  it('limite de tentativas igual ao do login (5 em 10 minutos)', async () => {
    const s = setup();
    for (let i = 0; i < 5; i++) expect((await s.post('/geral/senha', troca(`errada-${i}-xxxx`, NOVA))).status).toBe(422);
    const res = await s.post('/geral/senha', troca(SENHA, NOVA));
    expect(res.status).toBe(429);
    expect(await res.text()).toContain(MSG.muitas);
    expect(s.calls.check).toHaveLength(5);
    expect(s.calls.set).toHaveLength(0);
  });
});

describe('Equipe', () => {
  it('adicionar: e-mail novo vira conta + membro; a senha não aparece em lugar nenhum', async () => {
    const s = setup();
    const res = await s.post('/geral/equipe', { email: '  Novo@X.com ', password: INICIAL });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/geral?ok=membro-criado#equipe');
    expect(s.calls.add).toEqual(['novo@x.com']);
    const body = await s.page('/geral?ok=membro-criado');
    expect(body).toContain(MSG.membroCriado);
    expect(body).toContain('novo@x.com');
    expect(body).not.toContain(INICIAL);
  });

  it('e-mail que já existe no Auth: só vira membro e a tela diz isso; já membro: avisa', async () => {
    const s = setup({ members: [U1], users: { [U1]: 'dono@x.com', [U2]: 'ana@x.com' } });
    const res = await s.post('/geral/equipe', { email: 'ana@x.com', password: INICIAL });
    expect(res.headers.get('location')).toBe('/geral?ok=membro-existia#equipe');
    expect(await s.page('/geral?ok=membro-existia')).toContain(MSG.membroExistia);
    expect(s.members().has(U2)).toBe(true);
    const again = await s.post('/geral/equipe', { email: 'ana@x.com', password: INICIAL });
    expect(again.headers.get('location')).toBe('/geral?ok=membro-ja#equipe');
    expect(await s.page('/geral?ok=membro-ja')).toContain(MSG.membroJa);
  });

  it('validação: e-mail inválido (escapado), senha curta, falha do Supabase; nada de senha na resposta', async () => {
    const s = setup();
    for (const email of ['', 'sem-arroba', 'a@b', '<script>x</script>@x.com', 'a b@x.com', `${'a'.repeat(250)}@x.com`]) {
      const res = await s.post('/geral/equipe', { email, password: INICIAL });
      expect(res.status).toBe(422);
      const body = await res.text();
      expect(body).toContain(MSG.emailInvalido);
      expect(body).not.toContain('<script>x');
      expect(body).not.toContain(INICIAL);
    }
    const short = await (await s.post('/geral/equipe', { email: 'ok@x.com', password: '1234567' })).text();
    expect(short).toContain(MSG.senhaInicialCurta);
    expect(short).toContain('value="ok@x.com"');
    expect(s.calls.add).toHaveLength(0);
    const f = setup({ addFails: true });
    const body = await (await f.post('/geral/equipe', { email: 'ok@x.com', password: INICIAL })).text();
    expect(body).toContain(MSG.addFalhou);
    expect(body).not.toContain(INICIAL);
  });

  it('remover: tira o membro e o acesso dele acaba (mesmo com a sessão no cache)', async () => {
    const s = setup();
    expect((await s.req('/geral', { headers: s.as('AT2') })).status).toBe(200); // AT2 no cache
    const res = await s.post('/geral/equipe/remover', { id: U2 });
    expect(res.headers.get('location')).toBe('/geral?ok=membro-removido#equipe');
    expect(s.calls.remove).toEqual([U2]);
    expect(await s.page('/geral?ok=membro-removido')).toContain(MSG.membroRemovido);
    expect((await s.req('/geral', { headers: s.as('AT2') })).status).toBe(403);
  });

  it('travas: não remove a si mesmo, nem o último membro, nem quem não é membro', async () => {
    const s = setup();
    const self = await s.post('/geral/equipe/remover', { id: U1 });
    expect(self.status).toBe(403);
    expect(await self.text()).toContain(MSG.siMesmo);
    expect(s.calls.remove).toHaveLength(0);
    const ghost = await s.post('/geral/equipe/remover', { id: U3 });
    expect(await ghost.text()).toContain(MSG.naoMembro);
    const junk = await s.post('/geral/equipe/remover', { id: "' or 1=1 --" });
    expect(junk.status).toBe(422);
    expect(s.calls.remove).toEqual([U3]);
    // Último membro (ex.: duas remoções ao mesmo tempo): a porta recusa e a tela explica.
    const last = setup({ removeResult: 'ultimo' });
    const res = await last.post('/geral/equipe/remover', { id: U2 });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain(MSG.ultimo);
    expect(last.members().has(U2)).toBe(true);
  });
});

describe('SessionCache.deleteUser', () => {
  it('apaga só as entradas do usuário, menos a chave pedida', () => {
    const c = new SessionCache();
    c.set('a', { userId: U1, email: 'a', member: true }, 0);
    c.set('b', { userId: U1, email: 'a', member: true }, 0);
    c.set('c', { userId: U2, email: 'b', member: true }, 0);
    c.deleteUser(U1, 'a');
    expect(c.get('a', 1)).not.toBeNull();
    expect(c.get('b', 1)).toBeNull();
    expect(c.get('c', 1)).not.toBeNull();
  });
});

// ---------- createTeamPort com um Supabase falso ----------

function fakeSupabase(o: { members: string[]; users: Array<{ id: string; email: string }>; existsOnCreate?: boolean; weak?: boolean; insertFails?: boolean; raceEmpty?: boolean }) {
  let members = [...o.members];
  const log: unknown[] = [];
  const authAdmin = {
    listUsers: async () => ({ data: { users: o.users }, error: null }),
    getUserById: async (id: string) => ({ data: { user: o.users.find((u) => u.id === id) ?? null }, error: null }),
    createUser: async (a: { email: string; password: string; email_confirm: boolean }) => {
      log.push(['createUser', a.email, a.email_confirm]);
      if (o.weak) return { data: { user: null }, error: { code: 'weak_password', status: 422, message: 'weak' } };
      if (o.existsOnCreate) return { data: { user: null }, error: { code: 'email_exists', status: 422, message: 'already registered' } };
      return { data: { user: { id: U3, email: a.email } }, error: null };
    },
    deleteUser: async (id: string) => {
      log.push(['deleteUser', id]);
      return { error: null };
    },
    updateUserById: async (id: string) => {
      log.push(['updateUserById', id]);
      return { error: null };
    },
    signOut: async (jwt: string, scope: string) => {
      log.push(['signOut', jwt, scope]);
      return { error: null };
    },
  };
  let selects = 0;
  const service = {
    auth: { admin: authAdmin },
    from: () => ({
      select: async () => {
        selects++;
        // raceEmpty: a releitura depois do delete acha a tabela vazia (duas remoções ao mesmo tempo).
        if (o.raceEmpty && selects > 1) return { data: [], error: null };
        return { data: members.map((user_id) => ({ user_id })), error: null };
      },
      upsert: async (row: { user_id: string }) => {
        log.push(['upsert', row.user_id]);
        if (o.insertFails) return { error: { message: 'x' } };
        if (!members.includes(row.user_id)) members.push(row.user_id);
        return { error: null };
      },
      delete: () => ({
        eq: (_c: string, id: string) => ({
          select: async () => {
            const had = members.includes(id);
            members = members.filter((m) => m !== id);
            log.push(['delete', id]);
            return { data: had ? [{ user_id: id }] : [], error: null };
          },
        }),
      }),
    }),
  } as unknown as SupabaseClient;
  const anon = () =>
    ({
      auth: {
        signInWithPassword: async ({ password }: { email: string; password: string }) =>
          password === SENHA ? { data: { session: { access_token: 'CHECK_AT' } }, error: null } : { data: { session: null }, error: { message: 'Invalid' } },
      },
    }) as unknown as SupabaseClient;
  return { port: createTeamPort(service, anon), log, members: () => members };
}

describe('createTeamPort', () => {
  const users = [
    { id: U1, email: 'dono@x.com' },
    { id: U2, email: 'ana@x.com' },
  ];

  it('lista com e-mail, em ordem', async () => {
    const { port } = fakeSupabase({ members: [U1, U2], users });
    expect(await port.listMembers()).toEqual([
      { userId: U2, email: 'ana@x.com' },
      { userId: U1, email: 'dono@x.com' },
    ]);
  });

  it('conferir senha encerra a sessão aberta para conferir; trocar encerra as outras', async () => {
    const { port, log } = fakeSupabase({ members: [U1], users });
    expect(await port.checkPassword('dono@x.com', 'errada')).toBe(false);
    expect(await port.checkPassword('dono@x.com', SENHA)).toBe(true);
    expect(log).toContainEqual(['signOut', 'CHECK_AT', 'local']);
    expect(await port.setPassword(U1, NOVA, 'AT1')).toBe('ok');
    expect(log).toContainEqual(['updateUserById', U1]);
    expect(log).toContainEqual(['signOut', 'AT1', 'others']);
  });

  it('adicionar: cria com e-mail confirmado; e-mail existente só vira membro; senha fraca; falha no insert desfaz a conta', async () => {
    const a = fakeSupabase({ members: [U1], users });
    expect(await a.port.addMember('novo@x.com', INICIAL)).toBe('criado');
    expect(a.log).toContainEqual(['createUser', 'novo@x.com', true]);
    expect(a.members()).toContain(U3);
    const b = fakeSupabase({ members: [U1], users, existsOnCreate: true });
    expect(await b.port.addMember('ana@x.com', INICIAL)).toBe('ja-existia');
    expect(b.members()).toContain(U2);
    expect(b.log.some((l) => (l as unknown[])[0] === 'updateUserById')).toBe(false); // a senha dele não muda
    expect(await b.port.addMember('dono@x.com', INICIAL)).toBe('ja-membro');
    expect(await fakeSupabase({ members: [U1], users, weak: true }).port.addMember('x@x.com', '12345678')).toBe('senha-fraca');
    const c = fakeSupabase({ members: [U1], users, insertFails: true });
    expect(await c.port.addMember('novo@x.com', INICIAL)).toBe('falhou');
    expect(c.log).toContainEqual(['deleteUser', U3]);
    expect(JSON.stringify([a.log, b.log, c.log])).not.toContain(INICIAL);
  });

  it('remover: só membro existente, nunca o último (nem em corrida)', async () => {
    const a = fakeSupabase({ members: [U1, U2], users });
    expect(await a.port.removeMember(U3)).toBe('nao-membro');
    expect(await a.port.removeMember(U2)).toBe('ok');
    expect(a.members()).toEqual([U1]);
    expect(await a.port.removeMember(U1)).toBe('ultimo');
    expect(a.members()).toEqual([U1]);
    const r = fakeSupabase({ members: [U1, U2], users, raceEmpty: true });
    expect(await r.port.removeMember(U2)).toBe('ultimo');
    expect(r.log).toContainEqual(['upsert', U2]);
  });
});
