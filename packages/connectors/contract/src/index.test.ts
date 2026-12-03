import { describe, expect, it } from 'vitest';
import { BACKOFF_SEC, nextAttemptAt } from './index';

describe('nextAttemptAt', () => {
  it('primeira espera é de 60 s', () => expect(nextAttemptAt(0, 0)).toBe(60_000));
  it('sexta espera é de 24 h', () => expect(nextAttemptAt(5, 0)).toBe(86_400_000));
  it('depois da sexta não há mais reenvio', () => {
    expect(nextAttemptAt(6, 0)).toBeNull();
    expect(nextAttemptAt(99, 0)).toBeNull();
  });
  it('soma ao instante atual', () => expect(nextAttemptAt(1, 1_000)).toBe(1_000 + 300_000));
  it('tabela de espera', () => expect(BACKOFF_SEC).toEqual([60, 300, 1800, 7200, 21600, 86400]));
});
