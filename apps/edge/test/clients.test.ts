import { beforeEach, describe, expect, it } from 'vitest';
import { __resetCachesForTests, __setConfigCacheCapForTests, getDestinationSecret, resolveClient } from '../src/clients';
import { route } from '../src/router';
import type { Env } from '../src/env';
import { clientFixture, makeFakeDb, mergeTables } from './helpers/fake-db';

const env = {} as Env;
const ctx = {} as ExecutionContext;
const two = () =>
  mergeTables(
    clientFixture({ id: 'cli-a', hostname: 't.a.com.br', pixel: '111', origins: ['https://www.a.com.br'] }),
    clientFixture({ id: 'cli-b', hostname: 't.b.com', pixel: '222' }),
  );

beforeEach(() => __resetCachesForTests());

describe('rotas', () => {
  it('health_returns_ok', async () => {
    const res = await route(new Request('https://t.a.com.br/health'), env, ctx);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
  });
  it('unknown_route_404', async () => {
    const res = await route(new Request('https://t.a.com.br/nada'), env, ctx);
    expect(res.status).toBe(404);
  });
  it('options_c_allows_only_registered_origin_of_that_client', async () => {
    const db = makeFakeDb(two());
    const opt = (host: string, origin: string) =>
      route(new Request(`https://${host}/c`, { method: 'OPTIONS', headers: { origin } }), env, ctx, { db });
    const ok = await opt('t.a.com.br', 'https://www.a.com.br');
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://www.a.com.br');
    expect(ok.headers.get('access-control-allow-credentials')).toBe('true');
    const other = await opt('t.a.com.br', 'https://evil.com');
    expect(other.status).toBe(403);
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
    expect((await opt('t.b.com', 'https://www.a.com.br')).status).toBe(403); // origem de A no host de B
    expect((await opt('t.desconhecido.com', 'https://www.a.com.br')).status).toBe(403);
    expect((await route(new Request('https://t.a.com.br/c', { method: 'OPTIONS' }), env, ctx, { db })).status).toBe(403);
  });
});

describe('resolveClient', () => {
  it('resolves_two_clients_without_mixing', async () => {
    const db = makeFakeDb(two());
    const a1 = await resolveClient('t.a.com.br', db, 0);
    const b = await resolveClient('t.b.com', db, 0);
    const a2 = await resolveClient('t.a.com.br', db, 0);
    expect(a1?.config.meta?.pixel_id).toBe('111');
    expect(b?.config.meta?.pixel_id).toBe('222');
    expect(a2?.config.meta?.pixel_id).toBe('111');
    expect(a1?.client_id).toBe('cli-a');
    expect(b?.client_id).toBe('cli-b');
    expect(a1?.root_domain).toBe('a.com.br');
    expect(b?.root_domain).toBe('b.com');
    expect(a1?.destinations.map((d) => d.id)).toEqual(['cli-a-meta']); // só habilitados, só do cliente
    expect(a1?.allowed_origins).toEqual(['https://www.a.com.br']);
  });

  it('resolves_in_one_round_trip', async () => {
    const db = makeFakeDb(two());
    expect((await resolveClient('t.a.com.br', db, 0))?.client_id).toBe('cli-a');
    expect(db.queries).toEqual(['rpc:tk_resolve_client']);
  });

  it('caches_for_60s', async () => {
    const db = makeFakeDb(two());
    await resolveClient('t.a.com.br', db, 0);
    const after1 = db.queries.length;
    await resolveClient('t.a.com.br', db, 59_000);
    expect(db.queries.length).toBe(after1);
    await resolveClient('t.a.com.br', db, 61_000);
    expect(db.queries.length).toBe(after1 * 2);
  });

  it('unknown_hostname_returns_null_and_is_cached', async () => {
    const db = makeFakeDb(two());
    expect(await resolveClient('t.nada.com', db, 0)).toBeNull();
    const n = db.queries.length;
    expect(n).toBe(1);
    expect(await resolveClient('t.nada.com', db, 30_000)).toBeNull();
    expect(db.queries.length).toBe(n);
  });

  it('normalizes_hostname_case_and_port', async () => {
    const db = makeFakeDb(two());
    expect((await resolveClient('T.A.com.br:443', db, 0))?.client_id).toBe('cli-a');
  });

  it('no_published_version_returns_null_and_is_cached', async () => {
    const db = makeFakeDb(clientFixture({ id: 'cli-c', hostname: 't.c.com', pixel: '333', published: null }));
    expect(await resolveClient('t.c.com', db, 0)).toBeNull();
    const n = db.queries.length;
    expect(await resolveClient('t.c.com', db, 1000)).toBeNull();
    expect(db.queries.length).toBe(n);
  });

  it('invalid_published_config_returns_null', async () => {
    const t = clientFixture({ id: 'cli-d', hostname: 't.d.com', pixel: '444' });
    t.config_versions = [{ client_id: 'cli-d', version: 1, config: { version: 'x' } }];
    expect(await resolveClient('t.d.com', makeFakeDb(t), 0)).toBeNull();
  });

  it('config_belonging_to_other_client_returns_null', async () => {
    const t = clientFixture({ id: 'cli-e', hostname: 't.e.com', pixel: '555' });
    t.config_versions = [{ client_id: 'cli-e', version: 1, config: { version: 1, client_id: 'cli-outro', default_ddi: '55', events: [] } }];
    expect(await resolveClient('t.e.com', makeFakeDb(t), 0)).toBeNull();
  });
});

