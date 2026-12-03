import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONSENT } from '@tk/core';
import type { CollectResponse } from '@tk/core';
import { __resetCachesForTests, resolveClient } from '../src/clients';
import { __resetRateLimitForTests, handleCollect } from '../src/collect';
import type { DispatchFn, EnrichContext, EnrichFn } from '../src/collect';
import type { Env } from '../src/env';
import { route } from '../src/router';
import { clientScopedVisitorId, upsertVisitor } from '../src/visitors';
import { clientFixture, makeFakeDb, mergeTables } from './helpers/fake-db';
import type { FakeDb } from './helpers/fake-db';

const env = {} as Env;
const NOW = 1763460000000;
const HOST = 't.a.com.br';
const ORIGIN = 'https://www.a.com.br';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
const E1 = '123e4567-e89b-42d3-a456-426614174000';
const E2 = '123e4567-e89b-42d3-a456-426614174001';
const V = '0b6c1d3e-8f2a-4c5b-9d7e-1a2b3c4d5e6f';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ATTRS = 'Domain=a.com.br; Path=/; Max-Age=34560000; Secure; SameSite=Lax';

const EVENTS = [
  {
    key: 'page_view',
    label: 'Visualização',
    kind: 'standard',
    trigger: { type: 'page_view' },
    conditions: [],
    destinations: { meta: { enabled: true, event_name: 'PageView' } },
  },
  {
    key: 'lead',
    label: 'Lead',
    kind: 'standard',
    trigger: { type: 'form_submit', form_selector: '#f' },
    conditions: [],
    destinations: { meta: { enabled: true, event_name: 'Lead' } },
  },
];

type Setup = {
  db: FakeDb;
  enrich: ReturnType<typeof vi.fn<EnrichFn>>;
  dispatch: ReturnType<typeof vi.fn<DispatchFn>>;
  deps: Parameters<typeof handleCollect>[3];
};

function setup(mode: 'completo' | 'cname' | 'sem_dns' = 'completo'): Setup {
  const db = makeFakeDb(
    mergeTables(
      clientFixture({ id: 'cli-a', hostname: HOST, pixel: '111', origins: [ORIGIN], mode, events: EVENTS }),
      clientFixture({ id: 'cli-b', hostname: 't.b.com', pixel: '222', origins: ['https://www.b.com'], events: EVENTS }),
    ),
  );
  let nextId = 1;
  const enrich = vi.fn<EnrichFn>(async (_db, client, wire, c) => ({
    event: {
      client_id: client.client_id,
      event_id: wire.event_id,
      event_name: wire.key,
      event_time: Math.floor(wire.time / 1000),
      source: 'web',
      visitor_id: c.vid,
      utm: {},
      click_ids: {},
      user: {},
      consent: DEFAULT_CONSENT,
    },
    deliveryIds: [nextId++],
  }));
  const dispatch = vi.fn<DispatchFn>(async () => {});
  return { db, enrich, dispatch, deps: { db, now: () => NOW, enrichAndQueue: enrich, dispatchNow: dispatch, rand: () => 1234567890 } };
}

function makeCtx() {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => void pending.push(p),
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
  return { ctx, pending, settle: () => Promise.all(pending) };
}

const wire = (over: Record<string, unknown> = {}) => ({
  event_id: E1,
  key: 'page_view',
  time: NOW,
  url: 'https://www.a.com.br/p?fbclid=AbC&gclid=Cj0K&utm_source=meta',
  ...over,
});
const payload = (over: Record<string, unknown> = {}, events: unknown[] = [wire()]) => ({ v: 1, events, ...over });

