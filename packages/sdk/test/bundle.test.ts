// @vitest-environment node
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { BUNDLE } from './bundle-path';
import { MOTOR, VID, flush, makeConfig } from './page';

describe('s.js construído', () => {
  it('boots_in_a_plain_page_and_dedups_pageview', async () => {
    const dom = new JSDOM(`<!doctype html><head><script async src="${MOTOR}/s.js"></script></head><body></body>`, {
      url: 'https://www.cliente.com.br/',
      runScripts: 'outside-only',
    });
    const win = dom.window as unknown as { fetch: unknown; fbq: unknown; eval: (code: string) => void };
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ vid: VID, cfg: makeConfig() }) }));
    const fbq = vi.fn();
    win.fetch = fetch;
    win.fbq = fbq;
    win.eval(readFileSync(BUNDLE, 'utf8'));
    await flush();
    for (let i = 0; i < 5 && fbq.mock.calls.length < 2; i++) await new Promise((r) => setTimeout(r, 0));

    expect(fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(fbq).toHaveBeenCalledWith('trackSingle', '111', 'PageView', {}, { eventID: body.events[0].event_id });
    dom.window.close();
  });
});
