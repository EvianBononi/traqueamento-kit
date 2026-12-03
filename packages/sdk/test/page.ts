import { afterEach, beforeEach, vi } from 'vitest';
import type { CollectRequest, EventDefinition, PublishedConfig } from '@tk/core';

export const MOTOR = 'https://t.cliente.com.br';
export const VID = '0b7f3c52-1f7e-4c3a-9d2b-6a1e2f3c4d5e';
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const pageViewDef: EventDefinition = {
  key: 'page_view',
  label: 'Visita',
  kind: 'standard',
  trigger: { type: 'page_view' },
  conditions: [],
  destinations: { meta: { enabled: true, event_name: 'PageView' } },
};

export const leadDef: EventDefinition = {
  key: 'lead',
  label: 'Inscrição',
  kind: 'standard',
  trigger: { type: 'form_submit', form_selector: '#form-inscricao' },
  conditions: [{ field: 'page_path', op: 'contains', value: '/inscricao' }],
  destinations: { meta: { enabled: true, event_name: 'Lead' } },
};

export function makeConfig(events: EventDefinition[] = [pageViewDef, leadDef]): PublishedConfig {
  return { version: 1, client_id: 'c1', meta: { pixel_id: '111' }, default_ddi: '55', events };
}

export type FetchMock = ReturnType<typeof vi.fn>;

/** `fetch` falso que responde como o motor (`/c`). */
export function motorFetch(cfg: PublishedConfig | undefined = makeConfig(), vid = VID): FetchMock {
  return vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as CollectRequest;
    return { ok: true, json: async () => ({ vid, ...(body.want_cfg && cfg ? { cfg } : {}) }) };
  });
}

export function bodies(fetchMock: FetchMock): CollectRequest[] {
  return fetchMock.mock.calls.map((c) => JSON.parse(String((c[1] as RequestInit).body)) as CollectRequest);
}

export function sentEvents(fetchMock: FetchMock) {
  return bodies(fetchMock).flatMap((b) => b.events);
}

export function fbqCalls(fbq: FetchMock, method: string): unknown[][] {
  return fbq.mock.calls.filter((c) => c[0] === method);
}

/** Espera microtarefas/promessas pendentes (resposta do motor, `.then` encadeados). */
export async function flush(times = 10): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

type Win = Window & { tk?: unknown; fbq?: unknown; _fbq?: unknown };

/**
 * Prepara a página como o site do cliente: `<script src=…/s.js>`, URL, `fbq` falso e `fetch` falso.
 * Os ouvintes registrados em `document` são removidos ao fim de cada teste (o módulo é recarregado).
 */
export function usePage(): void {
  const added: [string, EventListenerOrEventListenerObject, boolean | AddEventListenerOptions | undefined][] = [];
  beforeEach(() => {
    vi.resetModules();
    const original = EventTarget.prototype.addEventListener;
    vi.spyOn(document, 'addEventListener').mockImplementation(function (this: Document, type, listener, options) {
      if (listener) added.push([type, listener, options]);
      original.call(this, type, listener, options);
    });
    document.head.innerHTML = `<script async src="${MOTOR}/s.js"></script>`;
    document.body.innerHTML = '';
    document.cookie.split(';').forEach((c) => {
      const name = c.split('=')[0]?.trim();
      if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
    });
    localStorage.clear();
    window.history.replaceState({}, '', '/');
    const w = window as Win;
    delete w.tk;
    delete w.fbq;
    delete w._fbq;
  });
  afterEach(() => {
    for (const [type, listener, options] of added.splice(0)) document.removeEventListener(type, listener, options);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
}

/** Carrega o script como o navegador faria (o módulo executa ao importar). */
export async function loadScript(opts: { fetch: FetchMock; fbq?: FetchMock | null }): Promise<FetchMock> {
  vi.stubGlobal('fetch', opts.fetch);
  const fbq = opts.fbq === undefined ? vi.fn() : opts.fbq;
  if (fbq) (window as Win).fbq = fbq;
  await import('../src/index');
  await flush();
  return fbq ?? vi.fn();
}
