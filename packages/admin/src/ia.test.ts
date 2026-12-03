import { describe, expect, it } from 'vitest';
import type { PublishedConfig } from '@tk/core';
import { addAiPlatform, aiEventToForm, approveAiEvents, NO_PLATFORM, existingFor, linkAdsConversion, readConfigEvents, readPlatforms, buildConfig, DEFAULT_LEAD_SELECTOR, WHATSAPP_URL_CONTAINS, type AiEvent } from './index';
import { memDb, type Row } from './memdb.testutil';

const CLIENT = '123e4567-e89b-42d3-a456-426614174000';
const META = { id: 'm1', client_id: CLIENT, kind: 'meta', label: 'Meta', enabled: true, public_config: { pixel_id: '1111111111', token_hint: 'EAA…1234' } };
const GA4 = { id: 'g1', client_id: CLIENT, kind: 'ga4', label: 'GA4', enabled: true, public_config: { measurement_id: 'G-ABC1234', secret_hint: '…abcd', created_at: '2026-12-01T00:00:00Z' } };
const ADS = {
  id: 'a1',
  client_id: CLIENT,
  kind: 'google_ads',
  label: 'Google Ads',
  enabled: true,
  public_config: { conversion_id: 'AW-123456789', created_at: '2026-12-01T00:00:01Z', conversions: [{ id: 'lead', name: 'Lead', label: 'LeadLbl', event_key: 'lead' }] },
};

/** Versão 1 com o Lead padrão e o WhatsApp padrão desligados (ligados: ver os testes de contagem em dobro). */
function v1(on = false): PublishedConfig {
  return buildConfig({
    clientId: CLIENT,
    ddi: '55',
    leadFormSelector: DEFAULT_LEAD_SELECTOR,
    leadPageContains: '',
    events: { lead: on, whatsapp: on },
    platforms: { metaPixelIds: ['1111111111'], measurementIds: ['G-ABC1234'], adsAccounts: [], openaiPixelIds: [] },
    version: 1,
  });
}

function db(destinations: Row[], config: PublishedConfig | null = v1()) {
  return memDb({
    clients: [{ id: CLIENT, default_ddi: '55' }],
    destinations: destinations.map((d) => structuredClone(d)),
    config_versions: config ? [{ client_id: CLIENT, version: config.version, config }] : [],
  });
}
const latest = (tables: Record<string, Row[]>) =>
  (tables.config_versions ?? []).reduce((a, b) => ((a.version as number) > (b.version as number) ? a : b)).config as PublishedConfig;

const LEAD: AiEvent = {
  label: 'Lead do diagnóstico',
  trigger: { type: 'form_submit', form_selector: '#form-diag' },
  meta: { event_name: 'Lead', custom: false },
  ga4: { event_name: 'generate_lead' },
};
const WA: AiEvent = {
  label: 'Contato pelo WhatsApp',
  trigger: { type: 'link_click', url_contains: ['wa.me/'] },
  meta: { event_name: 'Contact', custom: false },
  ga4: { event_name: 'contact' },
};
const TYP: AiEvent = {
  label: 'Viu a página de obrigado',
  trigger: { type: 'page_view' },
  page_contains: '/obrigado',
  meta: { event_name: 'TypView', custom: true },
  ga4: { event_name: 'typ_view' },
};

describe('aiEventToForm', () => {
  it('vira os campos do "+ Novo evento" (só plataformas que o cliente tem)', () => {
    expect(aiEventToForm(LEAD, ['meta'])).toMatchObject({ name: 'Lead do diagnóstico', trigger: 'form', form_which: 'specific', form_selector: '#form-diag', to_meta: '1', meta_event: 'Lead' });
    expect(aiEventToForm(LEAD, ['meta']).to_ga4).toBeUndefined();
    expect(aiEventToForm(WA, ['meta', 'ga4']).link_contains).toBe(WHATSAPP_URL_CONTAINS.join(', '));
    expect(aiEventToForm(TYP, ['meta', 'ga4'])).toMatchObject({ trigger: 'page', pages_contains: '/obrigado', meta_event: 'custom', meta_custom: 'TypView', ga4_event: 'typ_view' });
    const dl = aiEventToForm({ label: 'Agendamento', trigger: { type: 'datalayer_event', event: 'schedule' }, page_contains: '/form-', never_on_pages: ['/a', '/b'] }, ['meta']);
    expect(dl).toMatchObject({ trigger: 'datalayer', datalayer_event: 'schedule', pages: 'some', pages_contains: '/form-', never_pages: '/a, /b' });
  });
});