describe('cache seguro', () => {
  it('returned_runtime_is_deep_frozen_and_mutation_does_not_leak', async () => {
    'use strict';
    const db = makeFakeDb(two());
    const a = (await resolveClient('t.a.com.br', db, 0))!;
    expect(() => {
      (a as { client_id: string }).client_id = 'hack';
    }).toThrow(TypeError);
    expect(() => (a.allowed_origins as string[]).push('https://evil.com')).toThrow(TypeError);
    expect(() => {
      (a.config.meta as { pixel_id: string }).pixel_id = '999';
    }).toThrow(TypeError);
    expect(() => {
      (a.destinations[0] as { id: string }).id = 'x';
    }).toThrow(TypeError);
    const again = (await resolveClient('t.a.com.br', db, 1000))!;
    expect(again.client_id).toBe('cli-a');
    expect(again.config.meta?.pixel_id).toBe('111');
    expect(again.allowed_origins).toEqual(['https://www.a.com.br']);
  });

  it('config_cache_is_bounded_evicting_expired_then_oldest', async () => {
    __setConfigCacheCapForTests(2);
    const db = makeFakeDb(
      mergeTables(
        clientFixture({ id: 'c1', hostname: 't.1.com', pixel: '1' }),
        clientFixture({ id: 'c2', hostname: 't.2.com', pixel: '2' }),
        clientFixture({ id: 'c3', hostname: 't.3.com', pixel: '3' }),
        clientFixture({ id: 'c4', hostname: 't.4.com', pixel: '4' }),
      ),
    );
    const cached = async (h: string, t: number) => {
      const before = db.queries.length;
      await resolveClient(h, db, t);
      return db.queries.length === before;
    };
    await resolveClient('t.1.com', db, 0);
    await resolveClient('t.2.com', db, 10_000);
    await resolveClient('t.3.com', db, 20_000); // cheio, nada expirado: remove o mais antigo (1)
    expect(await cached('t.2.com', 20_001)).toBe(true);
    expect(await cached('t.3.com', 20_002)).toBe(true);
    expect(await cached('t.1.com', 20_003)).toBe(false); // foi removido; reinsere e remove 2
    // 4 entra em t=75_000: 1 e 3 expiraram (60s), são removidos primeiro
    await resolveClient('t.4.com', db, 90_000);
    expect(await cached('t.4.com', 90_001)).toBe(true);
  });
});

describe('getDestinationSecret', () => {
  it('fetches_via_rpc_and_caches_by_destination_id_for_60s', async () => {
    const db = makeFakeDb({}, { d1: 'tok-1', d2: 'tok-2' });
    expect(await getDestinationSecret('d1', db, 0)).toBe('tok-1');
    expect(await getDestinationSecret('d2', db, 10)).toBe('tok-2');
    expect(await getDestinationSecret('d1', db, 59_000)).toBe('tok-1');
    expect(db.secretCalls).toEqual(['d1', 'd2']);
    expect(await getDestinationSecret('d1', db, 61_000)).toBe('tok-1');
    expect(db.secretCalls).toEqual(['d1', 'd2', 'd1']);
  });
  it('throws_when_secret_missing', async () => {
    await expect(getDestinationSecret('zz', makeFakeDb({}), 0)).rejects.toThrow();
  });
});
