import type { Connector } from '@tk/connector-contract';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCron } from '../src/cron';
import { claimDeliveries, dispatchDelivery, dispatchNow, registry, SubrequestBudget } from '../src/dispatch';
import type { ClaimedDelivery, DispatchDeps } from '../src/dispatch';
import type { Env } from '../src/env';
import { makeFakeDb } from './helpers/fake-db';
import type { FakeDb } from './helpers/fake-db';
import type { FakeTables } from './helpers/fake-db';

const env = {} as Env;
const NOW = Date.parse('2026-11-18T12:00:00.000Z');
const SECRET = 'EAAB+secret/token=123';
const CLIENT = 'c1';
let seq = 0;

function classify(status: number): 'sent' | 'retry' | 'failed' {
  if (status >= 200 && status < 300) return 'sent';
  return status === 429 || status >= 500 ? 'retry' : 'failed';
}

const fakeConnector: Connector = {
  kind: 'meta',
  credentialFields: [],
  maxEventAgeSec: 7 * 86400,
  buildServerRequest: (_ev, mapping, _pub, secret) => ({
    url: `https://graph.test/events?access_token=${encodeURIComponent(secret)}`,
    init: { method: 'POST', body: JSON.stringify({ name: mapping.event_name }) },
  }),
  classify,
  browserConfig: () => ({}),
};

function deps(over: Partial<Connector> = {}): DispatchDeps {
  return { registry: { meta: { ...fakeConnector, ...over } }, fetch: (url, init) => globalThis.fetch(url, init) };
}

/** Cada teste usa um destino novo: o cache de segredo do módulo vale 60 s. */
function setup(opts: { ageSec?: number; attempts?: number; enabled?: boolean; nextAt?: string; extra?: FakeTables } = {}) {
  const dest = `d${++seq}`;
  const tables: FakeTables = {
    deliveries: [
      {
        id: 1,
        client_id: CLIENT,
        event_id: 'e1',
        destination_id: dest,
        platform_event_name: 'Lead',
        status: 'pending',
        attempts: opts.attempts ?? 0,
        next_attempt_at: opts.nextAt ?? new Date(NOW).toISOString(),
      },
    ],
    events: [{ client_id: CLIENT, event_id: 'e1', payload: { event_time: NOW / 1000 - (opts.ageSec ?? 10) } }],
    destinations: [{ id: dest, client_id: CLIENT, kind: 'meta', public_config: {}, enabled: opts.enabled ?? true }],
  };
  for (const [k, rows] of Object.entries(opts.extra ?? {})) (tables[k] ??= []).push(...rows);
  return { db: makeFakeDb(tables, { [dest]: SECRET }), tables };
}

afterEach(() => vi.restoreAllMocks());

/** Reserva a entrega 1 (como o envio imediato/cron faz) e a envia. */
async function go(db: FakeDb, d: DispatchDeps) {
  const [row] = await claimDeliveries(db, [1], 1, NOW, new SubrequestBudget());
  return dispatchDelivery(db, row!, env, NOW, d);
}

const reply = (status: number, body = '') => vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body, { status }));
const d = (t: FakeTables) => t.deliveries![0]!;

describe('registro de conectores', () => {
  it('entrega meta usa o metaConnector registrado (Graph API, token no corpo)', async () => {
    const { db, tables } = setup();
    tables.destinations![0]!.public_config = { pixel_id: '1234567890123' };
    tables.events![0]!.payload = { ...(tables.events![0]!.payload as object), event_id: 'e1', source: 'web', user: {} };
    const spy = reply(200, '{}');
    expect(await go(db, { registry, fetch: (url, init) => globalThis.fetch(url, init) })).toBe('sent');
    expect(spy).toHaveBeenCalledTimes(1);
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toBe('https://graph.facebook.com/v24.0/1234567890123/events');
    expect(JSON.parse(String(init!.body))).toMatchObject({ access_token: SECRET, data: [{ event_name: 'Lead', event_id: 'e1' }] });
    expect(d(tables)).toMatchObject({ status: 'sent' });
  });
});

