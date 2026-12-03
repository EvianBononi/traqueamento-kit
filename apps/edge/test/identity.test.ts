import { describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '@tk/core';
import type { WireEvent } from '@tk/core';
import { resolveClient, __resetCachesForTests } from '../src/clients';
import type { EnrichContext } from '../src/collect';
import type { Env } from '../src/env';
import { enrichAndQueue, loadIdentity, upsertIdentity } from '../src/identity';
import { decryptPii, encryptPii } from '../src/pii-crypto';
import { clientFixture, makeFakeDb, mergeTables } from './helpers/fake-db';

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const NOW = 1763460000000;
const V = '0b6c1d3e-8f2a-4c5b-9d7e-1a2b3c4d5e6f';
const EM_HASH = '973dfe463ec85785f5f95af5ba3906eedb2d931c24e69824a89ea65dba4e813b';
const E = (n: number) => `123e4567-e89b-42d3-a456-42661417400${n}`;

const def = (key: string, meta?: string) => ({
  key,
  label: key,
  kind: 'standard',
  trigger: { type: 'page_view' },
  conditions: [],
  destinations: meta ? { meta: { enabled: true, event_name: meta } } : {},
});
const EVENTS = [def('page_view', 'PageView'), def('lead', 'Lead'), def('internal')];

async function setup() {
  __resetCachesForTests();
  const tables = mergeTables(
    clientFixture({ id: 'cli-a', hostname: 't.a.com.br', pixel: '111', origins: [], events: EVENTS }),
    { visitors: [{ id: V, client_id: 'cli-a' }], events: [], deliveries: [], identities: [] },
  );
  const db = makeFakeDb(tables);
  const client = (await resolveClient('t.a.com.br', db, NOW))!;
  const ctx = (over: Partial<EnrichContext> = {}): EnrichContext => ({
    vid: V,
    state: { vid: V, fbp: 'fb.1.1.1', ga: 'GA1.1.123.456' },
    ip: '1.2.3.4',
    ua: 'UA',
    geo: {},
    attribution: { utm: { source: 'g' }, click_ids: {} },
    env: { PII_KEY: KEY } as Env,
    nowMs: NOW,
    ...over,
  });
  const wire = (n: number, key: string, over: Partial<WireEvent> = {}): WireEvent => ({
    event_id: E(n),
    key,
    time: NOW,
    url: 'https://www.a.com.br/',
    ...over,
  });
  const claim = (n: number, key: string) => tables.events!.push({ client_id: 'cli-a', event_id: E(n), event_name: key, payload: {} });
  return { db, tables, client, ctx, wire, claim };
}

describe('pii-crypto', () => {
  it('encrypt_decrypt_roundtrip', async () => {
    const enc = await encryptPii({ em: 'a@b.com', ph: '98765' }, KEY);
    expect(enc).toMatch(/^[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$/);
    expect(await decryptPii(enc, KEY)).toEqual({ em: 'a@b.com', ph: '98765' });
  });
  it('two_encryptions_differ', async () => {
    expect(await encryptPii({ em: 'a@b.com' }, KEY)).not.toBe(await encryptPii({ em: 'a@b.com' }, KEY));
  });
  it('rejects_wrong_key', async () => {
    const enc = await encryptPii({ em: 'a@b.com' }, KEY);
    await expect(decryptPii(enc, btoa(String.fromCharCode(...new Uint8Array(32).fill(8))))).rejects.toThrow();
  });
});

describe('enrichAndQueue', () => {
  it('lead_then_pageview_is_enriched', async () => {
    const s = await setup();
    s.claim(1, 'lead');
    s.claim(2, 'page_view');
    await enrichAndQueue(s.db, s.client, s.wire(1, 'lead', { user: { em: 'test@example.com' } }), s.ctx());
    const { event } = await enrichAndQueue(s.db, s.client, s.wire(2, 'page_view'), s.ctx());
    expect(event.user.em).toBe(EM_HASH);
    expect(event.user.external_id).toBe(await sha256Hex(V));
    expect(s.tables.identities![0]!.pii_enc).toMatch(/\./);
  });

  it('partial_update_keeps_old_fields', async () => {
    const s = await setup();
    await upsertIdentity(s.db, 'cli-a', V, { em: 'test@example.com' }, '55', KEY);
    const merged = await upsertIdentity(s.db, 'cli-a', V, { ph: '(11) 98765-4321' }, '55', KEY);
    expect(merged.em).toBe(EM_HASH);
    expect(merged.ph).toBeTruthy();
    const stored = await loadIdentity(s.db, 'cli-a', V);
    expect(stored?.em).toBe(EM_HASH);
    expect(stored?.ph).toBe(merged.ph);
    expect(await decryptPii(String(s.tables.identities![0]!.pii_enc), KEY)).toEqual({ em: 'test@example.com', ph: '(11) 98765-4321' });
  });

  it('unreadable_previous_pii_enc_is_left_untouched_but_hashes_merge', async () => {
    const s = await setup();
    const OTHER = btoa(String.fromCharCode(...new Uint8Array(32).fill(8)));
    await upsertIdentity(s.db, 'cli-a', V, { em: 'test@example.com' }, '55', OTHER); // cifrado com outra chave
    const before = String(s.tables.identities![0]!.pii_enc);
    const merged = await upsertIdentity(s.db, 'cli-a', V, { ph: '(11) 98765-4321' }, '55', KEY);
    expect(merged.em).toBe(EM_HASH);
    expect(merged.ph).toBeTruthy();
    expect(s.tables.identities![0]).toMatchObject({ em: EM_HASH, ph: merged.ph, pii_enc: before });
    expect(await decryptPii(before, OTHER)).toEqual({ em: 'test@example.com' });
  });

  it('geo_fills_missing_city_state_country', async () => {
    const s = await setup();
    s.claim(1, 'page_view');
    const { event } = await enrichAndQueue(s.db, s.client, s.wire(1, 'page_view'), s.ctx({ geo: { country: 'BR', region: 'São Paulo', city: 'São Paulo' } }));
    expect(event.user.ct).toMatch(/^8f7f2f.*7b1e$/);
    expect(event.user.st).toMatch(/^be18b8.*f741$/);
    expect(event.user.country).toMatch(/^885036.*c40d$/);
  });

  it('geo_does_not_override_identity_fields', async () => {
    const s = await setup();
    await upsertIdentity(s.db, 'cli-a', V, { ct: 'Curitiba' }, '55', KEY);
    s.claim(1, 'page_view');
    const { event } = await enrichAndQueue(s.db, s.client, s.wire(1, 'page_view'), s.ctx({ geo: { city: 'São Paulo' } }));
    expect(event.user.ct).toBe(await sha256Hex('curitiba'));
  });

  it('event_without_meta_destination_creates_no_delivery', async () => {
    const s = await setup();
    s.claim(1, 'internal');
    s.claim(2, 'nao_definido');
    expect((await enrichAndQueue(s.db, s.client, s.wire(1, 'internal'), s.ctx())).deliveryIds).toEqual([]);
    expect((await enrichAndQueue(s.db, s.client, s.wire(2, 'nao_definido'), s.ctx())).deliveryIds).toEqual([]);
    expect(s.tables.deliveries).toHaveLength(0);
    expect(s.tables.events![1]!.payload).toMatchObject({ event_name: 'nao_definido' });
  });

  it('creates_one_pending_delivery_with_platform_name_and_is_idempotent', async () => {
    const s = await setup();
    s.claim(1, 'lead');
    const r = await enrichAndQueue(s.db, s.client, s.wire(1, 'lead'), s.ctx());
    expect(r.deliveryIds).toHaveLength(1);
    expect(s.tables.deliveries![0]).toMatchObject({
      client_id: 'cli-a',
      event_id: E(1),
      destination_id: 'cli-a-meta',
      platform_event_name: 'Lead',
      status: 'pending',
      next_attempt_at: new Date(NOW).toISOString(),
    });
    expect((await enrichAndQueue(s.db, s.client, s.wire(1, 'lead'), s.ctx())).deliveryIds).toEqual([]);
    expect(s.tables.deliveries).toHaveLength(1);
  });

  it('web_event_queues_only_meta_even_with_ga4_and_ads_enabled (gtag sends those in the browser)', async () => {
    const s = await setup();
    s.tables.destinations!.push(
      { id: 'cli-a-ga4', client_id: 'cli-a', kind: 'ga4', public_config: { measurement_id: 'G-ABC123XYZ9' }, enabled: true },
      { id: 'cli-a-ads', client_id: 'cli-a', kind: 'google_ads', public_config: {}, enabled: true },
    );
    const cfg = s.tables.config_versions![0]!.config as { events: Record<string, unknown>[] };
    cfg.events[1]!.destinations = { meta: { enabled: true, event_name: 'Lead' }, ga4: { enabled: true, event_name: 'generate_lead' }, google_ads: { enabled: true } };
    __resetCachesForTests();
    const client = (await resolveClient('t.a.com.br', s.db, NOW))!;
    s.claim(1, 'lead');
    const r = await enrichAndQueue(s.db, client, s.wire(1, 'lead'), s.ctx({ gaSessionId: '1764683000' }));
    expect(r.deliveryIds).toHaveLength(1);
    expect(s.tables.deliveries!.map((d) => d.destination_id)).toEqual(['cli-a-meta']);
    expect(r.event.ga_session_id).toBe('1764683000');
  });

  it('conditions_gate_deliveries_like_the_pixel_but_event_is_stored', async () => {
    const s = await setup();
    const lead = { ...def('lead', 'Lead'), conditions: [{ field: 'page_path', op: 'starts_with', value: '/inscricao' }] };
    const client = { ...s.client, config: { ...s.client.config, events: [lead] } } as typeof s.client;
    s.claim(1, 'lead');
    s.claim(2, 'lead');
    const miss = await enrichAndQueue(s.db, client, s.wire(1, 'lead', { url: 'https://www.a.com.br/obrigado?x=/inscricao' }), s.ctx());
    expect(miss.deliveryIds).toEqual([]);
    expect(s.tables.deliveries).toHaveLength(0);
    expect(s.tables.events![0]!.payload).toMatchObject({ event_id: E(1), event_name: 'lead' }); // o evento fica gravado
    const hit = await enrichAndQueue(s.db, client, s.wire(2, 'lead', { url: 'https://www.a.com.br/inscricao/turma-1?utm_source=fb' }), s.ctx());
    expect(hit.deliveryIds).toHaveLength(1);
    expect(s.tables.deliveries![0]).toMatchObject({ event_id: E(2), platform_event_name: 'Lead' });
  });

  it('whatsapp_link_click_config_resolves_and_queues_meta_contact', async () => {
    __resetCachesForTests();
    const whatsapp = {
      key: 'whatsapp',
      label: 'Contato (WhatsApp)',
      kind: 'standard',
      trigger: { type: 'link_click', url_contains: ['wa.me/', 'api.whatsapp.com/', 'whatsapp.com/send', 'web.whatsapp.com/'] },
      conditions: [],
      destinations: { meta: { enabled: true, event_name: 'Contact' }, ga4: { enabled: true, event_name: 'contact' }, google_ads: { enabled: false } },
    };
    const tables = mergeTables(
      clientFixture({ id: 'cli-w', hostname: 't.w.com.br', pixel: '222', events: [def('page_view', 'PageView'), whatsapp] }),
      { visitors: [{ id: V, client_id: 'cli-w' }], events: [], deliveries: [], identities: [] },
    );
    const db = makeFakeDb(tables);
    const client = await resolveClient('t.w.com.br', db, NOW);
    expect(client?.config.events.map((e) => e.trigger.type)).toEqual(['page_view', 'link_click']);
    tables.events!.push({ client_id: 'cli-w', event_id: E(1), event_name: 'whatsapp', payload: {} });
    const wire: WireEvent = { event_id: E(1), key: 'whatsapp', time: NOW, url: 'https://www.w.com.br/lp' };
    const ctx: EnrichContext = {
      vid: V,
      state: { vid: V, fbp: 'fb.1.1.1', ga: 'GA1.1.123.456' },
      ip: '',
      ua: '',
      geo: {},
      attribution: { utm: {}, click_ids: {} },
      env: { PII_KEY: KEY } as Env,
      nowMs: NOW,
    };
    const r = await enrichAndQueue(db, client!, wire, ctx);
    expect(r.deliveryIds).toHaveLength(1);
    expect(tables.deliveries).toEqual([expect.objectContaining({ event_id: E(1), destination_id: 'cli-w-meta', platform_event_name: 'Contact', status: 'pending' })]);
  });

  it('exclude_conditions_gate_deliveries_but_event_is_stored', async () => {
    const s = await setup();
    const lead = { ...def('lead', 'Lead'), exclude_conditions: [{ field: 'page_url', op: 'contains', value: '/obrigado' }] };
    const client = { ...s.client, config: { ...s.client.config, events: [lead] } } as typeof s.client;
    s.claim(1, 'lead');
    s.claim(2, 'lead');
    const miss = await enrichAndQueue(s.db, client, s.wire(1, 'lead', { url: 'https://www.a.com.br/obrigado' }), s.ctx());
    expect(miss.deliveryIds).toEqual([]);
    expect(s.tables.deliveries).toHaveLength(0);
    expect(s.tables.events![0]!.payload).toMatchObject({ event_id: E(1), event_name: 'lead' });
    const hit = await enrichAndQueue(s.db, client, s.wire(2, 'lead', { url: 'https://www.a.com.br/inscricao' }), s.ctx());
    expect(hit.deliveryIds).toHaveLength(1);
  });

  it('new_triggers_queue_meta_with_platform_name_and_store_browser_fired', async () => {
    __resetCachesForTests();
    const events = [
      def('page_view', 'PageView'),
      { ...def('typ_view', 'typ_view'), conditions: [{ field: 'page_path', op: 'contains', value: '/obrigado' }] },
      { ...def('lead_form', 'Lead'), trigger: { type: 'datalayer_event', event: 'lead_enviado' } },
      { ...def('agendar', 'Agendar'), trigger: { type: 'element_click', selector: '.btn' }, destinations: { meta: { enabled: true, event_name: 'Agendar', custom: true } } },
    ];
    const tables = mergeTables(
      clientFixture({ id: 'cli-n', hostname: 't.n.com.br', pixel: '333', events }),
      { visitors: [{ id: V, client_id: 'cli-n' }], events: [], deliveries: [], identities: [] },
    );
    const db = makeFakeDb(tables);
    const client = (await resolveClient('t.n.com.br', db, NOW))!;
    expect(client.config.events.map((e) => e.key)).toEqual(['page_view', 'typ_view', 'lead_form', 'agendar']);
    const s = await setup();
    const keys = ['typ_view', 'lead_form', 'agendar'];
    for (const [i, key] of keys.entries()) {
      tables.events!.push({ client_id: 'cli-n', event_id: E(i + 1), event_name: key, payload: {} });
      await enrichAndQueue(db, client, s.wire(i + 1, key, { url: 'https://www.n.com.br/obrigado', fired: ['meta', 'openai', 'meta'] }), s.ctx());
    }
    expect(tables.deliveries!.map((d) => [d.event_id, d.platform_event_name])).toEqual([
      [E(1), 'typ_view'],
      [E(2), 'Lead'],
      [E(3), 'Agendar'],
    ]);
    expect(tables.events!.map((e) => (e.payload as { browser_fired?: string[] }).browser_fired)).toEqual([
      ['meta', 'openai'],
      ['meta', 'openai'],
      ['meta', 'openai'],
    ]);
  });

  it('browser_fired_absent_when_wire_has_no_fired', async () => {
    const s = await setup();
    s.claim(1, 'lead');
    const { event } = await enrichAndQueue(s.db, s.client, s.wire(1, 'lead'), s.ctx());
    expect(event).not.toHaveProperty('browser_fired');
  });

  it('disabled_definition_creates_no_delivery_but_event_is_stored', async () => {
    const s = await setup();
    const client = { ...s.client, config: { ...s.client.config, events: [{ ...def('lead', 'Lead'), enabled: false }] } } as typeof s.client;
    s.claim(1, 'lead');
    expect((await enrichAndQueue(s.db, client, s.wire(1, 'lead'), s.ctx())).deliveryIds).toEqual([]);
    expect(s.tables.deliveries).toHaveLength(0);
    expect(s.tables.events![0]!.payload).toMatchObject({ event_id: E(1), event_name: 'lead' });
  });

  it('payload_has_no_plain_pii', async () => {
    const s = await setup();
    s.claim(1, 'lead');
    await enrichAndQueue(s.db, s.client, s.wire(1, 'lead', { user: { em: 'test@example.com', ph: '(11) 98765-4321' } }), s.ctx());
    const stored = JSON.stringify(s.tables.events![0]!.payload);
    expect(stored).not.toContain('test@example.com');
    expect(stored).not.toContain('98765');
    expect(stored).toContain(EM_HASH);
  });

  it('fills_event_fields_and_clamps_time', async () => {
    const s = await setup();
    s.claim(1, 'page_view');
    const old = await enrichAndQueue(s.db, s.client, s.wire(1, 'page_view', { time: 1000, ref: 'https://r.com', consent: { ad_storage: 'denied' } }), s.ctx());
    expect(old.event.event_time).toBe(Math.floor(NOW / 1000) - 604800);
    expect(old.event).toMatchObject({ page_url: 'https://www.a.com.br/', referrer: 'https://r.com', fbp: 'fb.1.1.1', ga_client_id: '123.456', ip: '1.2.3.4', user_agent: 'UA', source: 'web', utm: { source: 'g' } });
    expect(old.event.consent).toEqual({ ad_storage: 'denied', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' });
    s.claim(2, 'page_view');
    const future = await enrichAndQueue(s.db, s.client, s.wire(2, 'page_view', { time: NOW + 10_000_000 }), s.ctx());
    expect(future.event.event_time).toBe(Math.floor(NOW / 1000));
  });

  it('missing_pii_key_stores_hashes_only', async () => {
    const s = await setup();
    s.claim(1, 'lead');
    const { event } = await enrichAndQueue(s.db, s.client, s.wire(1, 'lead', { user: { em: 'test@example.com' } }), s.ctx({ env: {} as Env }));
    expect(event.user.em).toBe(EM_HASH);
    expect(s.tables.identities![0]).toMatchObject({ em: EM_HASH, pii_enc: null });
  });

  it('identity_of_other_client_is_not_read_or_overwritten', async () => {
    const s = await setup();
    s.tables.identities!.push({ visitor_id: V, client_id: 'cli-b', em: 'hash-b', pii_enc: 'enc-b' });
    expect(await loadIdentity(s.db, 'cli-a', V)).toBeNull();
    s.claim(1, 'lead');
    const { event } = await enrichAndQueue(s.db, s.client, s.wire(1, 'lead', { user: { ph: '11987654321' } }), s.ctx());
    expect(event.user.em).toBeUndefined();
    expect(s.tables.identities).toHaveLength(1);
    expect(s.tables.identities![0]).toMatchObject({ client_id: 'cli-b', em: 'hash-b', pii_enc: 'enc-b' });
    expect(event.user.ph).toBeTruthy(); // o evento ainda sai com o dado enviado
  });

  it('identity_failure_does_not_fail_event_and_logs_only_code', async () => {
    const s = await setup();
    s.claim(1, 'lead');
    const orig = s.db.from.bind(s.db);
    s.db.from = (t) => {
      const tb = orig(t);
      if (t !== 'identities') return tb;
      return { ...tb, upsert: () => { throw new Error('boom test@example.com'); } };
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await enrichAndQueue(s.db, s.client, s.wire(1, 'lead', { user: { em: 'test@example.com' } }), s.ctx());
    expect(r.event.user.em).toBe(EM_HASH);
    expect(r.deliveryIds).toHaveLength(1);
    expect(spy.mock.calls).toEqual([['identity_failed']]);
    spy.mockRestore();
  });
});
