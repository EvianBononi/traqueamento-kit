import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import worker from '../src/index';

describe('fetch', () => {
  it('unexpected_error_returns_500_and_logs_only_code', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    // sem SUPABASE_URL o cliente do banco não é criado: erro inesperado dentro da rota
    const req = new Request('https://t.a.com.br/c', { method: 'POST', headers: { origin: 'https://www.a.com.br' }, body: '{}' });
    const res = await worker.fetch(req, {} as Env, {} as ExecutionContext);
    expect(res.status).toBe(500);
    expect(await res.text()).toBe('error');
    expect(log.mock.calls).toEqual([['route_failed']]);
    log.mockRestore();
  });
});