describe('registro de conectores: GA4', () => {
  it('entrega ga4 usa o Measurement Protocol; segredo nunca vai para error_body', async () => {
    const { db, tables } = setup();
    tables.destinations![0]!.kind = 'ga4';
    tables.destinations![0]!.public_config = { measurement_id: 'G-ABC123XYZ9' };
    tables.deliveries![0]!.platform_event_name = 'purchase';
    tables.events![0]!.payload = {
      ...(tables.events![0]!.payload as object),
      event_id: 'e1',
      source: 'webhook:hotmart',
      ga_client_id: '111.222',
      user: {},
      commerce: { value: 10, currency: 'BRL', order_id: 'HP1' },
    };
    const spy = reply(400, `invalid api_secret ${SECRET} ${encodeURIComponent(SECRET)}`);
    expect(await go(db, { registry, fetch: (url, init) => globalThis.fetch(url, init) })).toBe('failed');
    const [url, init] = spy.mock.calls[0]!;
    expect(String(url)).toMatch(/^https:\/\/www\.google-analytics\.com\/mp\/collect\?measurement_id=G-ABC123XYZ9&api_secret=/);
    expect(JSON.parse(String(init!.body))).toMatchObject({ client_id: '111.222', events: [{ name: 'purchase', params: { transaction_id: 'HP1' } }] });
    expect(String(d(tables).error_body)).not.toContain(SECRET);
    expect(String(d(tables).error_body)).not.toContain(encodeURIComponent(SECRET));
  });
});

