import { describe, expect, it } from 'vitest';
import { publishedConfigSchema, type EventDefinition, type PublishedConfig } from '@tk/core';
import {
  ADVANCED_PAGES,
  balancedSelector,
  CONFIG_INVALID,
  configIsValid,
  newEventForm,
  buildConfig,
  DEFAULT_LEAD_SELECTOR,
  deleteEvent,
  describeWhen,
  eventDisplayName,
  eventToForm,
  newEventKey,
  parseEventForm,
  readConfigEvents,
  removeConversion,
  republishConfig,
  saveConversion,
  saveEvent,
  setEventEnabled,
  syncEvents,
  updatePlatform,
  type ConfigPlatforms,
  type EventFormContext,
} from './index';
import { memDb, type Row } from './memdb.testutil';

const CLIENT = '123e4567-e89b-42d3-a456-426614174000';
const OTHER = '223e4567-e89b-42d3-a456-426614174000';
const META = { id: 'm1', client_id: CLIENT, kind: 'meta', label: 'Meta', enabled: true, public_config: { pixel_id: '1111111111', token_hint: 'EAA…1234' } };
const GA4 = { id: 'g1', client_id: CLIENT, kind: 'ga4', label: 'GA4', enabled: true, public_config: { measurement_id: 'G-ABC1234', secret_hint: '…abcd', created_at: '2026-12-01T00:00:00Z' } };
const ADS = {
  id: 'a1',
  client_id: CLIENT,
  kind: 'google_ads',
  label: 'Google Ads',
  enabled: true,
  public_config: {
    conversion_id: 'AW-123456789',
    created_at: '2026-12-01T00:00:01Z',
    conversions: [
      { id: 'lead', name: 'Lead', label: 'LeadLbl', event_key: 'lead' },
      { id: 'c2', name: 'Agendamento', label: 'AgdLbl' },
    ],
  },
};
const OPENAI = { id: 'o1', client_id: CLIENT, kind: 'openai', label: 'OpenAI', enabled: true, public_config: { pixel_id: 'oai_pixel_1', created_at: '2026-12-01T00:00:02Z' } };

const plat = (over: Partial<ConfigPlatforms> = {}): ConfigPlatforms => ({ metaPixelIds: ['1111111111'], measurementIds: [], adsAccounts: [], openaiPixelIds: [], ...over });

function v1(platforms: ConfigPlatforms): PublishedConfig {
  return buildConfig({ clientId: CLIENT, ddi: '55', leadFormSelector: DEFAULT_LEAD_SELECTOR, leadPageContains: '', platforms, version: 1 });
}

function db(destinations: Row[], config: PublishedConfig | null) {
  return memDb({
    clients: [{ id: CLIENT, default_ddi: '55' }],
    destinations: destinations.map((d) => structuredClone(d)),
    config_versions: config ? [{ client_id: CLIENT, version: config.version, config }] : [],
  });
}
const latest = (tables: Record<string, Row[]>) => {
  const rows = (tables.config_versions ?? []).filter((r) => r.client_id === CLIENT);
  return rows.reduce((a, b) => ((a.version as number) > (b.version as number) ? a : b)).config as PublishedConfig;
};

const CTX: EventFormContext = { visit: false, kinds: ['meta', 'ga4', 'google_ads', 'openai'], adsSendTo: new Set(['AW-123456789/LeadLbl', 'AW-123456789/AgdLbl']) };

describe('nomes e frase "Quando"', () => {
  it('chaves antigas: Visita, Lead, Contato pelo WhatsApp; nome dado pelo usuário vale', () => {
    const [pv, lead, wa] = v1(plat()).events as [EventDefinition, EventDefinition, EventDefinition];
    expect([pv, lead, wa].map(eventDisplayName)).toEqual(['Visita', 'Lead', 'Contato pelo WhatsApp']);
    expect(eventDisplayName({ key: 'lead', label: 'Lead da inscrição' })).toBe('Lead da inscrição');
  });

  it('frases iguais ao desenho', () => {
    const [pv, lead, wa] = v1(plat()).events as [EventDefinition, EventDefinition, EventDefinition];
    expect(describeWhen(pv)).toEqual(['qualquer página é aberta']);
    expect(describeWhen(lead)).toEqual(['um formulário é enviado']);
    expect(describeWhen(wa)).toEqual(['clique em um link de WhatsApp']);
    const ev = (over: Partial<EventDefinition>): EventDefinition => ({ key: 'x', label: 'X', kind: 'custom', trigger: { type: 'page_view' }, conditions: [], destinations: {}, ...over });
    expect(describeWhen(ev({ trigger: { type: 'datalayer_event', event: 'schedule' }, conditions: [{ field: 'page_url', op: 'contains', value: '/form-' }] }))).toEqual([
      'o site avisa o evento ',
      { code: 'schedule' },
      ', nas páginas que contêm ',
      { code: '/form-' },
    ]);
    expect(describeWhen(ev({ conditions: [{ field: 'page_url', op: 'contains', value: '/obrigado' }] }))).toEqual(['uma página que contém ', { code: '/obrigado' }, ' é aberta']);
    expect(
      describeWhen(ev({ trigger: { type: 'form_submit', form_selector: '#f' }, exclude_conditions: [{ field: 'page_url', op: 'contains', value: '/a' }, { field: 'page_url', op: 'contains', value: '/b' }] })),
    ).toEqual(['o formulário ', { code: '#f' }, ' é enviado', ', nunca nas páginas que contêm ', { code: '/a' }, ' ou ', { code: '/b' }]);
    expect(describeWhen(ev({ trigger: { type: 'element_click', selector: '#agendar' } }))).toEqual(['clique no elemento ', { code: '#agendar' }]);
    expect(describeWhen(ev({ trigger: { type: 'link_click', url_contains: ['calendly.com', 'agenda'] } }))).toEqual(['clique em um link que contém ', { code: 'calendly.com' }, ' ou ', { code: 'agenda' }]);
  });
});

