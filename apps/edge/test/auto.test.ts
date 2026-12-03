import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollectResponse } from '@tk/core';
import { __resetCachesForTests, resolveRequestClient } from '../src/clients';
import { __resetRateLimitForTests, handleCollect } from '../src/collect';
import type { DispatchFn, EnrichFn } from '../src/collect';
import type { Env } from '../src/env';
import { route } from '../src/router';
import { clientFixture, makeFakeDb, mergeTables } from './helpers/fake-db';

// Endereço automático: o script fica em https://<MOTOR_HOST>/s.js?c=<chave>; o site é a linha `<chave>@auto`.
const MOTOR = 't.motor.test';
const env = { MOTOR_HOST: MOTOR } as Env;
const NOW = 1763460000000;
const K1 = 'abc123def456';
const K2 = 'zzz999yyy888';
const SITE1 = 'https://www.a.com.br';
const SITE2 = 'https://loja-b.com';

const EVENTS = [
  { key: 'page_view', label: 'Visualização', kind: 'standard', trigger: { type: 'page_view' }, conditions: [], destinations: { meta: { enabled: true, event_name: 'PageView' } } },
];

/** Cliente A com dois sites no automático (cada um com as suas origens) + o kit: cliente K no próprio endereço do motor. */
function db() {
  const t = mergeTables(
    clientFixture({ id: 'cli-a', hostname: `${K1}@auto`, pixel: '111', origins: [SITE1], mode: 'sem_dns', events: EVENTS }),
    clientFixture({ id: 'cli-k', hostname: MOTOR, pixel: '999', origins: ['https://www.kit.com'], mode: 'completo', events: EVENTS }),
    clientFixture({ id: 'cli-c', hostname: 't.c.com', pixel: '333', origins: ['https://www.c.com'], events: EVENTS }),
  );
  t.client_hostnames!.push({ hostname: `${K2}@auto`, client_id: 'cli-a', mode: 'sem_dns', allowed_origins: [SITE2] });
  return makeFakeDb(t);
}

const ctx = () => {
  const pending: Promise<unknown>[] = [];
  return { ctx: { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException: () => {} } as unknown as ExecutionContext, settle: () => Promise.all(pending) };
};

function post(url: string, origin: string, want_cfg = false): Request {
  return new Request(url, {
    method: 'POST',
    headers: { origin, 'content-type': 'text/plain', 'user-agent': 'Mozilla/5.0', 'cf-connecting-ip': '203.0.113.9' },
    body: JSON.stringify({ v: 1, events: [{ event_id: '123e4567-e89b-42d3-a456-426614174000', key: 'page_view', time: NOW, url: `${origin}/` }], ...(want_cfg ? { want_cfg: true } : {}) }),
  });
}

function deps(d: ReturnType<typeof db>) {
  const enrich = vi.fn<EnrichFn>(async () => ({ event: {} as never, deliveryIds: [] }));
  const dispatch = vi.fn<DispatchFn>(async () => {});
  return { db: d, now: () => NOW, enrichAndQueue: enrich, dispatchNow: dispatch, rand: () => 1234567890 };
}

beforeEach(() => {
  __resetCachesForTests();
  __resetRateLimitForTests();
});

