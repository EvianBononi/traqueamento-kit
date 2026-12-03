import { describe, expect, it } from 'vitest';
import { publishedConfigSchema } from '@tk/core';
import {
  buildInitialConfig,
  buildSampleGhlLead,
  buildSamplePurchase,
  maskSecret,
  parseGoogleAds,
  publishNewVersion,
  removeDestination,
  simulateGhlLead,
  simulatePurchase,
  testGa4Connection,
  testMetaConnection,
  updateGa4Destination,
  updateGoogleAdsDestination,
  validateGa4Secret,
  validateMeasurementId,
  webhookUrl,
} from './index';
import { memDb, type Row } from './memdb.testutil';

const CLIENT = '123e4567-e89b-42d3-a456-426614174000';
const META = '223e4567-e89b-42d3-a456-426614174000';
const GA4 = '323e4567-e89b-42d3-a456-426614174000';
const NEW_ID = '423e4567-e89b-42d3-a456-426614174000';
const SECRET = 'ga4-segredo-NAO-PODE-VAZAR-9z8y';
const TOKEN = 'EAA-token-meta-NAO-PODE-VAZAR-1234';

function tables(extra: Row[] = []): Record<string, Row[]> {
  return {
    clients: [{ id: CLIENT, name: 'Clínica', slug: 'clinica', default_ddi: '55', published_version: 1 }],
    destinations: [
      { id: META, client_id: CLIENT, kind: 'meta', label: 'Meta', public_config: { pixel_id: '1111111111', token_hint: 'EAA…0000' }, enabled: true },
      ...extra,
    ],
    config_versions: [{ client_id: CLIENT, version: 1, config: {} }],
  };
}
const ga4Row = { id: GA4, client_id: CLIENT, kind: 'ga4', label: 'GA4', public_config: { measurement_id: 'G-ABC1234', secret_hint: '…9z8y' }, enabled: true };
const adsRow = { id: NEW_ID, client_id: CLIENT, kind: 'google_ads', label: 'Google Ads', public_config: { conversion_id: 'AW-123456789', lead_label: 'AbC-D_efG', labels: { lead: 'AbC-D_efG' } }, enabled: true };

describe('validadores do Google', () => {
  it('ID de métricas do GA4: G- e letras/números', () => {
    expect(validateMeasurementId('G-ABC1234')).toBeNull();
    for (const v of ['', 'UA-123', 'G-', 'g abc', 'G-ABC 12']) expect(validateMeasurementId(v)).not.toBeNull();
  });
  it('segredo do GA4: sem espaços, tamanho razoável', () => {
    expect(validateGa4Secret('aBc_123-XYZ')).toBeNull();
    expect(validateGa4Secret('')).not.toBeNull();
    expect(validateGa4Secret('com espaço')).not.toBeNull();
    expect(validateGa4Secret('a'.repeat(201))).not.toBeNull();
  });
  it('Google Ads: aceita ID e rótulo separados ou colados juntos (AW-…/rótulo)', () => {
    expect(parseGoogleAds('AW-123456789', 'AbC-D_efG')).toMatchObject({ ok: true, conversionId: 'AW-123456789', leadLabel: 'AbC-D_efG' });
    expect(parseGoogleAds(' aw-123456789/AbC-D_efG ', '')).toMatchObject({ ok: true, conversionId: 'AW-123456789', leadLabel: 'AbC-D_efG' });
    // O que vem depois da barra é o rótulo, mesmo com o campo do rótulo preenchido.
    expect(parseGoogleAds('AW-123456789/Rotulo_Da_Barra', 'Rotulo_Antigo')).toMatchObject({ ok: true, conversionId: 'AW-123456789', leadLabel: 'Rotulo_Da_Barra' });
    expect(parseGoogleAds('123456789', 'AbC-D_efG')).toMatchObject({ ok: true, conversionId: 'AW-123456789', leadLabel: 'AbC-D_efG' });
    expect(parseGoogleAds('AW-12', 'AbC-D_efG').ok).toBe(false);
    expect(parseGoogleAds('AW-123456789', 'rótulo com espaço').ok).toBe(false);
  });
  it('Google Ads: rótulos por evento são opcionais e validados (1–100, letras, números, - e _)', () => {
    expect(parseGoogleAds('AW-123456789', { lead: '', whatsapp: 'Whats_1', page_view: '' })).toEqual({
      ok: true,
      conversionId: 'AW-123456789',
      leadLabel: '',
      labels: { whatsapp: 'Whats_1' },
    });
    expect(parseGoogleAds('AW-123456789', '')).toMatchObject({ ok: true, labels: {} });
    // depois da barra vale mais que o campo do Lead; os outros rótulos seguem
    expect(parseGoogleAds('AW-123456789/Da_Barra', { lead: 'Antigo', page_view: 'Pv-1' })).toMatchObject({ labels: { lead: 'Da_Barra', page_view: 'Pv-1' } });
    expect(parseGoogleAds('AW-123456789', { whatsapp: 'com espaço' }).ok).toBe(false);
    expect(parseGoogleAds('AW-123456789', { page_view: 'a'.repeat(101) }).ok).toBe(false);
    expect(parseGoogleAds('AW-123456789', { lead: 'a'.repeat(100) }).ok).toBe(true);
  });
  it('maskSecret mostra só os 4 últimos', () => {
    expect(maskSecret(SECRET)).toBe('…9z8y');
    expect(maskSecret('curto')).toBe('…');
  });
});