describe('editor: formulário ↔ definição', () => {
  const base = { name: 'Agendamento', trigger: 'datalayer', datalayer_event: 'schedule', pages: 'some', pages_contains: '/form-', never_pages: '/a, /b' };

  it('dataLayer com páginas, exclusões e os 4 destinos', () => {
    const r = parseEventForm(
      {
        ...base,
        to_meta: '1',
        meta_event: 'Schedule',
        to_ga4: '1',
        ga4_event: 'schedule',
        to_google_ads: '1',
        ads_send_to: 'AW-123456789/AgdLbl\nAW-123456789/AgdLbl',
        to_openai: '1',
        openai_kind: 'custom',
        openai_name: 'agendou',
      },
      CTX,
    );
    expect(r).toEqual({
      ok: true,
      event: {
        key: '',
        label: 'Agendamento',
        kind: 'standard',
        trigger: { type: 'datalayer_event', event: 'schedule' },
        conditions: [{ field: 'page_url', op: 'contains', value: '/form-' }],
        exclude_conditions: [
          { field: 'page_url', op: 'contains', value: '/a' },
          { field: 'page_url', op: 'contains', value: '/b' },
        ],
        destinations: {
          meta: { enabled: true, event_name: 'Schedule', custom: false },
          ga4: { enabled: true, event_name: 'schedule' },
          google_ads: { enabled: true, send_to: ['AW-123456789/AgdLbl'] },
          openai: { enabled: true, event_name: 'agendou', kind: 'custom' },
        },
      },
    });
    if (r.ok) expect(eventToForm({ ...r.event, key: 'agendamento' })).toMatchObject({ ...base, meta_event: 'Schedule', ga4_event: 'schedule', ads_send_to: 'AW-123456789/AgdLbl', to_google_ads: '1' });
  });

  it('Meta personalizado, destinos desmarcados e "não enviar" no Google Ads', () => {
    const r = parseEventForm({ name: 'Viu obrigado', trigger: 'page', pages: 'some', pages_contains: '/obrigado', to_meta: '1', meta_event: 'custom', meta_custom: 'TypView', to_google_ads: '1', ads_send_to: '' }, CTX);
    expect(r.ok && r.event.destinations).toEqual({ meta: { enabled: true, event_name: 'TypView', custom: true } });
    expect(r.ok && r.event.trigger).toEqual({ type: 'page_view' });
  });

  it('formulário: qualquer um usa o seletor padrão; específico exige seletor balanceado', () => {
    const any = parseEventForm({ name: 'Lead', trigger: 'form', form_which: 'any', pages: 'all' }, CTX);
    expect(any.ok && any.event.trigger).toEqual({ type: 'form_submit', form_selector: DEFAULT_LEAD_SELECTOR });
    const bad = parseEventForm({ name: 'Lead', trigger: 'form', form_which: 'specific', form_selector: 'form[name=x' }, CTX);
    expect(bad).toEqual({ ok: false, errors: { form_selector: 'Seletor incompleto: confira os colchetes [ ] e parênteses ( ).' } });
    expect(balancedSelector('form:has(input[type="email"])')).toBe(true);
    expect(balancedSelector('a[href*="]"]')).toBe(true);
    expect(balancedSelector('a)(')).toBe(false);
  });

  it('erros em português ao lado de cada campo', () => {
    const r = parseEventForm(
      {
        name: 'x'.repeat(61),
        trigger: 'page',
        pages: 'all',
        never_pages: 'y'.repeat(2049),
        to_meta: '1',
        meta_event: '',
        to_ga4: '1',
        ga4_event: '1 nome com espaço',
        to_google_ads: '1',
        ads_send_to: 'AW-999/outro',
        to_openai: '1',
        openai_name: 'com espaço',
      },
      CTX,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors).toEqual({
        name: 'Use no máximo 60 caracteres.',
        pages_contains: 'Informe o trecho do endereço (ex.: /obrigado). Sem ele, seria uma segunda Visita em toda página.',
        never_pages: 'Cada trecho pode ter no máximo 2048 caracteres.',
        meta: 'Escolha o evento da Meta (ou remova a Meta deste evento).',
        ga4: 'No GA4: comece com letra; só letras, números e _ (até 40), sem espaços.',
        google_ads: 'Escolha uma conversão da lista.',
        openai: 'Na OpenAI: só letras, números e _ (até 64), sem espaços.',
      });
    }
    const sel = parseEventForm({ name: 'X', trigger: 'element', element_selector: 'a'.repeat(513) }, CTX);
    expect(!sel.ok && sel.errors.element_selector).toBe('Use no máximo 512 caracteres.');
    const meta = parseEventForm({ name: 'X', trigger: 'datalayer', datalayer_event: 'x', to_meta: '1', meta_event: 'custom', meta_custom: 'x'.repeat(65) }, CTX);
    expect(!meta.ok && meta.errors.meta).toBe('Use no máximo 64 caracteres.');
  });

  it('plataforma que o cliente não tem é ignorada; na Visita gatilho e páginas não contam', () => {
    const r = parseEventForm({ name: 'Visita', trigger: 'datalayer', to_meta: '1', meta_event: 'PageView', to_openai: '1', openai_name: 'x' }, { ...CTX, visit: true, kinds: ['meta'] });
    expect(r).toEqual({ ok: true, event: { key: '', label: 'Visita', kind: 'standard', trigger: { type: 'page_view' }, conditions: [], destinations: { meta: { enabled: true, event_name: 'PageView', custom: false } } } });
  });

  it('chave nova: slug do nome, única, nunca "novo"', () => {
    expect(newEventKey('Agendamento confirmado!', [])).toBe('agendamento_confirmado');
    expect(newEventKey('Lead', ['page_view', 'lead'])).toBe('lead_2');
    expect(newEventKey('Novo', [])).toBe('novo_2');
    expect(newEventKey('123 ★', [])).toBe('evento');
  });
});

