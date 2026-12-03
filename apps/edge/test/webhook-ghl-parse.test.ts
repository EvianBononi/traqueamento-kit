import { describe, expect, it } from 'vitest';
import { ghlLeadEventId, parseGhl } from '../src/webhook-ghl';
import ghlForm from './fixtures/ghl-form-submitted.json';

const clone = <T>(v: T): T => structuredClone(v);
const NOW = Date.parse('2026-12-02T14:00:00.000Z');
const V = '0b6c1d3e-8f2a-4c5b-9d7e-1a2b3c4d5e6f';

describe('parseGhl', () => {
  it('formulário enviado vira lead com contato, tk_vid e atribuição', () => {
    expect(parseGhl(ghlForm)).toEqual({
      kind: 'lead',
      lead: {
        contact_id: 'CONTATOEXEMPLO000001',
        tk_vid: V,
        user: {
          em: 'Ana.Ferreira@Exemplo.com.br',
          ph: '+5500988888888',
          fn: 'Ana',
          ln: 'Paula Ferreira',
          full_name: 'Ana Paula Ferreira',
          ct: 'São Paulo',
          st: 'SP',
          zp: '01310-100',
          country: 'BR',
        },
        attribution: {
          url: 'https://www.a.com.br/inscricao?utm_source=facebook&utm_medium=cpc&utm_campaign=dez&fbclid=IwAR3ghlClick',
          utm: { source: 'facebook', medium: 'cpc', campaign: 'dez', content: 'video-1' },
          click_ids: { fbclid: 'IwAR3ghlClick' },
        },
      },
    });
  });

  it('tk_vid em customData / custom_data, com chave de outro jeito ("Tk Vid")', () => {
    const a = clone(ghlForm) as Record<string, unknown>;
    delete a.tk_vid;
    a.customData = { 'Tk Vid': V.toUpperCase() };
    expect(parseGhl(a).kind === 'lead' && (parseGhl(a) as any).lead.tk_vid).toBe(V);
    const b = clone(ghlForm) as Record<string, unknown>;
    delete b.tk_vid;
    b.custom_data = { tk_vid: V };
    expect((parseGhl(b) as any).lead.tk_vid).toBe(V);
  });

  it('sem campo oculto: tk_vid lido do parâmetro da URL da atribuição (o iframe decorado pelo script)', () => {
    const a = clone(ghlForm) as any;
    delete a.tk_vid;
    a.contact.attributionSource.url = `https://link.msgsndr.com/widget/form/FORMEXEMPLO000000001?tk_vid=${V}&utm_source=facebook`;
    const out = parseGhl(a) as any;
    expect(out.lead.tk_vid).toBe(V);
  });

  it('tk_vid que não é UUID fica de fora', () => {
    const a = clone(ghlForm) as any;
    a.tk_vid = '{{contact.tk_vid}}';
    expect((parseGhl(a) as any).lead).not.toHaveProperty('tk_vid');
  });

  it('atribuição na raiz (attributionSource / lastAttributionSource), com gclid, fbp e fbc', () => {
    const a = clone(ghlForm) as any;
    a.contact = {};
    a.lastAttributionSource = { url: 'https://www.a.com.br/aula', utm_source: 'google', utmMedium: 'cpc', gclid: 'Cj0KCQ', fbp: 'fb.1.1764680000000.99', fbc: 'fb.1.1764680000000.IwAR9' };
    a.attributionSource = { url: 'https://www.a.com.br/primeira', utmSource: 'instagram' };
    const out = parseGhl(a) as any;
    expect(out.lead.attribution).toEqual({
      url: 'https://www.a.com.br/aula',
      utm: { source: 'google', medium: 'cpc' },
      click_ids: { gclid: 'Cj0KCQ' },
      fbp: 'fb.1.1764680000000.99',
      fbc: 'fb.1.1764680000000.IwAR9',
    });
  });

  it('id do envio (submission) quando existir', () => {
    const a = clone(ghlForm) as any;
    a.customData = { submission_id: 'sub-123' };
    expect((parseGhl(a) as any).lead.submission).toBe('sub-123');
  });

  it('só e-mail (sem contact_id) ainda é lead; sem contato, e-mail e telefone é inválido', () => {
    expect(parseGhl({ email: 'x@y.com' }).kind).toBe('lead');
    expect(parseGhl({ first_name: 'Ana' }).kind).toBe('invalid');
    expect(parseGhl(null).kind).toBe('invalid');
    expect(parseGhl([1]).kind).toBe('invalid');
    expect(parseGhl('x').kind).toBe('invalid');
  });

  it('campos estranhos (números, objetos, textos enormes) não quebram', () => {
    const a = { contact_id: 123456, email: { x: 1 }, phone: 5500988888888, first_name: 'x'.repeat(5000), attributionSource: 'nada', customData: [1] };
    const out = parseGhl(a) as any;
    expect(out.kind).toBe('lead');
    expect(out.lead.contact_id).toBe('123456');
    expect(out.lead.user).toEqual({ ph: '5500988888888' });
  });
});

describe('ghlLeadEventId', () => {
  it('mesmo contato no mesmo dia → mesmo id; outro dia → outro id', async () => {
    const lead = (parseGhl(ghlForm) as any).lead;
    const a = await ghlLeadEventId(lead, NOW);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await ghlLeadEventId(lead, NOW + 3600_000)).toBe(a);
    expect(await ghlLeadEventId(lead, NOW + 86_400_000)).not.toBe(a);
  });
  it('com id do envio: o id do envio decide (não o dia)', async () => {
    const lead = { ...(parseGhl(ghlForm) as any).lead, submission: 'sub-1' };
    const a = await ghlLeadEventId(lead, NOW);
    expect(await ghlLeadEventId(lead, NOW + 86_400_000)).toBe(a);
    expect(await ghlLeadEventId({ ...lead, submission: 'sub-2' }, NOW)).not.toBe(a);
  });
});
