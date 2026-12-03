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

function setup(sites: ClientSite[] = [PRINCIPAL, SEGUNDO]) {
  const calls = { add: [] as unknown[], remove: [] as unknown[], publish: [] as unknown[] };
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
      async republish(input) {
        calls.publish.push(input);
        return { ok: true, version: 4 };
      },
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
    expect(proprio).not.toContain('pnpm dominio');
  });

  it('um site só: cabeçalho como antes e sem Remover', async () => {
    const body = await (await setup([PRINCIPAL]).get(INST)).text();
    expect(body).toContain('<span>exemplo.com.br</span><span>Script em motor.exemplo.com.br</span>');
    expect(body).not.toContain('/remover"');
  });
});

describe('Instalação: adicionar site', () => {
  it('site válido: endereço t.<site>, modo completo e as origens do cadastro; não republica', async () => {
    const { post, get, calls } = setup();
    const res = await post(ADD, { site: 'https://www.Novo.com.br/', hostname: '' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${INST}?msg=site&s=novo.com.br`);
    expect(calls.add).toEqual([
      { clientId: CLIENT, hostname: 't.novo.com.br', mode: 'completo', allowedOrigins: ['https://novo.com.br', 'https://www.novo.com.br', TEST_ORIGIN] },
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
    const own = await post(ADD, { site: 'segundo.com.br', hostname: '' });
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
