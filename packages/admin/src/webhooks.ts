/** Webhooks de compra (Hotmart e Kiwify) e de lead (GoHighLevel): URL de cada cliente e os testes do painel. */
export type Platform = 'hotmart' | 'kiwify';
export const PLATFORMS: readonly Platform[] = ['hotmart', 'kiwify'];

/** `motorHost` é um hostname (vira https://) ou uma origem completa (http://127.0.0.1:8788 no ambiente local). */
function motorOrigin(motorHost: string): string {
  return /^https?:\/\//.test(motorHost) ? motorHost.replace(/\/+$/, '') : `https://${motorHost}`;
}

export function webhookUrl(motorHost: string, platform: Platform | 'ghl', webhookToken: string): string {
  return `${motorOrigin(motorHost)}/w/${platform}/${encodeURIComponent(webhookToken)}`;
}

const PRODUCT = { id: 1234567, name: 'Produto de teste do traqueamento' };
const PRICE = 197;

/**
 * Corpo realista de compra aprovada, só com o e-mail digitado (para casar com o Lead da página de teste).
 * Sem nome nem telefone: não inventa dados pessoais que iriam para a Meta.
 */
export function buildSamplePurchase(platform: Platform, input: { email: string; transaction: string }): unknown {
  const email = input.email.trim().toLowerCase();
  const now = new Date().toISOString();
  if (platform === 'hotmart') {
    return {
      id: crypto.randomUUID(),
      creation_date: Date.now(),
      event: 'PURCHASE_APPROVED',
      version: '2.0.0',
      data: {
        product: { id: PRODUCT.id, name: PRODUCT.name },
        buyer: { email },
        purchase: {
          transaction: input.transaction,
          status: 'APPROVED',
          approved_date: Date.now(),
          price: { value: PRICE, currency_value: 'BRL' },
          origin: {},
        },
      },
    };
  }
  return {
    order_id: input.transaction,
    order_ref: input.transaction,
    order_status: 'paid',
    payment_method: 'pix',
    created_at: now,
    approved_date: now,
    Product: { product_id: String(PRODUCT.id), product_name: PRODUCT.name },
    Customer: { email },
    Commissions: { charge_amount: PRICE * 100, currency: 'BRL' },
    TrackingParameters: {},
  };
}

