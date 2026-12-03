import { describe, expect, it } from 'vitest';
import { publishedConfigSchema } from '@tk/core';
import {
  buildInitialConfig,
  buildScriptTag,
  newAutoSite,
  validSiteHostname,
  maskToken,
  parseOrigins,
  registerClient,
  slugify,
  validateHostname,
  validateMode,
  validateOrigins,
  validatePixelId,
  validateToken,
  type SeedDb,
  type SeedInput,
} from './index';

const ID = '123e4567-e89b-42d3-a456-426614174000';

describe('buildInitialConfig', () => {
  const cfg = buildInitialConfig({
    clientId: ID,
    pixelId: '1234567890123456',
    ddi: '55',
    leadFormSelector: '#form-inscricao',
    leadPageContains: '/inscricao',
  });

  it('passa em publishedConfigSchema', () => {
    expect(publishedConfigSchema.safeParse(cfg).success).toBe(true);
  });
  it('versão 1, client_id, pixel e DDI', () => {
    expect(cfg.version).toBe(1);
    expect(cfg.client_id).toBe(ID);
    expect(cfg.meta).toEqual({ pixel_id: '1234567890123456', pixel_ids: ['1234567890123456'] });
    expect(cfg.default_ddi).toBe('55');
  });
  it('page_view, lead e whatsapp com os acionadores e condições esperados', () => {
    expect(cfg.events).toHaveLength(3);
    expect(cfg.events[0]).toEqual({
      key: 'page_view',
      label: 'PageView',
      kind: 'standard',
      trigger: { type: 'page_view' },
      conditions: [],
      destinations: { meta: { enabled: true, event_name: 'PageView' } },
    });
    expect(cfg.events[1]?.key).toBe('lead');
    expect(cfg.events[1]?.trigger).toEqual({ type: 'form_submit', form_selector: '#form-inscricao' });
    expect(cfg.events[1]?.conditions).toEqual([{ field: 'page_url', op: 'contains', value: '/inscricao' }]);
    expect(cfg.events[1]?.destinations).toEqual({ meta: { enabled: true, event_name: 'Lead' } });
  });
});

describe('buildInitialConfig sem Pixel', () => {
  it('sem bloco meta e sem destino Meta nos eventos; passa no esquema', () => {
    const cfg = buildInitialConfig({ clientId: ID, ddi: '55', leadFormSelector: '#f', leadPageContains: '' });
    expect(publishedConfigSchema.safeParse(cfg).success).toBe(true);
    expect(cfg.meta).toBeUndefined();
    expect(cfg.events.every((e) => !e.destinations.meta)).toBe(true);
  });
});

describe('slugify', () => {
  it('minúsculas, sem acento, não alfanumérico vira hífen', () => {
    expect(slugify('Clínica São José & Filhos!')).toBe('clinica-sao-jose-filhos');
    expect(slugify('  Ação  Rápida  ')).toBe('acao-rapida');
  });
});

describe('maskToken', () => {
  it('mostra EAA… e os 4 últimos caracteres', () => {
    expect(maskToken('EAA-segredo-token-muito-longo-1234')).toBe('EAA…1234');
  });
  it('token curto não vaza', () => {
    expect(maskToken('abc')).toBe('EAA…');
  });
});

describe('validadores', () => {
  it('hostname FQDN minúsculo', () => {
    expect(validateHostname('t.cliente.com.br')).toBeNull();
    expect(validateHostname('T.Cliente.com.br')).not.toBeNull();
    expect(validateHostname('localhost')).not.toBeNull();
    expect(validateHostname('https://t.cliente.com.br')).not.toBeNull();
    expect(validateHostname('t.cliente.com.br/')).not.toBeNull();
    expect(validateHostname('-a.com')).not.toBeNull();
  });
  it('modo', () => {
    for (const m of ['completo', 'cname', 'sem_dns']) expect(validateMode(m)).toBeNull();
    expect(validateMode('outro')).not.toBeNull();
  });
  it('origens https, sem barra final, separadas por vírgula', () => {
    expect(parseOrigins(' https://a.com , https://www.a.com ')).toEqual(['https://a.com', 'https://www.a.com']);
    expect(validateOrigins('https://a.com, https://www.a.com')).toBeNull();
    expect(validateOrigins('http://a.com')).not.toBeNull();
    expect(validateOrigins('https://a.com/')).not.toBeNull();
    expect(validateOrigins('https://a.com/pagina')).not.toBeNull();
    expect(validateOrigins('')).not.toBeNull();
    expect(validateOrigins('https://a.com,')).not.toBeNull();
  });
  it('pixel id 10 a 20 dígitos', () => {
    expect(validatePixelId('1234567890')).toBeNull();
    expect(validatePixelId('12345678901234567890')).toBeNull();
    expect(validatePixelId('123456789')).not.toBeNull();
    expect(validatePixelId('123456789012345678901')).not.toBeNull();
    expect(validatePixelId('12345abcde')).not.toBeNull();
  });
  it('token não vazio', () => {
    expect(validateToken('EAAx')).toBeNull();
    expect(validateToken('   ')).not.toBeNull();
  });
});

