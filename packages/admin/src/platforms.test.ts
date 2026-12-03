import { describe, expect, it } from 'vitest';
import { publishedConfigSchema } from '@tk/core';
import {
  buildConfig,
  checkPlatform,
  createPlatform,
  parseConversionLabel,
  publishNewVersion,
  readEventSwitches,
  readPlatforms,
  removeConversion,
  removePlatform,
  saveConversion,
  updatePlatform,
  validateOpenAiPixelId,
} from './index';
import { memDb, type Row } from './memdb.testutil';

const CLIENT = '123e4567-e89b-42d3-a456-426614174000';
const OTHER = '999e4567-e89b-42d3-a456-426614174999';
const META1 = '11111111-1111-4111-8111-111111111111';
const META2 = '22222222-2222-4222-8222-222222222222';
const ADS = '33333333-3333-4333-8333-333333333333';
const FOREIGN = '44444444-4444-4444-8444-444444444444';
const NEW_ID = '55555555-5555-4555-8555-555555555555';
const TOKEN = 'EAA-token-novo-ultra-secreto-9876';
const GA4_SECRET = 'segredoGa4-NAO-VAZAR-abcd';
const NOW = () => new Date('2026-12-02T15:00:00Z');

function tables(): Record<string, Row[]> {
  return {
    clients: [{ id: CLIENT, default_ddi: '55', published_version: 1 }],
    destinations: [
      { id: META1, client_id: CLIENT, kind: 'meta', label: 'Meta', enabled: true, public_config: { pixel_id: '1111111111', token_hint: 'EAA…0000', test_event_code: 'TEST1' } },
      { id: ADS, client_id: CLIENT, kind: 'google_ads', label: 'Google Ads', enabled: true, public_config: { conversion_id: 'AW-123456789', labels: { lead: 'Lead_1', whatsapp: 'Whats_1' }, lead_label: 'Lead_1' } },
      { id: FOREIGN, client_id: OTHER, kind: 'meta', label: 'Meta', enabled: true, public_config: { pixel_id: '9999999999', token_hint: 'EAA…9999' } },
    ],
    config_versions: [],
  };
}

const leaks = (x: unknown, ...secrets: string[]) => secrets.filter((s) => JSON.stringify(x).includes(s));

describe('readPlatforms', () => {
  it('um cartão por linha, na ordem de criação; rótulo padrão não conta como nome; tipos sem tela ficam de fora', () => {
    const list = readPlatforms([
      { id: 'o1', kind: 'openai', label: 'Pixel OpenAI', public_config: { pixel_id: 'abc123', created_at: '2026-12-02T10:00:00Z' } },
      { id: 'm2', kind: 'meta', label: 'Pixel de contingência', public_config: { pixel_id: '2222222222', created_at: '2026-12-01T10:00:00Z' } },
      { id: 'a1', kind: 'google_ads', label: 'Google Ads', public_config: { conversion_id: 'AW-1234567', lead_label: 'Velho' } },
      { id: 'm1', kind: 'meta', label: 'Meta', public_config: { pixel_id: '1111111111' } },
      { id: 'w1', kind: 'webhook', label: 'Webhook', public_config: {} },
      { id: 'x1', kind: 'meta', label: 'quebrado', public_config: {} },
    ]);
    expect(list.map((p) => [p.id, p.label])).toEqual([
      ['m1', null],
      ['a1', null],
      ['m2', 'Pixel de contingência'],
      ['o1', 'Pixel OpenAI'],
    ]);
  });

  it('Google Ads antigo (labels e lead_label) vira conversões com o evento ligado', () => {
    const [ads] = readPlatforms([tables().destinations![1]!]);
    expect(ads).toMatchObject({
      kind: 'google_ads',
      conversions: [
        { id: 'lead', name: 'Lead', label: 'Lead_1', event_key: 'lead' },
        { id: 'whatsapp', name: 'Contato WhatsApp', label: 'Whats_1', event_key: 'whatsapp' },
      ],
    });
  });
});

