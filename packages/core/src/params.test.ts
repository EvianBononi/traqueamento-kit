import { describe, expect, it } from 'vitest';
import { CLICK_ID_KEYS, captureParams, hasAttribution } from './params';

describe('captureParams', () => {
  it('captura UTMs, IDs de clique e passthrough sem mudar maiúsculas', () => {
    expect(
      captureParams('https://x.com.br/?utm_source=facebook&utm_campaign=Lanc01&fbclid=AbC&sck=s1&xcode=v1&li_fat_id=L'),
    ).toEqual({
      utm: { source: 'facebook', campaign: 'Lanc01' },
      click_ids: { fbclid: 'AbC', li_fat_id: 'L' },
      sck: 's1',
      xcode: 'v1',
    });
  });

  it('descarta valores vazios', () => {
    const p = captureParams('https://x.com/?utm_source=&gclid=%20%20');
    expect(p.utm).toEqual({});
    expect(p.click_ids).toEqual({});
    expect(hasAttribution(p)).toBe(false);
  });

  it('aplica trim e limite de 500 caracteres', () => {
    const p = captureParams(`https://x.com/?utm_term=%20abc%20&utm_content=${'a'.repeat(600)}`);
    expect(p.utm.term).toBe('abc');
    expect(p.utm.content).toHaveLength(500);
  });

  it('não lança com URL malformada', () => {
    expect(captureParams('não é url')).toEqual({ utm: {}, click_ids: {} });
  });

  it('expõe as chaves de ID de clique', () => {
    expect(CLICK_ID_KEYS).toContain('epik');
    expect(CLICK_ID_KEYS).toHaveLength(8);
  });
});

describe('hasAttribution', () => {
  it('é true com UTM ou ID de clique', () => {
    expect(hasAttribution(captureParams('https://x.com/?utm_medium=cpc'))).toBe(true);
    expect(hasAttribution(captureParams('https://x.com/?gclid=Cj0K'))).toBe(true);
  });
  it('é false sem nenhum', () => {
    expect(hasAttribution(captureParams('https://x.com/'))).toBe(false);
  });
});
