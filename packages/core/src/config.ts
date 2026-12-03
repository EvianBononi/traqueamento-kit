import { z } from 'zod';

export const conditionOpSchema = z.enum(['contains', 'not_contains', 'equals', 'starts_with', 'regex']);
export type ConditionOp = z.infer<typeof conditionOpSchema>;

export const conditionSchema = z
  .object({
    field: z.enum(['page_url', 'page_path']),
    op: conditionOpSchema,
    value: z.string().max(2048),
  })
  .superRefine((c, ctx) => {
    if (c.op !== 'regex') return;
    try {
      new RegExp(c.value);
    } catch {
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'regex inválida' });
    }
  });
export type Condition = z.infer<typeof conditionSchema>;

const fieldMapKey = z.enum(['em', 'ph', 'fn', 'ln', 'ct', 'st', 'zp', 'country', 'full_name']);

export const triggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('page_view') }),
  z.object({
    type: z.literal('form_submit'),
    form_selector: z.string().min(1),
    field_map: z.partialRecord(fieldMapKey, z.string()).optional(),
  }),
  /** Clique em link cujo endereço contém algum dos trechos (sem diferenciar maiúsculas). Ex.: WhatsApp. */
  z.object({
    type: z.literal('link_click'),
    url_contains: z.array(z.string().min(1).max(256)).min(1).max(20),
  }),
  /** Clique em qualquer elemento que case com o seletor CSS (ou dentro dele). */
  z.object({ type: z.literal('element_click'), selector: z.string().min(1).max(512) }),
  /**
   * `dataLayer.push({ event })` do site (GTM). Se o push trouxer `event_id_key` (padrão `event_id`) com um UUID,
   * ele vira o nosso `event_id` (o backend do site pode ter mandado o mesmo evento à Meta).
   */
  z.object({
    type: z.literal('datalayer_event'),
    event: z.string().min(1).max(128),
    event_id_key: z.string().min(1).max(64).optional(),
  }),
]);
export type Trigger = z.infer<typeof triggerSchema>;

export const eventDefinitionSchema = z.object({
  key: z.string().min(1),
  label: z.string(),
  kind: z.enum(['standard', 'custom']),
  /** Ausente = ligado. Desligado: o navegador não dispara e o motor não cria entregas. */
  enabled: z.boolean().optional(),
  trigger: triggerSchema,
  conditions: z.array(conditionSchema),
  /** Se QUALQUER uma casar, o evento não dispara (nem no navegador, nem no servidor). */
  exclude_conditions: z.array(conditionSchema).optional(),
  destinations: z.object({
    /** `custom: true` = evento personalizado no Pixel (`trackSingleCustom`); ausente, vale `kind`. */
    meta: z.object({ enabled: z.boolean(), event_name: z.string().min(1), custom: z.boolean().optional() }).optional(),
    ga4: z.object({ enabled: z.boolean(), event_name: z.string().min(1) }).optional(),
    /**
     * Conversão do Google Ads. `send_to` (["AW-123/rótulo", ...]), quando presente, vale sozinho.
     * Sem ele: `label` próprio do evento; sem este, só o Lead (formulário) usa o `google_ads.lead_label`.
     */
    google_ads: z
      .object({
        enabled: z.boolean(),
        label: z.string().min(1).max(100).optional(),
        send_to: z.array(z.string().min(1).max(200)).max(20).optional(),
      })
      .optional(),
    /** OpenAI Ads (só navegador): evento padrão (`customer_action`) ou personalizado. */
    openai: z
      .object({ enabled: z.boolean(), event_name: z.string().min(1).max(100), kind: z.enum(['standard', 'custom']) })
      .optional(),
  }),
});
export type EventDefinition = z.infer<typeof eventDefinitionSchema>;

const ids = z.array(z.string().min(1).max(64)).min(1).max(20).optional();

export const publishedConfigSchema = z.object({
  version: z.number().int(),
  client_id: z.string(),
  /** Meta: `pixel_ids` = todos os pixels; `pixel_id` = o primeiro (configs antigas só têm ele). */
  meta: z.object({ pixel_id: z.string(), pixel_ids: ids }).optional(),
  /** GA4: ID de métricas (G-XXXX); `measurement_ids` = todos. */
  ga4: z.object({ measurement_id: z.string(), measurement_ids: ids }).optional(),
  /** Google Ads: ID de conversão (AW-123456789), rótulo da conversão de lead e `conversion_ids` = todas as contas. */
  google_ads: z.object({ conversion_id: z.string(), lead_label: z.string(), conversion_ids: ids }).optional(),
  /** OpenAI Ads: ids dos pixels (só navegador). */
  openai: z.object({ pixel_ids: z.array(z.string().min(1).max(64)).min(1).max(20) }).optional(),
  /** Domínios de checkout cujos links recebem `sck` e UTMs. Ausente: padrão do SDK. */
  checkout_domains: z.array(z.string().max(253)).max(20).optional(),
  default_ddi: z.string(),
  events: z.array(eventDefinitionSchema),
});
export type PublishedConfig = z.infer<typeof publishedConfigSchema>;
