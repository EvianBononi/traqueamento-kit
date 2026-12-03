import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EventDefinition, PublishedConfig } from '@tk/core';
import { MOTOR, fbqCalls, flush, leadDef, loadScript, makeConfig, motorFetch, pageViewDef, sentEvents, usePage } from './page';

usePage();

type Win = Window & { dataLayer?: ArrayLike<unknown>[]; gtag?: unknown; oaiq?: ((...a: unknown[]) => void) & { q?: ArrayLike<unknown>[] } };
const stopNav = (ev: Event) => ev.preventDefault();
beforeEach(() => {
  const w = window as Win;
  delete w.dataLayer;
  delete w.gtag;
  delete w.oaiq;
  window.addEventListener('click', stopNav);
});
afterEach(() => window.removeEventListener('click', stopNav));

const WA = ['wa.me/'];
const pv: EventDefinition = {
  ...pageViewDef,
  destinations: {
    meta: { enabled: true, event_name: 'PageView' },
    ga4: { enabled: false, event_name: 'page_view' },
    google_ads: { enabled: true, send_to: ['AW-1/pv1'] },
    openai: { enabled: true, event_name: 'page_viewed', kind: 'standard' },
  },
};
const lead: EventDefinition = {
  ...leadDef,
  destinations: {
    meta: { enabled: true, event_name: 'Lead' },
    ga4: { enabled: true, event_name: 'generate_lead' },
    google_ads: { enabled: true, send_to: ['AW-1/lead1', 'AW-2/lead2'] },
    openai: { enabled: true, event_name: 'registration_completed', kind: 'standard' },
  },
};
const whats: EventDefinition = {
  key: 'whatsapp',
  label: 'WhatsApp',
  kind: 'standard',
  trigger: { type: 'link_click', url_contains: WA },
  conditions: [],
  destinations: {
    meta: { enabled: true, event_name: 'Contact' },
    ga4: { enabled: true, event_name: 'contact' },
    google_ads: { enabled: true, send_to: [] },
    openai: { enabled: true, event_name: 'contactwpp', kind: 'custom' },
  },
};

function config(over: Partial<PublishedConfig> = {}): PublishedConfig {
  return {
    ...makeConfig([pv, lead, whats]),
    meta: { pixel_id: '111', pixel_ids: ['111', '222'] },
    ga4: { measurement_id: 'G-A', measurement_ids: ['G-A', 'G-B'] },
    google_ads: { conversion_id: 'AW-1', lead_label: 'lead1', conversion_ids: ['AW-1', 'AW-2'] },
    openai: { pixel_ids: ['oai_pixel_1', 'oai_pixel_2'] },
    ...over,
  };
}

const layer = (): unknown[][] => Array.from((window as Win).dataLayer ?? [], (a) => Array.from(a));
const oaiqCalls = (): unknown[][] => Array.from((window as Win).oaiq?.q ?? [], (a) => Array.from(a));

function submitLead(): void {
  document.body.innerHTML = '<form id="form-inscricao"><input type="email" name="email" value="ana@exemplo.com"></form>';
  document.getElementById('form-inscricao')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}