function post(body: unknown, headers: Record<string, string> = {}, init: { host?: string; cf?: Record<string, unknown> } = {}): Request {
  const h: Record<string, string> = {
    origin: ORIGIN,
    'content-type': 'text/plain;charset=UTF-8',
    'user-agent': UA,
    'cf-connecting-ip': '203.0.113.7',
    ...headers,
  };
  for (const [k, v] of Object.entries(h)) if (v === '') delete h[k];
  return new Request(`https://${init.host ?? HOST}/c`, {
    method: 'POST',
    headers: h,
    body: typeof body === 'string' ? body : JSON.stringify(body),
    ...(init.cf ? { cf: init.cf } : {}),
  } as RequestInit);
}

async function collect(s: Setup, req: Request) {
  const c = makeCtx();
  const res = await handleCollect(req, env, c.ctx, s.deps);
  await c.settle();
  return { res, ...c };
}

beforeEach(() => {
  __resetCachesForTests();
  __resetRateLimitForTests();
});
afterEach(() => vi.restoreAllMocks());

describe('handleCollect: rejeições', () => {
  it('rejects_unregistered_origin_403_and_writes_nothing', async () => {
    const s = setup();
    const { res, pending } = await collect(s, post(payload(), { origin: 'https://copiador.com' }));
    expect(res.status).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(pending).toHaveLength(0);
    expect(s.db.writes).toEqual([]);
    expect(s.enrich).not.toHaveBeenCalled();
    expect(s.dispatch).not.toHaveBeenCalled();
  });

  it('origin_of_another_client_403', async () => {
    const s = setup();
    const { res } = await collect(s, post(payload(), { origin: 'https://www.b.com' }));
    expect(res.status).toBe(403);
    expect(s.db.writes).toEqual([]);
  });

  it('missing_origin_403', async () => {
    const s = setup();
    const { res } = await collect(s, post(payload(), { origin: '' }));
    expect(res.status).toBe(403);
    expect(s.db.writes).toEqual([]);
  });

  it('unknown_host_404', async () => {
    const s = setup();
    const { res, pending } = await collect(s, post(payload(), {}, { host: 't.desconhecido.com' }));
    expect(res.status).toBe(404);
    expect(pending).toHaveLength(0);
    expect(s.db.writes).toEqual([]);
  });

  it('invalid_body_400', async () => {
    const s = setup();
    for (const body of ['não é json', '{"v":2,"events":[]}', JSON.stringify(payload({}, [wire({ event_id: 'abc' })]))]) {
      const { res, pending } = await collect(s, post(body));
      expect(res.status).toBe(400);
      expect(pending).toHaveLength(0);
    }
    expect(s.db.writes).toEqual([]);
  });

  it('body_over_64kb_413', async () => {
    const s = setup();
    const big = JSON.stringify(payload({ pad: 'x'.repeat(65 * 1024) }));
    const { res } = await collect(s, post(big));
    expect(res.status).toBe(413);
    expect(s.db.writes).toEqual([]);
  });

  it('bot_ua_204_without_insert', async () => {
    const s = setup();
    for (const ua of ['Googlebot/2.1', 'Mozilla/5.0 HeadlessChrome/120', 'Chrome-Lighthouse', 'SomeCrawler', 'spider']) {
      const { res, pending } = await collect(s, post(payload(), { 'user-agent': ua }));
      expect(res.status).toBe(204);
      expect(res.headers.getSetCookie()).toEqual([]);
      expect(pending).toHaveLength(0);
    }
    expect(s.db.writes).toEqual([]);
  });

  it('rate_limit_per_ip_429', async () => {
    const s = setup();
    const ctx = makeCtx().ctx;
    for (let i = 0; i < 120; i++) {
      const res = await handleCollect(post(payload(), { 'cf-connecting-ip': '198.51.100.1' }), env, ctx, s.deps);
      expect(res.status).toBe(200);
    }
    const c = makeCtx();
    const blocked = await handleCollect(post(payload(), { 'cf-connecting-ip': '198.51.100.1' }), env, c.ctx, s.deps);
    expect(blocked.status).toBe(429);
    expect(c.pending).toHaveLength(0);
    const other = await handleCollect(post(payload(), { 'cf-connecting-ip': '198.51.100.2' }), env, ctx, s.deps);
    expect(other.status).toBe(200);
    // janela seguinte libera o mesmo IP
    const later = await handleCollect(post(payload(), { 'cf-connecting-ip': '198.51.100.1' }), env, ctx, { ...s.deps, now: () => NOW + 60_000 });
    expect(later.status).toBe(200);
  });
});