describe('buildConfig com várias plataformas', () => {
  const cfg = buildConfig({
    clientId: CLIENT,
    ddi: '55',
    leadFormSelector: 'form',
    leadPageContains: '',
    platforms: {
      metaPixelIds: ['1111111111', '2222222222'],
      measurementIds: ['G-AAA1111', 'G-BBB2222'],
      adsAccounts: [
        { conversionId: 'AW-111111', conversions: [{ id: 'lead', name: 'Lead', label: 'L1', event_key: 'lead' }, { id: 'c1', name: 'Sem evento', label: 'S1' }] },
        { conversionId: 'AW-222222', conversions: [{ id: 'c2', name: 'Lead 2', label: 'L2', event_key: 'lead' }, { id: 'c3', name: 'Visita', label: 'V2', event_key: 'page_view' }] },
      ],
      openaiPixelIds: ['oai_pixel_1'],
    },
  });

  it('passa no schema; leva todos os ids e o primeiro como principal', () => {
    expect(publishedConfigSchema.safeParse(cfg).success).toBe(true);
    expect(cfg.meta).toEqual({ pixel_id: '1111111111', pixel_ids: ['1111111111', '2222222222'] });
    expect(cfg.ga4).toEqual({ measurement_id: 'G-AAA1111', measurement_ids: ['G-AAA1111', 'G-BBB2222'] });
    expect(cfg.google_ads).toEqual({ conversion_id: 'AW-111111', lead_label: 'L1', conversion_ids: ['AW-111111', 'AW-222222'] });
    expect(cfg.openai).toEqual({ pixel_ids: ['oai_pixel_1'] });
  });

  it('eventos padrão: nomes de cada plataforma e send_to só das conversões ligadas ao evento', () => {
    const [pv, lead, wa] = cfg.events;
    expect(pv?.destinations).toEqual({
      meta: { enabled: true, event_name: 'PageView' },
      ga4: { enabled: false, event_name: 'page_view' },
      google_ads: { enabled: true, send_to: ['AW-222222/V2'] },
      openai: { enabled: true, event_name: 'page_viewed', kind: 'standard' },
    });
    expect(lead?.destinations).toEqual({
      meta: { enabled: true, event_name: 'Lead' },
      ga4: { enabled: true, event_name: 'generate_lead' },
      google_ads: { enabled: true, send_to: ['AW-111111/L1', 'AW-222222/L2'] },
      openai: { enabled: true, event_name: 'registration_completed', kind: 'standard' },
    });
    expect(wa?.destinations).toEqual({
      meta: { enabled: true, event_name: 'Contact' },
      ga4: { enabled: true, event_name: 'contact' },
      google_ads: { enabled: false },
      openai: { enabled: true, event_name: 'contactwpp', kind: 'custom' },
    });
  });
});

