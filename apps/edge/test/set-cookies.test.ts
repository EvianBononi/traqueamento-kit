import { describe, expect, it } from 'vitest';
import type { CollectRequest } from '@tk/core';
import { buildSetCookies, randomTenDigits, resolveCookieState } from '../src/set-cookies';
import type { CookieState } from '../src/set-cookies';

const NOW = 1763460000000;
const V = '0b6c1d3e-8f2a-4c5b-9d7e-1a2b3c4d5e6f';
const V2 = '9f8e7d6c-5b4a-4321-8fed-cba987654321';
const ATTRS = 'Domain=a.com.br; Path=/; Max-Age=34560000; Secure; SameSite=Lax';
const body = (over: Partial<CollectRequest> = {}): CollectRequest => ({
  v: 1,
  events: [{ event_id: V, key: 'page_view', time: NOW, url: 'https://www.a.com.br/' }],
  ...over,
});
let seq = 0;
const rand = () => 1000000000 + ++seq;

describe('buildSetCookies', () => {
  const state: CookieState = {
    vid: V,
    fbp: 'fb.1.1763460000000.1234567890',
    fbc: 'fb.1.1763460000000.AbC',
    ga: 'GA1.1.1234567890.1763460000',
    gcl_aw: 'GCL.1763460000.Cj0K',
  };

  it('emits_every_present_cookie_with_exact_attributes', () => {
    expect(buildSetCookies(state, [], 'a.com.br', 'completo')).toEqual([
      `tk_vid=${V}; ${ATTRS}`,
      `_fbp=fb.1.1763460000000.1234567890; ${ATTRS}`,
      `_fbc=fb.1.1763460000000.AbC; ${ATTRS}`,
      `_ga=GA1.1.1234567890.1763460000; ${ATTRS}`,
      `_gcl_aw=GCL.1763460000.Cj0K; ${ATTRS}`,
    ]);
  });

  it('omits_absent_optional_cookies', () => {
    const out = buildSetCookies({ vid: V, fbp: state.fbp, ga: state.ga }, ['vid'], 'a.com.br', 'cname');
    expect(out.map((c) => c.split('=')[0])).toEqual(['tk_vid', '_fbp', '_ga']);
  });

  it('sem_dns_sets_nothing', () => {
    expect(buildSetCookies(state, ['vid', 'fbp'], 'a.com.br', 'sem_dns')).toEqual([]);
  });

  it('never_emits_a_value_with_unsafe_characters', () => {
    const out = buildSetCookies({ ...state, fbc: 'fb.1.1.x; Domain=evil.com' }, [], 'a.com.br', 'completo');
    expect(out.some((c) => c.includes('evil'))).toBe(false);
    expect(out).toHaveLength(4);
  });
});

describe('resolveCookieState', () => {
  it('first_visit_creates_everything', () => {
    const { state, changed } = resolveCookieState(null, body(), 'https://www.a.com.br/?fbclid=AbC&gclid=Cj0K', NOW, () => 1234567890);
    expect(state.vid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(state.fbp).toBe('fb.1.1763460000000.1234567890');
    expect(state.fbc).toBe('fb.1.1763460000000.AbC');
    expect(state.ga).toBe('GA1.1.1234567890.1763460000');
    expect(state.gcl_aw).toBe('GCL.1763460000.Cj0K');
    expect(changed.sort()).toEqual(['fbc', 'fbp', 'ga', 'gcl_aw', 'vid']);
  });

  it('server_cookie_beats_body_beats_new', () => {
    const cookies = `tk_vid=${V}; _fbp=fb.1.1.123; _ga=GA1.1.111.222`;
    const b = body({ vid: V2, fbp: 'fb.1.2.456', fbc: 'fb.1.2.Body', ga: 'GA1.1.333.444' });
    const fromCookie = resolveCookieState(cookies, b, 'https://www.a.com.br/', NOW, rand);
    expect(fromCookie.state).toEqual({ vid: V, fbp: 'fb.1.1.123', fbc: 'fb.1.2.Body', ga: 'GA1.1.111.222' });
    expect(fromCookie.changed).toEqual(['fbc']);
    const fromBody = resolveCookieState(null, b, 'https://www.a.com.br/', NOW, rand);
    expect(fromBody.state).toEqual({ vid: V2, fbp: 'fb.1.2.456', fbc: 'fb.1.2.Body', ga: 'GA1.1.333.444' });
  });

  it('accepts_bare_ga_client_id_from_body', () => {
    const { state } = resolveCookieState(null, body({ ga: '333.444' }), 'https://www.a.com.br/', NOW, rand);
    expect(state.ga).toBe('GA1.1.333.444');
  });

  it('ignores_malformed_cookie_values', () => {
    const cookies = 'tk_vid=nao-e-uuid; _fbp=lixo; _ga=GA1.1.abc; _fbc=fb.1.1.x"y';
    const { state, changed } = resolveCookieState(cookies, body(), 'https://www.a.com.br/', NOW, () => 1234567890);
    expect(state.vid).not.toBe('nao-e-uuid');
    expect(state.fbp).toBe('fb.1.1763460000000.1234567890');
    expect(state.ga).toBe('GA1.1.1234567890.1763460000');
    expect(state.fbc).toBeUndefined();
    expect(changed.sort()).toEqual(['fbp', 'ga', 'vid']);
  });

  it('same_fbclid_keeps_fbc_new_fbclid_replaces_it', () => {
    const cookies = `tk_vid=${V}; _fbp=fb.1.1.123; _fbc=fb.1.1.AbC; _ga=GA1.1.111.222`;
    const same = resolveCookieState(cookies, body(), 'https://www.a.com.br/?fbclid=AbC', NOW, rand);
    expect(same.state.fbc).toBe('fb.1.1.AbC');
    expect(same.changed).toEqual([]);
    const other = resolveCookieState(cookies, body(), 'https://www.a.com.br/?fbclid=XyZ', NOW, rand);
    expect(other.state.fbc).toBe(`fb.1.${NOW}.XyZ`);
    expect(other.changed).toEqual(['fbc']);
  });

  it('click_ids_with_unsafe_characters_are_ignored', () => {
    const url = 'https://www.a.com.br/?fbclid=' + encodeURIComponent('x; Domain=evil.com') + '&gclid=' + encodeURIComponent('a b');
    const { state } = resolveCookieState(null, body(), url, NOW, rand);
    expect(state.fbc).toBeUndefined();
    expect(state.gcl_aw).toBeUndefined();
  });

  it('keeps_existing_gcl_aw_without_gclid_and_renews_with_gclid', () => {
    const cookies = `tk_vid=${V}; _gcl_aw=GCL.1.Old`;
    expect(resolveCookieState(cookies, body(), 'https://www.a.com.br/', NOW, rand).state.gcl_aw).toBe('GCL.1.Old');
    expect(resolveCookieState(cookies, body(), 'https://www.a.com.br/?gclid=New', NOW, rand).state.gcl_aw).toBe('GCL.1763460000.New');
  });
});

describe('randomTenDigits', () => {
  it('always_returns_a_10_digit_integer', () => {
    for (let i = 0; i < 200; i++) expect(String(randomTenDigits())).toMatch(/^[1-9]\d{9}$/);
  });
});