describe('plataformas × eventos (syncEvents)', () => {
  const custom: EventDefinition = {
    key: 'agendamento',
    label: 'Agendamento',
    kind: 'custom',
    trigger: { type: 'datalayer_event', event: 'schedule' },
    conditions: [],
    destinations: { meta: { enabled: true, event_name: 'Schedule', custom: false }, google_ads: { enabled: true, send_to: ['AW-123456789/AgdLbl'] } },
  };
  const ads = { conversionId: 'AW-123456789', conversions: [{ id: 'c2', name: 'Agendamento', label: 'AgdLbl' }] };

  it('primeira plataforma de um tipo: destino padrão só nos 3 eventos padrão que não o têm', () => {
    const lead = v1(plat()).events[1] as EventDefinition;
    const leadEdited = { ...lead, destinations: { meta: { enabled: true, event_name: 'CompleteRegistration', custom: false } } };
    const out = syncEvents([v1(plat()).events[0] as EventDefinition, leadEdited, custom], {
      previous: new Set(['meta']),
      active: plat({ measurementIds: ['G-1'], openaiPixelIds: ['oai'], adsAccounts: [ads] }),
    });
    expect(out[0]?.destinations).toEqual({ meta: { enabled: true, event_name: 'PageView' }, openai: { enabled: true, event_name: 'page_viewed', kind: 'standard' } });
    // O nome que o usuário escolheu na Meta fica.
    expect(out[1]?.destinations).toEqual({
      meta: { enabled: true, event_name: 'CompleteRegistration', custom: false },
      ga4: { enabled: true, event_name: 'generate_lead' },
      openai: { enabled: true, event_name: 'registration_completed', kind: 'standard' },
    });
    expect(out[2]?.destinations).toEqual(custom.destinations);
  });

  it('segunda plataforma do mesmo tipo (ou republicar): nada muda, nem o destino removido de propósito', () => {
    const lead = { ...(v1(plat()).events[1] as EventDefinition), destinations: { meta: { enabled: true, event_name: 'Lead' } } };
    const out = syncEvents([lead], { previous: new Set(['meta', 'ga4']), active: plat({ measurementIds: ['G-1', 'G-2'] }) });
    expect(out[0]?.destinations).toEqual({ meta: { enabled: true, event_name: 'Lead' } });
  });

  it('última plataforma de um tipo sai: o tipo sai de todos os eventos; conversões renomeadas seguem, removidas saem', () => {
    const withAll = { ...custom, destinations: { ...custom.destinations, ga4: { enabled: true, event_name: 'x' }, openai: { enabled: true, event_name: 'y', kind: 'custom' as const } } };
    const out = syncEvents([withAll], { previous: new Set(['meta', 'ga4', 'google_ads', 'openai']), active: plat({ adsAccounts: [{ ...ads, conversions: [{ id: 'c2', name: 'Agd', label: 'Novo' }] }] }), renames: [['AW-123456789/AgdLbl', 'AW-123456789/Novo']] });
    expect(out[0]?.destinations).toEqual({ meta: custom.destinations.meta, google_ads: { enabled: true, send_to: ['AW-123456789/Novo'] } });
    const gone = syncEvents([custom], { previous: new Set(['meta', 'google_ads']), active: plat({ adsAccounts: [{ ...ads, conversions: [] }] }) });
    expect(gone[0]?.destinations).toEqual({ meta: custom.destinations.meta });
  });
});