describe('createPlatform', () => {
  it('segundo pixel da Meta: token só no cofre (RPC), dica mascarada, nome e data de criação', async () => {
    const { db, calls, tables: t } = memDb(tables());
    const res = await createPlatform(
      db,
      { clientId: CLIENT, kind: 'meta', label: ' Pixel de contingência ', fields: { pixelId: '2222222222', token: ` ${TOKEN} `, testEventCode: '' } },
      () => NEW_ID,
      NOW,
    );
    expect(res).toEqual({ ok: true, id: NEW_ID });
    const row = t.destinations?.find((d) => d.id === NEW_ID);
    expect(row).toEqual({
      id: NEW_ID,
      client_id: CLIENT,
      kind: 'meta',
      label: 'Pixel de contingência',
      enabled: true,
      public_config: { pixel_id: '2222222222', token_hint: 'EAA…9876', created_at: '2026-12-02T15:00:00.000Z' },
    });
    expect(calls.find((c) => c.op === 'rpc')).toEqual({ op: 'rpc', fn: 'tk_set_destination_secret', args: { p_destination_id: NEW_ID, p_secret: TOKEN } });
    expect(leaks(t.destinations, TOKEN)).toEqual([]);
  });

  it('sem nome: grava o nome da plataforma; GA4 exige a chave; OpenAI valida o id', async () => {
    const { db, tables: t } = memDb(tables());
    expect(await createPlatform(db, { clientId: CLIENT, kind: 'ga4', label: '', fields: { measurementId: 'g-abc1234', apiSecret: '' } }, () => NEW_ID)).toMatchObject({ ok: false });
    expect(await createPlatform(db, { clientId: CLIENT, kind: 'openai', label: '', fields: { pixelId: 'tem espaço' } }, () => NEW_ID)).toMatchObject({ ok: false });
    expect(t.destinations).toHaveLength(3);
    expect(await createPlatform(db, { clientId: CLIENT, kind: 'openai', label: '', fields: { pixelId: 'oai_Pixel-01' } }, () => NEW_ID)).toEqual({ ok: true, id: NEW_ID });
    expect(t.destinations?.find((d) => d.id === NEW_ID)).toMatchObject({ kind: 'openai', label: 'OpenAI Ads', public_config: { pixel_id: 'oai_Pixel-01' } });
  });

  it('Google Ads: aceita o número sem AW- e começa sem conversões', async () => {
    const { db, tables: t } = memDb(tables());
    expect(await createPlatform(db, { clientId: CLIENT, kind: 'google_ads', label: 'Conta 2', fields: { conversionId: '987654321' } }, () => NEW_ID)).toEqual({ ok: true, id: NEW_ID });
    expect(t.destinations?.find((d) => d.id === NEW_ID)?.public_config).toMatchObject({ conversion_id: 'AW-987654321', conversions: [] });
  });

  it('validação: Pixel, token vazio, nome longo e tipo inválido não gravam nada', async () => {
    const { db, calls } = memDb(tables());
    for (const input of [
      { kind: 'meta' as const, label: '', fields: { pixelId: '12ab', token: TOKEN } },
      { kind: 'meta' as const, label: '', fields: { pixelId: '2222222222', token: '' } },
      { kind: 'meta' as const, label: 'a'.repeat(61), fields: { pixelId: '2222222222', token: TOKEN } },
      { kind: 'tiktok' as never, label: '', fields: {} },
    ]) {
      const res = await createPlatform(db, { clientId: CLIENT, ...input }, () => NEW_ID);
      expect(res.ok).toBe(false);
    }
    expect(calls.some((c) => c.op === 'insert' || c.op === 'rpc')).toBe(false);
  });

  it('cofre falhou: apaga a linha criada e não vaza o erro do banco', async () => {
    const { db, tables: t } = memDb(tables(), 'rpc:tk_set_destination_secret');
    const res = await createPlatform(db, { clientId: CLIENT, kind: 'ga4', label: '', fields: { measurementId: 'G-ABC1234', apiSecret: GA4_SECRET } }, () => NEW_ID);
    expect(res.ok).toBe(false);
    expect(t.destinations?.some((d) => d.id === NEW_ID)).toBe(false);
    expect(leaks(res, 'SEGREDO-NAO-VAZAR', GA4_SECRET)).toEqual([]);
  });
});

describe('updatePlatform', () => {
  it('token em branco mantém; código de teste vazio remove; filtra por id E client_id', async () => {
    const { db, calls, tables: t } = memDb(tables());
    const res = await updatePlatform(db, { clientId: CLIENT, id: META1, label: 'Pixel principal', fields: { pixelId: '1111111111', token: '', testEventCode: '' } });
    expect(res).toEqual({ ok: true, kind: 'meta', renames: [] });
    expect(t.destinations?.[0]).toMatchObject({ label: 'Pixel principal', public_config: { pixel_id: '1111111111', token_hint: 'EAA…0000' } });
    expect(t.destinations?.[0]?.public_config).not.toHaveProperty('test_event_code');
    expect(calls.some((c) => c.op === 'rpc')).toBe(false);
    const upd = calls.find((c) => c.op === 'update');
    expect(upd?.filters).toEqual([
      ['id', META1],
      ['client_id', CLIENT],
    ]);
  });

  it('destino de outro cliente: não encontrado e nada muda', async () => {
    const { db, calls, tables: t } = memDb(tables());
    const before = structuredClone(t.destinations);
    const res = await updatePlatform(db, { clientId: CLIENT, id: FOREIGN, label: '', fields: { pixelId: '1111111111', token: TOKEN } });
    expect(res).toEqual({ ok: false, message: 'Plataforma não encontrada.' });
    expect(t.destinations).toEqual(before);
    expect(calls.some((c) => c.op === 'rpc' || c.op === 'update')).toBe(false);
  });

  it('GA4: chave nova vai ao cofre antes da tabela e só a dica fica na tabela', async () => {
    const t0 = tables();
    t0.destinations!.push({ id: NEW_ID, client_id: CLIENT, kind: 'ga4', label: 'GA4', enabled: true, public_config: { measurement_id: 'G-OLD1234', secret_hint: '…aaaa' } });
    const { db, calls, tables: t } = memDb(t0);
    expect(await updatePlatform(db, { clientId: CLIENT, id: NEW_ID, label: '', fields: { measurementId: 'G-NEW1234', apiSecret: GA4_SECRET } })).toEqual({ ok: true, kind: 'ga4', renames: [] });
    expect(calls.findIndex((c) => c.op === 'rpc')).toBeLessThan(calls.findIndex((c) => c.op === 'update'));
    expect(t.destinations?.find((d) => d.id === NEW_ID)).toMatchObject({ label: 'Google Analytics 4', public_config: { measurement_id: 'G-NEW1234', secret_hint: '…abcd' } });
    expect(leaks(t.destinations, GA4_SECRET)).toEqual([]);
  });
});

