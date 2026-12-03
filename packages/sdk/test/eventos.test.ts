import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventDefinition, PublishedConfig } from '@tk/core';
import { MOTOR, UUID_RE, fbqCalls, flush, loadScript, makeConfig, motorFetch, pageViewDef, sentEvents, usePage } from './page';

usePage();

type Win = Window & { dataLayer?: unknown[]; oaiq?: { q?: ArrayLike<unknown>[] }; gtag?: unknown };
const SITE_ID = '7d4a2b10-9c3e-4f5a-8b6d-1e2f3a4b5c6d';

const leadEnviadoDef: EventDefinition = {
  key: 'lead_enviado',
  label: 'lead_enviado',
  kind: 'standard',
  trigger: { type: 'datalayer_event', event: 'lead_enviado' },
  conditions: [],
  exclude_conditions: [{ field: 'page_url', op: 'contains', value: '/cadastro-obrigado' }],
  destinations: { meta: { enabled: true, event_name: 'Lead' }, openai: { enabled: true, event_name: 'registration_completed', kind: 'standard' } },
};
const clickDef: EventDefinition = {
  key: 'agendar',
  label: 'agendar',
  kind: 'standard',
  trigger: { type: 'element_click', selector: '.btn-agendar' },
  conditions: [],
  destinations: { meta: { enabled: true, event_name: 'Agendar', custom: true }, openai: { enabled: true, event_name: 'contactwpp', kind: 'custom' } },
};
const typDef: EventDefinition = {
  key: 'typ_view',
  label: 'Viu a página de obrigado',
  kind: 'standard',
  trigger: { type: 'page_view' },
  conditions: [{ field: 'page_url', op: 'contains', value: '/obrigado' }],
  destinations: { meta: { enabled: true, event_name: 'typ_view', custom: true }, ga4: { enabled: true, event_name: 'typ_view' } },
};
const pvDef: EventDefinition = {
  ...pageViewDef,
  destinations: { meta: { enabled: true, event_name: 'PageView' }, openai: { enabled: true, event_name: 'page_viewed', kind: 'standard' } },
};

function cfg(events: EventDefinition[], over: Partial<PublishedConfig> = {}): PublishedConfig {
  return { ...makeConfig(events), openai: { pixel_ids: ['PIX_abc123'] }, ...over };
}

async function load(c: PublishedConfig, path = '/') {
  window.history.replaceState({}, '', path);
  const fetch = motorFetch(c);
  const fbq = await loadScript({ fetch });
  await flush();
  return { fetch, fbq };
}

const oaiCalls = () => Array.from((window as Win).oaiq?.q ?? [], (a) => Array.from(a));
const gaEvents = () => Array.from((window as Win).dataLayer ?? [], (a) => Array.from(a as ArrayLike<unknown>)).filter((a) => a[0] === 'event');

beforeEach(() => {
  const w = window as Win;
  delete w.dataLayer;
  delete w.oaiq;
  delete w.gtag;
});

