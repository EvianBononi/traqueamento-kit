import type { CanonicalEvent } from '@tk/core';
import { DEFAULT_CONSENT } from '@tk/core';
import { describe, expect, it } from 'vitest';
import { META_GRAPH_VERSION, metaConnector } from './index';
import { buildMetaEvent } from './payload';

const PIXEL = '1234567890123';

function ev(over: Partial<CanonicalEvent> = {}): CanonicalEvent {
  return {
    client_id: 'c1',
    event_id: 'e7b1c2d4-0000-4000-8000-000000000001',
    event_name: 'Lead',
    event_time: 1763460000,
    source: 'web',
    page_url: 'https://www.a.com.br/inscricao',
    ip: '200.1.2.3',
    user_agent: 'UA',
    fbp: 'fb.1.1.123',
    fbc: 'fb.1.1763460000000.AbC',
    utm: {},
    click_ids: {},
    consent: DEFAULT_CONSENT,
    user: { em: 'h_em', ph: 'h_ph', fn: 'h_fn', ln: 'h_ln', ct: 'h_ct', st: 'h_st', zp: 'h_zp', country: 'h_c', external_id: 'h_x' },
    ...over,
  };
}

const build = (e: CanonicalEvent, pub: Record<string, unknown> = { pixel_id: PIXEL }, secret = 'TOKEN') =>
  metaConnector.buildServerRequest(e, { event_name: e.event_name }, pub, secret);

describe('meta payload', () => {
  it('builds_lead_payload_exactly', () => {
    expect(buildMetaEvent(ev(), 'Lead')).toEqual({
      event_name: 'Lead',
      event_time: 1763460000,
      event_id: 'e7b1c2d4-0000-4000-8000-000000000001',
      action_source: 'website',
      event_source_url: 'https://www.a.com.br/inscricao',
      user_data: {
        em: ['h_em'], ph: ['h_ph'], fn: ['h_fn'], ln: ['h_ln'], ct: ['h_ct'], st: ['h_st'], zp: ['h_zp'],
        country: ['h_c'], external_id: ['h_x'],
        fbp: 'fb.1.1.123', fbc: 'fb.1.1763460000000.AbC', client_ip_address: '200.1.2.3', client_user_agent: 'UA',
      },
    });
  });

  it('omits_empty_fields', () => {
    const { fbc: _fbc, ...rest } = ev();
    const out = buildMetaEvent({ ...rest, user: { em: 'h_em', fn: '' } }, 'Lead') as { user_data: Record<string, unknown> };
    expect(Object.keys(out.user_data).sort()).toEqual(['client_ip_address', 'client_user_agent', 'em', 'fbp']);
    expect(JSON.stringify(out)).not.toMatch(/null|\[\]/);
    expect(out).not.toHaveProperty('custom_data');
  });

  it('custom_data_for_purchase', () => {
    const out = buildMetaEvent(ev({ commerce: { value: 197, currency: 'BRL', order_id: 'HP123', content_ids: ['curso-x'] } }), 'Purchase');
    expect(out.custom_data).toEqual({ value: 197, currency: 'BRL', order_id: 'HP123', content_ids: ['curso-x'], content_type: 'product' });
  });

  it('omits_custom_data_when_commerce_empty', () => {
    expect(buildMetaEvent(ev({ commerce: {} }), 'Lead')).not.toHaveProperty('custom_data');
  });

  it('custom_event_name_sent_exactly', () => {
    expect(buildMetaEvent(ev(), 'LeadQualificado').event_name).toBe('LeadQualificado');
    const req = metaConnector.buildServerRequest(ev(), { event_name: 'LeadQualificado' }, { pixel_id: PIXEL }, 'T');
    expect(JSON.parse(String(req?.init.body)).data[0].event_name).toBe('LeadQualificado');
  });

  it('non_web_source_uses_system_generated_without_web_fields', () => {
    const out = buildMetaEvent(ev({ source: 'webhook:hotmart' }), 'Purchase') as Record<string, any> & { user_data: Record<string, unknown> };
    expect(out.action_source).toBe('system_generated');
    expect(out).not.toHaveProperty('event_source_url');
    expect(out.user_data).not.toHaveProperty('client_ip_address');
    expect(out.user_data).not.toHaveProperty('client_user_agent');
    expect(out.user_data.em).toEqual(['h_em']);
  });

  it('webhook_purchase_matched_to_visit_is_website_with_visit_data', () => {
    const out = buildMetaEvent(
      ev({
        source: 'webhook:hotmart',
        visitor_id: 'v1',
        page_url: 'https://www.a.com.br/obrigado',
        commerce: { value: 497, currency: 'BRL', order_id: 'HP1', content_ids: ['123'], content_name: 'Curso X', content_type: 'product' },
      }),
      'Purchase',
    ) as Record<string, any>;
    expect(out.action_source).toBe('website');
    expect(out.event_source_url).toBe('https://www.a.com.br/obrigado');
    expect(out.user_data.client_ip_address).toBe('200.1.2.3');
    expect(out.user_data.client_user_agent).toBe('UA');
    expect(out.user_data.fbp).toBe('fb.1.1.123');
    expect(out.custom_data).toEqual({
      value: 497, currency: 'BRL', order_id: 'HP1', content_ids: ['123'], content_type: 'product', content_name: 'Curso X',
    });
  });

  it('webhook_purchase_matched_without_page_stays_system_generated', () => {
    const out = buildMetaEvent(ev({ source: 'webhook:kiwify', visitor_id: 'v1', page_url: undefined }), 'Purchase') as Record<string, any>;
    expect(out.action_source).toBe('system_generated');
    expect(out.user_data).not.toHaveProperty('client_ip_address');
  });
});

