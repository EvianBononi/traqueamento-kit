import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WireEvent } from '@tk/core';
import { __resetCachesForTests, resolveClient, resolveWebhookClient } from '../src/clients';
import type { DispatchFn, EnrichContext } from '../src/collect';
import { claimDeliveries, dispatchDelivery, registry, SubrequestBudget } from '../src/dispatch';
import type { Env } from '../src/env';
import { enrichAndQueue } from '../src/identity';
import { handleWebhook } from '../src/webhook';
import { makeFakeDb } from './helpers/fake-db';
import type { FakeTables } from './helpers/fake-db';
import hotmartApproved from './fixtures/hotmart-purchase-approved.json';

const NOW = Date.parse('2026-12-02T14:00:00.000Z');
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const V = '0b6c1d3e-8f2a-4c5b-9d7e-1a2b3c4d5e6f';
const E1 = '123e4567-e89b-42d3-a456-426614174001';
const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f901234';

const leadDef = {
  key: 'lead',
  label: 'Lead',
  kind: 'standard',
  trigger: { type: 'page_view' },
  conditions: [],
  destinations: {
    meta: { enabled: true, event_name: 'Lead' },
    ga4: { enabled: true, event_name: 'generate_lead' },
    google_ads: { enabled: true, send_to: ['AW-1/abc'] },
    openai: { enabled: true, event_name: 'registration_completed', kind: 'standard' },
  },
};

/** Cliente com 2 pixels Meta (cada um com o próprio código de teste) e destinos que não vão pelo servidor. */
function tables(): FakeTables {
  return {
    client_hostnames: [{ hostname: 't.a.com.br', client_id: 'cli-a', mode: 'completo', allowed_origins: [] }],
    clients: [{ id: 'cli-a', name: 'A', slug: 'a', default_ddi: '55', published_version: 1, webhook_token: TOKEN }],
    config_versions: [
      {
        client_id: 'cli-a',
        version: 1,
        config: {
          version: 1,
          client_id: 'cli-a',
          meta: { pixel_id: '1111111111', pixel_ids: ['1111111111', '2222222222'] },
          ga4: { measurement_id: 'G-A', measurement_ids: ['G-A'] },
          google_ads: { conversion_id: 'AW-1', lead_label: 'abc', conversion_ids: ['AW-1'] },
          openai: { pixel_ids: ['oai_pixel_1'] },
          default_ddi: '55',
          events: [leadDef],
        },
      },
    ],
    destinations: [
      { id: 'meta-1', client_id: 'cli-a', kind: 'meta', public_config: { pixel_id: '1111111111', test_event_code: 'TEST1' }, enabled: true },
      { id: 'meta-2', client_id: 'cli-a', kind: 'meta', public_config: { pixel_id: '2222222222', test_event_code: 'TEST2' }, enabled: true },
      { id: 'ads', client_id: 'cli-a', kind: 'google_ads', public_config: { conversion_id: 'AW-1', conversions: [{ id: 'c1', name: 'Lead', label: 'abc', event_key: 'lead' }] }, enabled: true },
      { id: 'oai', client_id: 'cli-a', kind: 'openai', public_config: { pixel_id: 'oai_pixel_1' }, enabled: true },
      { id: 'tt', client_id: 'cli-a', kind: 'tiktok', public_config: {}, enabled: true },
      { id: 'out', client_id: 'cli-a', kind: 'custom', public_config: {}, enabled: true },
    ],
    visitors: [{ id: V, client_id: 'cli-a' }],
    identities: [],
    events: [],
    deliveries: [],
  };
}

const ctx = (): EnrichContext => ({
  vid: V,
  state: { vid: V, fbp: 'fb.1.1.1', ga: 'GA1.1.123.456' },
  ip: '1.2.3.4',
  ua: 'UA',
  geo: {},
  attribution: { utm: {}, click_ids: {} },
  env: { PII_KEY: KEY } as Env,
  nowMs: NOW,
});

beforeEach(() => __resetCachesForTests());
afterEach(() => vi.restoreAllMocks());

