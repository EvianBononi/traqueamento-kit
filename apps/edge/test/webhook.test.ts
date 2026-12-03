import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashUserData, sha256Hex } from '@tk/core';
import type { CanonicalEvent } from '@tk/core';
import { __resetCachesForTests } from '../src/clients';
import { __resetRateLimitForTests } from '../src/collect';
import type { DispatchFn } from '../src/collect';
import type { Env } from '../src/env';
import { route } from '../src/router';
import { clientScopedVisitorId } from '../src/visitors';
import { __resetWebhookRateLimitForTests, handleWebhook, WEBHOOK_MAX_BODY_BYTES, WEBHOOK_RATE_LIMIT } from '../src/webhook';
import { purchaseEventId } from '../src/webhook-parse';
import { makeFakeDb } from './helpers/fake-db';
import type { FakeDb, FakeTables } from './helpers/fake-db';
import hotmartApproved from './fixtures/hotmart-purchase-approved.json';
import hotmartCanceled from './fixtures/hotmart-purchase-canceled.json';
import kiwifyPaid from './fixtures/kiwify-order-paid.json';
import kiwifyRefused from './fixtures/kiwify-order-refused.json';

const env = {} as Env;
const NOW = Date.parse('2026-12-02T14:00:00.000Z');
const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f901234';
const TOKEN_B = 'ffffeeeeddddccccbbbbaaaa999988887777';
const V = '0b6c1d3e-8f2a-4c5b-9d7e-1a2b3c4d5e6f'; // o sck das fixtures
const V2 = '5d1e2f3a-4b5c-4d6e-8f7a-9b0c1d2e3f4a';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
const clone = <T>(v: T): T => structuredClone(v);

function tables(over: { visitors?: FakeTables['visitors']; identities?: FakeTables['identities']; testCode?: string } = {}): FakeTables {
  return {
    clients: [
      { id: 'cli-a', name: 'A', slug: 'a', default_ddi: '55', published_version: null, webhook_token: TOKEN },
      { id: 'cli-b', name: 'B', slug: 'b', default_ddi: '55', published_version: null, webhook_token: TOKEN_B },
    ],
    config_versions: [],
    destinations: [
      { id: 'a-meta', client_id: 'cli-a', kind: 'meta', public_config: { pixel_id: '1234567890123', ...(over.testCode ? { test_event_code: over.testCode } : {}) }, enabled: true },
      { id: 'a-ga4', client_id: 'cli-a', kind: 'ga4', public_config: { measurement_id: 'G-ABC123XYZ9' }, enabled: true },
      { id: 'a-ads', client_id: 'cli-a', kind: 'google_ads', public_config: { conversion_id: 'AW-1', lead_label: 'x' }, enabled: true },
      { id: 'b-meta', client_id: 'cli-b', kind: 'meta', public_config: { pixel_id: '9234567890123' }, enabled: true },
    ],
    visitors: over.visitors ?? [],
    identities: over.identities ?? [],
    events: [],
    deliveries: [],
  };
}

const visit = (over: Record<string, unknown> = {}) => ({
  id: V,
  client_id: 'cli-a',
  fbp: 'fb.1.1764680000000.1234567890',
  fbc: 'fb.1.1764680000000.IwAR2xyz',
  ga_client_id: '1234567890.1764680000',
  ga_session_id: '1764683000',
  ip: '203.0.113.10',
  user_agent: UA,
  last_page_url: 'https://www.a.com.br/obrigado-lead',
  attribution: { utm: { source: 'facebook', campaign: 'dez' }, click_ids: { fbclid: 'IwAR2xyz' } },
  ...over,
});

function setup(t: FakeTables = tables()) {
  const db = makeFakeDb(t);
  const dispatch = vi.fn<DispatchFn>(async () => {});
  return { db, dispatch };
}

function makeCtx() {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException: () => {} } as unknown as ExecutionContext;
  return { ctx, settle: () => Promise.all(pending) };
}