describe('meta connector', () => {
  it('test_event_without_test_code_is_skipped', () => {
    expect(build(ev({ test: true }), { pixel_id: PIXEL })).toBeNull();
    const body = JSON.parse(String(build(ev({ test: true }), { pixel_id: PIXEL, test_event_code: 'TEST9' })?.init.body));
    expect(body.test_event_code).toBe('TEST9');
  });

  it('token_in_body_not_url', () => {
    const req = build(ev(), { pixel_id: PIXEL, test_event_code: 'TEST123' }, 'SECRET_TOKEN');
    expect(req?.url).toBe(`https://graph.facebook.com/${META_GRAPH_VERSION}/${PIXEL}/events`);
    expect(req?.url).not.toContain('access_token');
    expect(req?.url).not.toContain('?');
    expect(req?.init.method).toBe('POST');
    expect(req?.init.headers).toEqual({ 'Content-Type': 'application/json' });
    const body = JSON.parse(String(req?.init.body));
    expect(body.access_token).toBe('SECRET_TOKEN');
    expect(body.test_event_code).toBe('TEST123');
    expect(body.data).toHaveLength(1);
  });

  it('omits_test_event_code_unless_non_empty_string', () => {
    for (const t of [undefined, '', 5]) {
      const body = JSON.parse(String(build(ev(), { pixel_id: PIXEL, test_event_code: t })?.init.body));
      expect(body).not.toHaveProperty('test_event_code');
    }
  });

  it('returns_null_for_bad_pixel_or_empty_secret', () => {
    expect(build(ev(), {})).toBeNull();
    expect(build(ev(), { pixel_id: '123' })).toBeNull();
    expect(build(ev(), { pixel_id: 1234567890123 })).toBeNull();
    expect(build(ev(), { pixel_id: `${PIXEL}x` })).toBeNull();
    expect(build(ev(), { pixel_id: PIXEL }, '')).toBeNull();
  });

  it('classify', () => {
    expect(metaConnector.classify(200, '')).toBe('sent');
    expect(metaConnector.classify(429, '')).toBe('retry');
    expect(metaConnector.classify(500, '')).toBe('retry');
    expect(metaConnector.classify(503, '')).toBe('retry');
    expect(metaConnector.classify(400, '')).toBe('failed');
    expect(metaConnector.classify(401, '')).toBe('failed');
  });

  it('classify_transient_meta_errors_on_400_as_retry', () => {
    const err = (e: Record<string, unknown>) => JSON.stringify({ error: { message: 'x', type: 'OAuthException', ...e } });
    expect(metaConnector.classify(400, err({ is_transient: true, code: 100 }))).toBe('retry');
    for (const code of [1, 2, 4, 17, 341, 613]) expect(metaConnector.classify(400, err({ code }))).toBe('retry');
    expect(metaConnector.classify(400, err({ code: 190 }))).toBe('failed'); // token inválido
    expect(metaConnector.classify(400, err({ code: 100, is_transient: false }))).toBe('failed');
    expect(metaConnector.classify(400, err({ code: '4' }))).toBe('failed'); // só número
    expect(metaConnector.classify(400, 'não é json')).toBe('failed');
    expect(metaConnector.classify(400, 'null')).toBe('failed');
    expect(metaConnector.classify(401, err({ code: 2 }))).toBe('failed'); // só no 400
  });

  it('browserConfig_exposes_only_pixel_id', () => {
    expect(metaConnector.browserConfig({ pixel_id: PIXEL, test_event_code: 'T', access_token: 'x' })).toEqual({ pixel_id: PIXEL });
  });

  it('declares_credential_fields', () => {
    expect(metaConnector.kind).toBe('meta');
    expect(metaConnector.maxEventAgeSec).toBe(604800);
    expect(metaConnector.credentialFields.map((f) => [f.key, f.secret, !!f.optional])).toEqual([
      ['pixel_id', false, false], ['access_token', true, false], ['test_event_code', false, true],
    ]);
  });
});