describe('approveAiEvents', () => {
  it('cria os eventos e publica uma vez só', async () => {
    const { db: d, tables, calls } = db([META, GA4]);
    const res = await approveAiEvents(d, { clientId: CLIENT, items: [{ title: 'Form', event: LEAD }, { title: 'Wpp', event: WA }, { title: 'Obrigado', event: TYP }] });
    expect(res).toEqual({ ok: true, version: 2, created: 3 });
    expect(calls.filter((c) => c.op === 'insert' && c.table === 'config_versions')).toHaveLength(1);
    const evs = latest(tables).events;
    const lead = evs.find((e) => e.key === 'lead_do_diagnostico');
    expect(lead?.trigger).toEqual({ type: 'form_submit', form_selector: '#form-diag' });
    expect(lead?.destinations).toEqual({ meta: { enabled: true, event_name: 'Lead', custom: false }, ga4: { enabled: true, event_name: 'generate_lead' } });
    // "Contato pelo WhatsApp" já existe (chave whatsapp): a nova ganha outra chave.
    expect(evs.some((e) => e.key === 'contato_pelo_whatsapp')).toBe(true);
    expect(evs.find((e) => e.key === 'viu_a_pagina_de_obrigado')?.conditions).toEqual([{ field: 'page_url', op: 'contains', value: '/obrigado' }]);
  });

  it('revalida com as regras do editor: um inválido e nada é criado', async () => {
    const { db: d, calls } = db([META]);
    const bad: AiEvent = { label: 'Visita 2', trigger: { type: 'page_view' }, meta: { event_name: 'PageView', custom: false } };
    const res = await approveAiEvents(d, { clientId: CLIENT, items: [{ title: 'Form', event: LEAD }, { title: '<b>Visita</b>', event: bad }] });
    expect(res.ok).toBe(false);
    expect(!res.ok && res.message).toContain('"<b>Visita</b>" não pôde ser criado: Informe o trecho do endereço');
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
    const sel = await approveAiEvents(d, { clientId: CLIENT, items: [{ title: 'x', event: { ...LEAD, trigger: { type: 'form_submit', form_selector: 'form[name="a"' } } }] });
    expect(sel.ok).toBe(false);
    const conv = await approveAiEvents(d, { clientId: CLIENT, items: [{ title: 'x', event: { ...LEAD, google_ads_conversion_id: 'AW-999999999/Outro' } }] });
    expect(conv.ok).toBe(true); // sem Google Ads no cliente: a conversão fica de fora
  });

  it('conversão nunca é de outra conta; conversão nova só na conta que o cliente tem', async () => {
    const { db: d, tables } = db([META, ADS]);
    const res = await approveAiEvents(d, {
      clientId: CLIENT,
      items: [
        { title: 'Form', event: { ...LEAD, google_ads_new: { conversion_id: 'AW-123456789', name: 'Lead do GTM', label: 'NovoLbl' } } },
        { title: 'Outra conta', event: { ...WA, google_ads_new: { conversion_id: 'AW-555555555', name: 'X', label: 'Xlbl' } } },
      ],
    });
    expect(res.ok).toBe(true);
    const ads = (tables.destinations ?? []).find((r) => r.id === 'a1')?.public_config as { conversions: Array<{ name: string; label: string }> };
    expect(ads.conversions.map((c) => c.label)).toEqual(['LeadLbl', 'NovoLbl']);
    const evs = latest(tables).events;
    expect(evs.find((e) => e.key === 'lead_do_diagnostico')?.destinations.google_ads).toEqual({ enabled: true, send_to: ['AW-123456789/NovoLbl'] });
    expect(evs.find((e) => e.key === 'contato_pelo_whatsapp')?.destinations.google_ads).toBeUndefined();
    const forged = await approveAiEvents(d, { clientId: CLIENT, items: [{ title: 'x', event: { ...LEAD, google_ads_conversion_id: 'AW-555555555/Xlbl' } }] });
    expect(forged).toEqual({ ok: false, message: '"x" não pôde ser criado: Escolha uma conversão da lista. Desmarque este item e aprove de novo.' });
  });

  it('nada marcado, limite de eventos, cliente sem Meta (vale) e cliente sem plataforma (não vale)', async () => {
    expect(await approveAiEvents(db([META]).db, { clientId: CLIENT, items: [] })).toEqual({ ok: false, message: 'Marque pelo menos um evento.' });
    const many = Array.from({ length: 28 }, (_, i) => ({ title: `e${i}`, event: { ...LEAD, label: `Evento ${i}`, trigger: { type: 'form_submit' as const, form_selector: `#f${i}` } } }));
    const res = await approveAiEvents(db([META]).db, { clientId: CLIENT, items: many });
    expect(res.ok).toBe(false);
    expect(!res.ok && res.message).toContain('mais de 30 eventos');
    const noMeta = await approveAiEvents(db([GA4]).db, { clientId: CLIENT, items: [{ title: 'x', event: LEAD }] });
    expect(noMeta).toMatchObject({ ok: true, created: 1 });
    const none = await approveAiEvents(db([]).db, { clientId: CLIENT, items: [{ title: 'x', event: LEAD }] });
    expect(none).toEqual({ ok: false, message: NO_PLATFORM });
  });
});

