import { describe, expect, it } from 'vitest';
import { publishedConfigSchema } from '@tk/core';
import {
  buildInitialConfig,
  DEFAULT_LEAD_SELECTOR,
  deleteClient,
  publishNewVersion,
  readLeadSettings,
  updateMetaDestination,
} from './index';

const CLIENT = '123e4567-e89b-42d3-a456-426614174000';
const DEST = '223e4567-e89b-42d3-a456-426614174000';
const TOKEN = 'EAA-novo-token-super-secreto-4321';

import { memDb, type Row } from './memdb.testutil';

function baseTables(): Record<string, Row[]> {
  const v1 = buildInitialConfig({ clientId: CLIENT, pixelId: '1111111111', ddi: '55', leadFormSelector: 'form', leadPageContains: '/obrigado' });
  return {
    clients: [{ id: CLIENT, name: 'Clínica', slug: 'clinica', default_ddi: '55', published_version: 1 }],
    destinations: [
      { id: DEST, client_id: CLIENT, kind: 'meta', label: 'Meta', public_config: { pixel_id: '1111111111', token_hint: 'EAA…0000', test_event_code: 'TEST1' }, enabled: true },
    ],
    config_versions: [{ client_id: CLIENT, version: 1, config: v1 }],
  };
}

describe('buildInitialConfig com versão', () => {
  it('usa a versão informada', () => {
    const cfg = buildInitialConfig({ clientId: CLIENT, pixelId: '1111111111', ddi: '55', leadFormSelector: 'form', leadPageContains: '/x', version: 7 });
    expect(cfg.version).toBe(7);
    expect(publishedConfigSchema.safeParse(cfg).success).toBe(true);
  });
});

describe('readLeadSettings', () => {
  it('lê seletor e trecho da página do evento lead', () => {
    const cfg = buildInitialConfig({ clientId: CLIENT, pixelId: '1111111111', ddi: '55', leadFormSelector: '#f', leadPageContains: '/inscricao' });
    expect(readLeadSettings(cfg)).toEqual({ leadFormSelector: '#f', leadPageContains: '/inscricao' });
  });
  it('config inválida ou sem lead: valores padrão', () => {
    expect(readLeadSettings(null)).toEqual({ leadFormSelector: DEFAULT_LEAD_SELECTOR, leadPageContains: '' });
    expect(readLeadSettings({ events: [] })).toEqual({ leadFormSelector: DEFAULT_LEAD_SELECTOR, leadPageContains: '' });
  });
});

describe('publishNewVersion', () => {
  it('grava a versão seguinte com o pixel atual e publica', async () => {
    const { db, tables } = memDb(baseTables());
    const res = await publishNewVersion(db, { clientId: CLIENT, leadFormSelector: '#novo', leadPageContains: '/inscricao' });
    expect(res).toEqual({ ok: true, version: 2 });
    const v2 = tables.config_versions?.find((r) => r.version === 2);
    expect(v2?.client_id).toBe(CLIENT);
    const cfg = publishedConfigSchema.parse(v2?.config);
    expect(cfg.version).toBe(2);
    expect(cfg.client_id).toBe(CLIENT);
    expect(cfg.meta).toEqual({ pixel_id: '1111111111', pixel_ids: ['1111111111'] });
    expect(readLeadSettings(cfg)).toEqual({ leadFormSelector: '#novo', leadPageContains: '/inscricao' });
    expect(tables.clients?.[0]?.published_version).toBe(2);
  });

  it('usa a maior versão existente, não a publicada', async () => {
    const t = baseTables();
    t.config_versions?.push({ client_id: CLIENT, version: 5, config: {} });
    const { db } = memDb(t);
    expect(await publishNewVersion(db, { clientId: CLIENT, leadFormSelector: 'form', leadPageContains: '/x' })).toEqual({ ok: true, version: 6 });
  });

  it('campos vazios: não grava nada', async () => {
    const { db, calls } = memDb(baseTables());
    const res = await publishNewVersion(db, { clientId: CLIENT, leadFormSelector: ' ', leadPageContains: '/x' });
    expect(res.ok).toBe(false);
    expect(calls.some((c) => c.op === 'insert' || c.op === 'update')).toBe(false);
  });

  it('seletor ou trecho longos demais: não grava', async () => {
    const { db, calls } = memDb(baseTables());
    expect((await publishNewVersion(db, { clientId: CLIENT, leadFormSelector: 'a'.repeat(513), leadPageContains: '' })).ok).toBe(false);
    expect((await publishNewVersion(db, { clientId: CLIENT, leadFormSelector: 'form', leadPageContains: 'a'.repeat(2049) })).ok).toBe(false);
    expect(calls.some((c) => c.op === 'insert' || c.op === 'update')).toBe(false);
  });

  it('cliente inexistente', async () => {
    const { db } = memDb(baseTables());
    const res = await publishNewVersion(db, { clientId: 'outro', leadFormSelector: 'form', leadPageContains: '/x' });
    expect(res.ok).toBe(false);
  });

  it('falha ao gravar a versão: não muda published_version e não vaza o erro do banco', async () => {
    const { db, tables } = memDb(baseTables(), 'insert:config_versions');
    const res = await publishNewVersion(db, { clientId: CLIENT, leadFormSelector: 'form', leadPageContains: '/x' });
    expect(res.ok).toBe(false);
    expect(JSON.stringify(res)).not.toContain('SEGREDO-NAO-VAZAR');
    expect(tables.clients?.[0]?.published_version).toBe(1);
  });
});

