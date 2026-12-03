import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventDefinition, PublishedConfig } from '@tk/core';
import { linkHref, matchesLink } from '../src/links';
import { MOTOR, UUID_RE, fbqCalls, flush, leadDef, loadScript, makeConfig, motorFetch, pageViewDef, sentEvents, usePage } from './page';

usePage();

type Win = Window & { dataLayer?: ArrayLike<unknown>[]; gtag?: unknown };
const G = 'G-ABC123XYZ9';
const AW = 'AW-123456789';
const WA = ['wa.me/', 'api.whatsapp.com/', 'whatsapp.com/send', 'web.whatsapp.com/'];

const whatsDef: EventDefinition = {
  key: 'whatsapp',
  label: 'Contato (WhatsApp)',
  kind: 'standard',
  trigger: { type: 'link_click', url_contains: WA },
  conditions: [],
  destinations: { meta: { enabled: true, event_name: 'Contact' } },
};

const layer = (): unknown[][] => Array.from((window as Win).dataLayer ?? [], (a) => Array.from(a));

/** Impede a navegação do jsdom depois que o nosso ouvinte (captura) já rodou; guarda se alguém cancelou antes. */
let prevented: boolean[] = [];
const stopNav = (ev: Event) => {
  prevented.push(ev.defaultPrevented);
  ev.preventDefault();
};
beforeEach(() => {
  prevented = [];
  const w = window as Win;
  delete w.dataLayer;
  delete w.gtag;
  window.addEventListener('click', stopNav);
  window.addEventListener('auxclick', stopNav);
});
afterEach(() => {
  window.removeEventListener('click', stopNav);
  window.removeEventListener('auxclick', stopNav);
});

function page(html = '<a id="wa" href="https://wa.me/5511987654321?text=Oi"><span id="inner">Fale no WhatsApp</span></a>'): void {
  document.body.innerHTML = html;
}
const el = (id: string) => document.getElementById(id)!;
const click = (target: Element, init: MouseEventInit = {}) => target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
const contacts = (fetch: ReturnType<typeof motorFetch>) => sentEvents(fetch).filter((e) => e.key === 'whatsapp');

async function load(cfg: PublishedConfig = makeConfig([pageViewDef, leadDef, whatsDef])) {
  const fetch = motorFetch(cfg);
  const fbq = await loadScript({ fetch });
  return { fetch, fbq };
}

describe('matchesLink / linkHref', () => {
  it('casa qualquer trecho sem diferenciar maiúsculas', () => {
    expect(matchesLink('HTTPS://API.WhatsApp.com/send?phone=55', WA)).toBe(true);
    expect(matchesLink('https://wa.me/55119', WA)).toBe(true);
    expect(matchesLink('https://www.cliente.com.br/contato', WA)).toBe(false);
    expect(matchesLink('https://wa.me/1', [])).toBe(false);
    expect(matchesLink('https://wa.me/1', ['', 7 as unknown as string])).toBe(false);
  });
  it('acha o href no ancestral (inclusive <area> e [href] fora de <a>) e ignora quem não tem', () => {
    page('<a id="a" href="/rel"><b id="b">x</b></a><div id="d" href="https://wa.me/1"><i id="i">y</i></div><p id="p">z</p>');
    const ev = (t: Element) => {
      let out: string | undefined;
      const h = (e: Event) => (out = linkHref(e));
      document.addEventListener('click', h, true);
      click(t);
      document.removeEventListener('click', h, true);
      return out;
    };
    expect(ev(el('b'))).toBe('https://www.cliente.com.br/rel');
    expect(ev(el('i'))).toBe('https://wa.me/1');
    expect(ev(el('p'))).toBeUndefined();
  });
});