describe('removePlatform', () => {
  it('o único pixel da Meta não sai; com dois, sai; outro cliente: não encontrado', async () => {
    const { db, tables: t } = memDb(tables());
    expect((await removePlatform(db, CLIENT, META1)).ok).toBe(false);
    expect(t.destinations).toHaveLength(3);
    expect(await removePlatform(db, CLIENT, FOREIGN)).toEqual({ ok: false, message: 'Plataforma não encontrada.' });
    t.destinations!.push({ id: META2, client_id: CLIENT, kind: 'meta', label: 'Meta 2', enabled: true, public_config: { pixel_id: '2222222222' } });
    expect(await removePlatform(db, CLIENT, META1)).toEqual({ ok: true, kind: 'meta' });
    expect(await removePlatform(db, CLIENT, ADS)).toEqual({ ok: true, kind: 'google_ads' });
    expect(t.destinations?.map((d) => d.id)).toEqual([FOREIGN, META2]);
  });
});

describe('conversões do Google Ads', () => {
  it('adicionar: aceita "AW-123/rótulo" colado; o formato antigo vira lista e mantém o evento ligado', async () => {
    const { db, tables: t } = memDb(tables());
    expect(parseConversionLabel(' AW-123456789/XyZ12AbC ')).toBe('XyZ12AbC');
    const res = await saveConversion(db, { clientId: CLIENT, destinationId: ADS, name: 'Lead do formulário', label: 'AW-123456789/XyZ12AbC' }, () => 'cnova1');
    expect(res).toEqual({ ok: true, renames: [] });
    const pc = t.destinations?.find((d) => d.id === ADS)?.public_config as Row;
    expect(pc).toEqual({
      conversion_id: 'AW-123456789',
      conversions: [
        { id: 'lead', name: 'Lead', label: 'Lead_1', event_key: 'lead' },
        { id: 'whatsapp', name: 'Contato WhatsApp', label: 'Whats_1', event_key: 'whatsapp' },
        { id: 'cnova1', name: 'Lead do formulário', label: 'XyZ12AbC' },
      ],
    });
  });

  it('editar mantém o evento ligado; remover tira só aquela; outro cliente ou rótulo inválido não grava', async () => {
    const { db, calls, tables: t } = memDb(tables());
    expect(await saveConversion(db, { clientId: CLIENT, destinationId: ADS, conversionId: 'lead', name: 'Lead do site', label: 'NovoRot' })).toEqual({ ok: true, renames: [['AW-123456789/Lead_1', 'AW-123456789/NovoRot']] });
    expect(await removeConversion(db, { clientId: CLIENT, destinationId: ADS, conversionId: 'whatsapp' })).toEqual({ ok: true });
    expect((t.destinations?.find((d) => d.id === ADS)?.public_config as Row).conversions).toEqual([{ id: 'lead', name: 'Lead do site', label: 'NovoRot', event_key: 'lead', previous_labels: ['Lead_1'] }]);
    const writes = calls.filter((c) => c.op === 'update').length;
    expect((await saveConversion(db, { clientId: CLIENT, destinationId: ADS, name: 'X', label: 'tem espaço' })).ok).toBe(false);
    expect((await saveConversion(db, { clientId: CLIENT, destinationId: ADS, name: '', label: 'ok' })).ok).toBe(false);
    expect((await saveConversion(db, { clientId: OTHER, destinationId: ADS, name: 'X', label: 'ok' })).ok).toBe(false);
    expect((await saveConversion(db, { clientId: CLIENT, destinationId: META1, name: 'X', label: 'ok' })).ok).toBe(false);
    expect((await removeConversion(db, { clientId: CLIENT, destinationId: ADS, conversionId: 'nao-existe' })).ok).toBe(false);
    expect(calls.filter((c) => c.op === 'update').length).toBe(writes);
  });
});

