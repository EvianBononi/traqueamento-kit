import { describe, expect, it } from 'vitest';
import { collectRequestSchema, publishedConfigSchema } from './index';

const uuid = '123e4567-e89b-42d3-a456-426614174000';
const wire = (over: Record<string, unknown> = {}) => ({
  event_id: uuid,
  key: 'lead',
  time: 1700000000000,
  url: 'https://example.com/p',
  ...over,
});
const req = (events: unknown[], over: Record<string, unknown> = {}) => ({ v: 1, events, ...over });

describe('collectRequestSchema', () => {
  it('fired: plataformas conhecidas, até 12 itens', () => {
    expect(collectRequestSchema.safeParse(req([wire({ fired: [] })])).success).toBe(true);
    expect(collectRequestSchema.safeParse(req([wire({ fired: ['meta', 'ga4', 'google_ads', 'openai'] })])).success).toBe(true);
    expect(collectRequestSchema.safeParse(req([wire({ fired: ['tiktok'] })])).success).toBe(false);
    expect(collectRequestSchema.safeParse(req([wire({ fired: Array(13).fill('meta') })])).success).toBe(false);
  });

  it('aceita lote com 1 evento válido', () => {
    expect(collectRequestSchema.safeParse(req([wire()])).success).toBe(true);
  });
  it('rejeita v: 2', () => {
    expect(collectRequestSchema.safeParse(req([wire()], { v: 2 })).success).toBe(false);
  });
  it('rejeita 0 e 9 eventos, aceita 8', () => {
    expect(collectRequestSchema.safeParse(req([])).success).toBe(false);
    expect(collectRequestSchema.safeParse(req(Array.from({ length: 9 }, () => wire()))).success).toBe(false);
    expect(collectRequestSchema.safeParse(req(Array.from({ length: 8 }, () => wire()))).success).toBe(true);
  });
  it('aceita vid UUID opcional e rejeita vid que não seja UUID', () => {
    expect(collectRequestSchema.safeParse(req([wire()], { vid: uuid })).success).toBe(true);
    expect(collectRequestSchema.safeParse(req([wire()], { vid: 'abc' })).success).toBe(false);
  });
  it('rejeita event_id que não seja UUID', () => {
    expect(collectRequestSchema.safeParse(req([wire({ event_id: 'abc' })])).success).toBe(false);
  });
  it('rejeita url com mais de 2048 caracteres', () => {
    const long = 'https://example.com/' + 'a'.repeat(2048);
    expect(collectRequestSchema.safeParse(req([wire({ url: long })])).success).toBe(false);
    const ok = 'https://example.com/' + 'a'.repeat(2048 - 20);
    expect(collectRequestSchema.safeParse(req([wire({ url: ok })])).success).toBe(true);
  });
});

const cfg = (event: Record<string, unknown>) => ({
  version: 1,
  client_id: 'c1',
  default_ddi: '55',
  events: [
    { key: 'lead', label: 'Lead', kind: 'standard', trigger: { type: 'page_view' }, conditions: [], destinations: {}, ...event },
  ],
});

describe('publishedConfigSchema', () => {
  it('aceita configuração válida', () => {
    expect(publishedConfigSchema.safeParse(cfg({})).success).toBe(true);
  });
  it('rejeita form_submit sem form_selector', () => {
    expect(publishedConfigSchema.safeParse(cfg({ trigger: { type: 'form_submit' } })).success).toBe(false);
  });
  it('rejeita regex inválida com mensagem "regex inválida"', () => {
    const r = publishedConfigSchema.safeParse(
      cfg({ conditions: [{ field: 'page_url', op: 'regex', value: '(' }] }),
    );
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.message)).toContain('regex inválida');
  });
  it('aceita regex válida', () => {
    expect(
      publishedConfigSchema.safeParse(cfg({ conditions: [{ field: 'page_path', op: 'regex', value: '^/obrigado' }] })).success,
    ).toBe(true);
  });
});

describe('kit de aula: GA4, Google Ads e checkout', () => {
  it('aceita ga4, google_ads, checkout_domains e destinos ga4/google_ads no evento', () => {
    const r = publishedConfigSchema.safeParse({
      ...cfg({
        trigger: { type: 'form_submit', form_selector: 'form' },
        destinations: {
          meta: { enabled: true, event_name: 'Lead' },
          ga4: { enabled: true, event_name: 'generate_lead' },
          google_ads: { enabled: true },
        },
      }),
      ga4: { measurement_id: 'G-ABC123XYZ' },
      google_ads: { conversion_id: 'AW-123456789', lead_label: 'AbCdEfGh' },
      checkout_domains: ['pay.hotmart.com'],
    });
    expect(r.success).toBe(true);
    expect(r.data?.ga4?.measurement_id).toBe('G-ABC123XYZ');
    expect(r.data?.events[0]?.destinations.google_ads?.enabled).toBe(true);
  });
  it('config antiga (sem os campos novos) continua válida', () => {
    const r = publishedConfigSchema.safeParse(cfg({ destinations: { meta: { enabled: true, event_name: 'PageView' } } }));
    expect(r.success).toBe(true);
    expect(r.data?.ga4).toBeUndefined();
  });
  it('rejeita google_ads sem lead_label', () => {
    expect(publishedConfigSchema.safeParse({ ...cfg({}), google_ads: { conversion_id: 'AW-1' } }).success).toBe(false);
  });
  it('collect aceita ga_sid opcional', () => {
    expect(collectRequestSchema.safeParse(req([wire()], { ga: 'GA1.1.111.222', ga_sid: '1733150000' })).success).toBe(true);
    expect(collectRequestSchema.safeParse(req([wire()], { ga_sid: 'x'.repeat(65) })).success).toBe(false);
  });
});