describe('republishConfig e as ações do editor', () => {
  it('republicar mantém os eventos editados e os domínios de checkout; só acerta os tipos', async () => {
    const cfg = v1(plat({ adsAccounts: [{ conversionId: 'AW-123456789', conversions: [{ id: 'lead', name: 'Lead', label: 'LeadLbl', event_key: 'lead' }] }] }));
    cfg.checkout_domains = ['pay.hotmart.com'];
    (cfg.events[1] as EventDefinition).destinations.meta = { enabled: true, event_name: 'SubmitApplication', custom: false };
    const { db: d, tables } = db([META, GA4, ADS], cfg);
    expect(await republishConfig(d, { clientId: CLIENT })).toEqual({ ok: true, version: 2 });
    const out = latest(tables);
    expect(publishedConfigSchema.safeParse(out).success).toBe(true);
    expect(out.checkout_domains).toEqual(['pay.hotmart.com']);
    expect(out.ga4).toEqual({ measurement_id: 'G-ABC1234', measurement_ids: ['G-ABC1234'] });
    expect(out.events[1]?.destinations).toEqual({
      meta: { enabled: true, event_name: 'SubmitApplication', custom: false },
      ga4: { enabled: true, event_name: 'generate_lead' },
      google_ads: { enabled: true, send_to: ['AW-123456789/LeadLbl'] },
    });
    expect(tables.clients?.[0]?.published_version).toBe(2);
  });

  it('último Pixel removido: a Meta sai de todos os eventos; o primeiro Pixel de novo volta aos 3 padrão', async () => {
    const { db: d, tables } = db([GA4], v1(plat({ measurementIds: ['G-ABC1234'] })));
    expect(await republishConfig(d, { clientId: CLIENT })).toEqual({ ok: true, version: 2 });
    const out = latest(tables);
    expect(publishedConfigSchema.safeParse(out).success).toBe(true);
    expect(out.meta).toBeUndefined();
    expect(out.events.some((e) => e.destinations.meta)).toBe(false);
    expect(out.events[1]?.destinations).toEqual({ ga4: { enabled: true, event_name: 'generate_lead' } });
    tables.destinations!.push(structuredClone(META));
    expect(await republishConfig(d, { clientId: CLIENT })).toEqual({ ok: true, version: 3 });
    expect(latest(tables).events.map((e) => e.destinations.meta?.event_name)).toEqual(['PageView', 'Lead', 'Contact']);
  });

  it('cliente sem nenhuma plataforma: publica (eventos sem destino)', async () => {
    const { db: d, tables } = db([], v1(plat({ metaPixelIds: [] })));
    expect(await republishConfig(d, { clientId: CLIENT })).toEqual({ ok: true, version: 2 });
    expect(latest(tables).events.map((e) => e.destinations)).toEqual([{}, {}, {}]);
  });

  it('criar: chave do nome, fica no fim, conta no máximo 30, tudo publicado', async () => {
    const { db: d, tables } = db([META, GA4, ADS, OPENAI], v1(plat()));
    const ev = parseEventForm({ name: 'Agendamento', trigger: 'element', element_selector: '#agendar', to_meta: '1', meta_event: 'Schedule', to_google_ads: '1', ads_send_to: 'AW-123456789/AgdLbl' }, CTX);
    if (!ev.ok) throw new Error('parse');
    expect(await saveEvent(d, { clientId: CLIENT, originalKey: null, event: ev.event })).toEqual({ ok: true, version: 2, key: 'agendamento' });
    const out = latest(tables);
    expect(out.events.map((e) => e.key)).toEqual(['page_view', 'lead', 'whatsapp', 'agendamento']);
    expect(out.events[3]).toMatchObject({ key: 'agendamento', label: 'Agendamento', kind: 'standard', destinations: { google_ads: { send_to: ['AW-123456789/AgdLbl'] } } });
    // Primeira publicação com GA4 e OpenAI: os padrões ganham o destino padrão.
    expect(out.events[1]?.destinations.ga4).toEqual({ enabled: true, event_name: 'generate_lead' });
    expect(out.events[1]?.destinations.openai).toEqual({ enabled: true, event_name: 'registration_completed', kind: 'standard' });

    const full = v1(plat());
    for (let i = 0; i < 27; i++) full.events.push({ ...(full.events[2] as EventDefinition), key: `e${i}` });
    const many = db([META], full);
    expect(await saveEvent(many.db, { clientId: CLIENT, originalKey: null, event: ev.event })).toEqual({ ok: false, message: 'Este cliente já tem 30 eventos. Exclua algum antes de criar outro.' });
    expect(many.tables.config_versions).toHaveLength(1);
  });

  it('editar: chave não muda, interruptor fica; Visita só troca nome e destinos (GA4 automático)', async () => {
    const cfg = v1(plat({ measurementIds: ['G-ABC1234'] }));
    (cfg.events[2] as EventDefinition).enabled = false;
    const { db: d, tables } = db([META, GA4], cfg);
    const ev = parseEventForm({ name: 'WhatsApp do rodapé', trigger: 'link', link_contains: 'wa.me/', to_meta: '1', meta_event: 'Contact' }, CTX);
    if (!ev.ok) throw new Error('parse');
    expect(await saveEvent(d, { clientId: CLIENT, originalKey: 'whatsapp', event: ev.event })).toEqual({ ok: true, version: 2, key: 'whatsapp' });
    expect(latest(tables).events[2]).toEqual({
      key: 'whatsapp',
      label: 'WhatsApp do rodapé',
      kind: 'standard',
      enabled: false,
      trigger: { type: 'link_click', url_contains: ['wa.me/'] },
      conditions: [],
      destinations: { meta: { enabled: true, event_name: 'Contact', custom: false } },
    });

    const visit = parseEventForm({ name: 'Visita', trigger: 'form', to_meta: '1', meta_event: 'ViewContent' }, { ...CTX, visit: true });
    if (!visit.ok) throw new Error('parse');
    await saveEvent(d, { clientId: CLIENT, originalKey: 'page_view', event: { ...visit.event, trigger: { type: 'form_submit', form_selector: 'form' } } });
    expect(latest(tables).events[0]).toEqual({
      key: 'page_view',
      label: 'Visita',
      kind: 'standard',
      trigger: { type: 'page_view' },
      conditions: [],
      destinations: { meta: { enabled: true, event_name: 'ViewContent', custom: false }, ga4: { enabled: false, event_name: 'page_view' } },
    });
    expect(await saveEvent(d, { clientId: CLIENT, originalKey: 'nao_existe', event: ev.event })).toEqual({ ok: false, message: 'Evento não encontrado. Ele pode ter sido excluído.' });
  });

  it('ligar, desligar e excluir; a Visita não sai; outro cliente não é tocado', async () => {
    const { db: d, tables } = db([META], v1(plat()));
    tables.config_versions?.push({ client_id: OTHER, version: 9, config: { ...v1(plat()), client_id: OTHER, version: 9 } });
    expect(await setEventEnabled(d, { clientId: CLIENT, key: 'lead', enabled: false })).toEqual({ ok: true, version: 2 });
    expect(latest(tables).events[1]?.enabled).toBe(false);
    expect(await setEventEnabled(d, { clientId: CLIENT, key: 'lead', enabled: true })).toEqual({ ok: true, version: 3 });
    expect('enabled' in (latest(tables).events[1] as object)).toBe(false);
    expect(await deleteEvent(d, { clientId: CLIENT, key: 'page_view' })).toEqual({ ok: false, message: 'A Visita não pode ser excluída. Dá para desligar ou mudar os destinos.' });
    expect(await deleteEvent(d, { clientId: CLIENT, key: 'whatsapp' })).toEqual({ ok: true, version: 4 });
    expect(latest(tables).events.map((e) => e.key)).toEqual(['page_view', 'lead']);
    expect(await deleteEvent(d, { clientId: CLIENT, key: 'whatsapp' })).toEqual({ ok: false, message: 'Evento não encontrado. Ele pode ter sido excluído.' });
    expect((tables.config_versions ?? []).filter((r) => r.client_id === OTHER)).toHaveLength(1);
  });

  it('conversão renomeada em Plataformas: o evento segue; removida: sai do evento', async () => {
    const cfg = v1(plat({ adsAccounts: [{ conversionId: 'AW-123456789', conversions: [{ id: 'lead', name: 'Lead', label: 'LeadLbl', event_key: 'lead' }] }] }));
    const { db: d, tables } = db([META, ADS], cfg);
    const res = await saveConversion(d, { clientId: CLIENT, destinationId: 'a1', conversionId: 'lead', name: 'Lead', label: 'LeadNovo' });
    expect(res).toEqual({ ok: true, renames: [['AW-123456789/LeadLbl', 'AW-123456789/LeadNovo']] });
    await republishConfig(d, { clientId: CLIENT, renames: res.ok ? res.renames : [] });
    expect(latest(tables).events[1]?.destinations.google_ads).toEqual({ enabled: true, send_to: ['AW-123456789/LeadNovo'] });
    await removeConversion(d, { clientId: CLIENT, destinationId: 'a1', conversionId: 'lead' });
    await republishConfig(d, { clientId: CLIENT });
    expect(latest(tables).events[1]?.destinations.google_ads).toBeUndefined();
  });

  it('conta do Google Ads com outro ID: renomeia o send_to dos eventos', async () => {
    const { db: d } = db([META, ADS], v1(plat()));
    const res = await updatePlatform(d, { clientId: CLIENT, id: 'a1', label: '', fields: { conversionId: 'AW-987654321' } });
    expect(res).toEqual({
      ok: true,
      kind: 'google_ads',
      renames: [
        ['AW-123456789/LeadLbl', 'AW-987654321/LeadLbl'],
        ['AW-123456789/AgdLbl', 'AW-987654321/AgdLbl'],
      ],
    });
  });

  it('sem versão anterior: parte dos 3 eventos padrão; leitura põe a Visita primeiro', async () => {
    const { db: d, tables } = db([META], null);
    expect(await republishConfig(d, { clientId: CLIENT })).toEqual({ ok: true, version: 1 });
    expect(latest(tables).events.map((e) => e.key)).toEqual(['page_view', 'lead', 'whatsapp']);
    const cfg = v1(plat());
    cfg.events.reverse();
    expect(readConfigEvents(cfg).map((e) => e.key)).toEqual(['page_view', 'whatsapp', 'lead']);
    expect(readConfigEvents({ nada: 1 })).toEqual([]);
  });
});