describe('buildScriptTag', () => {
  it('uma linha com o hostname do motor', () => {
    expect(buildScriptTag('t.cliente.com.br')).toBe('<script async src="https://t.cliente.com.br/s.js"></script>');
  });
  it('endereço automático: no endereço do motor com a chave', () => {
    expect(buildScriptTag('abc123def456@auto', 't.motor.test')).toBe('<script async src="https://t.motor.test/s.js?c=abc123def456"></script>');
    expect(buildScriptTag('t.cliente.com.br', 't.motor.test')).toBe('<script async src="https://t.cliente.com.br/s.js"></script>');
  });
  it('site novo automático: chave aleatória, modo Sem DNS', () => {
    const a = newAutoSite();
    const b = newAutoSite();
    expect(a.hostname).toMatch(/^[a-z0-9]{12}@auto$/);
    expect(a.mode).toBe('sem_dns');
    expect(a.hostname).not.toBe(b.hostname);
    expect(validSiteHostname(a.hostname)).toBe(true);
    expect(validSiteHostname('t.cliente.com.br')).toBe(true);
    expect(validSiteHostname('x@t.cliente.com.br')).toBe(false);
  });
});

// --- E/S com banco falso ---

type Call = { op: string; table?: string; row?: unknown; fn?: string; args?: unknown };

function fakeDb(failAt?: string) {
  const calls: Call[] = [];
  const result = (key: string) => ({ error: failAt === key ? { message: `falha em ${key} SEGREDO-NAO-VAZAR` } : null });
  const db: SeedDb = {
    from: (table) => ({
      insert: async (row) => {
        calls.push({ op: 'insert', table, row });
        return result(`insert:${table}`);
      },
      update: (row) => ({
        eq: async () => {
          calls.push({ op: 'update', table, row });
          return result(`update:${table}`);
        },
      }),
      delete: () => ({
        eq: async (_c, v) => {
          calls.push({ op: 'delete', table, row: v });
          return result(`delete:${table}`);
        },
      }),
    }),
    rpc: async (fn, args) => {
      calls.push({ op: 'rpc', fn, args });
      return result(`rpc:${fn}`);
    },
  };
  return { db, calls };
}

const input = {
  name: 'Clínica Teste',
  hostname: 't.clinica.com.br',
  mode: 'completo' as const,
  allowedOrigins: ['https://clinica.com.br'],
  pixelId: '1234567890123456',
  token: 'EAA-token-ultra-secreto-9999',
  testEventCode: 'TEST123',
  leadFormSelector: '#form',
  leadPageContains: '/inscricao',
  ddi: '55',
} satisfies SeedInput;