describe('clique em link (WhatsApp) e evento desligado', () => {
  const WA = ['wa.me/', 'api.whatsapp.com/', 'whatsapp.com/send', 'web.whatsapp.com/'];
  it('aceita link_click com url_contains', () => {
    const r = publishedConfigSchema.safeParse(
      cfg({
        key: 'whatsapp',
        trigger: { type: 'link_click', url_contains: WA },
        destinations: { meta: { enabled: true, event_name: 'Contact' }, ga4: { enabled: true, event_name: 'contact' }, google_ads: { enabled: false } },
      }),
    );
    expect(r.success).toBe(true);
    const t = r.data?.events[0]?.trigger;
    expect(t?.type === 'link_click' && t.url_contains).toEqual(WA);
  });
  it('rejeita link_click sem url_contains, com lista vazia ou com trecho vazio', () => {
    for (const trigger of [{ type: 'link_click' }, { type: 'link_click', url_contains: [] }, { type: 'link_click', url_contains: [''] }]) {
      expect(publishedConfigSchema.safeParse(cfg({ trigger })).success).toBe(false);
    }
  });
  it('limita a lista (20) e o tamanho de cada trecho (256)', () => {
    const many = Array.from({ length: 21 }, (_, i) => `x${i}`);
    expect(publishedConfigSchema.safeParse(cfg({ trigger: { type: 'link_click', url_contains: many } })).success).toBe(false);
    expect(publishedConfigSchema.safeParse(cfg({ trigger: { type: 'link_click', url_contains: ['a'.repeat(257)] } })).success).toBe(false);
  });
  it('enabled opcional na definição e rótulo opcional do Google Ads no destino', () => {
    const r = publishedConfigSchema.safeParse(cfg({ enabled: false, destinations: { google_ads: { enabled: true, label: 'AbCdEf12' } } }));
    expect(r.success).toBe(true);
    expect(r.data?.events[0]?.enabled).toBe(false);
    expect(r.data?.events[0]?.destinations.google_ads?.label).toBe('AbCdEf12');
    expect(publishedConfigSchema.safeParse(cfg({ enabled: 'nao' })).success).toBe(false);
  });
});

describe('plataformas: vários pixels/contas e OpenAI', () => {
  it('aceita vários pixels Meta, vários GA4, várias contas Google Ads, OpenAI e send_to por evento', () => {
    const r = publishedConfigSchema.safeParse({
      ...cfg({
        destinations: {
          meta: { enabled: true, event_name: 'Lead' },
          google_ads: { enabled: true, send_to: ['AW-1/abc', 'AW-2/def'] },
          openai: { enabled: true, event_name: 'contactwpp', kind: 'custom' },
        },
      }),
      meta: { pixel_id: '111', pixel_ids: ['111', '222'] },
      ga4: { measurement_id: 'G-A', measurement_ids: ['G-A', 'G-B'] },
      google_ads: { conversion_id: 'AW-1', lead_label: 'abc', conversion_ids: ['AW-1', 'AW-2'] },
      openai: { pixel_ids: ['pixel_abc123'] },
    });
    expect(r.success).toBe(true);
    expect(r.data?.meta?.pixel_ids).toEqual(['111', '222']);
    expect(r.data?.ga4?.measurement_ids).toEqual(['G-A', 'G-B']);
    expect(r.data?.google_ads?.conversion_ids).toEqual(['AW-1', 'AW-2']);
    expect(r.data?.openai?.pixel_ids).toEqual(['pixel_abc123']);
    const d = r.data?.events[0]?.destinations;
    expect(d?.google_ads?.send_to).toEqual(['AW-1/abc', 'AW-2/def']);
    expect(d?.openai).toEqual({ enabled: true, event_name: 'contactwpp', kind: 'custom' });
  });
  it('config publicada antes (um pixel, sem listas) continua igual', () => {
    const r = publishedConfigSchema.safeParse({ ...cfg({}), meta: { pixel_id: '111' } });
    expect(r.success).toBe(true);
    expect(r.data?.meta).toEqual({ pixel_id: '111' });
  });
  it('rejeita tipo de evento OpenAI desconhecido e nome vazio', () => {
    const bad = (openai: unknown) => publishedConfigSchema.safeParse(cfg({ destinations: { openai } })).success;
    expect(bad({ enabled: true, event_name: 'x', kind: 'outro' })).toBe(false);
    expect(bad({ enabled: true, event_name: '', kind: 'standard' })).toBe(false);
  });
});