describe('approveAiEvents: contagem em dobro, regras do dono e nada gravado pela metade', () => {
  it('Lead de formulário específico + Lead padrão (qualquer formulário) = contagem em dobro', async () => {
    const { db: d, calls } = db([META, GA4], v1(true));
    const res = await approveAiEvents(d, { clientId: CLIENT, items: [{ title: 'Form', event: LEAD }] });
    expect(res.ok).toBe(false);
    expect(!res.ok && res.message).toContain('"Form" contaria em dobro: o evento Lead já dispara com qualquer formulário com e-mail ou telefone');
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
    // WhatsApp igual ao padrão ligado: mesma checagem do editor.
    const wa = await approveAiEvents(d, { clientId: CLIENT, items: [{ title: 'Wpp', event: WA }] });
    expect(!wa.ok && wa.message).toContain('"Wpp" contaria em dobro: o evento Contato pelo WhatsApp já dispara');
  });

  it('"já existe" é ignorado mesmo marcado; repetido no lote vale uma vez', async () => {
    const { db: d, tables } = db([META]);
    expect(await approveAiEvents(d, { clientId: CLIENT, items: [{ title: 'x', event: { ...LEAD, duplicates_existing_key: 'lead' } }] })).toEqual({
      ok: false,
      message: 'Os eventos marcados já existem neste cliente.',
    });
    const res = await approveAiEvents(d, { clientId: CLIENT, items: [{ title: 'a', event: LEAD }, { title: 'b', event: { ...LEAD, label: 'Outro nome' } }, { title: 'c', event: { ...WA, duplicates_existing_key: 'whatsapp' } }] });
    expect(res).toEqual({ ok: true, version: 2, created: 1 });
    expect(latest(tables).events.filter((e) => e.trigger.type === 'form_submit' && e.trigger.form_selector === '#form-diag')).toHaveLength(1);
  });

  it('chave reservada e chave antiga com outro gatilho não voltam', async () => {
    const old = v1();
    old.events.push({ key: 'agenda', label: 'Agenda', kind: 'custom', trigger: { type: 'datalayer_event', event: 'x' }, conditions: [], destinations: {} });
    const cur = { ...v1(), version: 2 };
    const { db: d, tables } = memDb({
      clients: [{ id: CLIENT, default_ddi: '55' }],
      destinations: [structuredClone(META)],
      config_versions: [{ client_id: CLIENT, version: 1, config: old }, { client_id: CLIENT, version: 2, config: cur }],
    });
    const res = await approveAiEvents(d, { clientId: CLIENT, items: [{ title: 'a', event: { ...LEAD, label: 'Agenda' } }, { title: 'b', event: { ...WA, label: 'IA' } }] });
    expect(res.ok).toBe(true);
    const keys = latest(tables).events.map((e) => e.key);
    expect(keys).toContain('agenda_2');
    expect(keys).toContain('ia_2');
    expect(keys).not.toContain('ia');
  });

  it('regras do dono: Lead nunca ao abrir página; Compra nunca', async () => {
    const { db: d, calls } = db([META, GA4]);
    const leadPage: AiEvent = { label: 'Lead obrigado', trigger: { type: 'page_view' }, page_contains: '/obrigado', meta: { event_name: 'Lead', custom: false } };
    const r1 = await approveAiEvents(d, { clientId: CLIENT, items: [{ title: 'p', event: leadPage }] });
    expect(!r1.ok && r1.message).toContain('Lead só por formulário enviado, agendamento ou clique');
    const signup: AiEvent = { label: 'Cadastro', trigger: { type: 'link_click', url_contains: ['/x'] }, ga4: { event_name: 'sign_up' } };
    expect((await approveAiEvents(d, { clientId: CLIENT, items: [{ title: 's', event: signup }] })).ok).toBe(false);
    const buy: AiEvent = { label: 'Venda', trigger: { type: 'element_click', selector: '#comprar' }, meta: { event_name: 'Purchase', custom: false } };
    const r2 = await approveAiEvents(d, { clientId: CLIENT, items: [{ title: 'c', event: buy }] });
    expect(!r2.ok && r2.message).toContain('Compra vem dos webhooks');
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
  });

  it('conversão nova só depois de tudo conferido; desfeita se a publicação falhar', async () => {
    const withNew: AiEvent = { ...LEAD, google_ads_new: { conversion_id: 'AW-123456789', name: 'Lead GTM', label: 'NovoLbl' } };
    // Conferência falha (contagem em dobro): a conversão nem é criada.
    const a = db([META, ADS], v1(true));
    expect((await approveAiEvents(a.db, { clientId: CLIENT, items: [{ title: 'x', event: { ...withNew, meta: { event_name: 'Lead', custom: false } } }] })).ok).toBe(false);
    expect(a.calls.some((c) => c.op === 'update' && c.table === 'destinations')).toBe(false);
    // Publicação falha depois de criar a conversão: ela é desfeita.
    const b = memDb(
      { clients: [{ id: CLIENT, default_ddi: '55' }], destinations: [structuredClone(META), structuredClone(ADS)], config_versions: [{ client_id: CLIENT, version: 1, config: v1() }] },
      'insert:config_versions',
    );
    const res = await approveAiEvents(b.db, { clientId: CLIENT, items: [{ title: 'x', event: withNew }] });
    expect(res.ok).toBe(false);
    const ads = (b.tables.destinations ?? []).find((r) => r.id === 'a1')?.public_config as { conversions: Array<{ label: string }> };
    expect(ads.conversions.map((c) => c.label)).toEqual(['LeadLbl']);
    // Config publicada inválida: nada é gravado.
    const c = memDb({ clients: [{ id: CLIENT, default_ddi: '55' }], destinations: [structuredClone(META), structuredClone(ADS)], config_versions: [{ client_id: CLIENT, version: 1, config: { nada: 1 } }] });
    const inv = await approveAiEvents(c.db, { clientId: CLIENT, items: [{ title: 'x', event: withNew }] });
    expect(!inv.ok && inv.message).toContain('não pode ser alterada por aqui');
    expect(c.calls.some((x) => x.op === 'update' || x.op === 'insert')).toBe(false);
  });
});