describe('evento do dataLayer', () => {
  it('push antigo e futuro disparam, reusa o event_id UUID do push e mantém o push anterior', async () => {
    const w = window as Win;
    w.dataLayer = [{ event: 'gtm.js' }, { event: 'lead_enviado', event_id: SITE_ID }];
    const seen: unknown[] = [];
    const orig = w.dataLayer.push;
    w.dataLayer.push = function (...items: unknown[]) {
      seen.push(...items);
      return orig.apply(this, items);
    };
    const { fetch, fbq } = await load(cfg([pvDef, leadEnviadoDef]));
    let ev = sentEvents(fetch).filter((e) => e.key === 'lead_enviado');
    expect(ev.map((e) => e.event_id)).toEqual([SITE_ID]);
    expect(ev[0]!.fired).toEqual(['meta', 'openai']);
    expect(fbqCalls(fbq, 'trackSingle')).toContainEqual(['trackSingle', '111', 'Lead', {}, { eventID: SITE_ID }]);
    expect(oaiCalls()).toContainEqual(['measure', 'registration_completed', { type: 'customer_action' }, { event_id: SITE_ID }]);

    vi.useFakeTimers({ now: Date.now() + 5000 });
    const n = (w.dataLayer as unknown[]).push({ event: 'lead_enviado', event_id: 'nao-e-uuid' }, { event: 'outro' });
    await vi.runAllTimersAsync();
    expect(n).toBe(4);
    expect(seen).toHaveLength(2); // o push anterior (GTM) continua sendo chamado
    ev = sentEvents(fetch).filter((e) => e.key === 'lead_enviado');
    expect(ev).toHaveLength(2);
    expect(ev[1]!.event_id).toMatch(UUID_RE);
    expect(ev[1]!.event_id).not.toBe(SITE_ID);
  });

  it('event_id_key próprio; push que não é objeto não quebra', async () => {
    const def: EventDefinition = { ...leadEnviadoDef, trigger: { type: 'datalayer_event', event: 'lead_enviado', event_id_key: 'eid' } };
    (window as Win).dataLayer = [null, 'x', { event: 'lead_enviado', eid: SITE_ID, event_id: 'outro' }];
    const { fetch } = await load(cfg([pvDef, def]));
    expect(sentEvents(fetch).filter((e) => e.key === 'lead_enviado').map((e) => e.event_id)).toEqual([SITE_ID]);
  });

  it('exclusão de página: nada sai', async () => {
    (window as Win).dataLayer = [{ event: 'lead_enviado' }];
    const { fetch, fbq } = await load(cfg([pvDef, leadEnviadoDef]), '/cadastro-obrigado');
    expect(sentEvents(fetch).filter((e) => e.key === 'lead_enviado')).toEqual([]);
    expect(fbqCalls(fbq, 'trackSingle').filter((c) => c[2] === 'Lead')).toEqual([]);
  });
});

describe('clique em elemento', () => {
  it('clique dentro do seletor dispara (Meta custom por destinations.meta.custom + OpenAI custom)', async () => {
    document.body.innerHTML = '<button class="btn-agendar"><span id="in">Agendar</span></button><p id="fora">x</p>';
    const { fetch, fbq } = await load(cfg([pvDef, clickDef]));
    document.getElementById('fora')!.click();
    document.getElementById('in')!.click();
    const ev = sentEvents(fetch).filter((e) => e.key === 'agendar');
    expect(ev).toHaveLength(1);
    expect(ev[0]!.fired).toEqual(['meta', 'openai']);
    expect(fbqCalls(fbq, 'trackSingleCustom')).toEqual([['trackSingleCustom', '111', 'Agendar', {}, { eventID: ev[0]!.event_id }]]);
    expect(oaiCalls()).toContainEqual(['measure', 'custom', { type: 'custom' }, { custom_event_name: 'contactwpp', event_id: ev[0]!.event_id }]);
  });

  it('seletor inválido: não dispara e não lança', async () => {
    document.body.innerHTML = '<button id="b">x</button>';
    const bad: EventDefinition = { ...clickDef, trigger: { type: 'element_click', selector: '[[[' } };
    const { fetch } = await load(cfg([pvDef, bad]));
    expect(() => document.getElementById('b')!.click()).not.toThrow();
    expect(sentEvents(fetch).filter((e) => e.key === 'agendar')).toEqual([]);
  });
});