describe('registerClient', () => {
  it('grava na ordem: clients, hostnames, destinations, segredo, config v1, published_version', async () => {
    const { db, calls } = fakeDb();
    const res = await registerClient(db, input, () => ID);
    expect(res).toEqual({ ok: true, clientId: ID });
    expect(calls.map((c) => c.fn ?? `${c.op}:${c.table}`)).toEqual([
      'insert:clients',
      'insert:client_hostnames',
      'insert:destinations',
      'tk_set_destination_secret',
      'insert:config_versions',
      'update:clients',
    ]);
    expect(calls[0]?.row).toMatchObject({ id: ID, name: 'Clínica Teste', slug: 'clinica-teste', default_ddi: '55' });
    expect(calls[1]?.row).toMatchObject({ hostname: 't.clinica.com.br', client_id: ID, mode: 'completo', allowed_origins: ['https://clinica.com.br'] });
    const dest = calls[2]?.row as { id: string; public_config: Record<string, unknown> };
    expect(dest).toMatchObject({ client_id: ID, kind: 'meta', public_config: { pixel_id: '1234567890123456', test_event_code: 'TEST123' } });
    expect(calls[3]?.args).toEqual({ p_destination_id: dest.id, p_secret: 'EAA-token-ultra-secreto-9999' });
    expect(calls[4]?.row).toMatchObject({ client_id: ID, version: 1 });
    expect(publishedConfigSchema.safeParse((calls[4]?.row as { config: unknown }).config).success).toBe(true);
    expect(calls[5]?.row).toEqual({ published_version: 1 });
  });

  it('o token só aparece na chamada do RPC, nunca nas tabelas', async () => {
    const { db, calls } = fakeDb();
    await registerClient(db, input, () => ID);
    const leaks = calls.filter((c) => c.op !== 'rpc' && JSON.stringify(c).includes(input.token));
    expect(leaks).toEqual([]);
  });

  it('sem código de teste, public_config não leva test_event_code', async () => {
    const { db, calls } = fakeDb();
    await registerClient(db, { ...input, testEventCode: undefined }, () => ID, () => new Date('2026-12-03T18:58:00Z'));
    expect((calls[2]?.row as { public_config: object }).public_config).toEqual({ pixel_id: '1234567890123456', token_hint: 'EAA…9999', token_saved_at: '2026-12-03T18:58:00.000Z' });
  });

  it('guarda token_hint mascarado em public_config', async () => {
    const { db, calls } = fakeDb();
    await registerClient(db, input, () => ID);
    expect((calls[2]?.row as { public_config: Record<string, unknown> }).public_config.token_hint).toBe('EAA…9999');
  });

  for (const step of ['insert:client_hostnames', 'insert:destinations', 'rpc:tk_set_destination_secret', 'insert:config_versions', 'update:clients']) {
    it(`falha em ${step}: apaga o cliente e devolve mensagem sem segredo`, async () => {
      const { db, calls } = fakeDb(step);
      const res = await registerClient(db, input, () => ID);
      expect(res.ok).toBe(false);
      const last = calls[calls.length - 1];
      expect(last).toEqual({ op: 'delete', table: 'clients', row: ID });
      const msg = (res as { ok: false; message: string }).message;
      expect(msg).toContain('traqueamento');
      expect(msg).not.toContain(input.token);
      expect(msg).not.toContain('SEGREDO-NAO-VAZAR');
    });
  }

  it('sem Meta (só Google depois): cliente sem destino Meta e eventos padrão sem destino Meta', async () => {
    const { db, calls } = fakeDb();
    const res = await registerClient(db, { ...input, pixelId: undefined, token: undefined, testEventCode: undefined }, () => ID);
    expect(res).toEqual({ ok: true, clientId: ID });
    expect(calls.map((c) => c.fn ?? `${c.op}:${c.table}`)).toEqual(['insert:clients', 'insert:client_hostnames', 'insert:config_versions', 'update:clients']);
    const cfg = (calls[2]?.row as { config: { meta?: unknown; events: Array<{ destinations: object }> } }).config;
    expect(publishedConfigSchema.safeParse(cfg).success).toBe(true);
    expect(cfg.meta).toBeUndefined();
    expect(cfg.events.map((e) => e.destinations)).toEqual([{}, {}, {}]);
  });

  it('Meta pela metade (Pixel sem token, token sem Pixel, código de teste sem Pixel): nada é gravado', async () => {
    for (const over of [{ token: '' }, { pixelId: '' }, { pixelId: '', token: '' }]) {
      const { db, calls } = fakeDb();
      const res = await registerClient(db, { ...input, ...over }, () => ID);
      expect(res.ok).toBe(false);
      expect(calls).toEqual([]);
    }
  });

  it('falha ao criar o cliente: nada a desfazer', async () => {
    const { db, calls } = fakeDb('insert:clients');
    const res = await registerClient(db, input, () => ID);
    expect(res.ok).toBe(false);
    expect(calls.some((c) => c.op === 'delete')).toBe(false);
  });
});
