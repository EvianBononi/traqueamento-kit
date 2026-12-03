import type { CanonicalEvent } from '@tk/core';

const HASHED_KEYS = ['em', 'ph', 'fn', 'ln', 'ct', 'st', 'zp', 'country', 'external_id'] as const;

/** Evento no formato da Conversions API. Campos ausentes ou vazios ficam de fora (nunca `null` nem `[]`). */
export function buildMetaEvent(ev: CanonicalEvent, eventName: string): Record<string, unknown> {
  // Compra de webhook ligada a uma visita (com a página dela) conta como site; sem visita, system_generated.
  const isWeb = ev.source === 'web' || (ev.source.startsWith('webhook:') && !!ev.visitor_id && !!ev.page_url);

  const userData: Record<string, unknown> = {};
  for (const key of HASHED_KEYS) {
    const v = ev.user[key];
    if (v) userData[key] = [v];
  }
  if (ev.fbp) userData.fbp = ev.fbp;
  if (ev.fbc) userData.fbc = ev.fbc;
  if (isWeb) {
    if (ev.ip) userData.client_ip_address = ev.ip;
    if (ev.user_agent) userData.client_user_agent = ev.user_agent;
  }

  const out: Record<string, unknown> = {
    event_name: eventName,
    event_time: ev.event_time,
    event_id: ev.event_id,
    action_source: isWeb ? 'website' : 'system_generated',
  };
  if (isWeb && ev.page_url) out.event_source_url = ev.page_url;
  out.user_data = userData;

  const c = ev.commerce;
  if (c) {
    const custom: Record<string, unknown> = {};
    if (c.value !== undefined) custom.value = c.value;
    if (c.currency) custom.currency = c.currency;
    if (c.order_id) custom.order_id = c.order_id;
    if (c.content_ids && c.content_ids.length > 0) {
      custom.content_ids = c.content_ids;
      custom.content_type = c.content_type ?? 'product';
    }
    if (c.content_name) custom.content_name = c.content_name;
    if (Object.keys(custom).length > 0) out.custom_data = custom;
  }
  return out;
}