describe('buildInitialConfig com GA4 e Google Ads', () => {
  const cfg = buildInitialConfig({
    clientId: CLIENT,
    pixelId: '1111111111',
    ddi: '55',
    leadFormSelector: 'form',
    leadPageContains: '',
    ga4: { measurementId: 'G-ABC1234' },
    googleAds: { conversionId: 'AW-123456789', leadLabel: 'AbC-D_efG' },
  });
  it('passa no schema e leva os IDs', () => {
    expect(publishedConfigSchema.parse(cfg)).toMatchObject({
      ga4: { measurement_id: 'G-ABC1234' },
      google_ads: { conversion_id: 'AW-123456789', lead_label: 'AbC-D_efG' },
    });
  });
  it('page_view: GA4 desligado (vem do gtag config); lead: generate_lead e conversão do Ads', () => {
    expect(cfg.events[0]?.destinations).toEqual({
      meta: { enabled: true, event_name: 'PageView' },
      ga4: { enabled: false, event_name: 'page_view' },
      google_ads: { enabled: false },
    });
    expect(cfg.events[1]?.destinations).toEqual({
      meta: { enabled: true, event_name: 'Lead' },
      ga4: { enabled: true, event_name: 'generate_lead' },
      google_ads: { enabled: true, send_to: ['AW-123456789/AbC-D_efG'] },
    });
  });
  it('sem GA4 nem Ads: config igual à de antes', () => {
    const only = buildInitialConfig({ clientId: CLIENT, pixelId: '1111111111', ddi: '55', leadFormSelector: 'form', leadPageContains: '' });
    expect(only).not.toHaveProperty('ga4');
    expect(only).not.toHaveProperty('google_ads');
    expect(only.events[1]?.destinations).toEqual({ meta: { enabled: true, event_name: 'Lead' } });
  });
});

describe('publishNewVersion com GA4 e Google Ads', () => {
  it('inclui os destinos do Google cadastrados', async () => {
    const { db, tables: t } = memDb(tables([ga4Row, adsRow]));
    const res = await publishNewVersion(db, { clientId: CLIENT, leadFormSelector: 'form', leadPageContains: '' });
    expect(res).toEqual({ ok: true, version: 2 });
    const cfg = publishedConfigSchema.parse(t.config_versions?.find((r) => r.version === 2)?.config);
    expect(cfg.ga4).toEqual({ measurement_id: 'G-ABC1234', measurement_ids: ['G-ABC1234'] });
    expect(cfg.google_ads).toEqual({ conversion_id: 'AW-123456789', lead_label: 'AbC-D_efG', conversion_ids: ['AW-123456789'] });
  });
  it('destino desligado fica de fora', async () => {
    const { db, tables: t } = memDb(tables([{ ...ga4Row, enabled: false }]));
    await publishNewVersion(db, { clientId: CLIENT, leadFormSelector: 'form', leadPageContains: '' });
    const cfg = publishedConfigSchema.parse(t.config_versions?.find((r) => r.version === 2)?.config);
    expect(cfg.ga4).toBeUndefined();
  });
});

