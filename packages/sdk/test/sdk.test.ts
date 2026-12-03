import { describe, expect, it, vi } from 'vitest';
import type { EventDefinition } from '@tk/core';
import { splitFullName } from '@tk/core/normalize';
import {
  MOTOR,
  UUID_RE,
  VID,
  bodies,
  fbqCalls,
  flush,
  leadDef,
  loadScript,
  makeConfig,
  motorFetch,
  pageViewDef,
  sentEvents,
  usePage,
} from './page';

usePage();

function addLeadForm(extra = ''): HTMLFormElement {
  document.body.innerHTML = `
    <form id="form-inscricao" action="/obrigado">
      <input type="email" name="email" value="a@b.com">
      <input name="whatsapp" value="11987654321">
      ${extra}
      <button type="submit">Enviar</button>
    </form>`;
  return document.getElementById('form-inscricao') as HTMLFormElement;
}

function submit(form: HTMLFormElement): Event {
  const ev = new Event('submit', { bubbles: true, cancelable: true });
  form.dispatchEvent(ev);
  return ev;
}

describe('PageView', () => {
  it('pageview_sends_same_event_id_to_pixel_and_motor', async () => {
    const fetch = motorFetch();
    const fbq = await loadScript({ fetch });

    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${MOTOR}/c`);
    expect(init).toMatchObject({ method: 'POST', credentials: 'include', keepalive: true, headers: { 'Content-Type': 'text/plain' } });
    const body = bodies(fetch)[0]!;
    expect(body.v).toBe(1);
    expect(body.want_cfg).toBe(true);
    expect(body.events).toHaveLength(1);
    const pv = body.events[0]!;
    expect(pv.key).toBe('page_view');
    expect(pv.event_id).toMatch(UUID_RE);
    expect(pv.url).toBe('https://www.cliente.com.br/');

    expect(fbq).toHaveBeenCalledWith('init', '111', { external_id: VID });
    expect(fbq).toHaveBeenCalledWith('trackSingle', '111', 'PageView', {}, { eventID: pv.event_id });
    expect(fbqCalls(fbq, 'trackSingle')).toHaveLength(1);
  });

  it('uses_cached_config_when_motor_fails', async () => {
    localStorage.setItem('tk_cfg_www.cliente.com.br', JSON.stringify(makeConfig()));
    localStorage.setItem('tk_vid', VID);
    const fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const fbq = await loadScript({ fetch });

    const pv = sentEvents(fetch)[0]!;
    expect(fbq).toHaveBeenCalledWith('init', '111', { external_id: VID });
    expect(fbq).toHaveBeenCalledWith('trackSingle', '111', 'PageView', {}, { eventID: pv.event_id });
  });

  it('ignores_malformed_cache_and_keeps_tracking', async () => {
    const broken = { ...makeConfig(), events: [{ key: 'page_view' }, null] };
    localStorage.setItem('tk_cfg_www.cliente.com.br', JSON.stringify(broken));
    const fetch = motorFetch();
    const fbq = await loadScript({ fetch });
    const pv = sentEvents(fetch)[0]!;
    expect(pv.key).toBe('page_view');
    expect(fbq).toHaveBeenCalledWith('trackSingle', '111', 'PageView', {}, { eventID: pv.event_id });
  });

  it('falls_back_to_cache_after_1500ms_without_response', async () => {
    vi.useFakeTimers();
    localStorage.setItem('tk_cfg_www.cliente.com.br', JSON.stringify(makeConfig()));
    const fetch = vi.fn(() => new Promise(() => {}));
    const fbq = await loadScript({ fetch });

    await vi.advanceTimersByTimeAsync(1499);
    expect(fbq).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fbq).toHaveBeenCalledWith('init', '111', {});
    expect(fbqCalls(fbq, 'trackSingle')).toHaveLength(1);
  });

  it('saves_config_and_vid_from_response', async () => {
    await loadScript({ fetch: motorFetch() });
    expect(JSON.parse(localStorage.getItem('tk_cfg_www.cliente.com.br')!)).toEqual(makeConfig());
    expect(localStorage.getItem('tk_vid')).toBe(VID);
  });

  it('sends_stored_vid_and_platform_cookies', async () => {
    document.cookie = 'tk_vid=11111111-2222-4333-8444-555555555555; path=/';
    document.cookie = '_fbp=fb.1.1700000000000.1234567890; path=/';
    document.cookie = '_fbc=fb.1.1700000000000.abc; path=/';
    document.cookie = '_ga=GA1.1.123.456; path=/';
    localStorage.setItem('tk_vid', VID);
    const fetch = motorFetch();
    await loadScript({ fetch });
    expect(bodies(fetch)[0]).toMatchObject({
      vid: '11111111-2222-4333-8444-555555555555',
      fbp: 'fb.1.1700000000000.1234567890',
      fbc: 'fb.1.1700000000000.abc',
      ga: 'GA1.1.123.456',
    });
  });

  it('falls_back_to_localstorage_vid_and_ignores_malformed_vid', async () => {
    localStorage.setItem('tk_vid', VID);
    const fetch = motorFetch();
    await loadScript({ fetch });
    expect(bodies(fetch)[0]!.vid).toBe(VID);

    vi.resetModules();
    localStorage.setItem('tk_vid', 'not-a-uuid');
    delete (window as { tk?: unknown }).tk;
    const fetch2 = motorFetch();
    await loadScript({ fetch: fetch2 });
    expect(bodies(fetch2)[0]!.vid).toBeUndefined();
  });

  it('no_pixel_pageview_when_conditions_do_not_match_or_meta_disabled', async () => {
    const onlyBlog: EventDefinition = { ...pageViewDef, conditions: [{ field: 'page_path', op: 'starts_with', value: '/blog' }] };
    const fbq = await loadScript({ fetch: motorFetch(makeConfig([onlyBlog])) });
    expect(fbq).toHaveBeenCalledWith('init', '111', { external_id: VID });
    expect(fbqCalls(fbq, 'trackSingle')).toHaveLength(0);

    vi.resetModules();
    delete (window as { tk?: unknown }).tk;
    const disabled: EventDefinition = { ...pageViewDef, destinations: { meta: { enabled: false, event_name: 'PageView' } } };
    const fbq2 = await loadScript({ fetch: motorFetch(makeConfig([disabled])) });
    expect(fbqCalls(fbq2, 'trackSingle')).toHaveLength(0);
  });

  it('no_pixel_without_pixel_id', async () => {
    const cfg = { ...makeConfig(), meta: undefined };
    await loadScript({ fetch: motorFetch(cfg), fbq: null });
    expect((window as { fbq?: unknown }).fbq).toBeUndefined();
    expect(document.querySelector('script[src*="fbevents"]')).toBeNull();
  });

  it('loads_official_pixel_snippet_once', async () => {
    await loadScript({ fetch: motorFetch(), fbq: null });
    const fbq = (window as unknown as { fbq: { queue: unknown[][] } }).fbq;
    expect(document.querySelectorAll('script[src="https://connect.facebook.net/en_US/fbevents.js"]')).toHaveLength(1);
    expect(fbq.queue.map((a) => Array.from(a)[0])).toEqual(['init', 'trackSingle']);
  });

  it('does_nothing_when_loaded_twice', async () => {
    const fetch = motorFetch();
    await loadScript({ fetch });
    vi.resetModules();
    await import('../src/index');
    await flush();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('modo de teste (data-tk-test)', () => {
  it('test_mode_skips_pixel_but_still_sends_to_motor', async () => {
    document.head.innerHTML = `<script async data-tk-test src="${MOTOR}/s.js"></script>`;
    window.history.replaceState({}, '', '/inscricao');
    const fetch = motorFetch();
    const fbq = await loadScript({ fetch, fbq: null });
    void fbq;
    expect(document.querySelector('script[src*="fbevents"]')).toBeNull();
    expect((window as unknown as { fbq?: unknown }).fbq).toBeUndefined();
    submit(addLeadForm());
    await flush();
    expect(sentEvents(fetch).map((e) => e.key)).toEqual(['page_view', 'lead']);
  });

  it('test_mode_via_query_param', async () => {
    document.head.innerHTML = `<script async src="${MOTOR}/s.js?tk_test=1"></script>`;
    const fetch = motorFetch();
    const fbq = await loadScript({ fetch });
    expect(fbq).not.toHaveBeenCalled();
    expect(sentEvents(fetch).map((e) => e.key)).toEqual(['page_view']);
  });
});

describe('formulário', () => {
  it('form_submit_fires_lead_once_with_user', async () => {
    window.history.replaceState({}, '', '/inscricao');
    const fetch = motorFetch();
    const fbq = await loadScript({ fetch });
    const form = addLeadForm();

    submit(form);
    submit(form); // segundo envio no mesmo instante (< 2 s): ignorado
    await flush();

    const leads = sentEvents(fetch).filter((e) => e.key === 'lead');
    expect(leads).toHaveLength(1);
    const lead = leads[0]!;
    expect(lead.event_id).toMatch(UUID_RE);
    expect(lead.user).toEqual({ em: 'a@b.com', ph: '11987654321' });
    expect(lead.url).toBe('https://www.cliente.com.br/inscricao');
    const leadCall = fetch.mock.calls.find((c) => String((c[1] as RequestInit).body).includes('"lead"'))!;
    expect(leadCall[1]).toMatchObject({ keepalive: true, credentials: 'include' });

    expect(fbqCalls(fbq, 'trackSingle').filter((c) => c[2] === 'Lead')).toEqual([['trackSingle', '111', 'Lead', {}, { eventID: lead.event_id }]]);
    // Advanced Matching antes do evento do navegador
    const initIdx = fbq.mock.calls.findIndex((c) => c[0] === 'init' && (c[2] as { em?: string }).em === 'a@b.com');
    const trackIdx = fbq.mock.calls.findIndex((c) => c[2] === 'Lead');
    // telefone com DDI só no Pixel; o motor recebe o cru (acima)
    expect(fbq.mock.calls[initIdx]).toEqual(['init', '111', { external_id: VID, em: 'a@b.com', ph: '5511987654321' }]);
    expect(initIdx).toBeLessThan(trackIdx);
  });

  it('pixel_phone_gets_ddi_but_motor_gets_raw', async () => {
    window.history.replaceState({}, '', '/inscricao');
    const fetch = motorFetch();
    const fbq = await loadScript({ fetch });
    document.body.innerHTML = `
      <form id="form-inscricao"><input name="email" value="a@b.com"><input name="whatsapp" value="(55) 99999-1234"></form>`;
    submit(document.getElementById('form-inscricao') as HTMLFormElement);
    await flush();
    expect(fbq).toHaveBeenCalledWith('init', '111', { external_id: VID, em: 'a@b.com', ph: '5555999991234' });
    expect(sentEvents(fetch).find((e) => e.key === 'lead')!.user).toEqual({ em: 'a@b.com', ph: '(55) 99999-1234' });
  });

  it('full_name_split_matches_core_first_and_last_word', async () => {
    window.history.replaceState({}, '', '/inscricao');
    const fetch = motorFetch();
    const fbq = await loadScript({ fetch });
    addLeadForm('<input name="nome" value="  Maria da  Silva Souza ">');
    submit(document.getElementById('form-inscricao') as HTMLFormElement);
    await flush();
    const user = sentEvents(fetch).find((e) => e.key === 'lead')!.user;
    expect(user).toEqual({ em: 'a@b.com', ph: '11987654321', ...splitFullName('Maria da  Silva Souza') });
    expect(user).toMatchObject({ fn: 'Maria', ln: 'Souza' });
    const init = fbq.mock.calls.find((c) => c[0] === 'init' && (c[2] as { em?: string }).em === 'a@b.com');
    expect(init?.[2]).toMatchObject({ fn: 'Maria', ln: 'Souza' }); // Pixel e CAPI com o mesmo nome
  });

  it('pixel_drops_phone_that_cannot_be_normalized', async () => {
    window.history.replaceState({}, '', '/inscricao');
    const fbq = await loadScript({ fetch: motorFetch() });
    document.body.innerHTML = `
      <form id="form-inscricao"><input name="email" value="a@b.com"><input name="whatsapp" value="123"></form>`;
    submit(document.getElementById('form-inscricao') as HTMLFormElement);
    await flush();
    expect(fbq).toHaveBeenCalledWith('init', '111', { external_id: VID, em: 'a@b.com' });
  });

  it('fires_again_after_2s', async () => {
    window.history.replaceState({}, '', '/inscricao');
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const fetch = motorFetch();
    await loadScript({ fetch });
    const form = addLeadForm();
    submit(form);
    now.mockReturnValue(1_000_500);
    submit(form);
    now.mockReturnValue(1_002_100);
    submit(form);
    await flush();
    expect(sentEvents(fetch).filter((e) => e.key === 'lead')).toHaveLength(2);
  });

  it('invalid_form_does_not_fire', async () => {
    window.history.replaceState({}, '', '/inscricao');
    const fetch = motorFetch();
    const fbq = await loadScript({ fetch });
    const form = addLeadForm('<input name="nome" required value="">');
    submit(form);
    await flush();
    expect(sentEvents(fetch).filter((e) => e.key === 'lead')).toHaveLength(0);
    expect(fbqCalls(fbq, 'trackSingle').filter((c) => c[2] === 'Lead')).toHaveLength(0);
  });

  it('does_not_fire_on_other_pages_or_other_forms', async () => {
    window.history.replaceState({}, '', '/contato');
    const fetch = motorFetch();
    await loadScript({ fetch });
    submit(addLeadForm());
    window.history.replaceState({}, '', '/inscricao');
    document.body.innerHTML = '<form id="outro"><input name="email" value="x@y.com"></form>';
    submit(document.getElementById('outro') as HTMLFormElement);
    await flush();
    expect(sentEvents(fetch).filter((e) => e.key === 'lead')).toHaveLength(0);
  });

  it('never_prevents_submit', async () => {
    window.history.replaceState({}, '', '/inscricao');
    await loadScript({ fetch: motorFetch() });
    const ev = submit(addLeadForm());
    expect(ev.defaultPrevented).toBe(false);
  });

  it('submit_is_not_blocked_when_motor_and_storage_fail', async () => {
    window.history.replaceState({}, '', '/inscricao');
    const fetch = motorFetch();
    await loadScript({ fetch });
    fetch.mockImplementation(() => {
      throw new Error('boom');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    const ev = submit(addLeadForm());
    await flush();
    expect(ev.defaultPrevented).toBe(false);
  });

  it('custom_event_uses_trackSingleCustom', async () => {
    window.history.replaceState({}, '', '/inscricao');
    const custom: EventDefinition = {
      ...leadDef,
      key: 'lead_qualificado',
      kind: 'custom',
      destinations: { meta: { enabled: true, event_name: 'LeadQualificado' } },
    };
    const fetch = motorFetch(makeConfig([pageViewDef, custom]));
    const fbq = await loadScript({ fetch });
    submit(addLeadForm());
    await flush();
    const ev = sentEvents(fetch).find((e) => e.key === 'lead_qualificado')!;
    expect(fbq).toHaveBeenCalledWith('trackSingleCustom', '111', 'LeadQualificado', {}, { eventID: ev.event_id });
    expect(fbqCalls(fbq, 'track')).toHaveLength(0);
    expect(fbqCalls(fbq, 'trackCustom')).toHaveLength(0);
  });

  it('raw_user_data_never_stored_in_browser', async () => {
    window.history.replaceState({}, '', '/inscricao');
    await loadScript({ fetch: motorFetch() });
    submit(addLeadForm());
    await flush();
    const stored = Object.keys(localStorage).map((k) => localStorage.getItem(k)).join('|') + document.cookie;
    expect(stored).not.toContain('a@b.com');
    expect(stored).not.toContain('11987654321');
  });
});

describe('API tk()', () => {
  it('track_obeys_definition_conditions_for_pixel_like_the_server', async () => {
    window.history.replaceState({}, '', '/obrigado'); // leadDef só vale em /inscricao
    const fetch = motorFetch();
    const fbq = await loadScript({ fetch });
    (window as unknown as { tk: (...a: unknown[]) => void }).tk('track', 'lead', { user: { em: 'a@b.com' } });
    await flush();
    expect(sentEvents(fetch).some((e) => e.key === 'lead')).toBe(true); // o motor recebe (grava sem entrega)
    expect(fbqCalls(fbq, 'trackSingle').filter((c) => c[2] === 'Lead')).toHaveLength(0);
  });

  it('replays_queued_calls_after_config', async () => {
    window.history.replaceState({}, '', '/inscricao');
    const w = window as unknown as { tk: ((...a: unknown[]) => void) & { q?: unknown[] } };
    w.tk = function (...args: unknown[]) {
      (w.tk.q = w.tk.q || []).push(args);
    };
    w.tk('identify', { em: 'id@x.com' });
    w.tk('track', 'lead', { commerce: { value: 10, currency: 'BRL' } });
    const fetch = motorFetch();
    const fbq = await loadScript({ fetch });

    const lead = sentEvents(fetch).find((e) => e.key === 'lead')!;
    expect(lead.user).toEqual({ em: 'id@x.com' });
    expect(lead.commerce).toEqual({ value: 10, currency: 'BRL' });
    expect(fbq).toHaveBeenCalledWith('init', '111', { external_id: VID, em: 'id@x.com' });
    expect(fbq).toHaveBeenCalledWith('trackSingle', '111', 'Lead', { value: 10, currency: 'BRL' }, { eventID: lead.event_id });

    // depois de pronto, chamadas vão direto
    w.tk('track', 'outro_evento');
    await flush();
    expect(sentEvents(fetch).some((e) => e.key === 'outro_evento')).toBe(true);
  });

  it('caps_commerce_arrays_at_100', async () => {
    const fetch = motorFetch();
    await loadScript({ fetch });
    const ids = Array.from({ length: 150 }, (_, i) => `p${i}`);
    (window as unknown as { tk: (...a: unknown[]) => void }).tk('track', 'compra', {
      commerce: { content_ids: ids, items: ids.map((id) => ({ id, quantity: 1 })) },
    });
    await flush();
    const c = sentEvents(fetch).find((e) => e.key === 'compra')!.commerce!;
    expect(c.content_ids).toHaveLength(100);
    expect(c.items).toHaveLength(100);
  });

  it('splits_batches_at_8_events', async () => {
    const w = window as unknown as { tk: ((...a: unknown[]) => void) & { q?: unknown[] } };
    w.tk = function (...args: unknown[]) {
      (w.tk.q = w.tk.q || []).push(args);
    };
    for (let i = 0; i < 10; i++) w.tk('track', `ev_${i}`);
    const fetch = motorFetch();
    await loadScript({ fetch });
    const sizes = bodies(fetch).map((b) => b.events.length);
    expect(sizes).toEqual([1, 8, 2]);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(8);
  });

  it('identify_keeps_data_in_memory_only', async () => {
    await loadScript({ fetch: motorFetch() });
    (window as unknown as { tk: (...a: unknown[]) => void }).tk('identify', { em: 'mem@x.com' });
    const stored = Object.keys(localStorage).map((k) => localStorage.getItem(k)).join('|') + document.cookie;
    expect(stored).not.toContain('mem@x.com');
  });
});

describe('robustez e depuração', () => {
  it('silent_without_debug_and_logs_with_tk_debug', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    window.history.replaceState({}, '', '/inscricao');
    const fetch = vi.fn(async () => {
      throw new Error('down');
    });
    await loadScript({ fetch });
    submit(addLeadForm());
    await flush();
    for (const s of spies) expect(s).not.toHaveBeenCalled();

    vi.resetModules();
    delete (window as { tk?: unknown }).tk;
    window.history.replaceState({}, '', '/inscricao?tk_debug=1');
    await loadScript({ fetch: motorFetch() });
    const info = spies[1]!;
    expect(info).toHaveBeenCalled();
    expect(info.mock.calls.every((c) => c[0] === '[tk]')).toBe(true);
  });

  it('survives_broken_environment', async () => {
    const spies = (['log', 'info', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    const fetch = vi.fn(() => {
      throw new Error('sync boom');
    });
    await expect(loadScript({ fetch })).resolves.toBeDefined();
    const w = window as unknown as { tk: (...a: unknown[]) => void };
    expect(() => w.tk('track', 'x', null)).not.toThrow();
    expect(() => w.tk('identify', 42)).not.toThrow();
    expect(() => w.tk('nonsense')).not.toThrow();
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });

  it('uuid_fallback_without_randomUUID', async () => {
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      const fetch = motorFetch();
      await loadScript({ fetch });
      expect(sentEvents(fetch)[0]!.event_id).toMatch(UUID_RE);
    } finally {
      delete (crypto as { randomUUID?: unknown }).randomUUID;
    }
  });
});

describe('endereço automático (?c= no src)', () => {
  it('repassa a chave do src em todas as chamadas ao motor (coleta e config)', async () => {
    document.head.innerHTML = `<script async src="${MOTOR}/s.js?c=abc123def456"></script>`;
    const fetch = motorFetch();
    await loadScript({ fetch });
    const w = window as Window & { tk?: (...a: unknown[]) => void };
    w.tk?.('track', 'lead');
    await flush();
    expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(1);
    for (const call of fetch.mock.calls) expect(call[0]).toBe(`${MOTOR}/c?c=abc123def456`);
    expect(bodies(fetch)[0]!.want_cfg).toBe(true);
  });

  it('sem c no src: igual a hoje', async () => {
    const fetch = motorFetch();
    await loadScript({ fetch });
    expect(fetch.mock.calls[0]![0]).toBe(`${MOTOR}/c`);
  });
});