describe('correções da revisão', () => {
  /** O cliente em produção hoje: Google Ads no formato antigo, nos eventos e na linha do destino. */
  const PROD_ADS = { ...ADS, public_config: { labels: { lead: 'AbCdEfGhIjKlMn' }, lead_label: 'AbCdEfGhIjKlMn', conversion_id: 'AW-123456789' } };
  function prodConfig(): PublishedConfig {
    const cfg = v1(plat({ measurementIds: ['G-ABC1234'] }));
    const [pv, lead, wa] = cfg.events as [EventDefinition, EventDefinition, EventDefinition];
    pv.destinations.google_ads = { enabled: false };
    lead.destinations.google_ads = { label: 'AbCdEfGhIjKlMn', enabled: true };
    wa.destinations.google_ads = { enabled: false };
    cfg.google_ads = { conversion_id: 'AW-123456789', lead_label: 'AbCdEfGhIjKlMn' };
    return cfg;
  }

  it('C1: evento padrão da Meta nasce kind "standard" (meta.custom false); personalizado = "custom"', async () => {
    const { db: d, tables } = db([META], v1(plat()));
    const std = parseEventForm({ name: 'Agendamento', trigger: 'datalayer', datalayer_event: 'schedule', to_meta: '1', meta_event: 'Schedule' }, CTX);
    if (!std.ok) throw new Error('parse');
    await saveEvent(d, { clientId: CLIENT, originalKey: null, event: std.event });
    expect(latest(tables).events[3]).toMatchObject({ key: 'agendamento', kind: 'standard', destinations: { meta: { event_name: 'Schedule', custom: false } } });
    const cus = parseEventForm({ name: 'Agendamento', trigger: 'datalayer', datalayer_event: 'schedule', to_meta: '1', meta_event: 'custom', meta_custom: 'Agendou' }, CTX);
    if (!cus.ok) throw new Error('parse');
    await saveEvent(d, { clientId: CLIENT, originalKey: 'agendamento', event: cus.event });
    expect(latest(tables).events[3]).toMatchObject({ kind: 'custom', destinations: { meta: { event_name: 'Agendou', custom: true } } });
  });

  it('C2: Google Ads no formato antigo vira send_to na leitura e ao salvar o Lead (só trocando o nome)', async () => {
    const cfg = prodConfig();
    const { db: d, tables } = db([META, GA4, PROD_ADS], cfg);
    const platforms = (await import('./platforms')).readPlatforms([META, GA4, PROD_ADS]);
    const events = readConfigEvents(cfg, platforms);
    expect(events[1]?.destinations.google_ads).toEqual({ enabled: true, send_to: ['AW-123456789/AbCdEfGhIjKlMn'] });
    expect(events[0]?.destinations.google_ads).toBeUndefined();
    expect(events[2]?.destinations.google_ads).toBeUndefined();
    const form = eventToForm(events[1] as EventDefinition);
    expect(form).toMatchObject({ to_google_ads: '1', ads_send_to: 'AW-123456789/AbCdEfGhIjKlMn', meta_event: 'Lead', ga4_event: 'generate_lead' });
    const ctx: EventFormContext = { visit: false, kinds: ['meta', 'ga4', 'google_ads'], adsSendTo: new Set(['AW-123456789/AbCdEfGhIjKlMn']), original: events[1] };
    const parsed = parseEventForm({ ...form, name: 'Lead do site' }, ctx);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    expect(await saveEvent(d, { clientId: CLIENT, originalKey: 'lead', event: parsed.event })).toMatchObject({ ok: true });
    expect(latest(tables).events[1]?.destinations).toEqual({
      meta: { enabled: true, event_name: 'Lead', custom: false },
      ga4: { enabled: true, event_name: 'generate_lead' },
      google_ads: { enabled: true, send_to: ['AW-123456789/AbCdEfGhIjKlMn'] },
    });
    // Republicar pela tela Plataformas também converte, sem perder a conversão.
    const other = db([META, GA4, PROD_ADS], prodConfig());
    await republishConfig(other.db, { clientId: CLIENT });
    expect(latest(other.tables).events.map((e) => e.destinations.google_ads)).toEqual([undefined, { enabled: true, send_to: ['AW-123456789/AbCdEfGhIjKlMn'] }, undefined]);
  });

  it('I1: palavra solta e # seguido de número são recusados com dica', () => {
    const err = (sel: string) => {
      const r = parseEventForm({ name: 'X', trigger: 'element', element_selector: sel }, CTX);
      return r.ok ? null : r.errors.element_selector;
    };
    expect(err('botao-agendar')).toBe('"botao-agendar" não é uma tag do HTML: faltou o # antes do id (#botao-agendar) ou o ponto antes da classe (.botao-agendar)?');
    expect(err('#123abc')).toBe('Um id que começa com número não funciona com #. Use [id="123abc"].');
    for (const ok of ['#agendar', 'button.cta', 'a[href*="wa.me"]', 'form:has(input[type=email]), #f', 'div > a.x', '[id="123"]']) expect(err(ok)).toBeNull();
  });

  it('I2: mesmo gatilho e mesma conversão de um evento ligado = recusado; evento novo começa sem gatilho', async () => {
    expect(newEventForm(['meta']).trigger).toBe('');
    expect(parseEventForm({ ...newEventForm(['meta']), name: 'X', meta_event: 'Lead' }, CTX)).toMatchObject({ ok: false, errors: { trigger: 'Escolha quando o evento dispara.' } });
    const { db: d, tables } = db([META], v1(plat()));
    const copy = parseEventForm({ name: 'Lead 2', trigger: 'form', form_which: 'any', pages: 'all', to_meta: '1', meta_event: 'Lead' }, CTX);
    if (!copy.ok) throw new Error('parse');
    expect(await saveEvent(d, { clientId: CLIENT, originalKey: null, event: copy.event })).toEqual({
      ok: false,
      message: 'O evento Lead já dispara com esse mesmo gatilho e manda a mesma conversão. Isso contaria em dobro.',
    });
    // Com o Lead desligado, pode; e religar o Lead passa a ser recusado.
    await setEventEnabled(d, { clientId: CLIENT, key: 'lead', enabled: false });
    expect(await saveEvent(d, { clientId: CLIENT, originalKey: null, event: copy.event })).toMatchObject({ ok: true, key: 'lead_2' });
    expect((await setEventEnabled(d, { clientId: CLIENT, key: 'lead', enabled: true })).ok).toBe(false);
    expect(latest(tables).events.find((e) => e.key === 'lead')?.enabled).toBe(false);
  });

  it('I3: rótulo trocado e publicação falhou: a próxima publicação ainda leva os eventos ao rótulo novo', async () => {
    const cfg = v1(plat({ adsAccounts: [{ conversionId: 'AW-123456789', conversions: [{ id: 'lead', name: 'Lead', label: 'LeadLbl', event_key: 'lead' }] }] }));
    const { db: d, tables } = db([META, ADS], cfg);
    expect((await saveConversion(d, { clientId: CLIENT, destinationId: 'a1', conversionId: 'lead', name: 'Lead', label: 'LeadNovo' })).ok).toBe(true);
    // (a publicação com os renames "falhou": nada foi publicado) — salvar de novo, sem renames:
    await republishConfig(d, { clientId: CLIENT });
    expect(latest(tables).events[1]?.destinations.google_ads).toEqual({ enabled: true, send_to: ['AW-123456789/LeadNovo'] });
    // Conta com outro ID, também sem renames na publicação.
    await updatePlatform(d, { clientId: CLIENT, id: 'a1', label: '', fields: { conversionId: 'AW-987654321' } });
    await republishConfig(d, { clientId: CLIENT });
    expect(latest(tables).events[1]?.destinations.google_ads).toEqual({ enabled: true, send_to: ['AW-987654321/LeadNovo'] });
    // Rótulo antigo reaproveitado por outra conversão: os eventos dela não são levados para a primeira.
    expect(syncEvents([{ ...(cfg.events[2] as EventDefinition), destinations: { google_ads: { enabled: true, send_to: ['AW-1234567/Velho'] } } }], {
      previous: new Set(['meta', 'google_ads']),
      active: plat({ adsAccounts: [{ conversionId: 'AW-1234567', conversions: [{ id: 'a', name: 'A', label: 'Novo', previous_labels: ['Velho'] }, { id: 'b', name: 'B', label: 'Velho' }] }] }),
    })[0]?.destinations.google_ads).toEqual({ enabled: true, send_to: ['AW-1234567/Velho'] });
  });

  it('I4: rótulo repetido na mesma conta é recusado', async () => {
    const { db: d } = db([META, ADS], v1(plat()));
    expect(await saveConversion(d, { clientId: CLIENT, destinationId: 'a1', name: 'Outra', label: 'AgdLbl' })).toEqual({ ok: false, message: 'Esse rótulo já está cadastrado nesta conta.' });
    expect(await saveConversion(d, { clientId: CLIENT, destinationId: 'a1', conversionId: 'lead', name: 'Lead', label: 'AgdLbl' })).toEqual({ ok: false, message: 'Esse rótulo já está cadastrado nesta conta.' });
  });

  it('I7: field_map, event_id_key e regras de página avançadas não se perdem; mudar as páginas pede confirmação', async () => {
    const adv: EventDefinition = {
      key: 'compra_site',
      label: 'Compra no site',
      kind: 'standard',
      trigger: { type: 'datalayer_event', event: 'purchase_ok', event_id_key: 'tid' },
      conditions: [
        { field: 'page_path', op: 'starts_with', value: '/checkout' },
        { field: 'page_url', op: 'regex', value: 'obrigado|thanks' },
      ],
      exclude_conditions: [{ field: 'page_url', op: 'not_contains', value: 'teste' }],
      destinations: { meta: { enabled: true, event_name: 'Purchase', custom: false } },
    };
    const form: EventDefinition = { ...adv, key: 'form_x', label: 'Form X', trigger: { type: 'form_submit', form_selector: '#f', field_map: { em: 'mail' } }, conditions: [], exclude_conditions: [] };
    const cfg = v1(plat());
    cfg.events.push(adv, form);
    const { db: d, tables } = db([META], cfg);
    const ctx = (original: EventDefinition): EventFormContext => ({ ...CTX, original });
    const same = parseEventForm({ ...eventToForm(adv), name: 'Compra confirmada' }, ctx(adv));
    if (!same.ok) throw new Error(JSON.stringify(same.errors));
    await saveEvent(d, { clientId: CLIENT, originalKey: 'compra_site', event: same.event });
    expect(latest(tables).events[3]).toMatchObject({ label: 'Compra confirmada', trigger: adv.trigger, conditions: adv.conditions, exclude_conditions: adv.exclude_conditions });
    const changed = parseEventForm({ ...eventToForm(adv), pages: 'some', pages_contains: '/outra' }, ctx(adv));
    expect(changed).toEqual({ ok: false, errors: { pages_advanced: ADVANCED_PAGES } });
    const confirmed = parseEventForm({ ...eventToForm(adv), pages: 'some', pages_contains: '/outra', confirm_pages: '1' }, ctx(adv));
    expect(confirmed.ok && confirmed.event.conditions).toEqual([{ field: 'page_url', op: 'contains', value: '/outra' }]);
    const f = parseEventForm({ ...eventToForm(form), name: 'Form Y' }, ctx(form));
    if (!f.ok) throw new Error('parse');
    await saveEvent(d, { clientId: CLIENT, originalKey: 'form_x', event: f.event });
    expect(latest(tables).events[4]?.trigger).toEqual({ type: 'form_submit', form_selector: '#f', field_map: { em: 'mail' } });
  });

  it('M1/M2: "Uma página é aberta" exige o trecho; páginas aceitam até 2048', () => {
    expect(parseEventForm({ name: 'X', trigger: 'page', pages: 'all', pages_contains: '' }, CTX)).toMatchObject({ ok: false, errors: { pages_contains: expect.stringContaining('segunda Visita') } });
    const long = parseEventForm({ name: 'X', trigger: 'page', pages_contains: `/${'a'.repeat(2000)}` }, CTX);
    expect(long.ok).toBe(true);
    expect(parseEventForm({ name: 'X', trigger: 'page', pages_contains: 'a'.repeat(2049) }, CTX)).toMatchObject({ ok: false, errors: { pages_contains: 'Use no máximo 2048 caracteres.' } });
  });

  it('M3: versão publicada fora do esquema: nada é publicado por cima', async () => {
    const { db: d, tables } = db([META], null);
    tables.config_versions?.push({ client_id: CLIENT, version: 7, config: { version: 7, events: 'quebrado' } });
    expect(await republishConfig(d, { clientId: CLIENT })).toEqual({ ok: false, message: CONFIG_INVALID });
    expect(tables.config_versions).toHaveLength(1);
    expect(configIsValid({ version: 7 })).toBe(false);
  });

  it('M4: chave de evento excluído com outro gatilho não é reaproveitada', async () => {
    const cfg = v1(plat());
    const { db: d, tables } = db([META], cfg);
    const old = parseEventForm({ name: 'Agendamento', trigger: 'datalayer', datalayer_event: 'schedule', to_meta: '1', meta_event: 'Schedule' }, CTX);
    const other = parseEventForm({ name: 'Agendamento', trigger: 'element', element_selector: '#agendar', to_meta: '1', meta_event: 'Schedule' }, CTX);
    if (!old.ok || !other.ok) throw new Error('parse');
    await saveEvent(d, { clientId: CLIENT, originalKey: null, event: old.event });
    await deleteEvent(d, { clientId: CLIENT, key: 'agendamento' });
    expect(await saveEvent(d, { clientId: CLIENT, originalKey: null, event: other.event })).toMatchObject({ ok: true, key: 'agendamento_2' });
    await deleteEvent(d, { clientId: CLIENT, key: 'agendamento_2' });
    // Mesmo gatilho de antes: a chave antiga volta (mesmo sentido).
    expect(await saveEvent(d, { clientId: CLIENT, originalKey: null, event: old.event })).toMatchObject({ ok: true, key: 'agendamento' });
    expect(latest(tables).events.map((e) => e.key)).toEqual(['page_view', 'lead', 'whatsapp', 'agendamento']);
  });
});