function clickWhats(): void {
  document.body.innerHTML = '<a id="wa" href="https://wa.me/5511987654321">WhatsApp</a>';
  document.getElementById('wa')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

describe('Meta com vários pixels', () => {
  it('inicializa todos e dispara em cada um com o mesmo eventID (Advanced Matching em todos)', async () => {
    window.history.replaceState({}, '', '/inscricao');
    const fetch = motorFetch(config());
    const fbq = await loadScript({ fetch });
    expect(fbqCalls(fbq, 'init').map((c) => c[1])).toEqual(['111', '222']);
    const pvId = sentEvents(fetch)[0]!.event_id;
    expect(fbqCalls(fbq, 'trackSingle')).toEqual([
      ['trackSingle', '111', 'PageView', {}, { eventID: pvId }],
      ['trackSingle', '222', 'PageView', {}, { eventID: pvId }],
    ]);
    fbq.mockClear();
    submitLead();
    await flush();
    const leadId = sentEvents(fetch).find((e) => e.key === 'lead')!.event_id;
    const inits = fbqCalls(fbq, 'init');
    expect(inits.map((c) => c[1])).toEqual(['111', '222']);
    expect(inits.every((c) => (c[2] as Record<string, string>).em === 'ana@exemplo.com')).toBe(true);
    expect(fbqCalls(fbq, 'trackSingle')).toEqual([
      ['trackSingle', '111', 'Lead', {}, { eventID: leadId }],
      ['trackSingle', '222', 'Lead', {}, { eventID: leadId }],
    ]);
  });

  it('config antiga (só pixel_id) continua com um pixel', async () => {
    const fbq = await loadScript({ fetch: motorFetch(makeConfig()) });
    expect(fbqCalls(fbq, 'init').map((c) => c[1])).toEqual(['111']);
    expect(fbqCalls(fbq, 'trackSingle')).toHaveLength(1);
  });
});

describe('Google com vários GA4 e várias contas do Google Ads', () => {
  it('config para cada id; eventos GA4 vão a todos; conversões para cada send_to', async () => {
    window.history.replaceState({}, '', '/inscricao');
    const fetch = motorFetch(config());
    await loadScript({ fetch });
    const pvId = sentEvents(fetch)[0]!.event_id;
    expect(layer().slice(1, 6)).toEqual([
      ['config', 'G-A'],
      ['config', 'G-B'],
      ['config', 'AW-1', { allow_enhanced_conversions: true }],
      ['config', 'AW-2', { allow_enhanced_conversions: true }],
      ['event', 'conversion', { send_to: 'AW-1/pv1', transaction_id: pvId }],
    ]);
    const before = layer().length;
    submitLead();
    await flush();
    const leadId = sentEvents(fetch).find((e) => e.key === 'lead')!.event_id;
    expect(layer().slice(before)).toEqual([
      ['set', 'user_data', { email: 'ana@exemplo.com' }],
      ['event', 'generate_lead', { send_to: ['G-A', 'G-B'] }],
      ['event', 'conversion', { send_to: 'AW-1/lead1', transaction_id: leadId }],
      ['event', 'conversion', { send_to: 'AW-2/lead2', transaction_id: leadId }],
    ]);
  });

  it('send_to vazio: nenhuma conversão (não cai no rótulo antigo)', async () => {
    await loadScript({ fetch: motorFetch(config()) });
    const before = layer().length;
    clickWhats();
    await flush();
    expect(layer().slice(before).filter((c) => c[1] === 'conversion')).toEqual([]);
    expect(layer().slice(before)).toContainEqual(['event', 'contact', { send_to: ['G-A', 'G-B'] }]);
  });
});

describe('OpenAI Ads', () => {
  it('carrega o snippet uma vez, init de cada pixel e page_viewed como a tag base', async () => {
    await loadScript({ fetch: motorFetch(config()) });
    expect(document.querySelectorAll('script[src="https://bzrcdn.openai.com/sdk/oaiq.min.js"]')).toHaveLength(1);
    expect(oaiqCalls()).toEqual([
      ['init', { pixelId: 'oai_pixel_1' }],
      ['init', { pixelId: 'oai_pixel_2' }],
      ['measure', 'page_viewed', { type: 'contents' }],
    ]);
  });

  it('lead (padrão) e WhatsApp (personalizado) com o mesmo event_id do motor', async () => {
    window.history.replaceState({}, '', '/inscricao');
    const fetch = motorFetch(config());
    await loadScript({ fetch });
    submitLead();
    await flush();
    clickWhats();
    await flush();
    const id = (k: string) => sentEvents(fetch).find((e) => e.key === k)!.event_id;
    expect(oaiqCalls().slice(3)).toEqual([
      ['measure', 'registration_completed', { type: 'customer_action' }, { event_id: id('lead') }],
      ['measure', 'custom', { type: 'custom' }, { custom_event_name: 'contactwpp', event_id: id('whatsapp') }],
    ]);
  });

  it('sem OpenAI na config: nada carregado', async () => {
    await loadScript({ fetch: motorFetch(makeConfig()) });
    expect(document.querySelector('script[src*="oaiq"]')).toBeNull();
    expect((window as Win).oaiq).toBeUndefined();
  });
});

it('modo de teste pula todos os pixels do navegador (Meta, Google e OpenAI)', async () => {
  document.head.innerHTML = `<script async data-tk-test src="${MOTOR}/s.js"></script>`;
  window.history.replaceState({}, '', '/inscricao');
  const fetch = motorFetch(config());
  await loadScript({ fetch, fbq: null });
  submitLead();
  await flush();
  clickWhats();
  await flush();
  expect(sentEvents(fetch).map((e) => e.key)).toEqual(['page_view', 'lead', 'whatsapp']);
  const w = window as Win & { fbq?: unknown };
  expect(w.fbq).toBeUndefined();
  expect(w.dataLayer).toBeUndefined();
  expect(w.oaiq).toBeUndefined();
});

describe('sem Pixel da Meta', () => {
  it('não cria fbq nem carrega o fbevents; os eventos vão ao motor e ao Google', async () => {
    window.history.replaceState({}, '', '/inscricao');
    const { meta: _sem, ...cfg } = config();
    const fetch = motorFetch({ ...cfg, events: cfg.events.map((e) => ({ ...e, destinations: { ...e.destinations, meta: undefined } })) });
    await loadScript({ fetch, fbq: null });
    submitLead();
    await flush();
    expect(sentEvents(fetch).map((e) => e.key)).toEqual(['page_view', 'lead']);
    expect((window as Win & { fbq?: unknown }).fbq).toBeUndefined();
    expect(document.querySelector('script[src*="fbevents"]')).toBeNull();
    expect(layer()).toContainEqual(['event', 'generate_lead', { send_to: ['G-A', 'G-B'] }]);
  });
});
