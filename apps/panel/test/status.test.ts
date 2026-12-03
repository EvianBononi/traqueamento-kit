import { describe, expect, it } from 'vitest';
import { deliveryStatus } from '../src/status';

describe('deliveryStatus', () => {
  it('resume as entregas de um evento', () => {
    expect(deliveryStatus([])).toBe('none');
    expect(deliveryStatus(['sent'])).toBe('sent');
    expect(deliveryStatus(['pending'])).toBe('pending');
    expect(deliveryStatus(['failed'])).toBe('failed');
    expect(deliveryStatus(['expired'])).toBe('failed');
    expect(deliveryStatus(['skipped'])).toBe('skipped');
    expect(deliveryStatus(['sent', 'failed'])).toBe('failed');
    expect(deliveryStatus(['sent', 'pending'])).toBe('pending');
    expect(deliveryStatus(['sent', 'skipped'])).toBe('sent');
  });
});
