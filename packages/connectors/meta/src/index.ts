import type { Connector } from '@tk/connector-contract';
import { buildMetaEvent } from './payload';
import { META_GRAPH_VERSION } from './version';

export { buildMetaEvent } from './payload';
export { META_GRAPH_VERSION } from './version';

const PIXEL_ID = /^\d{10,20}$/;
/** Códigos de erro temporário da Graph API (instabilidade e limites de taxa) que a Meta devolve com HTTP 400. */
const TRANSIENT_CODES: readonly number[] = [1, 2, 4, 17, 341, 613];

function isTransientError(body: string): boolean {
  try {
    const error = (JSON.parse(body) as { error?: { is_transient?: unknown; code?: unknown } } | null)?.error;
    return error?.is_transient === true || (typeof error?.code === 'number' && TRANSIENT_CODES.includes(error.code));
  } catch {
    return false;
  }
}

export const metaConnector: Connector = {
  kind: 'meta',
  maxEventAgeSec: 604800,
  credentialFields: [
    { key: 'pixel_id', label: 'ID do conjunto de dados (Pixel)', secret: false, pattern: '^\\d{10,20}$' },
    { key: 'access_token', label: 'Token da API de Conversões', secret: true },
    { key: 'test_event_code', label: 'Código de teste (só cliente de teste)', secret: false, optional: true },
  ],
  buildServerRequest(ev, mapping, pub, secret) {
    const pixelId = pub.pixel_id;
    if (typeof pixelId !== 'string' || !PIXEL_ID.test(pixelId) || !secret) return null;
    const testCode = typeof pub.test_event_code === 'string' ? pub.test_event_code : '';
    if (ev.test && !testCode) return null; // evento simulado só vai para a Meta com o código de teste
    const body: Record<string, unknown> = { data: [buildMetaEvent(ev, mapping.event_name)], access_token: secret };
    if (typeof pub.test_event_code === 'string' && pub.test_event_code !== '') body.test_event_code = pub.test_event_code;
    return {
      url: `https://graph.facebook.com/${META_GRAPH_VERSION}/${pixelId}/events`,
      init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    };
  },
  classify(status, body) {
    if (status === 200) return 'sent';
    if (status === 429 || status >= 500) return 'retry';
    return status === 400 && isTransientError(body) ? 'retry' : 'failed';
  },
  browserConfig: (pub) => ({ pixel_id: pub.pixel_id }),
};
