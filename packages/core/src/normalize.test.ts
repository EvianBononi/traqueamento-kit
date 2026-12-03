import { describe, expect, it } from 'vitest';
import {
  normalizeCity,
  normalizeCountry,
  normalizeEmail,
  normalizeNamePart,
  normalizePhone,
  normalizeState,
  normalizeZip,
  splitFullName,
} from './normalize';

describe('normalizeEmail', () => {
  it('trim e minúsculas', () => expect(normalizeEmail('  Test@Example.COM ')).toBe('test@example.com'));
  it('rejeita sem arroba, sem ponto no domínio e vazio', () => {
    expect(normalizeEmail('semarroba')).toBeUndefined();
    expect(normalizeEmail('a@b')).toBeUndefined();
    expect(normalizeEmail('')).toBeUndefined();
    expect(normalizeEmail(undefined)).toBeUndefined();
  });
});

describe('normalizePhone', () => {
  it.each([
    ['(11) 98765-4321', '5511987654321'],
    ['+55 11 98765-4321', '5511987654321'],
    ['011987654321', '5511987654321'],
    ['5511987654321', '5511987654321'],
    ['(55) 99999-1234', '5555999991234'],
    ['(11) 3333-4444', '551133334444'],
    ['+1 415 555 0100', '14155550100'],
    ['0055 11 98765-4321', '5511987654321'],
    ['+55 11 3333', undefined],
    ['+5511987654', undefined],
    ['123', undefined],
    ['', undefined],
    ['abc', undefined],
  ])('%s -> %s', (input, out) => expect(normalizePhone(input)).toBe(out));

  it('ddi inválido vira 55', () => {
    expect(normalizePhone('(11) 98765-4321', 'abc')).toBe('5511987654321');
    expect(normalizePhone('(11) 98765-4321', '')).toBe('5511987654321');
    expect(normalizePhone('(11) 98765-4321', '5555')).toBe('5511987654321');
  });
  it('ddi customizado', () => expect(normalizePhone('912345678', '351')).toBeUndefined());
  it('ddi customizado com 10 dígitos', () => expect(normalizePhone('4155550100', '1')).toBe('14155550100'));
  it('undefined', () => expect(normalizePhone(undefined)).toBeUndefined());
});

describe('nomes', () => {
  it('splitFullName', () => {
    expect(splitFullName('José da Silva')).toEqual({ fn: 'José', ln: 'Silva' });
    expect(splitFullName('  Maria  ')).toEqual({ fn: 'Maria' });
    expect(splitFullName('')).toEqual({});
    expect(splitFullName(undefined)).toEqual({});
  });
  it('normalizeNamePart', () => {
    expect(normalizeNamePart('José')).toBe('jose');
    expect(normalizeNamePart("D'Ávila-Souza")).toBe('davilasouza');
    expect(normalizeNamePart('  ')).toBeUndefined();
  });
  it('normalizeCity', () => {
    expect(normalizeCity('São Paulo')).toBe('saopaulo');
    expect(normalizeCity("Santa Bárbara d'Oeste")).toBe('santabarbaradoeste');
  });
});

describe('normalizeState', () => {
  it.each([
    ['São Paulo', 'sp'],
    ['Sao Paulo', 'sp'],
    ['SAO PAULO', 'sp'],
    ['são paulo', 'sp'],
    ['SP', 'sp'],
    ['Rio Grande do Sul', 'rs'],
    ['Distrito Federal', 'df'],
    ['Ceará', 'ce'],
    ['Amapá', 'ap'],
    ['XX', 'xx'],
    ['Narnia', undefined],
    ['', undefined],
  ])('%s -> %s', (input, out) => expect(normalizeState(input)).toBe(out));

  it('cobre os 27 estados', () => {
    const names = ['Acre','Alagoas','Amapá','Amazonas','Bahia','Ceará','Distrito Federal','Espírito Santo','Goiás','Maranhão','Mato Grosso','Mato Grosso do Sul','Minas Gerais','Pará','Paraíba','Paraná','Pernambuco','Piauí','Rio de Janeiro','Rio Grande do Norte','Rio Grande do Sul','Rondônia','Roraima','Santa Catarina','São Paulo','Sergipe','Tocantins'];
    const out = names.map((n) => normalizeState(n));
    expect(out.every((s) => s && s.length === 2)).toBe(true);
    expect(new Set(out).size).toBe(27);
  });
});

describe('zip e país', () => {
  it('normalizeZip', () => {
    expect(normalizeZip('01310-100')).toBe('01310100');
    expect(normalizeZip('abc')).toBeUndefined();
    expect(normalizeZip('12')).toBeUndefined();
    expect(normalizeZip('SW1A 1AA')).toBeUndefined();
  });
  it('normalizeCountry', () => {
    expect(normalizeCountry('Brasil')).toBe('br');
    expect(normalizeCountry('Brazil')).toBe('br');
    expect(normalizeCountry('BR')).toBe('br');
    expect(normalizeCountry('Estados Unidos')).toBe('us');
    expect(normalizeCountry('Portugal')).toBe('pt');
    expect(normalizeCountry('Narnia')).toBeUndefined();
    expect(normalizeCountry(undefined)).toBeUndefined();
  });
});
