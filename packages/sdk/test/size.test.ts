// @vitest-environment node
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { BUNDLE } from './bundle-path';

describe('s.js', () => {
  it('fits_15kb_gzip', () => {
    const gz = gzipSync(readFileSync(BUNDLE)).length;
    expect(gz).toBeGreaterThan(0);
    expect(gz).toBeLessThanOrEqual(15360);
  });

  it('does_not_bundle_zod', () => {
    expect(readFileSync(BUNDLE, 'utf8')).not.toMatch(/zod/i);
  });
});