describe('updateMetaDestination', () => {
  it('token vazio mantém o segredo (sem RPC) e o token_hint', async () => {
    const { db, calls, tables } = memDb(baseTables());
    const res = await updateMetaDestination(db, { clientId: CLIENT, pixelId: '1111111111', token: '  ', testEventCode: 'TEST1' });
    expect(res).toEqual({ ok: true, pixelChanged: false });
    expect(calls.some((c) => c.op === 'rpc')).toBe(false);
    expect(tables.destinations?.[0]?.public_config).toEqual({ pixel_id: '1111111111', token_hint: 'EAA…0000', test_event_code: 'TEST1' });
  });

  it('token novo chama o RPC e atualiza o token_hint; o token não vai para a tabela', async () => {
    const { db, calls, tables } = memDb(baseTables());
    const res = await updateMetaDestination(db, { clientId: CLIENT, pixelId: '2222222222', token: ` ${TOKEN} `, testEventCode: 'TEST1' }, () => new Date('2026-12-03T18:58:00Z'));
    expect(res).toEqual({ ok: true, pixelChanged: true });
    const rpc = calls.find((c) => c.op === 'rpc');
    expect(rpc).toEqual({ op: 'rpc', fn: 'tk_set_destination_secret', args: { p_destination_id: DEST, p_secret: TOKEN } });
    expect(tables.destinations?.[0]?.public_config).toEqual({ pixel_id: '2222222222', token_hint: 'EAA…4321', test_event_code: 'TEST1', token_saved_at: '2026-12-03T18:58:00.000Z' });
    const leaks = calls.filter((c) => c.op !== 'rpc' && JSON.stringify(c).includes(TOKEN));
    expect(leaks).toEqual([]);
  });

  it('código de teste vazio remove; undefined mantém; valor troca', async () => {
    const a = memDb(baseTables());
    await updateMetaDestination(a.db, { clientId: CLIENT, testEventCode: '' });
    expect(a.tables.destinations?.[0]?.public_config).toEqual({ pixel_id: '1111111111', token_hint: 'EAA…0000' });

    const b = memDb(baseTables());
    await updateMetaDestination(b.db, { clientId: CLIENT });
    expect((b.tables.destinations?.[0]?.public_config as Row).test_event_code).toBe('TEST1');

    const c = memDb(baseTables());
    await updateMetaDestination(c.db, { clientId: CLIENT, testEventCode: ' TEST9 ' });
    expect((c.tables.destinations?.[0]?.public_config as Row).test_event_code).toBe('TEST9');
  });

  it('pixel inválido: nada é gravado', async () => {
    const { db, calls } = memDb(baseTables());
    const res = await updateMetaDestination(db, { clientId: CLIENT, pixelId: '12', token: TOKEN });
    expect(res.ok).toBe(false);
    expect(calls.some((c) => c.op === 'rpc' || c.op === 'update')).toBe(false);
  });

  it('falha no RPC: não altera public_config e não vaza o token', async () => {
    const { db, tables } = memDb(baseTables(), 'rpc:tk_set_destination_secret');
    const res = await updateMetaDestination(db, { clientId: CLIENT, pixelId: '1111111111', token: TOKEN });
    expect(res.ok).toBe(false);
    expect(JSON.stringify(res)).not.toContain(TOKEN);
    expect(JSON.stringify(res)).not.toContain('SEGREDO-NAO-VAZAR');
    expect((tables.destinations?.[0]?.public_config as Row).token_hint).toBe('EAA…0000');
  });

  it('cliente sem destino Meta', async () => {
    const { db } = memDb(baseTables());
    const res = await updateMetaDestination(db, { clientId: 'outro', pixelId: '1111111111' });
    expect(res.ok).toBe(false);
  });
});

describe('deleteClient', () => {
  it('apaga a linha do cliente', async () => {
    const { db, tables } = memDb(baseTables());
    expect(await deleteClient(db, CLIENT)).toEqual({ ok: true });
    expect(tables.clients).toEqual([]);
  });
  it('erro do banco vira mensagem genérica', async () => {
    const { db } = memDb(baseTables(), 'delete:clients');
    const res = await deleteClient(db, CLIENT);
    expect(res.ok).toBe(false);
    expect(JSON.stringify(res)).not.toContain('SEGREDO-NAO-VAZAR');
  });
});