describe('approveAiEvents: segunda revisão', () => {
  /** Lead padrão (qualquer formulário) ligado só nas páginas com /inscricao. */
  function leadOn(page: string): PublishedConfig {
    return buildConfig({
      clientId: CLIENT,
      ddi: '55',
      leadFormSelector: DEFAULT_LEAD_SELECTOR,
      leadPageContains: page,
      events: { lead: true, whatsapp: false },
      platforms: { metaPixelIds: ['1111111111'], measurementIds: [], adsAccounts: [], openaiPixelIds: [] },
      version: 1,
    });
  }

  it('Lead padrão com filtro de página: só recusa quando as páginas podem coincidir, e diz quais', async () => {
    const at = (page?: string): AiEvent => ({ ...LEAD, ...(page ? { page_contains: page } : {}) });
    const noFilter = await approveAiEvents(db([META], leadOn('/inscricao')).db, { clientId: CLIENT, items: [{ title: 'F', event: at() }] });
    expect(!noFilter.ok && noFilter.message).toContain('já dispara com qualquer formulário com e-mail ou telefone nas páginas que contêm /inscricao');
    const vip = await approveAiEvents(db([META], leadOn('/inscricao')).db, { clientId: CLIENT, items: [{ title: 'F', event: at('/inscricao-vip') }] });
    expect(vip.ok).toBe(false);
    const other = await approveAiEvents(db([META], leadOn('/inscricao')).db, { clientId: CLIENT, items: [{ title: 'F', event: at('/contato') }] });
    expect(other.ok).toBe(true);
    // Padrão sem filtro: a mensagem não cita páginas.
    const all = await approveAiEvents(db([META], v1(true)).db, { clientId: CLIENT, items: [{ title: 'F', event: at('/contato') }] });
    expect(!all.ok && all.message).toContain('com e-mail ou telefone e manda');
  });

  it('publicação e desfazer falhando: a mensagem diz qual conversão ficou em Plataformas', async () => {
    const mem = memDb(
      { clients: [{ id: CLIENT, default_ddi: '55' }], destinations: [structuredClone(META), structuredClone(ADS)], config_versions: [{ client_id: CLIENT, version: 1, config: v1() }] },
      'insert:config_versions',
    );
    // A primeira gravação em destinations (criar a conversão) passa; a segunda (desfazer) falha.
    let updates = 0;
    const from = mem.db.from.bind(mem.db);
    const flaky = {
      ...mem.db,
      from(table: string) {
        const q = from(table);
        if (table !== 'destinations') return q;
        return {
          ...q,
          update(row: Record<string, unknown>) {
            updates++;
            if (updates === 1) return q.update(row);
            const fail = { eq: () => fail, then: (ok: (v: unknown) => unknown) => Promise.resolve({ error: { message: 'x' } }).then(ok) };
            return { eq: () => fail };
          },
        };
      },
    } as typeof mem.db;
    const res = await approveAiEvents(flaky, {
      clientId: CLIENT,
      items: [{ title: 'x', event: { ...LEAD, google_ads_new: { conversion_id: 'AW-123456789', name: 'Lead do GTM', label: 'NovoLbl' } } }],
    });
    expect(res.ok).toBe(false);
    expect(!res.ok && res.message).toContain('A conversão Lead do GTM ficou cadastrada em Plataformas; remova por lá se não for usar.');
  });
});