describe('handleCollect: cookies do servidor', () => {
  it('first_visit_sets_server_cookies', async () => {
    const s = setup();
    const { res } = await collect(s, post(payload()));
    expect(res.status).toBe(200);
    const body = (await res.json()) as CollectResponse;
    expect(body.vid).toMatch(UUID_RE);
    expect(body.cfg).toBeUndefined();
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const cookies = res.headers.getSetCookie();
    expect(cookies).toEqual([
      `tk_vid=${body.vid}; ${ATTRS}`,
      `_fbp=fb.1.1763460000000.1234567890; ${ATTRS}`,
      `_fbc=fb.1.1763460000000.AbC; ${ATTRS}`,
      `_ga=GA1.1.1234567890.1763460000; ${ATTRS}`,
      `_gcl_aw=GCL.1763460000.Cj0K; ${ATTRS}`,
    ]);
    expect(cookies.every((c) => !/httponly/i.test(c))).toBe(true);
    expect(cookies[1]).toMatch(/^_fbp=fb\.1\.1763460000000\.\d{10};/);
  });

  it('returning_visit_keeps_ids', async () => {
    const s = setup();
    const { res } = await collect(s, post(payload(), { cookie: `tk_vid=${V}; _fbp=fb.1.1.123; _fbc=fb.1.1.AbC` }));
    expect(((await res.json()) as CollectResponse).vid).toBe(V);
    const cookies = res.headers.getSetCookie();
    expect(cookies).toContain(`tk_vid=${V}; ${ATTRS}`);
    expect(cookies).toContain(`_fbp=fb.1.1.123; ${ATTRS}`);
    expect(cookies).toContain(`_fbc=fb.1.1.AbC; ${ATTRS}`);
    expect(s.enrich.mock.calls[0]?.[3].state.fbc).toBe('fb.1.1.AbC');
  });

  it('new_fbclid_replaces_fbc', async () => {
    const s = setup();
    const req = post(payload({}, [wire({ url: 'https://www.a.com.br/p?fbclid=XyZ' })]), { cookie: `tk_vid=${V}; _fbp=fb.1.1.123; _fbc=fb.1.1.AbC` });
    const { res } = await collect(s, req);
    expect(res.headers.getSetCookie()).toContain(`_fbc=fb.1.${NOW}.XyZ; ${ATTRS}`);
  });

  it('sem_dns_uses_body_cookies_and_sets_none', async () => {
    const s = setup('sem_dns');
    const body = payload({ vid: V, fbp: 'fb.1.5.555', fbc: 'fb.1.5.Body', ga: 'GA1.1.777.888' }, [wire({ url: 'https://www.a.com.br/p' })]);
    const { res } = await collect(s, post(body));
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(((await res.json()) as CollectResponse).vid).toBe(V);
    const state = s.enrich.mock.calls[0]?.[3].state;
    expect(state).toEqual({ vid: V, fbp: 'fb.1.5.555', fbc: 'fb.1.5.Body', ga: 'GA1.1.777.888' });
  });

  it('server_cookie_vid_beats_body_vid', async () => {
    const s = setup();
    const { res } = await collect(s, post(payload({ vid: E2 }), { cookie: `tk_vid=${V}` }));
    expect(((await res.json()) as CollectResponse).vid).toBe(V);
  });
});

