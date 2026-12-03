import { beforeEach, describe, expect, it } from 'vitest';
import type { EventDefinition, PublishedConfig } from '@tk/core';
import { gaSessionId } from '../src/google-browser';
import { MOTOR, VID, bodies, flush, leadDef, loadScript, makeConfig, motorFetch, pageViewDef, sentEvents, usePage } from './page';

usePage();

type Win = Window & { dataLayer?: ArrayLike<unknown>[]; gtag?: unknown };
beforeEach(() => {
  const w = window as Win;
  delete w.dataLayer;
  delete w.gtag;
  sessionStorage.clear();
});

const G = 'G-ABC123XYZ9';
const AW = 'AW-123456789';
const leadGoogle: EventDefinition = {
  ...leadDef,
  destinations: { meta: { enabled: true, event_name: 'Lead' }, ga4: { enabled: true, event_name: 'generate_lead' }, google_ads: { enabled: true } },
};
const pvGoogle: EventDefinition = { ...pageViewDef, destinations: { meta: { enabled: true, event_name: 'PageView' }, ga4: { enabled: false, event_name: 'page_view' } } };

function kitConfig(over: Partial<PublishedConfig> = {}): PublishedConfig {
  return { ...makeConfig([pvGoogle, leadGoogle]), ga4: { measurement_id: G }, google_ads: { conversion_id: AW, lead_label: 'AbC-123_x' }, ...over };
}

const layer = (): unknown[][] => Array.from((window as Win).dataLayer ?? [], (a) => Array.from(a));
const gtagScripts = () => Array.from(document.querySelectorAll('script')).filter((s) => s.src.startsWith('https://www.googletagmanager.com/gtag/js'));

function addLeadForm(): HTMLFormElement {
  document.body.innerHTML = `
    <form id="form-inscricao"><input type="email" name="email" value="Ana@Exemplo.com.br"><input name="whatsapp" value="(11) 98765-4321"></form>`;
  return document.getElementById('form-inscricao') as HTMLFormElement;
}