function req(platform: string, body: unknown, opts: { token?: string; headers?: Record<string, string>; method?: string } = {}): Request {
  return new Request(`https://t.motor.test/w/${platform}/${opts.token ?? TOKEN}`, {
    method: opts.method ?? 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '54.94.1.2', 'user-agent': 'Hotmart-Webhook/2.0', ...opts.headers },
    ...(opts.method === 'GET' ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
}

async function send(s: { db: FakeDb; dispatch: ReturnType<typeof vi.fn<DispatchFn>> }, platform: 'hotmart' | 'kiwify', r: Request, token = TOKEN) {
  const c = makeCtx();
  const res = await handleWebhook(r, env, c.ctx, platform, token, { db: s.db, now: () => NOW, dispatchNow: s.dispatch });
  await c.settle();
  return { res, body: (await res.json()) as Record<string, unknown> };
}

const payloadOf = (db: FakeDb, i = 0) => db.tables.events![i]!.payload as CanonicalEvent;

beforeEach(() => {
  __resetCachesForTests();
  __resetRateLimitForTests();
  __resetWebhookRateLimitForTests();
});
afterEach(() => vi.restoreAllMocks());

describe('webhook: rejeições', () => {
  it('token desconhecido → 404 sem gravar nada', async () => {
    const s = setup();
    const { res } = await send(s, 'hotmart', req('hotmart', hotmartApproved), 'f'.repeat(36));
    expect(res.status).toBe(404);
    expect(s.db.writes).toEqual([]);
  });
  it('token com formato inválido nem consulta o banco', async () => {
    const s = setup();
    const { res } = await send(s, 'hotmart', req('hotmart', hotmartApproved), 'abc');
    expect(res.status).toBe(404);
    expect(s.db.queries).toEqual([]);
  });
  it('GET → 405', async () => {
    const s = setup();
    expect((await send(s, 'hotmart', req('hotmart', null, { method: 'GET' }))).res.status).toBe(405);
  });
  it('JSON inválido → 400; payload sem os campos → 400', async () => {
    const s = setup();
    expect((await send(s, 'hotmart', req('hotmart', '{nao é json'))).res.status).toBe(400);
    expect((await send(s, 'kiwify', req('kiwify', [1, 2]))).res.status).toBe(400);
    expect(s.db.writes).toEqual([]);
  });
  it('corpo acima de 256 KB → 413', async () => {
    const s = setup();
    const big = { ...clone(kiwifyPaid), pad: 'x'.repeat(WEBHOOK_MAX_BODY_BYTES) };
    expect((await send(s, 'kiwify', req('kiwify', big))).res.status).toBe(413);
  });
  it('limite próprio por token + IP (600/min) → 429; outro token no mesmo IP segue', async () => {
    const s = setup();
    for (let i = 0; i < WEBHOOK_RATE_LIMIT; i++) expect((await send(s, 'hotmart', req('hotmart', hotmartCanceled))).res.status).toBe(200);
    expect((await send(s, 'hotmart', req('hotmart', hotmartCanceled))).res.status).toBe(429);
    expect((await send(s, 'hotmart', req('hotmart', hotmartCanceled, { token: TOKEN_B }), TOKEN_B)).res.status).toBe(200);
  });
});

describe('webhook: status ignorados respondem 200', () => {
  it('Hotmart PURCHASE_CANCELED e Kiwify refused → 200 ignored, nada gravado', async () => {
    const s = setup();
    for (const [p, b] of [['hotmart', hotmartCanceled], ['kiwify', kiwifyRefused]] as const) {
      const { res, body } = await send(s, p, req(p, b));
      expect(res.status).toBe(200);
      expect(body).toEqual({ ok: true, result: 'ignored' });
    }
    expect(s.db.writes).toEqual([]);
    expect(s.dispatch).not.toHaveBeenCalled();
  });
});

describe('webhook Hotmart: compra ligada à visita pelo sck', () => {
  it('grava o evento com os dados da visita, mescla a identidade e enfileira Meta + GA4', async () => {
    const s = setup(tables({ visitors: [visit()] }));
    const { res, body } = await send(s, 'hotmart', req('hotmart', hotmartApproved));
    const eventId = await purchaseEventId('hotmart', 'HP17646839500001');
    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true, result: 'processed', event_id: eventId, matched: 'sck', test: false, meta: 'queued', ga4: true });

    const row = s.db.tables.events![0]!;
    expect(row).toMatchObject({ client_id: 'cli-a', event_id: eventId, event_name: 'purchase', source: 'webhook:hotmart', visitor_id: V, is_navigation: false });
    const ev = payloadOf(s.db);
    const buyer = await hashUserData({ em: 'Maria.Silva@Exemplo.com.br', ph: '+5511987654321', full_name: 'Maria Aparecida da Silva' }, { ddi: '55' });
    expect(ev).toMatchObject({
      event_name: 'purchase',
      source: 'webhook:hotmart',
      event_time: NOW / 1000,
      visitor_id: V,
      page_url: 'https://www.a.com.br/obrigado-lead',
      fbp: 'fb.1.1764680000000.1234567890',
      fbc: 'fb.1.1764680000000.IwAR2xyz',
      ga_client_id: '1234567890.1764680000',
      ga_session_id: '1764683000',
      ip: '203.0.113.10',
      user_agent: UA,
      utm: { source: 'facebook', campaign: 'dez' },
      click_ids: { fbclid: 'IwAR2xyz' },
      commerce: {
        value: 497,
        currency: 'BRL',
        order_id: 'HP17646839500001',
        content_name: 'Curso Tráfego Pago do Zero',
        content_ids: ['4567890'],
        content_type: 'product',
        items: [{ id: '4567890', name: 'Curso Tráfego Pago do Zero', price: 497, quantity: 1 }],
      },
      user: { ...buyer, external_id: await sha256Hex(V) },
    });
    expect(ev).not.toHaveProperty('test');
    expect(JSON.stringify(row)).not.toContain('Maria'); // só hashes

    const identity = s.db.tables.identities![0]!;
    expect(identity).toMatchObject({ client_id: 'cli-a', visitor_id: V, em: buyer.em, ph: buyer.ph, fn: buyer.fn });

    const deliveries = s.db.tables.deliveries!.map((d) => [d.destination_id, d.platform_event_name, d.status]);
    expect(deliveries).toEqual([['a-meta', 'Purchase', 'pending'], ['a-ga4', 'purchase', 'pending']]);
    expect(s.dispatch).toHaveBeenCalledTimes(1);
    expect(s.dispatch.mock.calls[0]![1]).toEqual([1, 2]);
  });

  it('reenvio da mesma transação (PURCHASE_COMPLETE) não duplica nada', async () => {
    const s = setup(tables({ visitors: [visit()] }));
    await send(s, 'hotmart', req('hotmart', hotmartApproved));
    const complete = { ...clone(hotmartApproved), event: 'PURCHASE_COMPLETE' };
    const { res, body } = await send(s, 'hotmart', req('hotmart', complete));
    expect(res.status).toBe(200);
    expect(body.result).toBe('duplicate');
    expect(s.db.tables.events).toHaveLength(1);
    expect(s.db.tables.deliveries).toHaveLength(2);
    expect(s.dispatch).toHaveBeenCalledTimes(1);
  });

  it('sck que virou id derivado neste cliente (vid de outro cliente) também casa', async () => {
    const scoped = await clientScopedVisitorId('cli-a', V);
    const s = setup(tables({ visitors: [visit({ id: V, client_id: 'cli-b' }), visit({ id: scoped })] }));
    const { body } = await send(s, 'hotmart', req('hotmart', hotmartApproved));
    expect(body.matched).toBe('sck');
    expect(payloadOf(s.db).visitor_id).toBe(scoped);
  });

  it('visita de outro cliente nunca é usada', async () => {
    const s = setup(tables({ visitors: [visit({ client_id: 'cli-b' })] }));
    const { body } = await send(s, 'hotmart', req('hotmart', hotmartApproved));
    expect(body.matched).toBeNull();
    const ev = payloadOf(s.db);
    expect(ev).not.toHaveProperty('visitor_id');
    expect(ev).not.toHaveProperty('fbp');
  });
});

