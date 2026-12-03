import { describe, expect, it } from 'vitest';
import { hashUserData, isSha256Hex, sha256Hex } from './hash';

const EM = '973dfe463ec85785f5f95af5ba3906eedb2d931c24e69824a89ea65dba4e813b';

describe('sha256Hex / isSha256Hex', () => {
  it('hash conhecido', async () => expect(await sha256Hex('test@example.com')).toBe(EM));
  it('isSha256Hex', () => {
    expect(isSha256Hex(EM)).toBe(true);
    expect(isSha256Hex('abc')).toBe(false);
    expect(isSha256Hex(EM.toUpperCase())).toBe(false);
  });
});

describe('hashUserData', () => {
  it('normaliza e faz hash de cada campo', async () => {
    const out = await hashUserData(
      { em: 'Test@Example.com', ph: '(11) 98765-4321', full_name: 'José da Silva', ct: 'São Paulo', st: 'SP', zp: '01310-100', country: 'BR' },
      { ddi: '55', externalId: '3f2a9c1e-0000-4000-8000-000000000001' },
    );
    expect(out).toEqual({
      em: EM,
      ph: '029c7290f14c4516673508635f0519db95f7daf42057fd0e4ad1de84c5408a66',
      fn: '1ec4ed037766aa181d8840ad04b9fc6e195fd37dedc04c98a5767a67d3758ece',
      ln: 'd24e913a4107af875dc2ac3d419798f3794d00434e5059fbb68ac8d33626eaee',
      ct: '8f7f2f7ccd3f2898cf4850905346e8fb333d00aac1c974f8f37326e068cf7b1e',
      st: 'be18b85f77fc024db379acf19e8a1ce62307ab7bb1bca395389ecfc2dafaf741',
      zp: '9a4a139dfbfcd2fc89a3cb4302dad65a35abd8d29a56c09a962b69c5cf3bca40',
      country: '885036a0da3dff3c3e05bc79bf49382b12bc5098514ed57ce0875aba1aa2c40d',
      external_id: '446746610b9a943e25b3f365a6de3ee7c03caaa7cb000759cfc61f6ad57f0065',
    });
  });

  it('valor já hasheado passa direto (minúsculas), sem re-hash', async () => {
    expect((await hashUserData({ em: EM }, { ddi: '55' })).em).toBe(EM);
    expect((await hashUserData({ em: EM.toUpperCase() }, { ddi: '55' })).em).toBe(EM);
    expect((await hashUserData({}, { ddi: '55', externalId: EM.toUpperCase() })).external_id).toBe(EM);
  });

  it('campo inválido é omitido', async () => {
    const out = await hashUserData({ em: 'semarroba', ph: '123', st: 'Narnia' }, { ddi: '55' });
    expect(out).toEqual({});
  });

  it('full_name não sobrescreve fn/ln existentes', async () => {
    const out = await hashUserData({ fn: 'Ana', full_name: 'José da Silva' }, { ddi: '55' });
    expect(out.fn).toBe(await sha256Hex('ana'));
    expect(out.ln).toBe(await sha256Hex('silva'));
  });

  it('externalId só com trim', async () => {
    const out = await hashUserData({}, { ddi: '55', externalId: '  AbC-1  ' });
    expect(out.external_id).toBe(await sha256Hex('AbC-1'));
    expect((await hashUserData({}, { ddi: '55', externalId: '   ' })).external_id).toBeUndefined();
  });

  it('full_name de uma palavra: só fn, sem ln', async () => {
    const out = await hashUserData({ full_name: 'Maria' }, { ddi: '55' });
    expect(out.fn).toBe(await sha256Hex('maria'));
    expect('ln' in out).toBe(false);
  });

  it('ph e fn já hasheados passam direto em minúsculas', async () => {
    const out = await hashUserData({ ph: EM.toUpperCase(), fn: EM }, { ddi: '55' });
    expect(out.ph).toBe(EM);
    expect(out.fn).toBe(EM);
  });
});