describe('existingFor (recalcular "já existe" ao abrir uma análise salva)', () => {
  it('mesmo gatilho e envio, Lead padrão sobreposto ou mesmo nome; senão null', () => {
    const platforms = readPlatforms([META, GA4]);
    const on = readConfigEvents(v1(true), platforms);
    expect(existingFor(on, platforms, WA)?.key).toBe('whatsapp');
    expect(existingFor(on, platforms, LEAD)?.key).toBe('lead');
    const off = readConfigEvents(v1(false), platforms).filter((e) => e.enabled !== false);
    expect(existingFor(off, platforms, LEAD)).toBeNull();
    expect(existingFor(off, platforms, { ...TYP, label: 'Visita' })?.key).toBe('page_view');
  });
});

describe('linkAdsConversion', () => {
  /** v1 com a conta do Google Ads (conversão "Lead" já ligada ao evento lead) e o WhatsApp ligado. */
  function withAds(): PublishedConfig {
    return buildConfig({
      clientId: CLIENT,
      ddi: '55',
      leadFormSelector: DEFAULT_LEAD_SELECTOR,
      leadPageContains: '',
      events: { lead: true, whatsapp: true },
      platforms: { metaPixelIds: ['1111111111'], measurementIds: [], adsAccounts: [{ conversionId: 'AW-123456789', conversions: [{ id: 'lead', name: 'Lead', label: 'LeadLbl', event_key: 'lead' }] }], openaiPixelIds: [] },
      version: 1,
    });
  }

  it('conversão nova: cadastra na conta e liga ao evento, publicando uma vez', async () => {
    const { db: d, tables, calls } = db([META, ADS], withAds());
    const res = await linkAdsConversion(d, { clientId: CLIENT, conversionId: 'AW-123456789', label: 'WppLbl', name: 'Contato', eventKey: 'whatsapp' });
    expect(res).toEqual({ ok: true, version: 2, created: true, conversionName: 'Contato', eventName: 'Contato pelo WhatsApp' });
    expect(calls.filter((c) => c.op === 'insert' && c.table === 'config_versions')).toHaveLength(1);
    const ads = (tables.destinations ?? []).find((r) => r.id === 'a1')?.public_config as { conversions: Array<{ name: string; label: string }> };
    expect(ads.conversions.map((c) => c.label)).toEqual(['LeadLbl', 'WppLbl']);
    expect(latest(tables).events.find((e) => e.key === 'whatsapp')?.destinations.google_ads).toEqual({ enabled: true, send_to: ['AW-123456789/WppLbl'] });
  });

  it('conversão já cadastrada: só liga; sem evento escolhido, só cadastra', async () => {
    const a = db([META, ADS], withAds());
    expect(await linkAdsConversion(a.db, { clientId: CLIENT, conversionId: 'AW-123456789', label: 'LeadLbl', name: '', eventKey: 'whatsapp' })).toMatchObject({ ok: true, created: false, conversionName: 'Lead' });
    const b = db([META, ADS], withAds());
    expect(await linkAdsConversion(b.db, { clientId: CLIENT, conversionId: 'AW-123456789', label: 'NovaLbl', name: 'Nova', eventKey: null })).toMatchObject({ ok: true, created: true, eventName: null });
    expect(await linkAdsConversion(b.db, { clientId: CLIENT, conversionId: 'AW-123456789', label: 'LeadLbl', name: '', eventKey: null })).toEqual({ ok: false, message: 'Escolha o evento em que a conversão dispara.' });
  });

  it('evento que já envia outra conversão, nome ou rótulo inválido, conta de fora: nada gravado', async () => {
    const { db: d, calls } = db([META, ADS], withAds());
    expect(await linkAdsConversion(d, { clientId: CLIENT, conversionId: 'AW-123456789', label: 'NovaLbl', name: 'Nova', eventKey: 'lead' })).toEqual({
      ok: false,
      message: 'O evento Lead já envia a conversão Lead; troque em Eventos.',
    });
    expect((await linkAdsConversion(d, { clientId: CLIENT, conversionId: 'AW-123456789', label: 'NovaLbl', name: '', eventKey: null })).ok).toBe(false);
    expect((await linkAdsConversion(d, { clientId: CLIENT, conversionId: 'AW-123456789', label: 'com espaço', name: 'X', eventKey: null })).ok).toBe(false);
    expect(await linkAdsConversion(d, { clientId: CLIENT, conversionId: 'AW-999999999', label: 'NovaLbl', name: 'X', eventKey: null })).toEqual({ ok: false, message: 'Conta do Google Ads não encontrada neste cliente.' });
    expect(await linkAdsConversion(d, { clientId: CLIENT, conversionId: 'AW-123456789', label: 'NovaLbl', name: 'X', eventKey: 'nao_existe' })).toEqual({ ok: false, message: 'Evento não encontrado. Ele pode ter sido excluído.' });
    expect(calls.some((c) => c.op === 'insert' || c.op === 'update')).toBe(false);
  });

  it('publicação falhando: a conversão criada é desfeita', async () => {
    const m = memDb(
      { clients: [{ id: CLIENT, default_ddi: '55' }], destinations: [structuredClone(META), structuredClone(ADS)], config_versions: [{ client_id: CLIENT, version: 1, config: withAds() }] },
      'insert:config_versions',
    );
    const res = await linkAdsConversion(m.db, { clientId: CLIENT, conversionId: 'AW-123456789', label: 'WppLbl', name: 'Contato', eventKey: 'whatsapp' });
    expect(res.ok).toBe(false);
    const ads = (m.tables.destinations ?? []).find((r) => r.id === 'a1')?.public_config as { conversions: Array<{ label: string }> };
    expect(ads.conversions.map((c) => c.label)).toEqual(['LeadLbl']);
  });
});