/** Envia a compra de teste ao motor com `X-TK-Test: 1` (Meta com código de teste, GA4 em debug). */
export async function simulatePurchase(
  fetchFn: typeof fetch,
  input: { motorHost: string; platform: Platform; webhookToken: string; email: string; transaction: string },
): Promise<{ ok: boolean; message: string }> {
  const name = input.platform === 'hotmart' ? 'Hotmart' : 'Kiwify';
  let res: Response;
  try {
    res = await fetchFn(webhookUrl(input.motorHost, input.platform, input.webhookToken), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-tk-test': '1' },
      body: JSON.stringify(buildSamplePurchase(input.platform, input)),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { ok: false, message: 'Não foi possível falar com o traqueamento agora. Tente de novo em instantes.' };
  }
  if (res.status === 404) return { ok: false, message: 'O traqueamento não reconheceu a URL do webhook deste cliente (404).' };
  if (!res.ok) return { ok: false, message: `O traqueamento recusou a compra de teste (código ${res.status}).` };
  let body: Record<string, unknown> = {};
  try {
    const v: unknown = await res.json();
    if (v && typeof v === 'object') body = v as Record<string, unknown>;
  } catch {
    // resposta sem JSON: trata como recebida
  }
  if (body.result === 'ignored') return { ok: false, message: `O traqueamento ignorou a compra de teste (${name}).` };
  if (body.result === 'duplicate') return { ok: true, message: `Essa compra de teste já tinha chegado antes (${name}).` };
  return describeResult(name, body);
}

const GA4_MISS = 'GA4: não foi, porque a compra não se ligou a uma visita com GA4.';

/** Frase da compra de teste a partir da resposta do motor (com ou sem os campos `meta`/`ga4`). */
function describeResult(name: string, body: Record<string, unknown>): { ok: boolean; message: string } {
  const { meta, ga4 } = body;
  if (meta === undefined && ga4 === undefined) {
    // Motor de antes dos campos meta/ga4: só sabemos se a compra se ligou a uma visita.
    if (body.matched === 'email' || body.matched === 'sck') {
      const how = body.matched === 'email' ? 'pelo e-mail' : 'pelo link do checkout';
      return { ok: true, message: `Compra de teste (${name}) recebida e ligada à visita ${how}. Aparece em Eventos em alguns segundos.` };
    }
    return {
      ok: true,
      message: `Compra de teste (${name}) recebida, mas não se ligou a uma visita: sem GA4. Envie antes um Lead na página de teste com o mesmo e-mail.`,
    };
  }
  const metaSent = meta === 'queued';
  let text = metaSent
    ? 'enviada para a Meta (veja em Testar eventos)'
    : meta === 'skipped_no_test_code'
      ? 'não foi para a Meta, porque não há código de teste (a simulação só é enviada com ele)'
      : 'não foi para a Meta';
  if (ga4 === true) text += metaSent ? ' e para o GA4 (DebugView).' : '. Ela foi para o GA4 (DebugView).';
  else text += ga4 === false ? `. ${GA4_MISS}` : '.';
  return { ok: metaSent, message: `Compra de teste (${name}): ${text}` };
}

/**
 * Corpo do webhook de um workflow do GoHighLevel (gatilho "Form Submitted"), só com o e-mail digitado
 * (para casar com o Lead da página de teste). Sem nome nem telefone e sem `tk_vid`: liga pelo e-mail.
 */
export function buildSampleGhlLead(input: { email: string; contactId: string }): unknown {
  return {
    contact_id: input.contactId,
    email: input.email.trim().toLowerCase(),
    contact_type: 'lead',
    date_created: new Date().toISOString(),
    workflow: { id: 'teste', name: 'Teste do traqueamento' },
    customData: {},
  };
}

/** Envia o lead de teste do GHL ao motor com `X-TK-Test: 1` (Meta com código de teste, GA4 em debug). */
export async function simulateGhlLead(
  fetchFn: typeof fetch,
  input: { motorHost: string; webhookToken: string; email: string; contactId: string },
): Promise<{ ok: boolean; message: string }> {
  let res: Response;
  try {
    res = await fetchFn(webhookUrl(input.motorHost, 'ghl', input.webhookToken), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-tk-test': '1' },
      body: JSON.stringify(buildSampleGhlLead(input)),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { ok: false, message: 'Não foi possível falar com o traqueamento agora. Tente de novo em instantes.' };
  }
  if (res.status === 404) return { ok: false, message: 'O traqueamento não reconheceu a URL do webhook deste cliente (404).' };
  if (!res.ok) return { ok: false, message: `O traqueamento recusou o lead de teste (código ${res.status}).` };
  let body: Record<string, unknown> = {};
  try {
    const v: unknown = await res.json();
    if (v && typeof v === 'object') body = v as Record<string, unknown>;
  } catch {
    // resposta sem JSON: trata como recebido
  }
  if (body.result === 'duplicate') return { ok: true, message: 'Esse lead de teste já tinha chegado antes (GoHighLevel).' };
  const metaSent = body.meta === 'queued';
  let text = metaSent
    ? 'enviado para a Meta (veja em Testar eventos)'
    : body.meta === 'skipped_no_test_code'
      ? 'não foi para a Meta, porque não há código de teste (a simulação só é enviada com ele)'
      : 'não foi para a Meta';
  if (body.ga4 === true) text += metaSent ? ' e para o GA4 (DebugView).' : '. Ele foi para o GA4 (DebugView).';
  else text += '. GA4: não foi, porque o lead não se ligou a uma visita com GA4.';
  return { ok: metaSent, message: `Lead de teste (GoHighLevel): ${text}` };
}
