import { describe, expect, it } from 'vitest';
import { publishedConfigSchema } from '@tk/core';
import {
  buildInitialConfig,
  DEFAULT_LEAD_SELECTOR,
  deriveFromSite,
  normalizeSite,
  publishNewVersion,
  validateLeadPage,
  validateLeadSelector,
  validateName,
} from './index';

describe('normalizeSite', () => {
  it('aceita com ou sem https:// e www, com barra ou caminho', () => {
    for (const v of ['exemplo.com.br', 'https://exemplo.com.br', 'http://www.exemplo.com.br/', ' WWW.Exemplo.Com.Br/contato?x=1 ', 'https://www.exemplo.com.br:443/']) {
      expect(normalizeSite(v)).toBe('exemplo.com.br');
    }
  });
  it('domínio com acento vira punycode', () => {
    expect(normalizeSite('https://www.açaí.com.br')).toBe('xn--aa-4iaz.com.br');
  });
  it('mais de 253 caracteres: null', () => {
    expect(normalizeSite(`${'a'.repeat(60)}.`.repeat(5) + 'com')).toBeNull();
  });
  it('inválido devolve null', () => {
    expect(normalizeSite('')).toBeNull();
    expect(normalizeSite('localhost')).toBeNull();
    expect(normalizeSite('nao é site')).toBeNull();
  });
});

describe('deriveFromSite', () => {
  it('hostname t.<site>, origens do site com e sem www e a do painel, modo completo e seletor padrão', () => {
    expect(deriveFromSite('exemplo.com.br', 'https://painel.exemplo.com.br')).toEqual({
      hostname: 't.exemplo.com.br',
      allowedOrigins: ['https://exemplo.com.br', 'https://www.exemplo.com.br', 'https://painel.exemplo.com.br'],
      mode: 'completo',
      leadFormSelector: DEFAULT_LEAD_SELECTOR,
      leadPageContains: '',
    });
  });
  it('seletor padrão pega formulário com e-mail ou telefone', () => {
    expect(DEFAULT_LEAD_SELECTOR).toBe(
      'form:has(input[type=email]), form:has(input[type=tel]), form:has(input[name*=mail i]), form:has(input[name*=fone i]), ' +
        'form:has(input[name*=whats i]), form:has(input[name*=phone i])',
    );
  });
});

describe('buildInitialConfig sem trecho de página', () => {
  it('trecho vazio = Lead sem condição', () => {
    const cfg = buildInitialConfig({ clientId: 'c', pixelId: '1234567890', ddi: '55', leadFormSelector: 'form', leadPageContains: '  ' });
    expect(cfg.events[1]?.conditions).toEqual([]);
    expect(publishedConfigSchema.safeParse(cfg).success).toBe(true);
  });
});

describe('publishNewVersion sem trecho de página', () => {
  it('aceita trecho vazio (Lead em qualquer página)', async () => {
    const rows: Record<string, Record<string, unknown>[]> = {
      clients: [{ id: 'c', default_ddi: '55' }],
      destinations: [{ id: 'd', client_id: 'c', kind: 'meta', public_config: { pixel_id: '1234567890' } }],
      config_versions: [],
    };
    const inserted: unknown[] = [];
    const q = (table: string) => {
      const filters: Array<[string, unknown]> = [];
      const self = {
        eq: (c: string, v: unknown) => (filters.push([c, v]), self),
        order: () => self,
        limit: () => self,
        then: (ok: (v: unknown) => unknown) =>
          Promise.resolve({ data: (rows[table] ?? []).filter((r) => filters.every(([c, v]) => r[c] === v)), error: null }).then(ok),
      };
      return self;
    };
    const db = {
      from: (table: string) => ({
        select: () => q(table),
        insert: async (row: unknown) => (inserted.push(row), { error: null }),
        update: () => ({ eq: async () => ({ error: null }) }),
        delete: () => ({ eq: async () => ({ error: null }) }),
      }),
      rpc: async () => ({ error: null }),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await publishNewVersion(db as any, { clientId: 'c', leadFormSelector: 'form', leadPageContains: '' });
    expect(res).toEqual({ ok: true, version: 1 });
    const cfg = publishedConfigSchema.parse((inserted[0] as { config: unknown }).config);
    expect(cfg.events[1]?.conditions).toEqual([]);
  });
});

describe('limites de tamanho', () => {
  it('nome até 120, seletor até 512, trecho de página até 2048', () => {
    expect(validateName('a'.repeat(120))).toBeNull();
    expect(validateName('a'.repeat(121))).not.toBeNull();
    expect(validateLeadSelector('form')).toBeNull();
    expect(validateLeadSelector(' ')).not.toBeNull();
    expect(validateLeadSelector('a'.repeat(513))).not.toBeNull();
    expect(validateLeadPage('')).toBeNull();
    expect(validateLeadPage('a'.repeat(2048))).toBeNull();
    expect(validateLeadPage('a'.repeat(2049))).not.toBeNull();
  });
});
