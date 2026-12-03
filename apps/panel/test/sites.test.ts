import { describe, expect, it } from 'vitest';
import type { ClientPlatform } from '@tk/admin';
import { createApp } from '../src/app';
import { siteDomains } from '../src/ia';
import type { ClientDetail, ClientSite, Deps, Env, RecentEvent } from '../src/deps';

const CLIENT = '123e4567-e89b-42d3-a456-426614174000';
const OTHER_CLIENT = '223e4567-e89b-42d3-a456-426614174000';
const ORIGIN = 'http://localhost';
const TEST_ORIGIN = 'http://teste.test';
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

const PRINCIPAL: ClientSite = { hostname: 'motor.exemplo.com.br', mode: 'completo', allowedOrigins: ['https://exemplo.com.br', 'https://www.exemplo.com.br', TEST_ORIGIN] };
const SEGUNDO: ClientSite = { hostname: 't.segundo.com.br', mode: 'completo', allowedOrigins: ['https://segundo.com.br', 'https://www.segundo.com.br', TEST_ORIGIN] };
const PLATFORMS: ClientPlatform[] = [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', kind: 'meta', label: 'Meta', enabled: true, pixelId: '1234567890', tokenHint: 'EAA…7777', testEventCode: 'TEST42' }];

function detail(sites: ClientSite[]): ClientDetail {
  const p = sites[0] ?? PRINCIPAL;
  return {
    id: CLIENT,
    name: 'Cliente Exemplo',
    hostname: p.hostname,
    mode: p.mode,
    pixelId: '1234567890',
    publishedVersion: 3,
    allowedOrigins: p.allowedOrigins,
    sites,
    tokenHint: 'EAA…7777',
    testEventCode: 'TEST42',
    testCodeActive: true,
    leadFormSelector: '#f',
    leadPageContains: '',
    ga4: null,
    googleAds: null,
    platforms: PLATFORMS,
    webhookToken: null,
    events: { lead: true, whatsapp: true },
    eventList: [],
  };
}

const RECENT: RecentEvent[] = [{ time: '2026-12-02T12:00:05Z', name: 'lead', status: 'sent', meta: 'sent', ga4: 'none', page: 'https://www.segundo.com.br/contato', fired: [] }];

function setup(sites: ClientSite[] = [PRINCIPAL, SEGUNDO], over: Partial<Deps['admin']> = {}) {
  const calls = { add: [] as unknown[], remove: [] as unknown[], publish: [] as unknown[], swap: [] as unknown[], cancel: [] as unknown[], finish: [] as unknown[] };
  const client = detail(sites);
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
      panelSummary: async () => ({ events: {}, server: {}, browser: {}, failures: [] }),
      retryDeliveries: async () => 0,
      listClients: async () => [client],
      getClient: async (id) => (id === CLIENT ? client : null),
      recentEvents: async () => RECENT,
      lastEvents: async () => new Map(),
      panelNav: async () => ({ clients: [client], last: new Map() }),
      hostnameTaken: async (h) => h === 't.ocupado.com' || sites.some((x) => x.hostname === h),
      slugTaken: async () => false,
    },
    admin: {
      async addSite(input) {
        calls.add.push(input);
        return { ok: true };
      },
      async removeSite(clientId, hostname) {
        calls.remove.push([clientId, hostname]);
        return { ok: true };
      },
      async startSwap(input) {
        calls.swap.push(input);
        return { ok: true };
      },
      async cancelSwap(clientId, from) {
        calls.cancel.push([clientId, from]);
        return { ok: true };
      },
      async finishSwap(clientId, from) {
        calls.finish.push([clientId, from]);
        return { ok: true };
      },
      async republish(input) {
        calls.publish.push(input);
        return { ok: true, version: 4 };
      },
      ...over,
    } as Partial<Deps['admin']> as Deps['admin'],
  };
  const app = createApp(() => deps, { now: () => Date.parse('2026-12-02T12:02:05Z') });
  const get = (path: string, at = 'AT1') => app.request(path, { headers: { cookie: `__Host-tk_at=${at}` } }, ENV);
  const post = (path: string, form: Record<string, string>, headers: Record<string, string> = { origin: ORIGIN }, at = 'AT1') =>
    app.request(path, { method: 'POST', body: new URLSearchParams(form), headers: { cookie: `__Host-tk_at=${at}`, ...headers } }, ENV);
  return { get, post, calls };
}