describe('checkPlatform', () => {
  it('lê o segredo do cofre só do destino do cliente e testa com ele', async () => {
    const { db, calls } = memDb(tables(), undefined, { tk_get_destination_secret: TOKEN });
    const seen: string[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      seen.push(`${url} ${new Headers(init?.headers).get('authorization')}`);
      return new Response(JSON.stringify({ id: '1111111111', name: 'Pixel X' }));
    }) as typeof fetch;
    const res = await checkPlatform(db, fetchFn, CLIENT, META1);
    expect(res.ok).toBe(true);
    expect(calls.find((c) => c.op === 'rpc')).toEqual({ op: 'rpc', fn: 'tk_get_destination_secret', args: { p_destination_id: META1 } });
    expect(seen[0]).toContain(`Bearer ${TOKEN}`);
    expect(leaks(res, TOKEN)).toEqual([]);
    const other = memDb(tables(), undefined, { tk_get_destination_secret: TOKEN });
    expect(await checkPlatform(other.db, fetchFn, CLIENT, FOREIGN)).toEqual({ ok: false, message: 'Plataforma não encontrada.' });
    expect(other.calls.some((c) => c.op === 'rpc')).toBe(false);
  });
});

describe('publishNewVersion com várias plataformas', () => {
  it('dois pixels, Ads antigo e OpenAI; plataforma desligada fica de fora; mantém os interruptores', async () => {
    const t0 = tables();
    t0.destinations!.push(
      { id: META2, client_id: CLIENT, kind: 'meta', label: 'Contingência', enabled: true, public_config: { pixel_id: '2222222222', created_at: '2026-12-02T10:00:00Z' } },
      { id: NEW_ID, client_id: CLIENT, kind: 'openai', label: 'OpenAI', enabled: true, public_config: { pixel_id: 'oai_pixel_1', created_at: '2026-12-02T11:00:00Z' } },
      { id: 'ga4-off', client_id: CLIENT, kind: 'ga4', label: 'GA4', enabled: false, public_config: { measurement_id: 'G-OFF1234' } },
    );
    const { db, tables: t } = memDb(t0);
    expect(await publishNewVersion(db, { clientId: CLIENT, leadFormSelector: 'form', leadPageContains: '', events: { lead: true, whatsapp: false } })).toEqual({ ok: true, version: 1 });
    const cfg = publishedConfigSchema.parse(t.config_versions?.[0]?.config);
    expect(cfg.meta).toEqual({ pixel_id: '1111111111', pixel_ids: ['1111111111', '2222222222'] });
    expect(cfg.ga4).toBeUndefined();
    expect(cfg.openai).toEqual({ pixel_ids: ['oai_pixel_1'] });
    expect(cfg.events[1]?.destinations.google_ads).toEqual({ enabled: true, send_to: ['AW-123456789/Lead_1'] });
    expect(readEventSwitches(cfg)).toEqual({ lead: true, whatsapp: false });
    expect(JSON.stringify(cfg)).not.toContain('9999999999'); // pixel de outro cliente
  });
});

describe('validateOpenAiPixelId', () => {
  it('6 a 64 letras, números, - ou _', () => {
    expect(validateOpenAiPixelId('abc_12')).toBeNull();
    expect(validateOpenAiPixelId('abc12')).not.toBeNull();
    expect(validateOpenAiPixelId('a'.repeat(65))).not.toBeNull();
    expect(validateOpenAiPixelId('<script>')).not.toBeNull();
  });
});