describe('handleCollect: gravação', () => {
  it('claims_event_rows_with_empty_payload_and_navigation_flag', async () => {
    const s = setup();
    const events = [wire(), wire({ event_id: E2, key: 'lead' })];
    await collect(s, post(payload({}, events), { cookie: `tk_vid=${V}` }));
    const rows = s.db.tables.events ?? [];
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.event_id === E1)).toMatchObject({
      client_id: 'cli-a',
      event_name: 'page_view',
      event_time: new Date(NOW).toISOString(),
      source: 'web',
      visitor_id: V,
      is_navigation: true,
      payload: {},
    });
    expect(rows.find((r) => r.event_id === E2)?.is_navigation).toBe(false);
    expect(s.dispatch).toHaveBeenCalledTimes(1);
    expect(s.dispatch.mock.calls[0]?.[1]).toEqual([1, 2]);
    const budget = s.dispatch.mock.calls[0]?.[4];
    // 45 − 1 (resolveClient: uma chamada) = 44; a coleta já gastou: visitante 3, reserva 1, 2 eventos × 4
    expect(budget?.remaining).toBe(44 - 3 - 1 - 2 * 4);
  });

  it('duplicate_event_id_inserted_once', async () => {
    const s = setup();
    await collect(s, post(payload()));
    await collect(s, post(payload()));
    expect((s.db.tables.events ?? []).filter((r) => r.event_id === E1)).toHaveLength(1);
    expect(s.enrich).toHaveBeenCalledTimes(1);
    expect(s.dispatch).toHaveBeenCalledTimes(1);
  });

  it('duplicate_event_id_in_same_batch_enriched_once', async () => {
    const s = setup();
    const E9 = '123e4567-e89b-42d3-a456-426614174009';
    await collect(s, post(payload({}, [wire({ event_id: E9 }), wire({ event_id: E9.toUpperCase() })])));
    expect((s.db.tables.events ?? []).filter((r) => String(r.event_id).toLowerCase() === E9)).toHaveLength(1);
    expect(s.enrich).toHaveBeenCalledTimes(1);
    expect(s.enrich.mock.calls[0]?.[2].event_id).toBe(E9);
  });

  it('same_event_id_in_two_clients_is_kept_apart', async () => {
    const s = setup();
    await collect(s, post(payload()));
    await collect(s, post(payload({}, [wire({ url: 'https://www.b.com/' })]), { origin: 'https://www.b.com' }, { host: 't.b.com' }));
    const rows = s.db.tables.events ?? [];
    expect(rows.map((r) => r.client_id).sort()).toEqual(['cli-a', 'cli-b']);
    expect(s.enrich.mock.calls.map((c) => c[1].client_id)).toEqual(['cli-a', 'cli-b']);
  });

  it('two_sites_same_client_each_hostname_own_origins_and_mode', async () => {
    // Vários sites no mesmo cliente: uma linha de client_hostnames por site (aqui o segundo é sem_dns).
    const s = setup();
    s.db.tables.client_hostnames?.push({ hostname: 't.c.com', client_id: 'cli-a', mode: 'sem_dns', allowed_origins: ['https://c.com'] });
    const fromC = (origin: string, host: string, id = E1) => post(payload({}, [wire({ event_id: id, url: `${origin}/contato` })]), { origin }, { host });
    // Cada hostname aceita só as próprias origens.
    expect((await collect(s, fromC('https://c.com', HOST))).res.status).toBe(403);
    expect((await collect(s, fromC(ORIGIN, 't.c.com'))).res.status).toBe(403);
    expect(s.db.writes).toEqual([]);
    const second = await collect(s, fromC('https://c.com', 't.c.com', E2));
    expect(second.res.status).toBe(200);
    expect(second.res.headers.get('access-control-allow-origin')).toBe('https://c.com');
    expect(second.res.headers.getSetCookie()).toEqual([]); // modo da própria linha (sem_dns)
    const first = await collect(s, post(payload()));
    expect(first.res.status).toBe(200);
    expect(first.res.headers.getSetCookie().length).toBeGreaterThan(0); // completo
    // Os dois sites gravam no mesmo cliente.
    expect((s.db.tables.events ?? []).map((r) => [r.event_id, r.client_id])).toEqual([
      [E2, 'cli-a'],
      [E1, 'cli-a'],
    ]);
  });

  it('address_swap_old_and_new_hostname_work_together_same_client_each_own_mode', async () => {
    // Troca de endereço: o site começou em Sem DNS (t-a.gestor.com) e ganhou o endereço novo t.a.com.br
    // (Completo), ligado ao antigo. Enquanto a linha do site não é trocada, os dois recebem eventos.
    const s = setup();
    const OLD = 't-a.gestor.com';
    s.db.tables.client_hostnames?.push({ hostname: OLD, client_id: 'cli-a', mode: 'sem_dns', allowed_origins: [ORIGIN] });
    const novo = s.db.tables.client_hostnames?.find((r) => r.hostname === HOST);
    if (novo) novo.replaces = OLD;
    const viaOld = await collect(s, post(payload({ vid: V }, [wire({ event_id: E1 })]), {}, { host: OLD }));
    expect(viaOld.res.status).toBe(200);
    expect(viaOld.res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(viaOld.res.headers.getSetCookie()).toEqual([]); // sem_dns: nada de cookie pelo servidor
    const viaNew = await collect(s, post(payload({}, [wire({ event_id: E2 })]), { cookie: `tk_vid=${V}` }));
    expect(viaNew.res.status).toBe(200);
    expect(viaNew.res.headers.getSetCookie()).toContain(`tk_vid=${V}; ${ATTRS}`); // completo: cookie no domínio do site
    expect((s.db.tables.events ?? []).map((r) => [r.event_id, r.client_id, r.visitor_id])).toEqual([
      [E1, 'cli-a', V],
      [E2, 'cli-a', V],
    ]);
  });

  it('responds_before_dispatch', async () => {
    const s = setup();
    let release!: () => void;
    s.dispatch.mockImplementation(() => new Promise<void>((r) => (release = r)));
    const c = makeCtx();
    const res = await handleCollect(post(payload()), env, c.ctx, s.deps);
    expect(res.status).toBe(200);
    expect(c.pending).toHaveLength(1);
    let settled = false;
    void c.pending[0]?.then(() => (settled = true));
    await vi.waitFor(() => expect(s.dispatch).toHaveBeenCalledTimes(1));
    expect(settled).toBe(false);
    release();
    await c.settle();
    expect(settled).toBe(true);
  });

  it('passes_context_to_enrich', async () => {
    const s = setup();
    const cf = { country: 'BR', region: 'São Paulo', city: 'São Paulo' };
    await collect(s, post(payload({}, [wire(), wire({ event_id: E2, key: 'lead', url: 'https://www.a.com.br/obrigado' })]), {}, { cf }));
    expect(s.enrich).toHaveBeenCalledTimes(2);
    const c = s.enrich.mock.calls[1]?.[3] as EnrichContext;
    expect(c.ip).toBe('203.0.113.7');
    expect(c.ua).toBe(UA);
    expect(c.geo).toEqual(cf);
    expect(c.nowMs).toBe(NOW);
    expect(c.env).toBe(env);
    // atribuição vem da URL do primeiro evento do lote
    expect(c.attribution).toEqual({ utm: { source: 'meta' }, click_ids: { fbclid: 'AbC', gclid: 'Cj0K' } });
    expect(c.vid).toBe(c.state.vid);
  });

  it('geo_state_uses_region_name_in_br_and_region_code_elsewhere', async () => {
    const geoOf = async (cf: Record<string, unknown>) => {
      const s = setup();
      await collect(s, post(payload(), {}, { cf }));
      return s.enrich.mock.calls[0]?.[3].geo;
    };
    expect(await geoOf({ country: 'BR', region: 'São Paulo', regionCode: 'SP', city: 'São Paulo' })).toEqual({ country: 'BR', region: 'São Paulo', city: 'São Paulo' });
    expect(await geoOf({ country: 'US', region: 'California', regionCode: 'CA', city: 'Los Angeles' })).toEqual({ country: 'US', region: 'ca', city: 'Los Angeles' });
    // fora do Brasil sem código de 2 letras: sem estado (o nome não serve para o st)
    expect(await geoOf({ country: 'PT', region: 'Lisbon', regionCode: '11', city: 'Lisboa' })).toEqual({ country: 'PT', city: 'Lisboa' });
    expect(await geoOf({ country: 'US', region: 'California' })).toEqual({ country: 'US' });
  });

  it('upserts_visitor_in_background', async () => {
    const s = setup();
    await collect(s, post(payload(), { cookie: `tk_vid=${V}` }));
    expect(s.db.tables.visitors).toEqual([
      expect.objectContaining({ id: V, client_id: 'cli-a', ip: '203.0.113.7', user_agent: UA, fbc: 'fb.1.1763460000000.AbC', ga_client_id: '1234567890.1763460000' }),
    ]);
  });

  it('stores_ga_session_id_and_last_page_url_on_visitor', async () => {
    const s = setup();
    const events = [wire(), wire({ event_id: E2, key: 'lead', url: 'https://www.a.com.br/obrigado' })];
    await collect(s, post(payload({ ga_sid: '1764683000' }, events), { cookie: `tk_vid=${V}` }));
    expect(s.db.tables.visitors?.[0]).toMatchObject({ ga_session_id: '1764683000', last_page_url: 'https://www.a.com.br/obrigado' });
    expect(s.enrich.mock.calls[0]![3].gaSessionId).toBe('1764683000');
  });

  it('ignores_malformed_ga_sid', async () => {
    const s = setup();
    await collect(s, post(payload({ ga_sid: 'abc' }), { cookie: `tk_vid=${V}` }));
    expect(s.db.tables.visitors?.[0]).not.toHaveProperty('ga_session_id');
  });

  it('foreign_vid_is_replaced_by_client_scoped_id_in_background', async () => {
    const s = setup();
    const foreign = { id: V, client_id: 'cli-b', fbp: 'fb.1.9.999' };
    (s.db.tables.visitors ??= []).push({ ...foreign });
    const first = await collect(s, post(payload(), { cookie: `tk_vid=${V}` }));
    const second = await collect(s, post(payload({}, [wire({ event_id: E2, key: 'lead' })]), { cookie: `tk_vid=${V}` }));
    // o navegador segue com o seu vid; latência e cookie inalterados
    expect(((await first.res.json()) as CollectResponse).vid).toBe(V);
    expect(second.res.headers.getSetCookie()).toContain(`tk_vid=${V}; ${ATTRS}`);
    const rows = s.db.tables.events ?? [];
    expect(rows).toHaveLength(2);
    const scoped = rows[0]?.visitor_id;
    expect(scoped).not.toBe(V);
    expect(rows[1]?.visitor_id).toBe(scoped);
    expect(s.db.tables.visitors?.filter((r) => r.client_id === 'cli-a').map((r) => r.id)).toEqual([scoped]);
    expect(s.db.tables.visitors?.find((r) => r.id === V)).toEqual(foreign);
    for (const call of s.enrich.mock.calls) {
      expect(call[3].vid).toBe(scoped);
      expect(call[3].state.vid).toBe(scoped);
    }
  });

  it('visitor_failure_stops_background_without_claiming', async () => {
    const s = setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resolveClient(HOST, s.db, NOW);
    const from = s.db.from.bind(s.db);
    s.db.from = (t) => {
      if (t === 'visitors') throw new Error('db fora');
      return from(t);
    };
    const { res } = await collect(s, post(payload()));
    expect(res.status).toBe(200);
    expect(s.db.tables.events ?? []).toEqual([]);
    expect(s.enrich).not.toHaveBeenCalled();
  });

  it('background_failure_is_swallowed_without_logging_data', async () => {
    const s = setup();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    s.enrich.mockImplementationOnce(async () => {
      throw new Error('falhou com test@example.com');
    });
    const events = [wire({ user: { em: 'test@example.com' } }), wire({ event_id: E2, key: 'lead' })];
    const { res } = await collect(s, post(payload({}, events)));
    expect(res.status).toBe(200);
    expect(s.dispatch).toHaveBeenCalledTimes(1); // o outro evento segue
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).not.toContain('test@example.com');
    expect(logged).not.toContain('falhou');
    expect(log.mock.calls).toEqual([['collect: enrich_failed']]); // código fixo, um por evento que falhou
  });

  it('db_failure_never_escapes_waitUntil', async () => {
    const s = setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resolveClient(HOST, s.db, NOW); // aquece o cache antes de quebrar o banco
    s.db.from = () => {
      throw new Error('db fora');
    };
    const { res, pending } = await collect(s, post(payload()));
    expect(res.status).toBe(200);
    await expect(Promise.all(pending)).resolves.toBeDefined();
    expect(s.enrich).not.toHaveBeenCalled();
  });

  it('returns_cfg_only_when_requested', async () => {
    const s = setup();
    const without = (await (await collect(s, post(payload()))).res.json()) as CollectResponse;
    expect(without.cfg).toBeUndefined();
    const withCfg = (await (await collect(s, post(payload({ want_cfg: true })))).res.json()) as CollectResponse;
    expect(withCfg.cfg?.client_id).toBe('cli-a');
    expect(withCfg.cfg?.meta?.pixel_id).toBe('111');
  });

  it('router_post_c_reaches_collect', async () => {
    const s = setup();
    const c = makeCtx();
    const res = await route(post(payload()), env, c.ctx, { db: s.db, now: () => NOW });
    await c.settle();
    expect(res.status).toBe(200);
    expect((s.db.tables.events ?? []).length).toBe(1);
  });
});