describe('webhook Kiwify: compra ligada pelo e-mail', () => {
  it('sem sck conhecido, acha a visita pelo hash do e-mail na identidade do mesmo cliente', async () => {
    const { em } = await hashUserData({ em: 'joao.souza@exemplo.com.br' }, { ddi: '55' });
    const s = setup(
      tables({
        visitors: [visit({ id: V2 }), visit({ id: '9a9a9a9a-0000-4000-8000-000000000001', client_id: 'cli-b' })],
        identities: [
          { visitor_id: '9a9a9a9a-0000-4000-8000-000000000001', client_id: 'cli-b', em, updated_at: '2026-12-02T13:59:00.000Z' },
          { visitor_id: V2, client_id: 'cli-a', em, updated_at: '2026-12-02T13:00:00.000Z' },
        ],
      }),
    );
    const paid = clone(kiwifyPaid);
    paid.TrackingParameters.sck = 'nao-e-um-uuid';
    const { body } = await send(s, 'kiwify', req('kiwify', paid));
    expect(body).toMatchObject({ result: 'processed', matched: 'email' });
    const ev = payloadOf(s.db);
    expect(ev).toMatchObject({ source: 'webhook:kiwify', visitor_id: V2, commerce: { value: 997, currency: 'BRL', order_id: '00000000-0000-4000-8000-000000000001' } });
    expect(s.db.tables.events![0]!.event_id).toBe(await purchaseEventId('kiwify', '00000000-0000-4000-8000-000000000001'));
  });
});