describe('resolveRequestClient', () => {
  it('no endereço do motor com ?c=: resolve pela chave (modo Sem DNS)', async () => {
    const c = await resolveRequestClient(new URL(`https://${MOTOR}/c?c=${K1}`), MOTOR, db(), NOW);
    expect(c?.client_id).toBe('cli-a');
    expect(c?.mode).toBe('sem_dns');
    expect(c?.allowed_origins).toEqual([SITE1]);
  });

  it('dois sites do mesmo cliente: cada chave com as suas origens', async () => {
    const d = db();
    const b = await resolveRequestClient(new URL(`https://${MOTOR}/c?c=${K2}`), MOTOR, d, NOW);
    expect(b?.client_id).toBe('cli-a');
    expect(b?.allowed_origins).toEqual([SITE2]);
  });

  it('sem c: pelo hostname, como sempre (o kit usa o próprio endereço do motor)', async () => {
    const d = db();
    expect((await resolveRequestClient(new URL(`https://${MOTOR}/c`), MOTOR, d, NOW))?.client_id).toBe('cli-k');
    expect((await resolveRequestClient(new URL('https://t.c.com/c'), MOTOR, d, NOW))?.client_id).toBe('cli-c');
  });

  it('c em outro host é ignorado (resolve pelo hostname)', async () => {
    expect((await resolveRequestClient(new URL(`https://t.c.com/c?c=${K1}`), MOTOR, db(), NOW))?.client_id).toBe('cli-c');
  });

  it('sem MOTOR_HOST configurado: c é ignorado', async () => {
    expect((await resolveRequestClient(new URL(`https://${MOTOR}/c?c=${K1}`), undefined, db(), NOW))?.client_id).toBe('cli-k');
  });

  it('chave inexistente ou fora do formato: nenhum cliente (formato inválido nem chega ao banco)', async () => {
    const d = db();
    expect(await resolveRequestClient(new URL(`https://${MOTOR}/c?c=naoexiste000`), MOTOR, d, NOW)).toBeNull();
    const before = d.queries.length;
    for (const bad of ['', 'ABC123DEF456', 'abc', `${K1}x`, 't.c.com', '../x']) {
      expect(await resolveRequestClient(new URL(`https://${MOTOR}/c?c=${encodeURIComponent(bad)}`), MOTOR, d, NOW)).toBeNull();
    }
    expect(d.queries.length).toBe(before);
  });

  it('cache: a segunda requisição da mesma chave não vai ao banco', async () => {
    const d = db();
    await resolveRequestClient(new URL(`https://${MOTOR}/c?c=${K1}`), MOTOR, d, NOW);
    await resolveRequestClient(new URL(`https://${MOTOR}/c?c=${K1}`), MOTOR, d, NOW + 1000);
    expect(d.queries).toEqual(['rpc:tk_resolve_client']);
  });
});

describe('rotas no endereço automático', () => {
  const opt = (url: string, origin: string, d: ReturnType<typeof db>) =>
    route(new Request(url, { method: 'OPTIONS', headers: { origin } }), env, {} as ExecutionContext, { db: d });

  it('OPTIONS /c?c=: só a origem do site daquela chave', async () => {
    const d = db();
    const ok = await opt(`https://${MOTOR}/c?c=${K1}`, SITE1, d);
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe(SITE1);
    expect((await opt(`https://${MOTOR}/c?c=${K1}`, SITE2, d)).status).toBe(403); // origem do outro site
    expect((await opt(`https://${MOTOR}/c?c=${K2}`, SITE2, d)).status).toBe(204);
    expect((await opt(`https://${MOTOR}/c?c=${K1}`, 'https://evil.com', d)).status).toBe(403);
    expect((await opt(`https://${MOTOR}/c?c=naoexiste000`, SITE1, d)).status).toBe(403);
    expect((await opt(`https://${MOTOR}/c`, 'https://www.kit.com', d)).status).toBe(204); // kit: sem c
  });

  it('POST /c?c=: grava no cliente da chave, devolve a config e não grava cookies pelo servidor', async () => {
    const d = db();
    const c = ctx();
    const res = await route(post(`https://${MOTOR}/c?c=${K1}`, SITE1, true), env, c.ctx, { db: d, now: () => NOW });
    await c.settle();
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(SITE1);
    expect(res.headers.getSetCookie()).toEqual([]);
    const body = (await res.json()) as CollectResponse;
    expect(body.cfg?.client_id).toBe('cli-a');
    expect((d.tables.events ?? []).map((e) => e.client_id)).toEqual(['cli-a']);
  });

  it('POST /c?c= com origem errada: 403 e nada gravado', async () => {
    const d = db();
    const c = ctx();
    const res = await handleCollect(post(`https://${MOTOR}/c?c=${K1}`, 'https://www.c.com'), env, c.ctx, deps(d));
    expect(res.status).toBe(403);
    expect(d.writes).toEqual([]);
  });

  it('POST /c?c= com chave inexistente: 404', async () => {
    const d = db();
    const res = await handleCollect(post(`https://${MOTOR}/c?c=naoexiste000`, SITE1), env, ctx().ctx, deps(d));
    expect(res.status).toBe(404);
  });

  it('linha automática que não é Sem DNS nunca grava cookies: o motor recusa', async () => {
    const t = clientFixture({ id: 'cli-x', hostname: `${K1}@auto`, pixel: '1', origins: [SITE1], mode: 'completo', events: EVENTS });
    const res = await handleCollect(post(`https://${MOTOR}/c?c=${K1}`, SITE1), env, ctx().ctx, deps(makeFakeDb(t)));
    expect(res.status).toBe(404);
  });
});