describe('vários pixels Meta e plataformas só do navegador', () => {
  it('resolveClient aceita a config nova e ignora tipos sem envio pelo servidor', async () => {
    const db = makeFakeDb(tables());
    const client = await resolveClient('t.a.com.br', db, NOW);
    expect(client?.config.meta?.pixel_ids).toEqual(['1111111111', '2222222222']);
    expect(client?.config.openai?.pixel_ids).toEqual(['oai_pixel_1']);
    expect(client?.destinations.map((d) => d.id)).toEqual(['meta-1', 'meta-2', 'ads']);
    const wh = await resolveWebhookClient(TOKEN, db, NOW);
    expect(wh?.config?.client_id).toBe('cli-a');
    expect(wh?.destinations.map((d) => d.id)).toEqual(['meta-1', 'meta-2', 'ads']);
  });

  it('evento do site: uma entrega por pixel Meta (mesmo event_id), cada uma com o próprio token e código de teste', async () => {
    const t = tables();
    const db = makeFakeDb(t, { 'meta-1': 'TOKEN_UM', 'meta-2': 'TOKEN_DOIS' });
    const client = (await resolveClient('t.a.com.br', db, NOW))!;
    t.events!.push({ client_id: 'cli-a', event_id: E1, event_name: 'lead', payload: {} });
    const wire: WireEvent = { event_id: E1, key: 'lead', time: NOW, url: 'https://www.a.com.br/' };
    const r = await enrichAndQueue(db, client, wire, ctx());
    expect(r.deliveryIds).toHaveLength(2);
    expect(t.deliveries!.map((d) => [d.destination_id, d.event_id, d.platform_event_name])).toEqual([
      ['meta-1', E1, 'Lead'],
      ['meta-2', E1, 'Lead'],
    ]);

    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 200 }));
    const rows = await claimDeliveries(db, r.deliveryIds, 10, NOW, new SubrequestBudget());
    for (const row of rows) await dispatchDelivery(db, row, {} as Env, NOW, { registry, fetch: (u, i) => globalThis.fetch(u, i) });
    const sent = spy.mock.calls.map(([url, init]) => {
      const body = JSON.parse(String(init!.body)) as { access_token: string; test_event_code: string; data: { event_id: string }[] };
      return [url, body.access_token, body.test_event_code, body.data[0]!.event_id];
    });
    expect(sent).toEqual([
      ['https://graph.facebook.com/v24.0/1111111111/events', 'TOKEN_UM', 'TEST1', E1],
      ['https://graph.facebook.com/v24.0/2222222222/events', 'TOKEN_DOIS', 'TEST2', E1],
    ]);
    expect(t.deliveries!.map((d) => d.status)).toEqual(['sent', 'sent']);
  });

  it('webhook de compra: uma entrega por pixel Meta; OpenAI, Google Ads e reservados não geram entrega', async () => {
    const t = tables();
    t.destinations = t.destinations!.map((d) => ({ ...d, public_config: { ...(d.public_config as object), test_event_code: undefined } }));
    const db = makeFakeDb(t);
    const pending: Promise<unknown>[] = [];
    const ectx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException: () => {} } as unknown as ExecutionContext;
    const dispatch = vi.fn<DispatchFn>(async () => {});
    const req = new Request(`https://t.motor.test/w/hotmart/${TOKEN}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '54.94.1.2' },
      body: JSON.stringify(hotmartApproved),
    });
    const res = await handleWebhook(req, {} as Env, ectx, 'hotmart', TOKEN, { db, now: () => NOW, dispatchNow: dispatch });
    await Promise.all(pending);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, result: 'processed', meta: 'queued' });
    expect(t.deliveries!.map((d) => [d.destination_id, d.platform_event_name])).toEqual([
      ['meta-1', 'Purchase'],
      ['meta-2', 'Purchase'],
    ]);
  });
});

describe('cliente sem Meta (só Google Ads e OpenAI, que vão pelo navegador)', () => {
  /** Config sem bloco `meta` e eventos sem destino Meta; nenhum destino com envio pelo servidor. */
  function semMeta(): FakeTables {
    const t = tables();
    const cfg = t.config_versions![0]!.config as Record<string, unknown>;
    delete cfg.meta;
    cfg.events = [{ ...leadDef, destinations: { google_ads: leadDef.destinations.google_ads, openai: leadDef.destinations.openai } }];
    t.destinations = t.destinations!.filter((d) => d.kind !== 'meta');
    return t;
  }

  it('evento do site: aceito, nenhuma entrega e nenhum erro', async () => {
    const t = semMeta();
    const db = makeFakeDb(t);
    const client = (await resolveClient('t.a.com.br', db, NOW))!;
    expect(client.config.meta).toBeUndefined();
    expect(client.destinations.map((d) => d.kind)).toEqual(['google_ads']);
    t.events!.push({ client_id: 'cli-a', event_id: E1, event_name: 'lead', payload: {} });
    const wire: WireEvent = { event_id: E1, key: 'lead', time: NOW, url: 'https://www.a.com.br/' };
    const r = await enrichAndQueue(db, client, wire, ctx());
    expect(r.deliveryIds).toEqual([]);
    expect(t.deliveries).toEqual([]);
  });

  it('webhook de compra: processado, Meta "none" e nenhuma entrega', async () => {
    const t = semMeta();
    const db = makeFakeDb(t);
    const pending: Promise<unknown>[] = [];
    const ectx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException: () => {} } as unknown as ExecutionContext;
    const req = new Request(`https://t.motor.test/w/hotmart/${TOKEN}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '54.94.1.2' },
      body: JSON.stringify(hotmartApproved),
    });
    const res = await handleWebhook(req, {} as Env, ectx, 'hotmart', TOKEN, { db, now: () => NOW, dispatchNow: vi.fn<DispatchFn>(async () => {}) });
    await Promise.all(pending);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, result: 'processed', meta: 'none' });
    expect(t.deliveries).toEqual([]);
  });
});