describe('webhook: compra sem visita', () => {
  it('só os hashes do comprador, sem IP/UA do servidor; só a Meta (GA4 precisa da visita)', async () => {
    const s = setup();
    const { body } = await send(s, 'kiwify', req('kiwify', kiwifyPaid));
    expect(body).toMatchObject({ result: 'processed', matched: null, meta: 'queued', ga4: false });
    const ev = payloadOf(s.db);
    for (const k of ['visitor_id', 'ip', 'user_agent', 'fbp', 'ga_client_id', 'page_url']) expect(ev).not.toHaveProperty(k);
    expect(ev.user.em).toBe((await hashUserData({ em: 'joao.souza@exemplo.com.br' }, { ddi: '55' })).em);
    expect(ev.user).not.toHaveProperty('external_id');
    expect(s.db.tables.events![0]!.visitor_id).toBeNull();
    expect(s.db.tables.identities).toEqual([]);
    expect(s.db.tables.deliveries!.map((d) => d.destination_id)).toEqual(['a-meta']);
  });
});

describe('webhook: modo de teste', () => {
  it('X-TK-Test: 1 marca como teste, não mexe na identidade e avisa que a Meta fica de fora sem código de teste', async () => {
    const s = setup(tables({ visitors: [visit()] }));
    const { body } = await send(s, 'hotmart', req('hotmart', hotmartApproved, { headers: { 'x-tk-test': '1' } }));
    expect(body).toMatchObject({ test: true, meta: 'skipped_no_test_code', ga4: true });
    expect(payloadOf(s.db).test).toBe(true);
    expect(payloadOf(s.db).user.external_id).toBe(await sha256Hex(V));
    expect(s.db.tables.identities).toEqual([]);
    expect(s.db.writes.filter((w) => w.table === 'identities')).toEqual([]);
  });
  it('"enviar teste" da plataforma (e-mail @example.com) vira teste mesmo sem o cabeçalho', async () => {
    const s = setup(tables({ visitors: [visit()] }));
    const sample = clone(hotmartApproved);
    sample.data.buyer.email = 'testeComprador271101postman15@example.com';
    const { body } = await send(s, 'hotmart', req('hotmart', sample));
    expect(body).toMatchObject({ test: true, meta: 'skipped_no_test_code' });
    expect(s.db.tables.identities).toEqual([]);
  });
  it('transação de exemplo da Hotmart vira teste; transação real HP1… não', async () => {
    const s = setup();
    const sample = clone(hotmartApproved);
    sample.data.purchase.transaction = 'HP16015479281022';
    expect((await send(s, 'hotmart', req('hotmart', sample))).body.test).toBe(true);
    expect((await send(s, 'hotmart', req('hotmart', hotmartApproved))).body.test).toBe(false);
  });
  it('cliente com código de teste: teste com Meta na fila, mas compra real ainda mescla a identidade', async () => {
    const s = setup(tables({ visitors: [visit()], testCode: 'TEST12345' }));
    const { body } = await send(s, 'hotmart', req('hotmart', hotmartApproved));
    expect(body).toMatchObject({ test: true, meta: 'queued' });
    expect(s.db.tables.identities).toHaveLength(1);
  });
  it('sem destino Meta: meta none', async () => {
    const t = tables();
    t.destinations = t.destinations!.filter((d) => d.kind !== 'meta');
    const s = setup(t);
    expect((await send(s, 'kiwify', req('kiwify', kiwifyPaid))).body).toMatchObject({ meta: 'none', ga4: false });
  });
  it('Kiwify carrinho abandonado (sem order_status) → 200 ignored', async () => {
    const s = setup();
    const { res, body } = await send(s, 'kiwify', req('kiwify', { checkout_link: 'abc', email: 'a@b.com', webhook_event_type: 'order_abandoned' }));
    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true, result: 'ignored' });
  });
});

describe('router', () => {
  it('/w/hotmart/:token e /w/kiwify/:token chegam ao webhook; outra plataforma → 404', async () => {
    const db = makeFakeDb(tables());
    const c = makeCtx();
    const ok = await route(req('hotmart', hotmartCanceled), env, c.ctx, { db, now: () => NOW });
    expect(ok.status).toBe(200);
    const ok2 = await route(req('kiwify', kiwifyRefused), env, c.ctx, { db, now: () => NOW });
    expect(ok2.status).toBe(200);
    const nf = await route(req('eduzz', hotmartCanceled), env, c.ctx, { db, now: () => NOW });
    expect(nf.status).toBe(404);
  });
});