describe('updateGa4Destination', () => {
  it('primeira vez: cria o destino, guarda o segredo no cofre e só a dica na tabela', async () => {
    const { db, calls, tables: t } = memDb(tables());
    const res = await updateGa4Destination(db, { clientId: CLIENT, measurementId: ' g-abc1234 ', apiSecret: ` ${SECRET} ` }, () => NEW_ID);
    expect(res).toEqual({ ok: true });
    const row = t.destinations?.find((d) => d.kind === 'ga4');
    expect(row).toMatchObject({ id: NEW_ID, client_id: CLIENT, label: 'GA4', enabled: true, public_config: { measurement_id: 'G-ABC1234', secret_hint: '…9z8y' } });
    expect(calls.find((c) => c.op === 'rpc')).toEqual({ op: 'rpc', fn: 'tk_set_destination_secret', args: { p_destination_id: NEW_ID, p_secret: SECRET } });
    expect(calls.filter((c) => c.op !== 'rpc' && JSON.stringify(c).includes(SECRET))).toEqual([]);
  });
  it('primeira vez sem segredo: erro, nada gravado', async () => {
    const { db, calls } = memDb(tables());
    const res = await updateGa4Destination(db, { clientId: CLIENT, measurementId: 'G-ABC1234', apiSecret: '' });
    expect(res.ok).toBe(false);
    expect(calls.some((c) => c.op === 'insert' || c.op === 'rpc')).toBe(false);
  });
  it('já existe: segredo vazio mantém; troca só o ID', async () => {
    const { db, calls, tables: t } = memDb(tables([ga4Row]));
    expect(await updateGa4Destination(db, { clientId: CLIENT, measurementId: 'G-NOVO999', apiSecret: '' })).toEqual({ ok: true });
    expect(calls.some((c) => c.op === 'rpc')).toBe(false);
    expect(t.destinations?.find((d) => d.id === GA4)?.public_config).toEqual({ measurement_id: 'G-NOVO999', secret_hint: '…9z8y' });
  });
  it('falha ao guardar o segredo na criação: desfaz o destino e não vaza o segredo', async () => {
    const { db, tables: t } = memDb(tables(), 'rpc:tk_set_destination_secret');
    const res = await updateGa4Destination(db, { clientId: CLIENT, measurementId: 'G-ABC1234', apiSecret: SECRET }, () => NEW_ID);
    expect(res.ok).toBe(false);
    expect(JSON.stringify(res)).not.toContain(SECRET);
    expect(JSON.stringify(res)).not.toContain('SEGREDO-NAO-VAZAR');
    expect(t.destinations?.some((d) => d.kind === 'ga4')).toBe(false);
  });
  it('ID inválido: nada gravado', async () => {
    const { db, calls } = memDb(tables([ga4Row]));
    expect((await updateGa4Destination(db, { clientId: CLIENT, measurementId: 'UA-1', apiSecret: SECRET })).ok).toBe(false);
    expect(calls.some((c) => c.op !== 'select')).toBe(false);
  });
});

