import type { CanonicalEvent } from '@tk/core';
import { DEFAULT_CONSENT } from '@tk/core';
import { describe, expect, it } from 'vitest';
import { ga4Connector } from './index';

const MID = 'G-ABC123XYZ9';
const SECRET = 'mp_Secret-123';

function ev(over: Partial<CanonicalEvent> = {}): CanonicalEvent {
  return {
    client_id: 'c1',
    event_id: 'e7b1c2d4-0000-5000-8000-000000000001',
    event_name: 'purchase',
    event_time: 1763460000,
    source: 'webhook:hotmart',
    visitor_id: 'v1',
    ga_client_id: '1234567890.1763400000',
    ga_session_id: '1763459000',
    utm: {},
    click_ids: {},
    consent: DEFAULT_CONSENT,
    user: { em: 'h_em' },
    commerce: {
      value: 497,
      currency: 'BRL',
      order_id: 'HP17320000000001',
      content_ids: ['4567890'],
      content_name: 'Curso Tráfego Pago',
      items: [{ id: '4567890', name: 'Curso Tráfego Pago', price: 497, quantity: 1 }],
    },
    ...over,
  };
}

const build = (e: CanonicalEvent, pub: Record<string, unknown> = { measurement_id: MID }, secret = SECRET) =>
  ga4Connector.buildServerRequest(e, { event_name: 'purchase' }, pub, secret);

describe('ga4 connector', () => {
  it('builds_measurement_protocol_purchase', () => {
    const req = build(ev());
    expect(req?.url).toBe(`https://www.google-analytics.com/mp/collect?measurement_id=${MID}&api_secret=${SECRET}`);
    expect(req?.init.method).toBe('POST');
    expect(JSON.parse(String(req?.init.body))).toEqual({
      client_id: '1234567890.1763400000',
      timestamp_micros: 1763460000000000,
      events: [
        {
          name: 'purchase',
          params: {
            transaction_id: 'HP17320000000001',
            value: 497,
            currency: 'BRL',
            items: [{ item_id: '4567890', item_name: 'Curso Tráfego Pago', price: 497, quantity: 1 }],
            session_id: '1763459000',
            engagement_time_msec: 1,
          },
        },
      ],
    });
  });

  it('debug_mode_only_for_test_events', () => {
    const body = JSON.parse(String(build(ev({ test: true }))?.init.body));
    expect(body.events[0].params.debug_mode).toBe(true);
    expect(JSON.parse(String(build(ev())?.init.body)).events[0].params).not.toHaveProperty('debug_mode');
  });

  it('omits_session_id_when_unknown_and_builds_item_from_content', () => {
    const { ga_session_id: _s, ...rest } = ev();
    const body = JSON.parse(String(build({ ...rest, commerce: { value: 97, currency: 'BRL', order_id: 'K1', content_ids: ['p1'], content_name: 'E-book' } })?.init.body));
    expect(body.events[0].params).not.toHaveProperty('session_id');
    expect(body.events[0].params.items).toEqual([{ item_id: 'p1', item_name: 'E-book', price: 97, quantity: 1 }]);
  });

  it('returns_null_without_client_id_bad_measurement_id_or_secret', () => {
    const { ga_client_id: _g, ...noCid } = ev();
    expect(build(noCid)).toBeNull();
    expect(build(ev(), {})).toBeNull();
    expect(build(ev(), { measurement_id: 'UA-123-1' })).toBeNull();
    expect(build(ev(), { measurement_id: 'G-ABC&x=1' })).toBeNull();
    expect(build(ev(), { measurement_id: MID }, '')).toBeNull();
  });

  it('encodes_secret_in_url', () => {
    expect(build(ev(), { measurement_id: MID }, 'a&b=c')?.url).toContain('api_secret=a%26b%3Dc');
  });

  it('classify', () => {
    expect(ga4Connector.classify(204, '')).toBe('sent');
    expect(ga4Connector.classify(200, '')).toBe('sent');
    expect(ga4Connector.classify(429, '')).toBe('retry');
    expect(ga4Connector.classify(500, '')).toBe('retry');
    expect(ga4Connector.classify(400, '')).toBe('failed');
    expect(ga4Connector.classify(403, '')).toBe('failed');
  });

  it('declares_fields_and_browser_config', () => {
    expect(ga4Connector.kind).toBe('ga4');
    expect(ga4Connector.maxEventAgeSec).toBe(72 * 3600);
    expect(ga4Connector.credentialFields.map((f) => [f.key, f.secret])).toEqual([['measurement_id', false], ['api_secret', true]]);
    expect(ga4Connector.browserConfig({ measurement_id: MID, api_secret: 'x' })).toEqual({ measurement_id: MID });
  });
});