const INST = `/clientes/${CLIENT}/instalacao`;
const ADD = `${INST}/sites`;
const removeUrl = (h: string) => `${INST}/sites/${h}/remover`;

describe('Instalação: sites deste cliente', () => {
  it('um bloco por site, o principal primeiro; Remover só nos outros; cabeçalho com os domínios', async () => {
    const body = await (await setup().get(INST)).text();
    expect(body).toContain('Sites deste cliente');
    const a = body.indexOf('<b>exemplo.com.br</b>');
    const b = body.indexOf('<b>segundo.com.br</b>');
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(body).toContain('script em motor.exemplo.com.br');
    expect(body).toContain('script em t.segundo.com.br');
    expect(body).toContain('<code id="script-line">&lt;script async src=&quot;https://motor.exemplo.com.br/s.js&quot;&gt;&lt;/script&gt;</code>');
    expect(body).toContain('<code id="script-line-2">&lt;script async src=&quot;https://t.segundo.com.br/s.js&quot;&gt;&lt;/script&gt;</code>');
    expect(body).toContain('data-copy="script-line-2"');
    expect(body).not.toContain(`action="${removeUrl('motor.exemplo.com.br')}"`);
    expect(body).toContain(`action="${removeUrl('t.segundo.com.br')}"`);
    expect(body).toContain('+ Adicionar site');
    expect(body).toContain(`action="${ADD}"`);
    expect(body).toContain('<span>exemplo.com.br · segundo.com.br</span>');
    // Teste continua no site principal.
    expect(body).toContain(`href="${TEST_ORIGIN}/teste/${CLIENT}"`);
  });

  it('nota do modo Completo: quem liga o endereço ao motor é o pnpm dominio, com o domínio na conta de quem instalou', async () => {
    const body = await (await setup().get(INST)).text();
    for (const host of ['motor.exemplo.com.br', 't.segundo.com.br']) {
      expect(body).toContain(`Modo Completo: ligue este endereço ao motor com o comando <code>pnpm dominio ${host}</code>. O domínio do site precisa estar na conta da Cloudflare de quem instalou o sistema.`);
    }
    expect(body).not.toContain('nuvem laranja');
    expect(body).not.toContain('na Cloudflare do cliente');
    // O endereço da própria instalação já foi ligado pelo instalador.
    const daInstalacao: ClientSite = { ...PRINCIPAL, hostname: 't.motor.test' };
    const proprio = await (await setup([daInstalacao]).get(INST)).text();
    expect(proprio).toContain('Modo Completo: este endereço já foi ligado ao motor na instalação.');
    expect(proprio).not.toContain('<code>pnpm dominio');
  });

  it('um site só: cabeçalho como antes e sem Remover', async () => {
    const body = await (await setup([PRINCIPAL]).get(INST)).text();
    expect(body).toContain('<span>exemplo.com.br</span><span>Script em motor.exemplo.com.br</span>');
    expect(body).not.toContain('/remover"');
  });
});