describe('dispatchDelivery', () => {
  it('2xx grava sent com last_status e usa o nome do evento da entrega', async () => {
    const { db, tables } = setup();
    const spy = reply(200, '{}');
    expect(await go(db, deps())).toBe('sent');
    expect(d(tables)).toMatchObject({ status: 'sent', attempts: 1, last_status: 200 });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(String(spy.mock.calls[0]![1]!.body)).toContain('Lead');
    expect(spy.mock.calls[0]![1]!.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([500, 503, 429])('5xx_and_429_retry: %i agenda daqui a 60 s', async (status) => {
    const { db, tables } = setup();
    reply(status, 'oops');
    expect(await go(db, deps())).toBe('retry');
    expect(d(tables)).toMatchObject({ status: 'pending', attempts: 1, last_status: status, next_attempt_at: new Date(NOW + 60_000).toISOString() });
  });

  it('a 6ª espera é de 24 h; depois da 7ª tentativa vira failed', async () => {
    const { db, tables } = setup({ attempts: 5 });
    reply(500);
    expect(await go(db, deps())).toBe('retry');
    expect(d(tables)).toMatchObject({ status: 'pending', attempts: 6, next_attempt_at: new Date(NOW + 86_400_000).toISOString() });
    const last = setup({ attempts: 6 });
    expect(await go(last.db, deps())).toBe('failed');
    expect(d(last.tables)).toMatchObject({ status: 'failed', attempts: 7 });
  });

  it('400_fails_with_body', async () => {
    const { db, tables } = setup();
    reply(400, '{"error":"bad param"}');
    expect(await go(db, deps())).toBe('failed');
    expect(d(tables)).toMatchObject({ status: 'failed', attempts: 1, last_status: 400, error_body: '{"error":"bad param"}' });
  });

  it('network_error_retries com código fixo (sem a mensagem do erro)', async () => {
    const { db, tables } = setup();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError(`fail https://x?access_token=${SECRET}`));
    expect(await go(db, deps())).toBe('retry');
    expect(d(tables)).toMatchObject({ status: 'pending', attempts: 1, error_body: 'network_error' });
    expect(JSON.stringify(tables)).not.toContain(SECRET);
  });

  it('timeout vira código fixo', async () => {
    const { db, tables } = setup();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('slow', 'TimeoutError'));
    expect(await go(db, deps())).toBe('retry');
    expect(d(tables)).toMatchObject({ error_body: 'timeout' });
  });

  it('old_event_expires_without_fetch', async () => {
    const { db, tables } = setup({ ageSec: 8 * 86400 });
    const spy = reply(200);
    expect(await go(db, deps())).toBe('expired');
    expect(d(tables)).toMatchObject({ status: 'expired' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('error_body_never_contains_secret (cru e codificado em URL), limitado a 4 KB', async () => {
    const { db, tables } = setup();
    reply(400, `bad token ${SECRET} / ${encodeURIComponent(SECRET)} ${'x'.repeat(10_000)}`);
    await go(db, deps());
    const body = String(d(tables).error_body);
    expect(body).toContain('bad token *** / ***');
    expect(body).not.toContain(SECRET);
    expect(body).not.toContain(encodeURIComponent(SECRET));
    expect(body.length).toBeLessThanOrEqual(4096);
  });

  it('evento de outro cliente não é usado: sem evento → skipped, sem fetch', async () => {
    const { db, tables } = setup();
    tables.events![0]!.client_id = 'outro';
    const spy = reply(200);
    expect(await go(db, deps())).toBe('skipped');
    expect(d(tables).status).toBe('skipped');
    expect(spy).not.toHaveBeenCalled();
  });

  it('destino desabilitado ou de outro cliente → skipped', async () => {
    const off = setup({ enabled: false });
    const spy = reply(200);
    expect(await go(off.db, deps())).toBe('skipped');
    const other = setup();
    other.tables.destinations![0]!.client_id = 'outro';
    expect(await go(other.db, deps())).toBe('skipped');
    expect(spy).not.toHaveBeenCalled();
  });

  it('buildServerRequest nulo → skipped', async () => {
    const { db, tables } = setup();
    const spy = reply(200);
    expect(await go(db, deps({ buildServerRequest: () => null }))).toBe('skipped');
    expect(d(tables).status).toBe('skipped');
    expect(spy).not.toHaveBeenCalled();
  });

  it('segredo indisponível não lança: agenda reenvio', async () => {
    const { tables } = setup();
    const db = makeFakeDb(tables, {});
    expect(await go(db, deps())).toBe('retry');
    expect(d(tables)).toMatchObject({ status: 'pending', attempts: 1, error_body: 'secret_unavailable' });
  });
});

describe('dispatchNow e runCron', () => {
  it('dispatchNow reserva e envia; segunda chamada não reenvia', async () => {
    const { db, tables } = setup();
    const spy = reply(200);
    await dispatchNow(db, [1], env, NOW, new SubrequestBudget(), deps());
    await dispatchNow(db, [1], env, NOW, new SubrequestBudget(), deps());
    expect(spy).toHaveBeenCalledTimes(1);
    expect(d(tables).status).toBe('sent');
  });

  it('reserva impede envio duplo quando a linha já foi reservada por outra execução', async () => {
    const { db, tables } = setup({ nextAt: new Date(NOW + 120_000).toISOString() });
    const spy = reply(200);
    await dispatchNow(db, [1], env, NOW, new SubrequestBudget(), deps());
    expect((await runCron(db, env, NOW, { deps: deps() })).processed).toBe(0);
    expect(spy).not.toHaveBeenCalled();
    expect(d(tables).status).toBe('pending');
  });

  it('cron_processes_only_due_pending', async () => {
    const past = new Date(NOW - 1000).toISOString();
    const future = new Date(NOW + 600_000).toISOString();
    const { db, tables } = setup({
      extra: {
        deliveries: [
          { id: 2, client_id: CLIENT, event_id: 'e1', destination_id: 'x', platform_event_name: 'Lead', status: 'pending', attempts: 0, next_attempt_at: past },
          { id: 3, client_id: CLIENT, event_id: 'e1', destination_id: 'x', platform_event_name: 'Lead', status: 'pending', attempts: 0, next_attempt_at: future },
          { id: 4, client_id: CLIENT, event_id: 'e1', destination_id: 'x', platform_event_name: 'Lead', status: 'sent', attempts: 1, next_attempt_at: past },
        ],
      },
    });
    tables.deliveries![1]!.destination_id = tables.deliveries![0]!.destination_id;
    reply(200);
    expect(await runCron(db, env, NOW, { deps: deps() })).toEqual({ processed: 2 });
    expect(tables.deliveries!.map((r) => r.status)).toEqual(['sent', 'sent', 'pending', 'sent']);
  });

  it('cron reserva só o lote que cabe no orçamento de subrequisições', async () => {
    const { db, tables } = setup();
    const dest = d(tables).destination_id;
    for (let i = 2; i <= 60; i++) {
      tables.deliveries!.push({ id: i, client_id: CLIENT, event_id: 'e1', destination_id: dest, platform_event_name: 'Lead', status: 'pending', attempts: 0, next_attempt_at: new Date(NOW - i).toISOString() });
    }
    reply(200);
    expect((await runCron(db, env, NOW, { deps: deps() })).processed).toBe(14); // floor((45 - 1) / 3)
    expect(tables.deliveries!.filter((r) => r.status === 'pending').length).toBe(46);
    expect(db.rpcLog).toEqual([{ fn: 'tk_claim_deliveries', limit: 14 }]);
  });

  it('processed não conta entrega que falhou por erro interno', async () => {
    const { db } = setup();
    reply(200);
    const real = db.from.bind(db);
    db.from = (t) => (t === 'deliveries' ? { ...real(t), update: () => { throw new Error('boom'); } } : real(t));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await runCron(db, env, NOW, { deps: deps() })).processed).toBe(0);
  });

  it('cron usa relógio novo a cada entrega', async () => {
    const { db, tables } = setup();
    reply(500);
    let t = NOW;
    await runCron(db, env, NOW, { deps: deps(), now: () => (t += 1000) });
    expect(d(tables).next_attempt_at).toBe(new Date(NOW + 1000 + 60_000).toISOString());
  });
});

describe('orçamento de subrequisições', () => {
  function many(n: number) {
    const { db, tables } = setup();
    const dest = d(tables).destination_id;
    for (let i = 2; i <= n; i++) {
      tables.deliveries!.push({ id: i, client_id: CLIENT, event_id: 'e1', destination_id: dest, platform_event_name: 'Lead', status: 'pending', attempts: 0, next_attempt_at: new Date(NOW - i).toISOString() });
    }
    return { db, tables };
  }

  it('dispatchNow reserva no máximo floor((saldo - 1) / 3) e deixa o resto pendente', async () => {
    const { db, tables } = many(10);
    const spy = reply(200);
    const budget = new SubrequestBudget(10); // (10 - 1) / 3 = 3
    await dispatchNow(db, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], env, NOW, budget, deps());
    expect(spy).toHaveBeenCalledTimes(3);
    expect(db.rpcLog).toEqual([{ fn: 'tk_claim_deliveries', limit: 3 }]);
    expect(tables.deliveries!.filter((r) => r.status === 'pending').length).toBe(7);
    expect(budget.remaining).toBe(0);
  });

  it('sem 3 de saldo não reserva nem envia', async () => {
    const { db, tables } = many(2);
    const spy = reply(200);
    await dispatchNow(db, [1, 2], env, NOW, new SubrequestBudget(3), deps());
    expect(db.rpcLog).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
    expect(tables.deliveries!.every((r) => r.status === 'pending' && r.attempts === 0)).toBe(true);
  });

  it('falha ao gravar depois do fetch: a tentativa já foi contada pela reserva', async () => {
    const { db, tables } = setup();
    reply(200);
    const real = db.from.bind(db);
    db.from = (t) => (t === 'deliveries' ? { ...real(t), update: () => ({ eq: () => ({ eq: () => Promise.reject(new Error('db down')) }) }) as never } : real(t));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await dispatchNow(db, [1], env, NOW, new SubrequestBudget(), deps());
    expect(d(tables)).toMatchObject({ status: 'pending', attempts: 1 });
  });

  it('guarda: mais de 7 tentativas vira failed (max_attempts) sem fetch', async () => {
    const { db, tables } = setup({ attempts: 7 });
    const spy = reply(200);
    expect(await claimDeliveries(db, [1], 1, NOW, new SubrequestBudget())).toEqual([]); // o claim já recusa
    const row = { ...d(tables), attempts: 8, payload: { event_time: NOW / 1000 }, kind: 'meta', public_config: {}, enabled: true } as unknown as ClaimedDelivery;
    expect(await dispatchDelivery(db, row, env, NOW, deps())).toBe('failed');
    expect(d(tables)).toMatchObject({ status: 'failed', error_body: 'max_attempts' });
    expect(spy).not.toHaveBeenCalled();
  });
});
