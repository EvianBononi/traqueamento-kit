import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashUserData, sha256Hex } from '@tk/core';
import type { CanonicalEvent } from '@tk/core';
import { buildMetaEvent } from '@tk/connector-meta';
import { __resetCachesForTests } from '../src/clients';
import type { DispatchFn } from '../src/collect';
import type { Env } from '../src/env';
import { route } from '../src/router';
import { __resetWebhookRateLimitForTests, handleWebhook } from '../src/webhook';
import { ghlLeadEventId, parseGhl } from '../src/webhook-ghl';
import type { GhlLead } from '../src/webhook-ghl';
import { makeFakeDb } from './helpers/fake-db';
import type { FakeDb, FakeTables } from './helpers/fake-db';
import ghlForm from './fixtures/ghl-form-submitted.json';

const env = {} as Env;
const NOW = Date.parse('2026-12-02T14:00:00.000Z');
const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f901234';
const V = '0b6c1d3e-8f2a-4c5b-9d7e-1a2b3c4d5e6f'; // o tk_vid da fixture
const V2 = '5d1e2f3a-4b5c-4d6e-8f7a-9b0c1d2e3f4a';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
const clone = <T>(v: T): T => structuredClone(v);
const leadOf = (b: unknown) => (parseGhl(b) as { lead: GhlLead }).lead;

