import { z } from 'zod';
import type { PublishedConfig } from './config';
import { publishedConfigSchema } from './config';

const MAX_STR = 2048;
const str = z.string().max(MAX_STR);

export const utmSchema = z.object({
  source: str.optional(),
  medium: str.optional(),
  campaign: str.optional(),
  content: str.optional(),
  term: str.optional(),
});
export type Utm = z.infer<typeof utmSchema>;

export const CLICK_ID_KEYS = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'ttclid', 'li_fat_id', 'epik', 'msclkid'] as const;
export const clickIdsSchema = z.partialRecord(z.enum(CLICK_ID_KEYS), str);
export type ClickIds = z.infer<typeof clickIdsSchema>;

export const userDataSchema = z.object({
  em: str.optional(),
  ph: str.optional(),
  fn: str.optional(),
  ln: str.optional(),
  ct: str.optional(),
  st: str.optional(),
  zp: str.optional(),
  country: str.optional(),
});
export type UserData = z.infer<typeof userDataSchema>;

/** Todos os valores já em sha256 hex. */
export const hashedUserDataSchema = userDataSchema.extend({ external_id: str.optional() });
export type HashedUserData = z.infer<typeof hashedUserDataSchema>;

const consentValue = z.enum(['granted', 'denied']);
export const consentSchema = z.object({
  ad_storage: consentValue,
  analytics_storage: consentValue,
  ad_user_data: consentValue,
  ad_personalization: consentValue,
});
export type Consent = z.infer<typeof consentSchema>;

/** Consent padrão quando ausente (Consent Mode completo entra no plano 04). */
export const DEFAULT_CONSENT: Consent = {
  ad_storage: 'granted',
  analytics_storage: 'granted',
  ad_user_data: 'granted',
  ad_personalization: 'granted',
};

export const commerceSchema = z.object({
  value: z.number().optional(),
  currency: z.string().max(16).optional(),
  order_id: str.optional(),
  content_name: str.optional(),
  content_ids: z.array(str).optional(),
  content_type: z.enum(['product', 'product_group']).optional(),
  items: z
    .array(z.object({ id: str, name: str.optional(), price: z.number().optional(), quantity: z.number().optional() }))
    .optional(),
});
export type Commerce = z.infer<typeof commerceSchema>;

/** Provisionado (spec §4.6), sempre vazio neste plano. */
export const whatsAppFieldsSchema = z.object({
  ctwa_clid: str.optional(),
  wa_ref: str.optional(),
  messaging_channel: z.literal('whatsapp').optional(),
  page_id: str.optional(),
});
export type WhatsAppFields = z.infer<typeof whatsAppFieldsSchema>;

export const BROWSER_PLATFORMS = ['meta', 'ga4', 'google_ads', 'openai'] as const;
export type BrowserPlatform = (typeof BROWSER_PLATFORMS)[number];

export const canonicalEventSchema = z.object({
  client_id: z.string(),
  event_id: z.string(),
  event_name: z.string(),
  /** unix s */
  event_time: z.number(),
  source: z.union([z.literal('web'), z.templateLiteral(['webhook:', z.string()])]),
  visitor_id: z.string().optional(),
  page_url: str.optional(),
  referrer: str.optional(),
  utm: utmSchema,
  click_ids: clickIdsSchema,
  fbp: z.string().optional(),
  fbc: z.string().optional(),
  ga_client_id: z.string().optional(),
  ga_session_id: z.string().optional(),
  ip: z.string().optional(),
  user_agent: z.string().optional(),
  user: hashedUserDataSchema,
  commerce: commerceSchema.optional(),
  consent: consentSchema,
  whatsapp: whatsAppFieldsSchema.optional(),
  preview: z.object({ token: z.string() }).optional(),
  /** Evento de teste (compra simulada ou cliente em modo de teste): Meta só com test_event_code, GA4 com debug_mode. */
  test: z.boolean().optional(),
  /** Plataformas disparadas no navegador (vem de `WireEvent.fired`). */
  browser_fired: z.array(z.enum(BROWSER_PLATFORMS)).optional(),
});
export type CanonicalEvent = z.infer<typeof canonicalEventSchema>;

export const wireEventSchema = z.object({
  event_id: z.uuid(),
  key: z.string().max(128),
  /** ms */
  time: z.number(),
  url: str,
  ref: str.optional(),
  /** cru (ainda não normalizado/hasheado) */
  user: userDataSchema.optional(),
  commerce: commerceSchema.optional(),
  consent: consentSchema.partial().optional(),
  /** Plataformas que o navegador disparou para este evento (o motor guarda em `payload.browser_fired`). */
  fired: z.array(z.enum(BROWSER_PLATFORMS)).max(12).optional(),
});
export type WireEvent = z.infer<typeof wireEventSchema>;

export const collectRequestSchema = z.object({
  v: z.literal(1),
  want_cfg: z.boolean().optional(),
  /** id do visitante guardado no navegador (modo Sem DNS, onde o servidor não grava `tk_vid`) */
  vid: z.uuid().optional(),
  fbp: z.string().max(256).optional(),
  fbc: z.string().max(256).optional(),
  ga: z.string().max(256).optional(),
  /** id da sessão do GA4 (do cookie `_ga_<id>`) */
  ga_sid: z.string().max(64).optional(),
  events: z.array(wireEventSchema).min(1).max(8),
});
export type CollectRequest = z.infer<typeof collectRequestSchema>;

export const collectResponseSchema = z.object({
  vid: z.string(),
  cfg: publishedConfigSchema.optional(),
});
export type CollectResponse = { vid: string; cfg?: PublishedConfig };
