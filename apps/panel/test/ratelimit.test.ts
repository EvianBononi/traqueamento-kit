import { describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/ratelimit';

const MIN = 60_000;

describe('RateLimiter', () => {
  it('5 tentativas por chave em 10 min; a 6ª é bloqueada', () => {
    const rl = new RateLimiter(5, 10 * MIN, 100);
    for (let i = 0; i < 5; i++) expect(rl.hit(['ip:1', 'email:a'], i)).toBe(true);
    expect(rl.hit(['ip:1', 'email:a'], 10)).toBe(false);
  });

  it('bloqueia se qualquer chave estourar (mesmo IP, outro e-mail)', () => {
    const rl = new RateLimiter(5, 10 * MIN, 100);
    for (let i = 0; i < 5; i++) rl.hit(['ip:1', `email:${i}`], i);
    expect(rl.hit(['ip:1', 'email:novo'], 10)).toBe(false);
    expect(rl.hit(['ip:2', 'email:novo'], 10)).toBe(true);
  });

  it('libera depois da janela', () => {
    const rl = new RateLimiter(5, 10 * MIN, 100);
    for (let i = 0; i < 5; i++) rl.hit(['ip:1'], 0);
    expect(rl.hit(['ip:1'], 10 * MIN - 1)).toBe(false);
    expect(rl.hit(['ip:1'], 10 * MIN + 1)).toBe(true);
  });

  it('reset apaga a chave', () => {
    const rl = new RateLimiter(2, 10 * MIN, 100);
    rl.hit(['email:a'], 0);
    rl.hit(['email:a'], 0);
    rl.reset('email:a');
    expect(rl.hit(['email:a'], 1)).toBe(true);
  });

  it('mapa limitado: descarta as chaves mais antigas', () => {
    const rl = new RateLimiter(5, 10 * MIN, 3);
    for (let i = 0; i < 10; i++) rl.hit([`ip:${i}`], i);
    expect(rl.size).toBeLessThanOrEqual(3);
  });
});
