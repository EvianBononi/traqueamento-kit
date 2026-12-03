import { describe, expect, it } from 'vitest';
import { looksLikePlatformTest, parseHotmart, parseKiwify, purchaseEventId } from '../src/webhook-parse';
import type { Purchase } from '../src/webhook-parse';
import hotmartApproved from './fixtures/hotmart-purchase-approved.json';
import hotmartCanceled from './fixtures/hotmart-purchase-canceled.json';
import kiwifyPaid from './fixtures/kiwify-order-paid.json';
import kiwifyRefused from './fixtures/kiwify-order-refused.json';

const clone = <T>(v: T): T => structuredClone(v);

describe('parseHotmart', () => {
  it('compra aprovada vira Purchase com os campos do contrato', () => {
    expect(parseHotmart(hotmartApproved)).toEqual({
      kind: 'purchase',
      purchase: {
        platform: 'hotmart',
        transaction: 'HP17646839500001',
        value: 497,
        currency: 'BRL',
        product_id: '4567890',
        product_name: 'Curso Tráfego Pago do Zero',
        buyer: { em: 'Maria.Silva@Exemplo.com.br', ph: '+5511987654321', full_name: 'Maria Aparecida da Silva' },
        sck: '0b6c1d3e-8f2a-4c5b-9d7e-1a2b3c4d5e6f',
      },
    });
  });
  it('PURCHASE_COMPLETE também é compra; outros eventos são ignorados', () => {
    const complete = clone(hotmartApproved);
    complete.event = 'PURCHASE_COMPLETE';
    expect(parseHotmart(complete).kind).toBe('purchase');
    expect(parseHotmart(hotmartCanceled)).toEqual({ kind: 'ignored' });
    expect(parseHotmart({ ...clone(hotmartApproved), event: 'PURCHASE_REFUNDED' })).toEqual({ kind: 'ignored' });
  });
  it('sem transação ou sem data é inválido', () => {
    const noTx = clone(hotmartApproved) as { data: { purchase: Record<string, unknown> } };
    delete noTx.data.purchase.transaction;
    expect(parseHotmart(noTx).kind).toBe('invalid');
    expect(parseHotmart({ event: 'PURCHASE_APPROVED' }).kind).toBe('invalid');
    expect(parseHotmart(null).kind).toBe('invalid');
    expect(parseHotmart([]).kind).toBe('invalid');
  });
  it('sem sck, sem telefone e moeda estranha: campos ausentes e BRL', () => {
    const p = clone(hotmartApproved) as any;
    p.data.purchase.origin = {};
    delete p.data.buyer.checkout_phone;
    p.data.purchase.price.currency_value = 'reais';
    const out = parseHotmart(p);
    expect(out.kind === 'purchase' && out.purchase.sck).toBeUndefined();
    expect(out.kind === 'purchase' && out.purchase.buyer.ph).toBeUndefined();
    expect(out.kind === 'purchase' && out.purchase.currency).toBe('BRL');
  });
});

describe('parseKiwify', () => {
  it('pedido pago vira Purchase (centavos → reais)', () => {
    expect(parseKiwify(kiwifyPaid)).toEqual({
      kind: 'purchase',
      purchase: {
        platform: 'kiwify',
        transaction: '00000000-0000-4000-8000-000000000001',
        value: 997,
        currency: 'BRL',
        product_id: '00000000-0000-4000-8000-0000000000aa',
        product_name: 'Mentoria Lançamento Express',
        buyer: { em: 'joao.souza@exemplo.com.br', ph: '+5500999999999', full_name: 'João Pedro Souza' },
        sck: '0b6c1d3e-8f2a-4c5b-9d7e-1a2b3c4d5e6f',
      },
    });
  });
  it('aceita o pedido embrulhado em { order }', () => {
    expect(parseKiwify({ order: kiwifyPaid }).kind).toBe('purchase');
  });
  it('recusado é ignorado; webhook sem order_status (carrinho abandonado) é ignorado', () => {
    expect(parseKiwify(kiwifyRefused)).toEqual({ kind: 'ignored' });
    expect(parseKiwify({ foo: 1 })).toEqual({ kind: 'ignored' });
    expect(parseKiwify({ checkout_link: 'x', email: 'a@b.com', webhook_event_type: 'order_abandoned' })).toEqual({ kind: 'ignored' });
    expect(parseKiwify(null).kind).toBe('invalid');
  });
  it('com webhook_event_type só aceita order_approved e subscription_renewed', () => {
    expect(parseKiwify({ ...clone(kiwifyPaid), webhook_event_type: 'order_refunded' })).toEqual({ kind: 'ignored' });
    expect(parseKiwify({ ...clone(kiwifyPaid), webhook_event_type: 'chargeback' })).toEqual({ kind: 'ignored' });
    expect(parseKiwify({ ...clone(kiwifyPaid), webhook_event_type: 'subscription_renewed' }).kind).toBe('purchase');
    const noType = clone(kiwifyPaid) as Record<string, unknown>;
    delete noType.webhook_event_type;
    expect(parseKiwify(noType).kind).toBe('purchase');
  });
  it('pago sem order_id é inválido', () => {
    const p = clone(kiwifyPaid) as Record<string, unknown>;
    delete p.order_id;
    expect(parseKiwify(p).kind).toBe('invalid');
  });
  it('sem Commissions usa Product.price; charge_amount em texto funciona', () => {
    const a = clone(kiwifyPaid) as any;
    delete a.Commissions;
    a.Product.price = 49.9;
    const pa = parseKiwify(a);
    expect(pa.kind === 'purchase' && pa.purchase.value).toBe(49.9);
    const b = clone(kiwifyPaid) as any;
    b.Commissions.charge_amount = '19790';
    const pb = parseKiwify(b);
    expect(pb.kind === 'purchase' && pb.purchase.value).toBe(197.9);
  });
});

describe('purchaseEventId', () => {
  it('é determinístico, UUID versão 5 e depende da plataforma', async () => {
    const a = await purchaseEventId('hotmart', 'HP1');
    expect(a).toBe(await purchaseEventId('hotmart', 'HP1'));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(await purchaseEventId('kiwify', 'HP1'));
  });
});

describe('looksLikePlatformTest', () => {
  const base: Purchase = { platform: 'hotmart', transaction: 'HP17646839500001', currency: 'BRL', buyer: { em: 'maria.silva@exemplo.com.br' } };
  it('compra real das fixtures não é teste (inclusive transação HP1…)', () => {
    expect(looksLikePlatformTest(base)).toBe(false);
    const k = parseKiwify(kiwifyPaid);
    expect(k.kind === 'purchase' && looksLikePlatformTest(k.purchase)).toBe(false);
  });
  it('e-mail em example.com/.org/.net ou transação de exemplo da Hotmart é teste', () => {
    for (const em of ['testeComprador271101postman15@example.com', 'johndoe@EXAMPLE.org', 'x@example.net'])
      expect(looksLikePlatformTest({ ...base, buyer: { em } })).toBe(true);
    expect(looksLikePlatformTest({ ...base, transaction: 'HP16015479281022' })).toBe(true);
    expect(looksLikePlatformTest({ ...base, platform: 'kiwify', transaction: 'HP16015479281022' })).toBe(false);
    expect(looksLikePlatformTest({ ...base, buyer: { em: 'a@example.com.br' } })).toBe(false);
  });
});
