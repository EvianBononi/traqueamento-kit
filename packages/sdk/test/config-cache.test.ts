import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig, saveConfig } from '../src/config-cache';
import { makeConfig } from './page';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('config-cache', () => {
  it('round_trips_per_host', () => {
    saveConfig('a.com.br', makeConfig());
    expect(localStorage.getItem('tk_cfg_a.com.br')).not.toBeNull();
    expect(loadConfig('a.com.br')).toEqual(makeConfig());
    expect(loadConfig('b.com.br')).toBeNull();
  });

  it('returns_null_for_garbage_and_never_throws', () => {
    localStorage.setItem('tk_cfg_a.com.br', '{nope');
    expect(loadConfig('a.com.br')).toBeNull();
    localStorage.setItem('tk_cfg_a.com.br', '{"version":1}');
    expect(loadConfig('a.com.br')).toBeNull();
    for (const events of [[null], [{ key: 'x' }], [{ key: 'x', trigger: { type: 'page_view' } }], [{ key: 1, trigger: {}, conditions: [] }]]) {
      localStorage.setItem('tk_cfg_a.com.br', JSON.stringify({ ...makeConfig(), events }));
      expect(loadConfig('a.com.br')).toBeNull();
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceeded');
    });
    expect(loadConfig('a.com.br')).toBeNull();
    expect(() => saveConfig('a.com.br', makeConfig())).not.toThrow();
  });
});