describe('várias definições page_view', () => {
  it('base e depois a extra que casa, cada uma com seu event_id; GA4 manual só na extra', async () => {
    const c = cfg([pvDef, typDef], { ga4: { measurement_id: 'G-A' } });
    const { fetch, fbq } = await load(c, '/obrigado');
    const sent = sentEvents(fetch);
    expect(sent.map((e) => e.key)).toEqual(['page_view', 'typ_view']);
    const [pv, typ] = sent;
    expect(pv!.event_id).not.toBe(typ!.event_id);
    // primeira visita: sem config guardada, o page_view base vai sem `fired`
    expect(pv!.fired).toBeUndefined();
    expect(typ!.fired).toEqual(['meta', 'ga4']);
    expect(fbqCalls(fbq, 'trackSingle')).toEqual([['trackSingle', '111', 'PageView', {}, { eventID: pv!.event_id }]]);
    expect(fbqCalls(fbq, 'trackSingleCustom')).toEqual([['trackSingleCustom', '111', 'typ_view', {}, { eventID: typ!.event_id }]]);
    expect(gaEvents().map((a) => a[1])).toEqual(['typ_view']);
    expect(oaiCalls()).toContainEqual(['measure', 'page_viewed', { type: 'contents' }]);
  });

  it('extra fora da página ou desligada não dispara', async () => {
    const off: EventDefinition = { ...typDef, key: 'off', conditions: [], enabled: false };
    const { fetch } = await load(cfg([pvDef, typDef, off]), '/');
    expect(sentEvents(fetch).map((e) => e.key)).toEqual(['page_view']);
  });

  it('com config guardada, o page_view base leva `fired` (inclui o GA4 do `config`)', async () => {
    const c = cfg([pvDef, typDef], { ga4: { measurement_id: 'G-A' } });
    localStorage.setItem('tk_cfg_' + location.host, JSON.stringify(c));
    const { fetch } = await load(c, '/');
    expect(sentEvents(fetch)[0]).toMatchObject({ key: 'page_view', fired: ['meta', 'ga4', 'openai'] });
  });
});

describe('fired', () => {
  it('modo de teste: fired vazio', async () => {
    document.head.innerHTML = `<script async data-tk-test src="${MOTOR}/s.js"></script>`;
    (window as Win).dataLayer = [{ event: 'lead_enviado' }];
    const c = cfg([pvDef, leadEnviadoDef]);
    localStorage.setItem('tk_cfg_' + location.host, JSON.stringify(c));
    const { fetch, fbq } = await load(c);
    const sent = sentEvents(fetch);
    expect(sent.map((e) => [e.key, e.fired])).toEqual([
      ['page_view', []],
      ['lead_enviado', []],
    ]);
    expect(fbqCalls(fbq, 'trackSingle')).toEqual([]);
  });

  it('evento sem definição (tk track): fired vazio', async () => {
    const { fetch } = await load(cfg([pvDef]));
    (window as unknown as { tk: (...a: unknown[]) => void }).tk('track', 'sem_def');
    await flush();
    expect(sentEvents(fetch).find((e) => e.key === 'sem_def')!.fired).toEqual([]);
  });
});

describe('Meta: personalizado', () => {
  const def = (kind: 'standard' | 'custom', custom?: boolean): EventDefinition => ({
    ...clickDef,
    kind,
    destinations: { meta: { enabled: true, event_name: 'Agendar', ...(custom === undefined ? {} : { custom }) } },
  });
  it.each([
    ['custom', false, 'trackSingle'],
    ['custom', undefined, 'trackSingleCustom'],
    ['standard', true, 'trackSingleCustom'],
    ['standard', undefined, 'trackSingle'],
  ] as const)('kind %s + meta.custom %s → %s', async (kind, custom, method) => {
    document.body.innerHTML = '<button class="btn-agendar" id="b">x</button>';
    const { fbq } = await load(cfg([pvDef, def(kind, custom)]));
    document.getElementById('b')!.click();
    expect(fbq.mock.calls.filter((c) => c[2] === 'Agendar').map((c) => c[0])).toEqual([method]);
  });
});

describe('URL longa', () => {
  it('condições e exclusões usam a URL cortada em 2048, como o motor', async () => {
    const path = '/lp?x=' + 'a'.repeat(3000) + '&fim=1';
    const excl: EventDefinition = { ...clickDef, exclude_conditions: [{ field: 'page_url', op: 'contains', value: 'fim=1' }] };
    document.body.innerHTML = '<button class="btn-agendar" id="b">x</button>';
    const { fetch, fbq } = await load(cfg([pvDef, excl]), path);
    document.getElementById('b')!.click();
    const ev = sentEvents(fetch).filter((e) => e.key === 'agendar');
    expect(ev).toHaveLength(1);
    expect(ev[0]!.url).toHaveLength(2048);
    expect(ev[0]!.fired).toEqual(['meta', 'openai']); // a exclusão está além do corte: o servidor também não a vê
    expect(fbqCalls(fbq, 'trackSingleCustom')).toHaveLength(1);
  });
});