describe('gtag (GA4 + Google Ads)', () => {
  it('carrega o gtag.js uma vez e configura GA4 e Ads com conversões otimizadas', async () => {
    await loadScript({ fetch: motorFetch(kitConfig()) });
    expect(gtagScripts().map((s) => s.src)).toEqual([`https://www.googletagmanager.com/gtag/js?id=${G}`]);
    const calls = layer();
    expect(calls[0]?.[0]).toBe('js');
    expect(calls[0]?.[1]).toBeInstanceOf(Date);
    expect(calls.slice(1)).toEqual([
      ['config', G],
      ['config', AW, { allow_enhanced_conversions: true }],
    ]);
    // dataLayer recebe o objeto `arguments`, como o snippet oficial
    expect(Array.isArray((window as Win).dataLayer?.[0])).toBe(false);
  });

  it('só Google Ads: carrega com o AW-…', async () => {
    await loadScript({ fetch: motorFetch(kitConfig({ ga4: undefined })) });
    expect(gtagScripts().map((s) => s.src)).toEqual([`https://www.googletagmanager.com/gtag/js?id=${AW}`]);
  });

  it('lead: user_data cru (e-mail e +E.164), generate_lead no GA4 e conversão no Ads com o mesmo event_id', async () => {
    window.history.replaceState({}, '', '/inscricao');
    const fetch = motorFetch(kitConfig());
    await loadScript({ fetch });
    addLeadForm().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    const lead = sentEvents(fetch).find((e) => e.key === 'lead')!;
    expect(layer().slice(3)).toEqual([
      ['set', 'user_data', { email: 'ana@exemplo.com.br', phone_number: '+5511987654321' }],
      ['event', 'generate_lead', { send_to: G }],
      ['event', 'conversion', { send_to: `${AW}/AbC-123_x`, transaction_id: lead.event_id }],
    ]);
  });

  it('rótulo por evento: PageView e Lead disparam cada um o seu; WhatsApp sem rótulo não dispara', async () => {
    const withAds = (def: EventDefinition, ads: NonNullable<EventDefinition['destinations']['google_ads']>): EventDefinition => ({
      ...def,
      destinations: { ...def.destinations, google_ads: ads },
    });
    window.history.replaceState({}, '', '/inscricao');
    const cfg = kitConfig({
      events: [withAds(pvGoogle, { enabled: true, label: 'Pv_1' }), withAds(leadGoogle, { enabled: true, label: 'Lead_1' })],
    });
    const fetch = motorFetch(cfg);
    await loadScript({ fetch });
    addLeadForm().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    const conv = layer().filter((c) => c[0] === 'event' && c[1] === 'conversion');
    expect(conv.map((c) => (c[2] as { send_to: string }).send_to)).toEqual([`${AW}/Pv_1`, `${AW}/Lead_1`]);
  });

  it('rótulo em branco: nenhum evento dispara conversão (PageView não herda o do Lead)', async () => {
    window.history.replaceState({}, '', '/inscricao');
    const off = (def: EventDefinition): EventDefinition => ({ ...def, destinations: { ...def.destinations, google_ads: { enabled: false } } });
    const fetch = motorFetch(kitConfig({ events: [off(pvGoogle), off(leadGoogle)], google_ads: { conversion_id: AW, lead_label: 'AbC-123_x' } }));
    await loadScript({ fetch });
    addLeadForm().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(layer().filter((c) => c[1] === 'conversion')).toEqual([]);
    // PageView com google_ads ligado mas sem rótulo: também não usa o lead_label
    const pvNoLabel: EventDefinition = { ...pvGoogle, destinations: { ...pvGoogle.destinations, google_ads: { enabled: true } } };
    document.head.innerHTML = '<script async src="' + MOTOR + '/s.js"></script>';
    (window as Win).dataLayer = undefined;
    await loadScript({ fetch: motorFetch(kitConfig({ events: [pvNoLabel] })) });
    expect(layer().filter((c) => c[1] === 'conversion')).toEqual([]);
  });

  it('lead fora das condições de URL não dispara no Google', async () => {
    window.history.replaceState({}, '', '/outra');
    await loadScript({ fetch: motorFetch(kitConfig()) });
    addLeadForm().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(layer().filter((c) => c[0] === 'event')).toEqual([]);
  });

  it('modo de teste não carrega gtag', async () => {
    document.head.innerHTML = `<script async data-tk-test src="${MOTOR}/s.js"></script>`;
    window.history.replaceState({}, '', '/inscricao');
    await loadScript({ fetch: motorFetch(kitConfig()), fbq: null });
    addLeadForm().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(gtagScripts()).toHaveLength(0);
    expect((window as Win).dataLayer).toBeUndefined();
  });

  it('sem GA4 nem Ads na config: nada do Google', async () => {
    await loadScript({ fetch: motorFetch(makeConfig()) });
    expect(gtagScripts()).toHaveLength(0);
    expect((window as Win).gtag).toBeUndefined();
  });

  it('site que já tem gtag: não injeta outro script, só configura', async () => {
    const mine: unknown[][] = [];
    (window as Win).gtag = (...a: unknown[]) => void mine.push(a);
    await loadScript({ fetch: motorFetch(kitConfig()) });
    expect(gtagScripts()).toHaveLength(0);
    expect(mine).toEqual([['config', G, { send_page_view: false }], ['config', AW, { allow_enhanced_conversions: true }]]);
  });
});

describe('cookie de sessão do GA4', () => {
  it('lê GS1 e GS2, pelo ID de métricas ou pelo único _ga_*', () => {
    expect(gaSessionId('_ga=GA1.1.1.2; _ga_ABC123XYZ9=GS1.1.1764683000.3.1.1764683100.0.0.0', G)).toBe('1764683000');
    expect(gaSessionId('_ga_ABC123XYZ9=GS2.1.s1764683000$o3$g1$t1764683100$j0$l0$h0', G)).toBe('1764683000');
    expect(gaSessionId('_ga_ABC123XYZ9=GS2.1.s1764683000$o3', undefined)).toBe('1764683000');
    expect(gaSessionId('_ga_OUTRO=GS1.1.1764683000.1', G)).toBeUndefined();
    expect(gaSessionId('_ga_A=GS1.1.1764683000.1; _ga_B=GS1.1.1764689999.1', undefined)).toBeUndefined();
    expect(gaSessionId('_ga_ABC123XYZ9=lixo', G)).toBeUndefined();
  });

  it('envia ga_sid ao motor', async () => {
    document.cookie = '_ga_ABC123XYZ9=GS2.1.s1764683000$o3$g1$t1764683100$j0$l0$h0; path=/';
    localStorage.setItem('tk_cfg_www.cliente.com.br', JSON.stringify(kitConfig()));
    const fetch = motorFetch(kitConfig());
    await loadScript({ fetch });
    expect(bodies(fetch)[0]?.ga_sid).toBe('1764683000');
  });
});

