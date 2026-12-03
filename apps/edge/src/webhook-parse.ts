/** Compra normalizada, vinda de qualquer plataforma (Hotmart, Kiwify). Valores crus: o hash é feito depois. */
export type Purchase = {
  platform: WebhookPlatform;
  transaction: string;
  value?: number;
  currency: string;
  product_id?: string;
  product_name?: string;
  buyer: { em?: string; ph?: string; full_name?: string };
  /** id do visitante (`tk_vid`) que o SDK põe no link do checkout */
  sck?: string;
};

export type WebhookPlatform = 'hotmart' | 'kiwify';

/** `ignored` = evento válido que não é compra aprovada (responde 200 para a plataforma não reenviar). */
export type ParsedWebhook = { kind: 'purchase'; purchase: Purchase } | { kind: 'ignored' } | { kind: 'invalid' };

const HOTMART_PURCHASE_EVENTS: readonly string[] = ['PURCHASE_APPROVED', 'PURCHASE_COMPLETE'];
const KIWIFY_PURCHASE_TYPES: readonly string[] = ['order_approved', 'subscription_renewed'];

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : undefined);
const str = (v: unknown, max = 512): string | undefined => {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t && t.length <= max ? t : undefined;
};
const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : undefined;
};
const currency = (v: unknown): string => {
  const c = str(v, 8)?.toUpperCase();
  return c && /^[A-Z]{3}$/.test(c) ? c : 'BRL';
};
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Hotmart, webhook versão 2.0.0. */
export function parseHotmart(body: unknown): ParsedWebhook {
  const root = obj(body);
  const event = str(root?.event);
  const data = obj(root?.data);
  if (!root || !event || !data) return { kind: 'invalid' };
  if (!HOTMART_PURCHASE_EVENTS.includes(event)) return { kind: 'ignored' };
  const purchase = obj(data.purchase);
  const transaction = str(purchase?.transaction, 128);
  if (!purchase || !transaction) return { kind: 'invalid' };
  const price = obj(purchase.price) ?? obj(purchase.full_price);
  const buyer = obj(data.buyer);
  const product = obj(data.product);
  const phone = str(buyer?.checkout_phone, 32);
  const phoneCode = str(buyer?.checkout_phone_code, 4);
  const value = num(price?.value);
  return {
    kind: 'purchase',
    purchase: {
      platform: 'hotmart',
      transaction,
      ...(value !== undefined ? { value: round2(value) } : {}),
      currency: currency(price?.currency_value),
      ...optional('product_id', str(product?.id, 128)),
      ...optional('product_name', str(product?.name)),
      buyer: {
        ...optional('em', str(buyer?.email, 256)),
        // checkout_phone pode vir sem DDI; com checkout_phone_code, monta o internacional
        ...optional('ph', phone && phoneCode && !phone.startsWith('+') ? `+${phoneCode}${phone}` : phone),
        ...optional('full_name', str(buyer?.name, 256)),
      },
      ...optional('sck', str(obj(purchase.origin)?.sck, 128)),
    },
  };
}

/** Kiwify, webhook de pedido (corpo é o pedido, às vezes embrulhado em `{ order: ... }`). */
export function parseKiwify(body: unknown): ParsedWebhook {
  let root = obj(body);
  if (root && root.order_id === undefined && obj(root.order)) root = obj(root.order);
  if (!root) return { kind: 'invalid' };
  // Outros webhooks da Kiwify (carrinho abandonado, reembolso, chargeback...) não são compra: 200 ignored.
  const type = str(root.webhook_event_type);
  if (type !== undefined && !KIWIFY_PURCHASE_TYPES.includes(type)) return { kind: 'ignored' };
  if (str(root.order_status) !== 'paid') return { kind: 'ignored' };
  const transaction = str(root.order_id, 128);
  if (!transaction) return { kind: 'invalid' };
  const customer = obj(root.Customer);
  const product = obj(root.Product);
  const commissions = obj(root.Commissions);
  const cents = num(commissions?.charge_amount);
  const value = cents !== undefined ? cents / 100 : num(product?.price);
  return {
    kind: 'purchase',
    purchase: {
      platform: 'kiwify',
      transaction,
      ...(value !== undefined ? { value: round2(value) } : {}),
      currency: currency(commissions?.currency ?? commissions?.product_base_price_currency),
      ...optional('product_id', str(product?.product_id, 128)),
      ...optional('product_name', str(product?.product_name)),
      buyer: {
        ...optional('em', str(customer?.email, 256)),
        ...optional('ph', str(customer?.mobile, 32)),
        ...optional('full_name', str(customer?.full_name, 256)),
      },
      ...optional('sck', str(obj(root.TrackingParameters)?.sck, 128)),
    },
  };
}

function optional<K extends string>(key: K, v: string | undefined): { [P in K]?: string } {
  return (v === undefined ? {} : { [key]: v }) as { [P in K]?: string };
}

export function parseWebhook(platform: WebhookPlatform, body: unknown): ParsedWebhook {
  return platform === 'hotmart' ? parseHotmart(body) : parseKiwify(body);
}

/**
 * `event_id` determinístico da compra: SHA-256(`plataforma:transação`) formatado como UUID versão 5
 * (o mesmo pedido reenviado pela plataforma vira sempre o mesmo evento).
 */
export async function purchaseEventId(platform: WebhookPlatform, transaction: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${platform}:${transaction}`));
  const b = new Uint8Array(digest).slice(0, 16);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x50;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Botões "enviar teste" das plataformas mandam dados fictícios que não podem virar compra real.
 * Heurística (só sinais que compra real nunca tem):
 * - e-mail do comprador em domínio reservado para exemplos (RFC 2606): example.com/.org/.net;
 * - Hotmart: a transação fixa do payload de exemplo da própria Hotmart (`HP16015479281022`).
 * Não usa o prefixo `HP1`: transação real da Hotmart também é `HP1` + dígitos (ex.: HP17646839500001).
 */
export const HOTMART_SAMPLE_TRANSACTIONS: readonly string[] = ['HP16015479281022'];
export function looksLikePlatformTest(p: Purchase): boolean {
  const domain = p.buyer.em?.trim().toLowerCase().split('@')[1];
  if (domain && ['example.com', 'example.org', 'example.net'].includes(domain)) return true;
  return p.platform === 'hotmart' && HOTMART_SAMPLE_TRANSACTIONS.includes(p.transaction);
}
