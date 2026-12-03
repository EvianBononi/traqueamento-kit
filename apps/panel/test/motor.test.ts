import { describe, expect, it } from 'vitest';
import { simulatePurchase } from '@tk/admin';
import { motorClient } from '../src/motor';

describe('motorClient', () => {
  it('com o Service Binding MOTOR: a compra de teste vai pelo binding', async () => {
    const seen: string[] = [];
    const MOTOR = { fetch: async (input: RequestInfo | URL) => (seen.push(String(input instanceof Request ? input.url : input)), Response.json({ ok: true, result: 'processed', meta: 'queued', ga4: true })) } as unknown as Fetcher;
    const m = motorClient({ MOTOR, MOTOR_HOST: 't.motor.test' });
    const res = await simulatePurchase(m.fetch, { motorHost: m.motorHost, platform: 'hotmart', webhookToken: 'abc', email: 'a@b.co', transaction: 'T' });
    expect(res.ok).toBe(true);
    expect(seen).toEqual(['https://t.motor.test/w/hotmart/abc']);
  });

  it('sem o binding (local): usa https://MOTOR_HOST com o fetch global', () => {
    const m = motorClient({ MOTOR_HOST: 't.motor.test' });
    expect(m.motorHost).toBe('t.motor.test');
    expect(typeof m.fetch).toBe('function');
  });
});