describe('updateGoogleAdsDestination', () => {
  it('cria sem segredo nenhum', async () => {
    const { db, calls, tables: t } = memDb(tables());
    const res = await updateGoogleAdsDestination(db, { clientId: CLIENT, conversionId: 'AW-123456789/AbC-D_efG', leadLabel: '' }, () => NEW_ID);
    expect(res).toEqual({ ok: true });
    expect(t.destinations?.find((d) => d.kind === 'google_ads')).toMatchObject({
      id: NEW_ID,
      label: 'Google Ads',
      public_config: { conversion_id: 'AW-123456789', lead_label: 'AbC-D_efG', labels: { lead: 'AbC-D_efG' } },
    });
    expect(calls.some((c) => c.op === 'rpc')).toBe(false);
  });
  it('atualiza o existente', async () => {
    const { db, tables: t } = memDb(tables([adsRow]));
    await updateGoogleAdsDestination(db, { clientId: CLIENT, conversionId: 'AW-999999999', leadLabel: 'Novo_Rotulo' });
    expect(t.destinations?.filter((d) => d.kind === 'google_ads')).toHaveLength(1);
    expect(t.destinations?.find((d) => d.kind === 'google_ads')?.public_config).toEqual({
      conversion_id: 'AW-999999999',
      lead_label: 'Novo_Rotulo',
      labels: { lead: 'Novo_Rotulo' },
    });
  });
  it('grava rótulos por evento; em branco não entra', async () => {
    const { db, tables: t } = memDb(tables());
    await updateGoogleAdsDestination(db, { clientId: CLIENT, conversionId: 'AW-123456789', leadLabel: '', whatsappLabel: 'Whats_1', pageViewLabel: '' }, () => NEW_ID);
    expect(t.destinations?.find((d) => d.kind === 'google_ads')?.public_config).toMatchObject({ labels: { whatsapp: 'Whats_1' }, lead_label: '' });
    const bad = await updateGoogleAdsDestination(db, { clientId: CLIENT, conversionId: 'AW-123456789', leadLabel: 'x y' });
    expect(bad.ok).toBe(false);
  });
});

describe('removeDestination', () => {
  it('apaga só o destino do tipo pedido; Meta não pode ser removida', async () => {
    const { db, tables: t } = memDb(tables([ga4Row, adsRow]));
    expect(await removeDestination(db, CLIENT, 'ga4')).toEqual({ ok: true });
    expect(t.destinations?.map((d) => d.kind)).toEqual(['meta', 'google_ads']);
    expect((await removeDestination(db, CLIENT, 'meta' as 'ga4')).ok).toBe(false);
  });
});

type FetchCall = { url: string; init?: RequestInit | undefined };
function fakeFetch(res: Response | Error) {
  const calls: FetchCall[] = [];
  const fn = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (res instanceof Error) throw res;
    return res.clone();
  };
  return { fn: fn as typeof fetch, calls };
}