describe('addAiPlatform', () => {
  it('Google Ads com as conversões achadas (inválidas ficam de fora); OpenAI pelo pixel', async () => {
    const { db: d, tables, calls } = db([META]);
    const res = await addAiPlatform(
      d,
      { clientId: CLIENT, kind: 'google_ads', id: 'AW-987654321', conversions: [{ name: 'Lead', label: 'abcDEF' }, { name: 'Ruim', label: 'com espaço' }, { name: 'Lead', label: 'abcDEF' }] },
      () => 'new-ads',
    );
    expect(res).toEqual({ ok: true, id: 'new-ads', conversions: 1, discarded: 2 });
    const row = (tables.destinations ?? []).find((r) => r.id === 'new-ads');
    expect(row?.client_id).toBe(CLIENT);
    expect((row?.public_config as { conversions: Array<{ label: string }> }).conversions.map((c) => c.label)).toEqual(['abcDEF']);
    // Um só insert, sem um update por conversão.
    expect(calls.filter((c) => c.table === 'destinations' && (c.op === 'insert' || c.op === 'update'))).toHaveLength(1);
    expect(await addAiPlatform(d, { clientId: CLIENT, kind: 'google_ads', id: 'AW-987654321' })).toEqual({ ok: false, message: 'Esta plataforma já está cadastrada neste cliente.' });
    expect((await addAiPlatform(d, { clientId: CLIENT, kind: 'google_ads', id: '<script>' })).ok).toBe(false);
    expect(await addAiPlatform(d, { clientId: CLIENT, kind: 'openai', id: 'oai_pixel_9' }, () => 'new-oai')).toEqual({ ok: true, id: 'new-oai', conversions: 0, discarded: 0 });
  });
});