function tables(over: { visitors?: FakeTables['visitors']; identities?: FakeTables['identities']; testCode?: string } = {}): FakeTables {
  return {
    clients: [
      { id: 'cli-a', name: 'A', slug: 'a', default_ddi: '55', published_version: null, webhook_token: TOKEN },
      { id: 'cli-b', name: 'B', slug: 'b', default_ddi: '55', published_version: null, webhook_token: 'ffffeeeeddddccccbbbbaaaa999988887777' },
    ],
    config_versions: [],
    destinations: [
      { id: 'a-meta', client_id: 'cli-a', kind: 'meta', public_config: { pixel_id: '1234567890123', ...(over.testCode ? { test_event_code: over.testCode } : {}) }, enabled: true },
      { id: 'a-ga4', client_id: 'cli-a', kind: 'ga4', public_config: { measurement_id: 'G-ABC123XYZ9' }, enabled: true },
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
  last_page_url: 'https://www.a.com.br/inscricao',
  attribution: { utm: { source: 'facebook', campaign: 'dez' }, click_ids: { fbclid: 'IwAR2xyz' } },
  ...over,
});

function setup(t: FakeTables = tables()) {
  return { db: makeFakeDb(t), dispatch: vi.fn<DispatchFn>(async () => {}) };
}

function req(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`https://t.motor.test/w/ghl/${TOKEN}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '34.70.1.2', 'user-agent': 'GoHighLevel', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function send(s: { db: FakeDb; dispatch: ReturnType<typeof vi.fn<DispatchFn>> }, r: Request, nowMs = NOW) {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException: () => {} } as unknown as ExecutionContext;
  const res = await handleWebhook(r, env, ctx, 'ghl', TOKEN, { db: s.db, now: () => nowMs, dispatchNow: s.dispatch });
  await Promise.all(pending);
  return { res, body: (await res.json()) as Record<string, unknown> };
}

const payloadOf = (db: FakeDb, i = 0) => db.tables.events![i]!.payload as CanonicalEvent;

beforeEach(() => {
  __resetCachesForTests();
  __resetWebhookRateLimitForTests();
});
afterEach(() => vi.restoreAllMocks());

describe('webhook GHL: lead ligado à visita pelo tk_vid', () => {
  it('Lead website com os dados da visita, identidade mesclada, Meta Lead + GA4 generate_lead', async () => {
    const s = setup(tables({ visitors: [visit()] }));
    const { res, body } = await send(s, req(ghlForm));
    const eventId = await ghlLeadEventId(leadOf(ghlForm), NOW);
    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true, result: 'processed', event_id: eventId, matched: 'tk_vid', test: false, meta: 'queued', ga4: true });

    const row = s.db.tables.events![0]!;
    expect(row).toMatchObject({ client_id: 'cli-a', event_id: eventId, event_name: 'lead', source: 'webhook:ghl', visitor_id: V, is_navigation: false });
    const hashes = await hashUserData(
      { em: 'Ana.Ferreira@Exemplo.com.br', ph: '+5500988888888', fn: 'Ana', ln: 'Paula Ferreira', ct: 'São Paulo', st: 'SP', zp: '01310-100', country: 'BR' },
      { ddi: '55' },
    );
    const ev = payloadOf(s.db);
    expect(ev).toMatchObject({
      event_name: 'lead',
      source: 'webhook:ghl',
      event_time: NOW / 1000,
      visitor_id: V,
      // a URL da atribuição do GHL (página do site), não a última vista
      page_url: 'https://www.a.com.br/inscricao?utm_source=facebook&utm_medium=cpc&utm_campaign=dez&fbclid=IwAR3ghlClick',
      fbp: 'fb.1.1764680000000.1234567890',
      fbc: 'fb.1.1764680000000.IwAR2xyz',
      ga_client_id: '1234567890.1764680000',
      ga_session_id: '1764683000',
      ip: '203.0.113.10',
      user_agent: UA,
      user: { ...hashes, external_id: await sha256Hex(V) },
    });
    expect(ev).not.toHaveProperty('commerce');
    expect(ev).not.toHaveProperty('test');
    expect(JSON.stringify(row)).not.toContain('Ferreira');

    expect(s.db.tables.identities![0]).toMatchObject({ client_id: 'cli-a', visitor_id: V, em: hashes.em, ph: hashes.ph });
    expect(s.db.tables.deliveries!.map((d) => [d.destination_id, d.platform_event_name, d.status])).toEqual([
      ['a-meta', 'Lead', 'pending'],
      ['a-ga4', 'generate_lead', 'pending'],
    ]);
    expect(s.dispatch).toHaveBeenCalledTimes(1);

    const meta = buildMetaEvent(ev, 'Lead');
    expect(meta).toMatchObject({ action_source: 'website', event_source_url: ev.page_url, user_data: { client_ip_address: '203.0.113.10', client_user_agent: UA } });
  });

  it('URL da atribuição é o próprio iframe do GHL → event_source_url = última página vista', async () => {
    const s = setup(tables({ visitors: [visit()] }));
    const b = clone(ghlForm) as any;
    b.contact.attributionSource.url = `https://link.msgsndr.com/widget/form/Fm8?tk_vid=${V}`;
    await send(s, req(b));
    expect(payloadOf(s.db).page_url).toBe('https://www.a.com.br/inscricao');
  });

  it('visita sem fbc: monta o fbc a partir do fbclid da atribuição', async () => {
    const s = setup(tables({ visitors: [visit({ fbc: null })] }));
    await send(s, req(ghlForm));
    expect(payloadOf(s.db).fbc).toBe(`fb.1.${NOW}.IwAR3ghlClick`);
  });

  it('reenvio do GHL (mesmo contato, mesmo dia) não duplica; outro dia vira outro Lead', async () => {
    const s = setup(tables({ visitors: [visit()] }));
    await send(s, req(ghlForm));
    const again = await send(s, req(ghlForm), NOW + 2 * 3600_000);
    expect(again.body.result).toBe('duplicate');
    expect(s.db.tables.events).toHaveLength(1);
    expect(s.db.tables.deliveries).toHaveLength(2);
    expect(s.dispatch).toHaveBeenCalledTimes(1);
    const tomorrow = await send(s, req(ghlForm), NOW + 86_400_000);
    expect(tomorrow.body.result).toBe('processed');
    expect(s.db.tables.events).toHaveLength(2);
  });

  it('tk_vid de visita de outro cliente nunca é usado', async () => {
    const s = setup(tables({ visitors: [visit({ client_id: 'cli-b' })] }));
    const { body } = await send(s, req(ghlForm));
    expect(body.matched).toBeNull();
    expect(payloadOf(s.db)).not.toHaveProperty('visitor_id');
  });
});

