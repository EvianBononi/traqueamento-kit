import { describe, expect, it } from 'vitest';
import { publishedConfigSchema } from '@tk/core';
import { buildInitialConfig, publishNewVersion, readEventSwitches, WHATSAPP_URL_CONTAINS } from './index';
import { memDb, type Row } from './memdb.testutil';

const CLIENT = '123e4567-e89b-42d3-a456-426614174000';
const base = { clientId: CLIENT, pixelId: '1111111111', ddi: '55', leadFormSelector: 'form', leadPageContains: '' };
const google = { ga4: { measurementId: 'G-ABC1234' }, googleAds: { conversionId: 'AW-123456789', leadLabel: 'AbC-D_efG' } };

describe('evento padrão: Contato (WhatsApp)', () => {
  it('link_click nos endereços do WhatsApp → Meta Contact', () => {
    const cfg = buildInitialConfig(base);
    expect(publishedConfigSchema.safeParse(cfg).success).toBe(true);
    expect(WHATSAPP_URL_CONTAINS).toEqual(['wa.me/', 'api.whatsapp.com/', 'whatsapp.com/send', 'web.whatsapp.com/']);
    expect(cfg.events[2]).toEqual({
      key: 'whatsapp',
      label: 'Contato (WhatsApp)',
      kind: 'standard',
      trigger: { type: 'link_click', url_contains: WHATSAPP_URL_CONTAINS },
      conditions: [],
      destinations: { meta: { enabled: true, event_name: 'Contact' } },
    });
  });
  it('com GA4 e Google Ads: GA4 contact ligado, Google Ads desligado (sem rótulo próprio)', () => {
    const cfg = buildInitialConfig({ ...base, ...google });
    expect(cfg.events[2]?.destinations).toEqual({
      meta: { enabled: true, event_name: 'Contact' },
      ga4: { enabled: true, event_name: 'contact' },
      google_ads: { enabled: false },
    });
  });
  it('rótulo por evento: cada evento liga só com o seu; top-level mantém o lead_label', () => {
    const cfg = buildInitialConfig({
      ...base,
      googleAds: { conversionId: 'AW-123456789', labels: { lead: 'Lead_1', whatsapp: 'Whats_1' } },
    });
    expect(publishedConfigSchema.safeParse(cfg).success).toBe(true);
    expect(cfg.events.map((e) => e.destinations.google_ads)).toEqual([
      { enabled: false },
      { enabled: true, send_to: ['AW-123456789/Lead_1'] },
      { enabled: true, send_to: ['AW-123456789/Whats_1'] },
    ]);
    expect(cfg.google_ads).toEqual({ conversion_id: 'AW-123456789', lead_label: 'Lead_1', conversion_ids: ['AW-123456789'] });
    const pv = buildInitialConfig({ ...base, googleAds: { conversionId: 'AW-123456789', labels: { page_view: 'Pv_1' } } });
    expect(pv.events[0]?.destinations.google_ads).toEqual({ enabled: true, send_to: ['AW-123456789/Pv_1'] });
    expect(pv.google_ads?.lead_label).toBe('');
  });
  it('republicar lê rótulos novos e o lead_label antigo', async () => {
    for (const [pc, expected] of [
      [{ conversion_id: 'AW-123456789', lead_label: 'Velho_1' }, { enabled: true, send_to: ['AW-123456789/Velho_1'] }],
      [{ conversion_id: 'AW-123456789', labels: { lead: 'Novo_1' }, lead_label: 'Velho_1' }, { enabled: true, send_to: ['AW-123456789/Novo_1'] }],
    ] as const) {
      const { db, tables: t } = memDb({
        clients: [{ id: CLIENT, default_ddi: '55' }],
        destinations: [
          { id: 'd1', client_id: CLIENT, kind: 'meta', enabled: true, public_config: { pixel_id: '1111111111' } },
          { id: 'd2', client_id: CLIENT, kind: 'google_ads', enabled: true, public_config: pc },
        ],
        config_versions: [],
      });
      const res = await publishNewVersion(db, { clientId: CLIENT, leadFormSelector: 'form', leadPageContains: '' });
      expect(res.ok).toBe(true);
      const config = (t.config_versions?.[0] as Row).config as { events: { destinations: { google_ads?: unknown } }[] };
      expect(config.events[1]?.destinations.google_ads).toEqual(expected);
    }
  });
  it('liga e desliga Lead e WhatsApp (PageView sempre ligado); o Lead desligado guarda o seletor', () => {
    const cfg = buildInitialConfig({ ...base, leadFormSelector: '#f', events: { lead: false, whatsapp: false } });
    expect(publishedConfigSchema.safeParse(cfg).success).toBe(true);
    expect(cfg.events.map((e) => [e.key, e.enabled])).toEqual([
      ['page_view', undefined],
      ['lead', false],
      ['whatsapp', false],
    ]);
    expect(cfg.events[1]?.trigger).toEqual({ type: 'form_submit', form_selector: '#f' });
    expect(readEventSwitches(cfg)).toEqual({ lead: false, whatsapp: false });
    expect(readEventSwitches(buildInitialConfig({ ...base, events: { lead: true, whatsapp: false } }))).toEqual({ lead: true, whatsapp: false });
  });
  it('config antiga (sem whatsapp), inválida ou ausente: tudo ligado', () => {
    const old = buildInitialConfig(base);
    old.events = old.events.filter((e) => e.key !== 'whatsapp');
    expect(readEventSwitches(old)).toEqual({ lead: true, whatsapp: true });
    expect(readEventSwitches(null)).toEqual({ lead: true, whatsapp: true });
    expect(readEventSwitches({ events: 'x' })).toEqual({ lead: true, whatsapp: true });
  });
});

describe('publishNewVersion com os interruptores de eventos', () => {
  function tables(config: unknown): Record<string, Row[]> {
    return {
      clients: [{ id: CLIENT, name: 'Clínica', slug: 'clinica', default_ddi: '55', published_version: 1 }],
      destinations: [{ id: 'd1', client_id: CLIENT, kind: 'meta', label: 'Meta', public_config: { pixel_id: '1111111111' }, enabled: true }],
      config_versions: [{ client_id: CLIENT, version: 1, config }],
    };
  }
  it('cliente antigo ganha o whatsapp ao republicar', async () => {
    const old = buildInitialConfig(base);
    old.events = old.events.slice(0, 2);
    const { db, tables: t } = memDb(tables(old));
    expect(await publishNewVersion(db, { clientId: CLIENT, leadFormSelector: 'form', leadPageContains: '' })).toEqual({ ok: true, version: 2 });
    const cfg = publishedConfigSchema.parse(t.config_versions?.find((r) => r.version === 2)?.config);
    expect(cfg.events.map((e) => e.key)).toEqual(['page_view', 'lead', 'whatsapp']);
    expect(readEventSwitches(cfg)).toEqual({ lead: true, whatsapp: true });
  });
  it('grava os interruptores informados', async () => {
    const { db, tables: t } = memDb(tables(buildInitialConfig(base)));
    await publishNewVersion(db, { clientId: CLIENT, leadFormSelector: 'form', leadPageContains: '', events: { lead: true, whatsapp: false } });
    const cfg = publishedConfigSchema.parse(t.config_versions?.find((r) => r.version === 2)?.config);
    expect(readEventSwitches(cfg)).toEqual({ lead: true, whatsapp: false });
  });
});