describe('links de checkout', () => {
  function link(href: string): HTMLAnchorElement {
    document.body.innerHTML = `<a id="buy" href="${href}"><span id="inner">Comprar</span></a>`;
    return document.getElementById('buy') as HTMLAnchorElement;
  }
  const press = (el: Element, type = 'mousedown') => el.dispatchEvent(new Event(type, { bubbles: true }));

  it('acrescenta sck e as UTMs da página ao link da Hotmart sem utm_*, sem trocar o que já existe', async () => {
    window.history.replaceState({}, '', '/vendas?utm_source=facebook&utm_campaign=dez&outro=1');
    await loadScript({ fetch: motorFetch(kitConfig()) });
    const a = link('https://pay.hotmart.com/X12345678Y?off=abc123');
    press(document.getElementById('inner')!);
    const url = new URL(a.href);
    expect(url.searchParams.get('sck')).toBe(VID);
    expect(url.searchParams.get('utm_source')).toBe('facebook');
    expect(url.searchParams.get('utm_campaign')).toBe('dez');
    expect(url.searchParams.get('off')).toBe('abc123');
    expect(url.searchParams.has('outro')).toBe(false);
  });

  it('link que já tem alguma utm_* não recebe as da página (só o sck)', async () => {
    window.history.replaceState({}, '', '/vendas?utm_source=facebook&utm_campaign=dez');
    await loadScript({ fetch: motorFetch(kitConfig()) });
    const a = link('https://pay.hotmart.com/X12345678Y?utm_source=instagram');
    press(a);
    const url = new URL(a.href);
    expect(url.searchParams.get('sck')).toBe(VID);
    expect(url.searchParams.get('utm_source')).toBe('instagram');
    expect(url.searchParams.has('utm_campaign')).toBe(false);
  });

  it('go.hotmart.com está nos domínios padrão', async () => {
    await loadScript({ fetch: motorFetch(kitConfig()) });
    const a = link('https://go.hotmart.com/X12345678Y?ap=abcd');
    press(a);
    expect(new URL(a.href).searchParams.get('sck')).toBe(VID);
  });

  it('não troca um sck que já está no link; Kiwify também é decorada no clique', async () => {
    await loadScript({ fetch: motorFetch(kitConfig()) });
    const a = link('https://pay.hotmart.com/X?sck=afiliado');
    press(a, 'click');
    expect(new URL(a.href).searchParams.get('sck')).toBe('afiliado');
    const k = link('https://pay.kiwify.com.br/AbCdEf');
    press(k, 'touchstart');
    expect(new URL(k.href).searchParams.get('sck')).toBe(VID);
  });

  it('UTMs guardadas na sessão valem nas páginas seguintes', async () => {
    window.history.replaceState({}, '', '/?utm_source=google&utm_medium=cpc');
    await loadScript({ fetch: motorFetch(kitConfig()) });
    window.history.replaceState({}, '', '/vendas');
    const a = link('https://pay.kiwify.com.br/AbCdEf');
    press(a);
    expect(new URL(a.href).searchParams.get('utm_medium')).toBe('cpc');
  });

  it('outros domínios e links estranhos ficam intactos', async () => {
    await loadScript({ fetch: motorFetch(kitConfig()) });
    for (const href of ['https://www.google.com/?q=1', 'https://pay.hotmart.com.evil.com/x', 'mailto:a@b.com', '#topo']) {
      const a = link(href);
      const before = a.href;
      press(a);
      expect(a.href).toBe(before);
    }
  });

  it('checkout_domains da config substitui a lista padrão', async () => {
    await loadScript({ fetch: motorFetch(kitConfig({ checkout_domains: ['checkout.meusite.com.br'] })) });
    const a = link('https://checkout.meusite.com.br/p/1');
    press(a);
    expect(new URL(a.href).searchParams.get('sck')).toBe(VID);
    const h = link('https://pay.hotmart.com/X');
    press(h);
    expect(new URL(h.href).searchParams.has('sck')).toBe(false);
  });
});