describe('correções da revisão de segurança', () => {
  it('id repetido no mesmo cliente e tipo: recusado na criação e na edição (a própria linha não conta)', async () => {
    const { db, calls, tables: t } = memDb(tables());
    const dup = await createPlatform(db, { clientId: CLIENT, kind: 'meta', label: '', fields: { pixelId: '1111111111', token: TOKEN } }, () => NEW_ID);
    expect(dup).toEqual({ ok: false, message: 'Esta plataforma já está cadastrada neste cliente.' });
    const ads = await createPlatform(db, { clientId: CLIENT, kind: 'google_ads', label: '', fields: { conversionId: '123456789' } }, () => NEW_ID);
    expect(ads.ok).toBe(false);
    expect(calls.some((c) => c.op === 'insert' || c.op === 'rpc')).toBe(false);
    // O mesmo Pixel em outro cliente não conta.
    expect((await createPlatform(db, { clientId: CLIENT, kind: 'meta', label: '', fields: { pixelId: '9999999999', token: TOKEN } }, () => NEW_ID)).ok).toBe(true);
    expect(await updatePlatform(db, { clientId: CLIENT, id: NEW_ID, label: '', fields: { pixelId: '1111111111' } })).toEqual({ ok: false, message: 'Esta plataforma já está cadastrada neste cliente.' });
    expect((await updatePlatform(db, { clientId: CLIENT, id: META1, label: '', fields: { pixelId: '1111111111' } })).ok).toBe(true);
    expect(t.destinations?.find((d) => d.id === NEW_ID)?.public_config).toMatchObject({ pixel_id: '9999999999' });
  });

  it('buildConfig sem repetidos: ids, contas do Google Ads e send_to', () => {
    const cfg = buildConfig({
      clientId: CLIENT,
      ddi: '55',
      leadFormSelector: 'form',
      leadPageContains: '',
      platforms: {
        metaPixelIds: ['1111111111', '1111111111'],
        measurementIds: ['G-AAA1111', 'G-AAA1111'],
        adsAccounts: [
          { conversionId: 'AW-111111', conversions: [{ id: 'a', name: 'Lead', label: 'L1', event_key: 'lead' }] },
          { conversionId: 'AW-111111', conversions: [{ id: 'b', name: 'Lead de novo', label: 'L1', event_key: 'lead' }] },
        ],
        openaiPixelIds: ['oai_pixel_1', 'oai_pixel_1'],
      },
    });
    expect(cfg.meta?.pixel_ids).toEqual(['1111111111']);
    expect(cfg.ga4?.measurement_ids).toEqual(['G-AAA1111']);
    expect(cfg.google_ads?.conversion_ids).toEqual(['AW-111111']);
    expect(cfg.openai?.pixel_ids).toEqual(['oai_pixel_1']);
    expect(cfg.events[1]?.destinations.google_ads).toEqual({ enabled: true, send_to: ['AW-111111/L1'] });
  });

  it('remover: exige outro pixel da Meta ATIVO com Pixel (linha desligada não conta)', async () => {
    const t0 = tables();
    t0.destinations!.push({ id: META2, client_id: CLIENT, kind: 'meta', label: 'Desligado', enabled: false, public_config: { pixel_id: '2222222222' } });
    const { db, tables: t } = memDb(t0);
    expect(await removePlatform(db, CLIENT, META1)).toEqual({ ok: false, message: 'Este é o único pixel da Meta ativo do cliente. Adicione outro antes de remover este.' });
    expect(t.destinations?.some((d) => d.id === META1)).toBe(true);
  });

  it('rótulo colado de outra conta do Google Ads: recusado', async () => {
    const { db, calls } = memDb(tables());
    expect(await saveConversion(db, { clientId: CLIENT, destinationId: ADS, name: 'X', label: 'AW-999999999/Abc' })).toEqual({
      ok: false,
      message: 'Esse rótulo é de outra conta do Google Ads (AW-999999999).',
    });
    expect(calls.some((c) => c.op === 'update')).toBe(false);
    expect((await saveConversion(db, { clientId: CLIENT, destinationId: ADS, name: 'X', label: '123456789/Abc' })).ok).toBe(true);
  });

  it('Meta/GA4 novos nascem desligados e só ligam depois do cofre; sem cofre, nada fica', async () => {
    const { db, calls, tables: t } = memDb(tables());
    await createPlatform(db, { clientId: CLIENT, kind: 'ga4', label: '', fields: { measurementId: 'G-ABC1234', apiSecret: GA4_SECRET } }, () => NEW_ID);
    expect((calls.find((c) => c.op === 'insert')?.row as Row).enabled).toBe(false);
    const ops = calls.map((c) => c.op);
    expect(ops.indexOf('rpc')).toBeLessThan(ops.lastIndexOf('update'));
    expect(t.destinations?.find((d) => d.id === NEW_ID)?.enabled).toBe(true);
    const fail = memDb(tables(), 'update:destinations');
    const res = await createPlatform(fail.db, { clientId: CLIENT, kind: 'meta', label: '', fields: { pixelId: '2222222222', token: TOKEN } }, () => NEW_ID);
    expect(res.ok).toBe(false);
    expect(fail.tables.destinations?.some((d) => d.id === NEW_ID)).toBe(false);
  });
});