describe('clique no WhatsApp', () => {
  it('envia ao motor e dispara trackSingle Contact com o mesmo event_id; nunca cancela a navegação', async () => {
    page();
    const { fetch, fbq } = await load();
    fetch.mockClear();
    click(el('inner'));
    await flush();
    const [ev] = contacts(fetch);
    expect(ev?.event_id).toMatch(UUID_RE);
    expect(ev?.url).toBe('https://www.cliente.com.br/');
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${MOTOR}/c`);
    expect(init.keepalive).toBe(true);
    expect(fbq).toHaveBeenCalledWith('trackSingle', '111', 'Contact', {}, { eventID: ev!.event_id });
    expect(prevented).toEqual([false]);
  });

  it('link sem WhatsApp ou clique fora de link: nada', async () => {
    page('<a id="site" href="/contato">Contato</a><button id="btn">Ok</button>');
    const { fetch, fbq } = await load();
    click(el('site'));
    click(el('btn'));
    await flush();
    expect(contacts(fetch)).toHaveLength(0);
    expect(fbqCalls(fbq, 'trackSingle').filter((c) => c[2] === 'Contact')).toHaveLength(0);
  });

  it('clique do meio (auxclick botão 1) e Enter no link disparam; botão direito e outras teclas não', async () => {
    page();
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const { fetch } = await load();
    el('wa').dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 2 }));
    el('wa').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'a' }));
    await flush();
    expect(contacts(fetch)).toHaveLength(0);
    el('wa').dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
    now.mockReturnValue(1_003_000);
    const key = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' });
    el('wa').dispatchEvent(key);
    await flush();
    expect(contacts(fetch)).toHaveLength(2);
    expect(key.defaultPrevented).toBe(false);
  });

  it('repetido em menos de 2 s conta uma vez (Enter + clique sintético, duplo clique); depois, novo event_id', async () => {
    page();
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const { fetch } = await load();
    el('wa').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    click(el('wa'));
    now.mockReturnValue(1_001_500);
    click(el('inner'));
    now.mockReturnValue(1_003_600);
    click(el('inner'));
    await flush();
    const evs = contacts(fetch);
    expect(evs).toHaveLength(2);
    expect(evs[0]!.event_id).not.toBe(evs[1]!.event_id);
  });

  it('respeita as condições de URL da definição', async () => {
    page();
    window.history.replaceState({}, '', '/blog');
    const { fetch, fbq } = await load(makeConfig([pageViewDef, { ...whatsDef, conditions: [{ field: 'page_path', op: 'starts_with', value: '/lp' }] }]));
    click(el('wa'));
    await flush();
    expect(contacts(fetch)).toHaveLength(0);
    expect(fbqCalls(fbq, 'trackSingle').filter((c) => c[2] === 'Contact')).toHaveLength(0);
  });

  it('definição desligada (enabled: false) não dispara; Lead desligado também não', async () => {
    page('<a id="wa" href="https://wa.me/1">wa</a><form id="form-inscricao"><input type="email" name="email" value="a@b.com"></form>');
    window.history.replaceState({}, '', '/inscricao');
    const { fetch, fbq } = await load(makeConfig([pageViewDef, { ...leadDef, enabled: false }, { ...whatsDef, enabled: false }]));
    click(el('wa'));
    el('form-inscricao').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(sentEvents(fetch).map((e) => e.key)).toEqual(['page_view']);
    expect(fbqCalls(fbq, 'trackSingle').map((c) => c[2])).toEqual(['PageView']);
  });

  it('evento custom usa trackSingleCustom', async () => {
    page();
    const { fetch, fbq } = await load(makeConfig([pageViewDef, { ...whatsDef, kind: 'custom', destinations: { meta: { enabled: true, event_name: 'CliqueWhats' } } }]));
    click(el('wa'));
    await flush();
    expect(fbq).toHaveBeenCalledWith('trackSingleCustom', '111', 'CliqueWhats', {}, { eventID: contacts(fetch)[0]!.event_id });
  });

  it('GA4 contact quando ligado; Google Ads só com rótulo próprio (nunca o do Lead)', async () => {
    page();
    const google = (ads: NonNullable<EventDefinition['destinations']['google_ads']>): PublishedConfig => ({
      ...makeConfig([pageViewDef, { ...whatsDef, destinations: { ...whatsDef.destinations, ga4: { enabled: true, event_name: 'contact' }, google_ads: ads } }]),
      ga4: { measurement_id: G },
      google_ads: { conversion_id: AW, lead_label: 'LeadLabel1' },
    });
    const { fetch } = await load(google({ enabled: true }));
    click(el('wa'));
    await flush();
    expect(layer().filter((c) => c[0] === 'event')).toEqual([['event', 'contact', { send_to: G }]]);
    expect(contacts(fetch)).toHaveLength(1);
  });

  it('Google Ads com rótulo do evento: conversão com transaction_id = event_id', async () => {
    page();
    const cfg: PublishedConfig = {
      ...makeConfig([pageViewDef, { ...whatsDef, destinations: { ...whatsDef.destinations, google_ads: { enabled: true, label: 'Whats_123' } } }]),
      google_ads: { conversion_id: AW, lead_label: 'LeadLabel1' },
    };
    const { fetch } = await load(cfg);
    click(el('wa'));
    await flush();
    const id = contacts(fetch)[0]!.event_id;
    expect(layer().filter((c) => c[0] === 'event')).toEqual([['event', 'conversion', { send_to: `${AW}/Whats_123`, transaction_id: id }]]);
  });

  it('Pixel e motor com erro: nada sobe para a página e a navegação segue', async () => {
    page();
    const fbq = vi.fn((...a: unknown[]) => {
      if (a[0] === 'trackSingle' && a[2] === 'Contact') throw new Error('pixel quebrado');
    });
    const fetch = motorFetch(makeConfig([pageViewDef, whatsDef]));
    await loadScript({ fetch, fbq });
    fetch.mockImplementation(() => {
      throw new Error('rede');
    });
    expect(() => click(el('inner'))).not.toThrow();
    await flush();
    expect(prevented).toEqual([false]);
  });

  it('modo de teste: só o motor, sem Pixel', async () => {
    document.head.innerHTML = `<script async data-tk-test src="${MOTOR}/s.js"></script>`;
    page();
    const { fetch, fbq } = await load();
    click(el('wa'));
    await flush();
    expect(contacts(fetch)).toHaveLength(1);
    expect(fbqCalls(fbq, 'trackSingle')).toHaveLength(0);
  });

  it('sem definição de clique: não registra os ouvintes de clique em link', async () => {
    page();
    await load(makeConfig([pageViewDef, leadDef]));
    const types = (document.addEventListener as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
    expect(types).not.toContain('auxclick');
    expect(types).not.toContain('keydown');
  });
});
