import { z } from 'zod';

const s = (max: number) => z.string().max(max);

export const iframeKindSchema = z.enum(['ghl', 'typeform', 'calendly', 'video', 'outro']);
export type IframeKind = z.infer<typeof iframeKindSchema>;

/** Resumo determinístico e compacto da página (sem IA e sem valores digitados/PII). */
export const pageSummarySchema = z.object({
  url: s(600),
  path: s(400),
  title: s(200),
  forms: z
    .array(
      z.object({
        /** `#id`, `form[name="…"]` ou `form.classe`; null quando não há seletor estável. */
        selector: s(200).nullable(),
        fields: z.array(z.object({ name: s(80), id: s(80), type: s(30), placeholder: s(80) })).max(25),
        submit_text: s(80),
      }),
    )
    .max(10),
  iframes: z.array(z.object({ host: s(253), kind: iframeKindSchema })).max(10),
  /** Botões e links com id fora de formulários (candidatos a clique em elemento). */
  clickables: z.array(z.object({ selector: s(200), text: s(80) })).max(15),
  links: z.object({
    whatsapp: z.object({ count: z.number().int().min(0), texts: z.array(s(80)).max(10), patterns: z.array(s(40)).max(5) }),
    tel: z.object({ count: z.number().int().min(0), texts: z.array(s(80)).max(10) }),
    mailto: z.object({ count: z.number().int().min(0), texts: z.array(s(80)).max(10) }),
    checkout: z
      .array(z.object({ provider: s(40), host: s(253), count: z.number().int().min(0), texts: z.array(s(80)).max(5) }))
      .max(10),
    thank_you: z.array(z.object({ path: s(200), text: s(80) })).max(10),
  }),
  /** Nomes de `dataLayer.push({event})` e `gtag('event', …)` achados em scripts da página. */
  site_events: z.array(s(80)).max(20),
  installed: z.object({
    gtm: z.array(s(20)).max(5),
    meta_pixels: z.array(s(25)).max(5),
    ga4: z.array(s(20)).max(5),
    google_ads: z.array(s(20)).max(5),
    our_script: z.boolean(),
  }),
});
export type PageSummary = z.infer<typeof pageSummarySchema>;

/** Caminhos de página de obrigado. */
export const THANK_YOU_RE = /\/(obrigad[oa]|thank|thanks|thank-you|thankyou|gracias|sucesso)(?=[/._?#-]|$)/i;
