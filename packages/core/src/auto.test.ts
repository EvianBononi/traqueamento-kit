import { describe, expect, it } from 'vitest';
import { AUTO_KEY_RE, autoHostname, autoKeyOf, isAutoHostname, newAutoKey } from './auto';

describe('endereço automático', () => {
  it('chave nova: 12 caracteres [a-z0-9], diferentes a cada vez', () => {
    const keys = new Set(Array.from({ length: 200 }, () => newAutoKey()));
    expect(keys.size).toBe(200);
    for (const k of keys) expect(AUTO_KEY_RE.test(k)).toBe(true);
  });

  it('hostname sintético e volta', () => {
    expect(autoHostname('abc123def456')).toBe('abc123def456@auto');
    expect(autoKeyOf('abc123def456@auto')).toBe('abc123def456');
    expect(isAutoHostname('abc123def456@auto')).toBe(true);
  });

  it('hostname comum ou chave fora do formato não é automático', () => {
    expect(isAutoHostname('t.cliente.com.br')).toBe(false);
    expect(autoKeyOf('ABC123DEF456@auto')).toBeNull();
    expect(autoKeyOf('abc@auto')).toBeNull();
    expect(autoKeyOf('@auto')).toBeNull();
  });
});