describe('webhook GHL: lead ligado pelo e-mail', () => {
  it('sem tk_vid, acha a visita pelo hash do e-mail na identidade do mesmo cliente', async () => {
    const { em } = await hashUserData({ em: 'ana.ferreira@exemplo.com.br' }, { ddi: '55' });
    const s = setup(
      tables({
        visitors: [visit({ id: V2 })],
        identities: [{ visitor_id: V2, client_id: 'cli-a', em, updated_at: '2026-12-02T13:00:00.000Z' }],
      }),
    );
    const b = clone(ghlForm) as Record<string, unknown>;
    delete b.tk_vid;
    const { body } = await send(s, req(b));
    expect(body).toMatchObject({ result: 'processed', matched: 'email', ga4: true });
    expect(payloadOf(s.db).visitor_id).toBe(V2);
  });
});

describe('webhook GHL: lead sem visita', () => {
  it('system_generated só com hashes e o fbc do fbclid; sem IP/UA; só a Meta', async () => {
    const s = setup();
    const { body } = await send(s, req(ghlForm));
    expect(body).toMatchObject({ result: 'processed', matched: null, meta: 'queued', ga4: false });
    const ev = payloadOf(s.db);
    for (const k of ['visitor_id', 'ip', 'user_agent', 'ga_client_id', 'page_url']) expect(ev).not.toHaveProperty(k);
    expect(ev.fbc).toBe(`fb.1.${NOW}.IwAR3ghlClick`);
    expect(ev.utm).toEqual({ source: 'facebook', medium: 'cpc', campaign: 'dez', content: 'video-1' });
    expect(ev.user).not.toHaveProperty('external_id');
    expect(s.db.tables.identities).toEqual([]);
    expect(s.db.tables.deliveries!.map((d) => [d.destination_id, d.platform_event_name])).toEqual([['a-meta', 'Lead']]);
    const meta = buildMetaEvent(ev, 'Lead');
    expect(meta.action_source).toBe('system_generated');
    expect(meta).not.toHaveProperty('event_source_url');
    expect(meta.user_data).toMatchObject({ fbc: `fb.1.${NOW}.IwAR3ghlClick` });
    expect(meta.user_data).not.toHaveProperty('client_ip_address');
  });
});

describe('webhook GHL: teste e rejeições', () => {
  it('X-TK-Test: 1 marca como teste e não mexe na identidade', async () => {
    const s = setup(tables({ visitors: [visit()] }));
    const { body } = await send(s, req(ghlForm, { 'x-tk-test': '1' }));
    expect(body).toMatchObject({ test: true, matched: 'tk_vid', meta: 'skipped_no_test_code', ga4: true });
    expect(payloadOf(s.db).test).toBe(true);
    expect(s.db.writes.filter((w) => w.table === 'identities')).toEqual([]);
  });
  it('e-mail @example.com vira teste mesmo sem o cabeçalho', async () => {
    const s = setup(tables({ testCode: 'TEST1' }));
    const b = { ...clone(ghlForm), email: 'teste@example.com' };
    expect((await send(s, req(b))).body).toMatchObject({ test: true, meta: 'queued' });
  });
  it('JSON inválido ou sem contato → 400, nada gravado', async () => {
    const s = setup();
    expect((await send(s, req('{x'))).res.status).toBe(400);
    expect((await send(s, req({ first_name: 'Ana' }))).res.status).toBe(400);
    expect(s.db.writes).toEqual([]);
  });
  it('router: POST /w/ghl/:token chega ao webhook', async () => {
    const db = makeFakeDb(tables());
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
    const res = await route(req(ghlForm), env, ctx, { db, now: () => NOW });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, unknown>).result).toBe('processed');
  });
});
