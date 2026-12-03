import type { Connector } from '@tk/connector-contract';
import type { CanonicalEvent } from '@tk/core';

const MEASUREMENT_ID = /^G-[A-Z0-9]{4,20}$/;

/** Parâmetros do evento no formato do Measurement Protocol do GA4. */
export function buildGa4Params(ev: CanonicalEvent): Record<string, unknown> {
  const c = ev.commerce ?? {};
  const params: Record<string, unknown> = {};
  if (c.order_id) params.transaction_id = c.order_id;
  if (c.value !== undefined) params.value = c.value;
  if (c.currency) params.currency = c.currency;
  const items =
    c.items && c.items.length > 0
      ? c.items.map((i) => ({ item_id: i.id, ...(i.name ? { item_name: i.name } : {}), ...(i.price !== undefined ? { price: i.price } : {}), quantity: i.quantity ?? 1 }))
      : (c.content_ids ?? []).map((id) => ({
          item_id: id,
          ...(c.content_name ? { item_name: c.content_name } : {}),
          ...(c.value !== undefined ? { price: c.value } : {}),
          quantity: 1,
        }));
  if (items.length > 0) params.items = items;
  if (ev.ga_session_id) params.session_id = ev.ga_session_id;
  params.engagement_time_msec = 1;
  if (ev.test) params.debug_mode = true;
  return params;
}

export const ga4Connector: Connector = {
  kind: 'ga4',
  /** O Measurement Protocol aceita `timestamp_micros` de até 72 horas atrás. */
  maxEventAgeSec: 72 * 3600,
  credentialFields: [
    { key: 'measurement_id', label: 'ID de métricas (G-XXXX)', secret: false, pattern: '^G-[A-Z0-9]{4,20}$' },
    { key: 'api_secret', label: 'Chave secreta da API do Measurement Protocol', secret: true },
  ],
  buildServerRequest(ev, mapping, pub, secret) {
    const mid = pub.measurement_id;
    if (typeof mid !== 'string' || !MEASUREMENT_ID.test(mid) || !secret || !ev.ga_client_id) return null;
    const body = {
      client_id: ev.ga_client_id,
      timestamp_micros: ev.event_time * 1_000_000,
      events: [{ name: mapping.event_name, params: buildGa4Params(ev) }],
    };
    return {
      url: `https://www.google-analytics.com/mp/collect?measurement_id=${mid}&api_secret=${encodeURIComponent(secret)}`,
      init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    };
  },
  classify(status) {
    if (status >= 200 && status < 300) return 'sent';
    if (status === 429 || status >= 500) return 'retry';
    return 'failed';
  },
  browserConfig: (pub) => ({ measurement_id: pub.measurement_id }),
};
