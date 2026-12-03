/**
 * OpenAI Ads no navegador: o snippet da tag do GTM "00 | OpenAI Ads - Base Pixel + page_viewed", com os IDs
 * dos pixels vindos da config. Chamadas iguais às tags do GTM: `page_viewed` como a tag base; padrão
 * `oaiq('measure', nome, { type: 'customer_action' }, { event_id })`; personalizado
 * `oaiq('measure', 'custom', { type: 'custom' }, { custom_event_name, event_id })`.
 */
type Oaiq = ((...args: unknown[]) => void) & { q?: unknown[] };
type W = Window & { oaiq?: Oaiq };

const OAIQ_SRC = 'https://bzrcdn.openai.com/sdk/oaiq.min.js';

let loaded = false;

function oaiq(...args: unknown[]): void {
  (window as W).oaiq?.(...args);
}

/** Carrega o `oaiq.min.js` e faz `init` de cada pixel, uma vez. */
export function initOpenAI(pixelIds: string[]): void {
  if (loaded) return;
  loaded = true;
  const w = window as W;
  if (!w.oaiq) {
    // Igual ao snippet oficial: a fila guarda o objeto `arguments`.
    const n = function () {
      // eslint-disable-next-line prefer-rest-params
      (n.q = n.q || []).push(arguments);
    } as Oaiq;
    w.oaiq = n;
  }
  const t = document.createElement('script');
  t.async = true;
  t.src = OAIQ_SRC;
  const s = document.getElementsByTagName('script')[0];
  if (s?.parentNode) s.parentNode.insertBefore(t, s);
  else document.head.appendChild(t);
  for (const pixelId of pixelIds) oaiq('init', { pixelId });
}

export function measureOpenAI(kind: 'standard' | 'custom', name: string, eventId: string): void {
  if (kind === 'custom') oaiq('measure', 'custom', { type: 'custom' }, { custom_event_name: name, event_id: eventId });
  else if (name === 'page_viewed') oaiq('measure', name, { type: 'contents' });
  else oaiq('measure', name, { type: 'customer_action' }, { event_id: eventId });
}