describe('testMetaConnection', () => {
  it('ok: confere só o token em /me (no cabeçalho, nunca na URL), sem afirmar nada do Pixel', async () => {
    const f = fakeFetch(Response.json({ id: '9876543210' }));
    const res = await testMetaConnection(f.fn, { token: TOKEN });
    expect(res).toEqual({
      ok: true,
      message: 'Token aceito pela Meta. A confirmação final vem quando chegar o primeiro evento: abra o site e confira em Acompanhamento.',
    });
    const u = new URL(f.calls[0]?.url ?? '');
    expect(u.origin + u.pathname).toBe('https://graph.facebook.com/v24.0/me');
    expect(u.searchParams.get('fields')).toBe('id');
    expect(u.searchParams.has('access_token')).toBe(false);
    expect(f.calls[0]?.url).not.toContain(TOKEN);
    expect(new Headers(f.calls[0]?.init?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
  });
  it('código 190: token recusado, sem o token nem o corpo da Meta', async () => {
    const f = fakeFetch(Response.json({ error: { message: `Invalid OAuth ${TOKEN}`, code: 190 } }, { status: 400 }));
    const res = await testMetaConnection(f.fn, { token: TOKEN });
    expect(res).toEqual({ ok: false, message: 'A Meta recusou o token. Gere um novo token e salve de novo.' });
    expect(JSON.stringify(res)).not.toContain(TOKEN);
  });
  it('401 também é token recusado', async () => {
    const res = await testMetaConnection(fakeFetch(new Response('nao autorizado', { status: 401 })).fn, { token: TOKEN });
    expect(res.message).toBe('A Meta recusou o token. Gere um novo token e salve de novo.');
  });
  it('outras falhas (permissão, 500, rede fora): mensagem neutra, nunca "Pixel não existe"', async () => {
    const neutral = 'Não foi possível confirmar agora. Abra o site e confira em Acompanhamento.';
    for (const r of [
      Response.json({ error: { message: 'Unsupported get request', code: 100 } }, { status: 400 }),
      Response.json({ error: { message: 'Missing permissions', code: 200 } }, { status: 403 }),
      new Response('erro', { status: 500 }),
      new Error(TOKEN),
    ]) {
      const res = await testMetaConnection(fakeFetch(r).fn, { token: TOKEN });
      expect(res).toEqual({ ok: false, message: neutral });
    }
  });
});

describe('testGa4Connection', () => {
  it('ok: manda um evento de validação para o debug do Measurement Protocol', async () => {
    const f = fakeFetch(Response.json({ validationMessages: [] }));
    const res = await testGa4Connection(f.fn, { measurementId: 'G-ABC1234', apiSecret: SECRET });
    expect(res).toEqual({
      ok: true,
      message: 'Formato aceito pelo Google. A chave secreta só é conferida no envio real: confira a compra no DebugView/Tempo real.',
    });
    const u = new URL(f.calls[0]?.url ?? '');
    expect(u.origin + u.pathname).toBe('https://www.google-analytics.com/debug/mp/collect');
    expect(u.searchParams.get('measurement_id')).toBe('G-ABC1234');
    expect(u.searchParams.get('api_secret')).toBe(SECRET);
    expect(f.calls[0]?.init?.method).toBe('POST');
    const body = JSON.parse(String(f.calls[0]?.init?.body)) as { client_id: string; events: Array<{ name: string }> };
    expect(body.client_id).toBeTruthy();
    expect(body.events[0]?.name).toBeTruthy();
  });
  it('Google aponta problema: mensagem simples, sem o segredo', async () => {
    const f = fakeFetch(Response.json({ validationMessages: [{ description: `bad ${SECRET}`, validationCode: 'VALUE_INVALID' }] }));
    const res = await testGa4Connection(f.fn, { measurementId: 'G-ABC1234', apiSecret: SECRET });
    expect(res.ok).toBe(false);
    expect(JSON.stringify(res)).not.toContain(SECRET);
  });
  it('erro HTTP ou rede', async () => {
    expect((await testGa4Connection(fakeFetch(new Response('x', { status: 500 })).fn, { measurementId: 'G-ABC1234', apiSecret: SECRET })).ok).toBe(false);
    const res = await testGa4Connection(fakeFetch(new Error(SECRET)).fn, { measurementId: 'G-ABC1234', apiSecret: SECRET });
    expect(res.ok).toBe(false);
    expect(JSON.stringify(res)).not.toContain(SECRET);
  });
});

describe('webhooks', () => {
  it('URL por plataforma', () => {
    expect(webhookUrl('t.motor.test', 'hotmart', 'abc123')).toBe('https://t.motor.test/w/hotmart/abc123');
    expect(webhookUrl('t.motor.test', 'kiwify', 'abc123')).toBe('https://t.motor.test/w/kiwify/abc123');
    expect(webhookUrl('t.motor.test', 'ghl', 'abc123')).toBe('https://t.motor.test/w/ghl/abc123');
  });

  it('GHL: corpo do workflow (Form Submitted) só com o e-mail digitado e o contato de teste', () => {
    const p = buildSampleGhlLead({ email: ' Ana@Teste.com ', contactId: 'TESTE-ghl-1' }) as Record<string, unknown>;
    expect(p.contact_id).toBe('TESTE-ghl-1');
    expect(p.email).toBe('ana@teste.com');
    expect(p).not.toHaveProperty('phone');
    expect(p).not.toHaveProperty('first_name');
    expect(p).not.toHaveProperty('tk_vid');
  });

  it('simulateGhlLead: POST com X-TK-Test no /w/ghl e mensagem do lead', async () => {
    const f = fakeFetch(Response.json({ ok: true, result: 'processed', matched: 'email', test: true, meta: 'queued', ga4: true }));
    const res = await simulateGhlLead(f.fn, { motorHost: 't.motor.test', webhookToken: 'abc123', email: 'ana@teste.com', contactId: 'TESTE-ghl-2' });
    expect(res).toEqual({ ok: true, message: 'Lead de teste (GoHighLevel): enviado para a Meta (veja em Testar eventos) e para o GA4 (DebugView).' });
    expect(f.calls[0]?.url).toBe('https://t.motor.test/w/ghl/abc123');
    expect(new Headers(f.calls[0]?.init?.headers).get('x-tk-test')).toBe('1');
    expect(JSON.parse(String(f.calls[0]?.init?.body)).contact_id).toBe('TESTE-ghl-2');
    const noGa4 = await simulateGhlLead(fakeFetch(Response.json({ result: 'processed', matched: null, meta: 'queued', ga4: false })).fn, {
      motorHost: 't.motor.test',
      webhookToken: 'abc',
      email: 'a@b.co',
      contactId: 'T',
    });
    expect(noGa4.message).toContain('GA4: não foi, porque o lead não se ligou a uma visita com GA4.');
    const skipped = await simulateGhlLead(fakeFetch(Response.json({ result: 'processed', meta: 'skipped_no_test_code', ga4: false })).fn, {
      motorHost: 't.motor.test',
      webhookToken: 'abc',
      email: 'a@b.co',
      contactId: 'T',
    });
    expect(skipped.ok).toBe(false);
    expect(skipped.message).toContain('não há código de teste (a simulação só é enviada com ele)');
    expect(skipped.message).not.toContain('campanhas');
    const bad = await simulateGhlLead(fakeFetch(new Response('no', { status: 400 })).fn, { motorHost: 't.motor.test', webhookToken: 'abc', email: 'a@b.co', contactId: 'T' });
    expect(bad).toEqual({ ok: false, message: 'O traqueamento recusou o lead de teste (código 400).' });
  });

  it('Hotmart: payload v2 de compra aprovada com o e-mail digitado', () => {
    const p = buildSamplePurchase('hotmart', { email: 'Ana@Teste.com', transaction: 'TESTE-1' }) as {
      event: string;
      version: string;
      data: { buyer: Record<string, unknown>; purchase: { transaction: string; price: { value: number; currency_value: string } }; product: { id: number; name: string } };
    };
    expect(p.event).toBe('PURCHASE_APPROVED');
    expect(p.version).toBe('2.0.0');
    expect(p.data.buyer).toEqual({ email: 'ana@teste.com' }); // só o e-mail: sem nome nem telefone
    expect(p.data.purchase.transaction).toBe('TESTE-1');
    expect(p.data.purchase.price).toEqual({ value: 197, currency_value: 'BRL' });
    expect(p.data.product.name).toBeTruthy();
  });

  it('Kiwify: pedido pago em centavos', () => {
    const p = buildSamplePurchase('kiwify', { email: 'ana@teste.com', transaction: 'TESTE-2' }) as {
      order_id: string;
      order_status: string;
      Customer: Record<string, unknown>;
      Commissions: { charge_amount: number };
      Product: { product_id: string; product_name: string };
    };
    expect(p.order_status).toBe('paid');
    expect(p.order_id).toBe('TESTE-2');
    expect(p.Customer).toEqual({ email: 'ana@teste.com' });
    expect(p.Commissions.charge_amount).toBe(19700);
    expect(p.Product.product_name).toBeTruthy();
  });

  it('simulatePurchase: mensagem conforme a resposta do motor (Meta e GA4)', async () => {
    const run = (body: unknown) =>
      simulatePurchase(fakeFetch(Response.json(body)).fn, { motorHost: 't.motor.test', platform: 'kiwify', webhookToken: 'abc', email: 'a@b.co', transaction: 'T' });
    const both = await run({ ok: true, result: 'processed', event_id: 'x', matched: 'email', test: true, meta: 'queued', ga4: true });
    expect(both).toEqual({ ok: true, message: 'Compra de teste (Kiwify): enviada para a Meta (veja em Testar eventos) e para o GA4 (DebugView).' });
    const noGa4 = await run({ ok: true, result: 'processed', matched: null, test: true, meta: 'queued', ga4: false });
    expect(noGa4).toEqual({
      ok: true,
      message: 'Compra de teste (Kiwify): enviada para a Meta (veja em Testar eventos). GA4: não foi, porque a compra não se ligou a uma visita com GA4.',
    });
    const skipped = await run({ ok: true, result: 'processed', matched: 'email', test: true, meta: 'skipped_no_test_code', ga4: true });
    expect(skipped.ok).toBe(false);
    expect(skipped.message).toContain('não foi para a Meta');
    expect(skipped.message).toContain('não há código de teste (a simulação só é enviada com ele)');
    expect(skipped.message).not.toContain('campanhas');
    expect(skipped.message).toContain('foi para o GA4 (DebugView)');
    const none = await run({ ok: true, result: 'processed', matched: null, test: true, meta: 'none', ga4: false });
    expect(none.ok).toBe(false);
    expect(none.message).toContain('não foi para a Meta');
  });

  it('simulatePurchase: resposta antiga, sem os campos meta/ga4', async () => {
    const run = (body: unknown) =>
      simulatePurchase(fakeFetch(Response.json(body)).fn, { motorHost: 't.motor.test', platform: 'hotmart', webhookToken: 'abc', email: 'a@b.co', transaction: 'T' });
    const old = await run({ ok: true, result: 'processed', event_id: 'x', matched: 'email', test: true });
    expect(old.ok).toBe(true);
    expect(old.message).toContain('Compra de teste (Hotmart) recebida');
    expect(old.message).toContain('ligada à visita pelo e-mail');
    expect((await run({ ok: true, result: 'processed', matched: null })).message).toContain('não se ligou a uma visita');
    expect((await run({ ok: true, result: 'duplicate' })).message).toContain('já tinha chegado');
    expect((await run({ ok: true, result: 'ignored' })).ok).toBe(false);
    expect((await simulatePurchase(fakeFetch(new Response('ok')).fn, { motorHost: 't.motor.test', platform: 'hotmart', webhookToken: 'abc', email: 'a@b.co', transaction: 'T' })).ok).toBe(true);
  });

  it('simulatePurchase: POST com X-TK-Test e JSON; devolve mensagem em português', async () => {
    const f = fakeFetch(new Response('ok', { status: 200 }));
    const res = await simulatePurchase(f.fn, { motorHost: 't.motor.test', platform: 'hotmart', webhookToken: 'abc123', email: 'ana@teste.com', transaction: 'TESTE-3' });
    expect(res.ok).toBe(true);
    expect(f.calls[0]?.url).toBe('https://t.motor.test/w/hotmart/abc123');
    const h = new Headers(f.calls[0]?.init?.headers);
    expect(h.get('x-tk-test')).toBe('1');
    expect(h.get('content-type')).toBe('application/json');
    expect(JSON.parse(String(f.calls[0]?.init?.body)).data.purchase.transaction).toBe('TESTE-3');
  });

  it('simulatePurchase: erro do motor ou rede vira mensagem simples', async () => {
    const bad = await simulatePurchase(fakeFetch(new Response('no', { status: 404 })).fn, { motorHost: 't.motor.test', platform: 'kiwify', webhookToken: 'abc', email: 'a@b.co', transaction: 'T' });
    expect(bad).toMatchObject({ ok: false });
    expect(bad.message).toContain('URL do webhook');
    const down = await simulatePurchase(fakeFetch(new Error('boom')).fn, { motorHost: 't.motor.test', platform: 'kiwify', webhookToken: 'abc', email: 'a@b.co', transaction: 'T' });
    expect(down.ok).toBe(false);
  });
});