describe('Instalação: adicionar site', () => {
  it('site válido: padrão é o endereço automático (Sem DNS), com as origens do cadastro; não republica', async () => {
    const { post, get, calls } = setup();
    const res = await post(ADD, { site: 'https://www.Novo.com.br/', hostname: '' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${INST}?msg=site&s=novo.com.br`);
    expect(calls.add).toEqual([
      { clientId: CLIENT, hostname: expect.stringMatching(/^[a-z0-9]{12}@auto$/), mode: 'sem_dns', allowedOrigins: ['https://novo.com.br', 'https://www.novo.com.br', TEST_ORIGIN] },
    ]);
    expect(calls.publish).toEqual([]);
    const body = await (await get(res.headers.get('location') ?? '')).text();
    expect(body).toContain('Site adicionado. Instale a linha do script nas páginas de novo.com.br.');
  });

  it('endereço do traqueamento em outro domínio: modo sem_dns', async () => {
    const { post, calls } = setup();
    await post(ADD, { site: 'outro.com', hostname: 'track.terceiro.com' });
    expect(calls.add).toEqual([expect.objectContaining({ hostname: 'track.terceiro.com', mode: 'sem_dns' })]);
  });

  it('erros ao lado do campo, sem perder o que foi digitado; nada gravado', async () => {
    const { post, calls } = setup();
    const bad = await post(ADD, { site: 'nao é site', hostname: 't.ok.com' });
    expect(bad.status).toBe(422);
    const b1 = await bad.text();
    expect(b1).toContain('Informe o site do cliente, por exemplo cliente.com.br.');
    expect(b1).toContain('value="nao é site"');
    expect(b1).toContain('value="t.ok.com"');
    expect(b1).toContain('<details class="add-site" id="site-novo" open>');
    for (const hostname of ['localhost', '10.0.0.1', 'semponto', 'https://t.x.com']) {
      const r = await post(ADD, { site: 'novo.com', hostname });
      expect(r.status).toBe(422);
      expect(await r.text()).toContain('Use um domínio completo em minúsculas');
    }
    const taken = await post(ADD, { site: 'ocupado.com', hostname: 't.ocupado.com' });
    expect(await taken.text()).toContain('O domínio t.ocupado.com já está em uso.');
    const own = await post(ADD, { site: 'segundo.com.br', hostname: 't.segundo.com.br' });
    expect(await own.text()).toContain('O domínio t.segundo.com.br já está em uso.');
    const evil = await (await post(ADD, { site: EVIL, hostname: EVIL })).text();
    expect(evil).not.toContain('<script>alert(1)');
    expect(evil).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(calls.add).toEqual([]);
  });

  it('no máximo 10 sites', async () => {
    const ten = Array.from({ length: 10 }, (_, i) => ({ hostname: `t.s${i}.com`, mode: 'completo' as const, allowedOrigins: [`https://s${i}.com`] }));
    const { post, calls } = setup(ten);
    const res = await post(ADD, { site: 'novo.com', hostname: '' });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('No máximo 10 sites por cliente.');
    expect(calls.add).toEqual([]);
  });
});

describe('Instalação: remover site', () => {
  it('remove pelo par (cliente da URL, hostname); não republica', async () => {
    const { post, get, calls } = setup();
    const res = await post(removeUrl('t.segundo.com.br'), {});
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${INST}?msg=site-removido`);
    expect(calls.remove).toEqual([[CLIENT, 't.segundo.com.br']]);
    expect(calls.publish).toEqual([]);
    expect(await (await get(`${INST}?msg=site-removido`)).text()).toContain('Site removido.');
  });

  it('principal: 422; de outro cliente, inválido ou cliente inexistente: 404; nada removido', async () => {
    const { post, calls } = setup();
    const p = await post(removeUrl('motor.exemplo.com.br'), {});
    expect(p.status).toBe(422);
    expect(await p.text()).toContain('O site principal não pode ser removido.');
    expect((await post(removeUrl('t.outro-cliente.com'), {})).status).toBe(404);
    expect((await post(removeUrl('localhost'), {})).status).toBe(404);
    expect((await post(`/clientes/${OTHER_CLIENT}/instalacao/sites/t.segundo.com.br/remover`, {})).status).toBe(404);
    expect(calls.remove).toEqual([]);
  });
});

describe('Sites: segurança', () => {
  it('POST sem Origin ou de outra origem: 403; sem sessão vai para /entrar; não membro: 403', async () => {
    const { post, calls } = setup();
    for (const path of [ADD, removeUrl('t.segundo.com.br')]) {
      expect((await post(path, { site: 'novo.com' }, {})).status).toBe(403);
      expect((await post(path, { site: 'novo.com' }, { origin: 'https://mal.example' })).status).toBe(403);
      const anon = await post(path, { site: 'novo.com' }, { origin: ORIGIN }, 'NADA');
      expect(anon.status).toBe(302);
      expect(anon.headers.get('location')).toBe('/entrar');
      expect((await post(path, { site: 'novo.com' }, { origin: ORIGIN }, 'AT2')).status).toBe(403);
    }
    expect(calls.add).toEqual([]);
    expect(calls.remove).toEqual([]);
  });
});

describe('Sites: resto do painel', () => {
  it('Acompanhamento: com mais de um site a página vem como dominio/caminho; com um só, só o caminho', async () => {
    const multi = await (await setup().get(`/clientes/${CLIENT}/acompanhamento`)).text();
    expect(multi).toContain('<td class="pag">segundo.com.br/contato</td>');
    const one = await (await setup([PRINCIPAL]).get(`/clientes/${CLIENT}/acompanhamento`)).text();
    expect(one).toContain('<td class="pag">/contato</td>');
  });

  it('Configurar com IA: domínios de todos os sites (o principal primeiro), sem a página de teste', () => {
    expect(siteDomains(detail([PRINCIPAL, SEGUNDO]), ['teste.test'])).toEqual(['exemplo.com.br', 'segundo.com.br']);
    expect(siteDomains({ allowedOrigins: PRINCIPAL.allowedOrigins }, ['teste.test'])).toEqual(['exemplo.com.br']);
  });
});

describe('Instalação: trocar endereço de traqueamento', () => {
  const SEM_DNS: ClientSite = { hostname: 't-cli.gestor.com.br', mode: 'sem_dns', allowedOrigins: ['https://cli.com.br', 'https://www.cli.com.br', TEST_ORIGIN] };
  const NOVO: ClientSite = { hostname: 't.cli.com.br', mode: 'completo', allowedOrigins: SEM_DNS.allowedOrigins, replaces: SEM_DNS.hostname };
  const trocar = (h: string, s = '') => `${INST}/sites/${h}/trocar${s}`;

  it('cada site tem "Trocar endereço"; sugestão t.<site> quando está em Sem DNS, vazia em Completo; Automático e Completo explicados', async () => {
    const body = await (await setup([PRINCIPAL, SEM_DNS]).get(INST)).text();
    expect(body).toContain(`action="${trocar('motor.exemplo.com.br')}"`);
    expect(body).toContain(`action="${trocar('t-cli.gestor.com.br')}"`);
    expect(body).toContain('<summary>Trocar endereço</summary>');
    expect(body).toContain('Endereço novo do traqueamento');
    expect(body).toContain('name="hostname" required value="t.cli.com.br"');
    expect(body).toContain('name="hostname" required value=""');
    expect(body).toContain('Trocar para o endereço automático');
    expect(body).toContain('Opcional, fora do painel:');
    expect(body).toContain('pnpm dominio seguido do endereço novo');
    expect(body).not.toContain('CNAME:'); // modo CNAME não é oferecido
  });

  it('troca pendente: o par na lista, linha nova com Copiar, os 4 passos, Remover endereço antigo e Cancelar troca; não é outro site', async () => {
    const body = await (await setup([PRINCIPAL, SEM_DNS, NOVO]).get(INST)).text();
    expect(body).toContain('<b>Endereço novo: t.cli.com.br (Completo)</b>, aguardando a troca da linha no site.');
    expect(body).toContain('<code id="script-line-2-novo">&lt;script async src=&quot;https://t.cli.com.br/s.js&quot;&gt;&lt;/script&gt;</code>');
    expect(body).toContain('data-copy="script-line-2-novo"');
    expect(body).toContain('Opcional, fora do painel: ligue t.cli.com.br ao motor com o comando pnpm dominio t.cli.com.br');
    expect(body).not.toContain('Custom Domain');
    for (const t of ['Troque a linha no site', 'Abra o site e confira em', 'Remova o endereço antigo.']) expect(body).toContain(t);
    expect(body).toContain(`action="${trocar('t-cli.gestor.com.br', '/concluir')}"`);
    expect(body).toContain('Sim, remover endereço antigo');
    expect(body).toContain(`action="${trocar('t-cli.gestor.com.br', '/cancelar')}"`);
    // O endereço novo não vira um bloco nem um "Trocar endereço" próprio; o antigo perde Remover e Trocar.
    expect(body).not.toContain('script em t.cli.com.br');
    expect(body).not.toContain(`action="${trocar('t.cli.com.br')}"`);
    expect(body).not.toContain(`action="${trocar('t-cli.gestor.com.br')}"`);
    expect(body).not.toContain(`action="${removeUrl('t-cli.gestor.com.br')}"`);
    expect(body).toContain('<span>exemplo.com.br · cli.com.br</span>');
  });

  it('salvar: endereço novo com o modo calculado pelo domínio do site; não republica', async () => {
    const { post, get, calls } = setup([PRINCIPAL, SEM_DNS]);
    const res = await post(trocar('t-cli.gestor.com.br'), { hostname: ' T.Cli.com.br ' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${INST}?msg=troca-criada`);
    expect(calls.swap).toEqual([{ clientId: CLIENT, from: 't-cli.gestor.com.br', hostname: 't.cli.com.br', mode: 'completo' }]);
    await post(trocar('motor.exemplo.com.br'), { hostname: 't-exemplo.gestor.com.br' });
    expect(calls.swap[1]).toEqual({ clientId: CLIENT, from: 'motor.exemplo.com.br', hostname: 't-exemplo.gestor.com.br', mode: 'sem_dns' });
    expect(calls.publish).toEqual([]);
    expect(await (await get(`${INST}?msg=troca-criada`)).text()).toContain('Endereço novo criado. O antigo continua funcionando.');
  });

  it('erros: formato, igual ao atual, em uso, troca já pendente, a partir do endereço novo, limite; formulário aberto e escapado', async () => {
    const { post, calls } = setup([PRINCIPAL, SEM_DNS, NOVO]);
    const cases: Array<[string, string, string]> = [
      ['motor.exemplo.com.br', 'localhost', 'Use um domínio completo em minúsculas'],
      ['motor.exemplo.com.br', '', 'Informe o endereço novo'],
      ['motor.exemplo.com.br', 'motor.exemplo.com.br', 'O endereço novo é igual ao atual.'],
      ['motor.exemplo.com.br', 't.ocupado.com', 'O domínio t.ocupado.com já está em uso.'],
      ['motor.exemplo.com.br', 't.cli.com.br', 'O domínio t.cli.com.br já está em uso.'],
      ['t-cli.gestor.com.br', 't2.cli.com.br', 'Este site já tem uma troca de endereço pendente.'],
      ['t.cli.com.br', 't3.cli.com.br', 'Este endereço já é o novo de uma troca.'],
    ];
    for (const [from, hostname, msg] of cases) {
      const r = await post(trocar(from), { hostname });
      expect(r.status).toBe(422);
      expect(await r.text()).toContain(msg);
    }
    const evil = await (await post(trocar('motor.exemplo.com.br'), { hostname: EVIL })).text();
    expect(evil).toContain('<details class="troca-form" open>');
    expect(evil).not.toContain('<script>alert(1)');
    expect(evil).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    const ten = Array.from({ length: 10 }, (_, i) => ({ hostname: `t.s${i}.com`, mode: 'completo' as const, allowedOrigins: [`https://s${i}.com`] }));
    const full = await setup(ten).post(trocar('t.s1.com'), { hostname: 't2.s1.com' });
    expect(await full.text()).toContain('No máximo 10 endereços por cliente.');
    expect(calls.swap).toEqual([]);
  });

  it('cancelar e remover endereço antigo: pelo par (cliente da URL, site); remover antigo só com troca pendente', async () => {
    const { post, calls } = setup([PRINCIPAL, SEM_DNS, NOVO]);
    const c1 = await post(trocar('t-cli.gestor.com.br', '/cancelar'), {});
    expect(c1.headers.get('location')).toBe(`${INST}?msg=troca-cancelada`);
    expect(calls.cancel).toEqual([[CLIENT, 't-cli.gestor.com.br']]);
    const f1 = await post(trocar('t-cli.gestor.com.br', '/concluir'), {});
    expect(f1.headers.get('location')).toBe(`${INST}?msg=troca-concluida`);
    expect(calls.finish).toEqual([[CLIENT, 't-cli.gestor.com.br']]);
    const none = await post(trocar('motor.exemplo.com.br', '/concluir'), {});
    expect(none.status).toBe(422);
    expect(await none.text()).toContain('A troca foi cancelada ou já concluída. Recarregue a página.');
    expect(calls.finish).toHaveLength(1);
  });

  it('duas abas: o banco não apagou (troca cancelada ou concluída na outra): a tela pede para recarregar', async () => {
    const gone = 'A troca foi cancelada ou já concluída. Recarregue a página.';
    const fail = async () => ({ ok: false as const, message: gone });
    const { post } = setup([PRINCIPAL, SEM_DNS, NOVO], { finishSwap: fail, cancelSwap: fail });
    for (const s of ['/concluir', '/cancelar']) {
      const r = await post(trocar('t-cli.gestor.com.br', s), {});
      expect(r.status).toBe(422);
      expect(await r.text()).toContain(gone);
    }
  });

  it('principal em troca: remover o antigo é permitido (o novo assume como principal)', async () => {
    const novoPrincipal: ClientSite = { hostname: 't.exemplo.com.br', mode: 'completo', allowedOrigins: PRINCIPAL.allowedOrigins, replaces: PRINCIPAL.hostname };
    const { post, get, calls } = setup([PRINCIPAL, novoPrincipal, SEGUNDO]);
    const body = await (await get(INST)).text();
    expect(body).toContain('<b>Endereço novo: t.exemplo.com.br (Completo)</b>');
    expect(body).toContain('<code id="script-line-novo">');
    expect((await post(trocar('motor.exemplo.com.br', '/concluir'), {})).status).toBe(302);
    expect(calls.finish).toEqual([[CLIENT, 'motor.exemplo.com.br']]);
  });

  it('segurança: outro cliente, site de outro cliente, hostname inválido = 404; Origin, sessão, membro e corpo grande', async () => {
    const { post, calls } = setup([PRINCIPAL, SEM_DNS, NOVO]);
    for (const suffix of ['', '/cancelar', '/concluir']) {
      expect((await post(`/clientes/${OTHER_CLIENT}/instalacao/sites/t-cli.gestor.com.br/trocar${suffix}`, { hostname: 't.x.com' })).status).toBe(404);
      expect((await post(trocar('t.outro-cliente.com', suffix), { hostname: 't.x.com' })).status).toBe(404);
      expect((await post(trocar('localhost', suffix), { hostname: 't.x.com' })).status).toBe(404);
      const path = trocar('t-cli.gestor.com.br', suffix);
      expect((await post(path, { hostname: 't.x.com' }, {})).status).toBe(403);
      expect((await post(path, { hostname: 't.x.com' }, { origin: 'https://mal.example' })).status).toBe(403);
      const anon = await post(path, { hostname: 't.x.com' }, { origin: ORIGIN }, 'NADA');
      expect(anon.status).toBe(302);
      expect(anon.headers.get('location')).toBe('/entrar');
      expect((await post(path, { hostname: 't.x.com' }, { origin: ORIGIN }, 'AT2')).status).toBe(403);
      expect((await post(path, { hostname: 'x'.repeat(10_000) })).status).toBe(413);
    }
    expect((await post(ADD, { site: 'x'.repeat(10_000) })).status).toBe(413);
    expect(calls).toMatchObject({ swap: [], cancel: [], finish: [], add: [] });
  });

  it('Acompanhamento: o endereço novo de uma troca não conta como outro site', async () => {
    const one = await (await setup([PRINCIPAL, { ...NOVO, allowedOrigins: PRINCIPAL.allowedOrigins, replaces: PRINCIPAL.hostname }]).get(`/clientes/${CLIENT}/acompanhamento`)).text();
    expect(one).toContain('<td class="pag">/contato</td>');
  });
});

describe('Instalação: endereço automático', () => {
  const AUTO: ClientSite = { hostname: 'abc123def456@auto', mode: 'sem_dns', allowedOrigins: ['https://auto.com.br', 'https://www.auto.com.br', TEST_ORIGIN] };
  const AUTO2: ClientSite = { hostname: 'zzz999yyy888@auto', mode: 'sem_dns', allowedOrigins: ['https://loja.com', 'https://www.loja.com', TEST_ORIGIN] };
  const trocar = (h: string, s = '') => `${INST}/sites/${h}/trocar${s}`;

  it('linha no endereço do motor com a chave; nada de DNS; cabeçalho sem a chave', async () => {
    const body = await (await setup([AUTO, AUTO2]).get(INST)).text();
    expect(body).toContain('&lt;script async src=&quot;https://t.motor.test/s.js?c=abc123def456&quot;&gt;&lt;/script&gt;');
    expect(body).toContain('&lt;script async src=&quot;https://t.motor.test/s.js?c=zzz999yyy888&quot;&gt;&lt;/script&gt;');
    expect(body).toContain('Nada a configurar no DNS: cole a linha e pronto.');
    expect(body).toContain('Medição sem cookies do servidor: no Safari pode durar menos. Para o modo Completo, use Trocar endereço quando o domínio do cliente estiver na Cloudflare de quem instalou o sistema.');
    expect(body).toContain('script em endereço automático');
    expect(body).not.toContain('@auto</span>');
    // Automático -> Completo: sugere t.<site>; não oferece "trocar para o automático" a quem já é.
    expect(body).toContain('name="hostname" required value="t.auto.com.br"');
    expect(body).not.toContain('Trocar para o endereço automático');
    expect(body).toContain(`action="${trocar('abc123def456@auto')}"`);
  });

  it('recém-criado: os 3 passos e a linha no topo, tudo dentro do painel', async () => {
    const body = await (await setup([AUTO]).get(`${INST}?msg=criado`)).text();
    for (const t of ['Copie a linha abaixo.', 'Cole no cabeçalho do site do cliente (antes de &lt;/head&gt;), em todas as páginas.', 'Abra o site e volte aqui: a Visita aparece em']) expect(body).toContain(t);
    expect(body).toContain('id="script-line-pronto"');
    expect(body).not.toMatch(/Cloudflare →|wrangler/);
    const sem = await (await setup([AUTO]).get(INST)).text();
    expect(sem).not.toContain('script-line-pronto');
  });

  it('trocar: automático -> Completo e Completo -> automático', async () => {
    const a = setup([AUTO, PRINCIPAL]);
    expect((await a.post(trocar('abc123def456@auto'), { hostname: 't.auto.com.br' })).status).toBe(302);
    expect(a.calls.swap).toEqual([{ clientId: CLIENT, from: 'abc123def456@auto', hostname: 't.auto.com.br', mode: 'completo' }]);
    expect((await a.post(trocar('motor.exemplo.com.br'), { destino: 'auto' })).status).toBe(302);
    expect(a.calls.swap[1]).toEqual({ clientId: CLIENT, from: 'motor.exemplo.com.br', hostname: expect.stringMatching(/^[a-z0-9]{12}@auto$/), mode: 'sem_dns' });
    // Já automático: não troca para outro automático.
    const r = await a.post(trocar('abc123def456@auto'), { destino: 'auto' });
    expect(r.status).toBe(422);
    expect(await r.text()).toContain('Este site já usa o endereço automático.');
  });

  it('troca pendente para o automático: linha nova com a chave, sem passo fora do painel', async () => {
    const NOVO: ClientSite = { hostname: 'kkk111kkk222@auto', mode: 'sem_dns', allowedOrigins: PRINCIPAL.allowedOrigins, replaces: PRINCIPAL.hostname };
    const body = await (await setup([PRINCIPAL, NOVO]).get(INST)).text();
    expect(body).toContain('<b>Endereço novo: automático</b>');
    expect(body).toContain('https://t.motor.test/s.js?c=kkk111kkk222');
    expect(body).not.toContain('Opcional, fora do painel: na Cloudflare');
  });

  it('remover um site automático (não principal)', async () => {
    const { post, calls } = setup([PRINCIPAL, AUTO]);
    expect((await post(removeUrl('abc123def456@auto'), {})).status).toBe(302);
    expect(calls.remove).toEqual([[CLIENT, 'abc123def456@auto']]);
  });
});
