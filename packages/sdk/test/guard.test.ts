import { describe, expect, it } from 'vitest';
import { shouldFire } from '../src/guard';

describe('shouldFire', () => {
  it('blocks_same_key_within_2s', () => {
    expect(shouldFire('lead', 10_000)).toBe(true);
    expect(shouldFire('lead', 10_500)).toBe(false);
    expect(shouldFire('lead', 11_999)).toBe(false);
    expect(shouldFire('outro', 11_999)).toBe(true);
    expect(shouldFire('lead', 12_000)).toBe(true);
  });
});