describe('upsertVisitor', () => {
  const DAY = 86_400_000;
  const state = { vid: V, fbp: 'fb.1.1.123', fbc: 'fb.1.1.AbC', ga: 'GA1.1.111.222' };
  const none = { utm: {}, click_ids: {} };
  const meta = { utm: { source: 'meta' }, click_ids: { fbclid: 'AbC' } };
  const google = { utm: { source: 'google' }, click_ids: { gclid: 'Cj0K' } };

  async function client(db: FakeDb) {
    const c = await resolveClient(HOST, db, NOW);
    if (!c) throw new Error('fixture');
    return c;
  }

  it('creates_then_updates_keeping_first_seen', async () => {
    const s = setup();
    const c = await client(s.db);
    await upsertVisitor(s.db, c, state, meta, '1.1.1.1', 'ua1', NOW);
    await upsertVisitor(s.db, c, { ...state, fbp: 'fb.1.2.999' }, none, '2.2.2.2', 'ua2', NOW + DAY);
    expect(s.db.tables.visitors).toEqual([
      {
        id: V,
        client_id: 'cli-a',
        first_seen: new Date(NOW).toISOString(),
        last_seen: new Date(NOW + DAY).toISOString(),
        fbp: 'fb.1.2.999',
        fbc: 'fb.1.1.AbC',
        ga_client_id: '111.222',
        ip: '2.2.2.2',
        user_agent: 'ua2',
        attribution: meta,
        attribution_at: new Date(NOW).toISOString(),
      },
    ]);
  });

  it('new_attribution_replaces_previous_last_click', async () => {
    const s = setup();
    const c = await client(s.db);
    await upsertVisitor(s.db, c, state, meta, '', '', NOW);
    await upsertVisitor(s.db, c, state, google, '', '', NOW + DAY);
    expect(s.db.tables.visitors?.[0]).toMatchObject({ attribution: google, attribution_at: new Date(NOW + DAY).toISOString() });
  });

  it('previous_attribution_expires_after_30_days', async () => {
    const s = setup();
    const c = await client(s.db);
    await upsertVisitor(s.db, c, state, meta, '', '', NOW);
    await upsertVisitor(s.db, c, state, none, '', '', NOW + 29 * DAY);
    expect(s.db.tables.visitors?.[0]?.attribution).toEqual(meta);
    await upsertVisitor(s.db, c, state, none, '', '', NOW + 31 * DAY);
    expect(s.db.tables.visitors?.[0]).toMatchObject({ attribution: null, attribution_at: null });
  });

  it('returns_own_vid', async () => {
    const s = setup();
    expect(await upsertVisitor(s.db, await client(s.db), state, meta, '', '', NOW)).toBe(V);
  });

  it('foreign_vid_gets_client_scoped_id_and_never_touches_other_client', async () => {
    const s = setup();
    const foreign = { id: V, client_id: 'cli-b', fbp: 'fb.1.9.999', ip: '9.9.9.9' };
    (s.db.tables.visitors ??= []).push({ ...foreign });
    const c = await client(s.db);
    const id1 = await upsertVisitor(s.db, c, state, meta, '1.1.1.1', 'ua', NOW);
    const id2 = await upsertVisitor(s.db, c, state, none, '1.1.1.1', 'ua', NOW + DAY);
    expect(id1).not.toBe(V);
    expect(id2).toBe(id1);
    expect(id1).toBe(await clientScopedVisitorId('cli-a', V));
    expect(s.db.tables.visitors?.[0]).toEqual(foreign);
    expect(s.db.tables.visitors?.filter((r) => r.client_id === 'cli-a')).toEqual([
      expect.objectContaining({ id: id1, first_seen: new Date(NOW).toISOString(), last_seen: new Date(NOW + DAY).toISOString() }),
    ]);
  });

  it('insert_race_with_other_client_falls_back_to_client_scoped_id', async () => {
    const s = setup();
    const c = await client(s.db);
    const foreign = { id: V, client_id: 'cli-b', fbp: 'fb.1.9.999' };
    const from = s.db.from.bind(s.db);
    let raced = false;
    s.db.from = (t) => {
      const tb = from(t);
      if (t !== 'visitors') return tb;
      return {
        ...tb,
        upsert: (values, opts) => {
          // outro cliente grava o mesmo id entre a leitura e a inserção
          if (!raced) (raced = true), (s.db.tables.visitors ??= []).push({ ...foreign });
          return tb.upsert(values, opts);
        },
      };
    };
    const id = await upsertVisitor(s.db, c, state, meta, '1.1.1.1', 'ua', NOW);
    expect(id).toBe(await clientScopedVisitorId('cli-a', V));
    expect(s.db.tables.visitors?.find((r) => r.id === V)).toEqual(foreign);
    expect(s.db.tables.visitors?.filter((r) => r.client_id === 'cli-a').map((r) => r.id)).toEqual([id]);
  });

  it('insert_race_with_same_client_updates_the_row', async () => {
    const s = setup();
    const c = await client(s.db);
    const from = s.db.from.bind(s.db);
    let raced = false;
    s.db.from = (t) => {
      const tb = from(t);
      if (t !== 'visitors') return tb;
      return {
        ...tb,
        upsert: (values, opts) => {
          if (!raced) (raced = true), (s.db.tables.visitors ??= []).push({ id: V, client_id: 'cli-a', first_seen: 'antes' });
          return tb.upsert(values, opts);
        },
      };
    };
    expect(await upsertVisitor(s.db, c, state, meta, '1.1.1.1', 'ua', NOW)).toBe(V);
    expect(s.db.tables.visitors).toEqual([expect.objectContaining({ id: V, client_id: 'cli-a', first_seen: 'antes', ip: '1.1.1.1', attribution: meta })]);
  });

  it('client_scoped_id_is_a_stable_uuid_per_client', async () => {
    const a = await clientScopedVisitorId('cli-a', V);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await clientScopedVisitorId('cli-a', V.toUpperCase())).toBe(a);
    expect(await clientScopedVisitorId('cli-b', V)).not.toBe(a);
    expect(await clientScopedVisitorId('cli-a', E1)).not.toBe(a);
  });
});
