import { describe, expect, it } from 'vitest';
import {
  fbclidFromFbc,
  gaClientIdFromCookie,
  gaCookieValue,
  makeFbc,
  makeFbp,
  makeGaClientId,
  makeGclAw,
  rootDomain,
} from './cookies';

describe('cookies Meta', () => {
  it('makeFbp', () => {
    expect(makeFbp(1763460000000, 1234567890)).toBe('fb.1.1763460000000.1234567890');
  });
  it('makeFbc e fbclidFromFbc', () => {
    expect(makeFbc('AbC', 1763460000000)).toBe('fb.1.1763460000000.AbC');
    expect(fbclidFromFbc('fb.1.1763460000000.AbC')).toBe('AbC');
  });
  it('fbclidFromFbc com valor ausente ou fora do formato', () => {
    expect(fbclidFromFbc(undefined)).toBeUndefined();
    expect(fbclidFromFbc('lixo')).toBeUndefined();
  });
});

describe('cookies Google', () => {
  it('_ga', () => {
    expect(gaCookieValue(makeGaClientId(1763460000, 1234567890))).toBe('GA1.1.1234567890.1763460000');
    expect(gaClientIdFromCookie('GA1.1.1234567890.1763460000')).toBe('1234567890.1763460000');
  });
  it('gaClientIdFromCookie aceita GA1.2 e rejeita formato inválido', () => {
    expect(gaClientIdFromCookie('GA1.2.11.22')).toBe('11.22');
    expect(gaClientIdFromCookie(undefined)).toBeUndefined();
    expect(gaClientIdFromCookie('GA1.1.abc')).toBeUndefined();
    expect(gaClientIdFromCookie('GA1.1.1.2.3')).toBeUndefined();
    expect(gaClientIdFromCookie('xx.1.1.2')).toBeUndefined();
  });
  it('_gcl_aw', () => {
    expect(makeGclAw('Cj0K', 1763460000)).toBe('GCL.1763460000.Cj0K');
  });
});

describe('rootDomain', () => {
  it('domínio raiz', () => {
    expect(rootDomain('t.clinica.com.br')).toBe('clinica.com.br');
    expect(rootDomain('t.exemplo.com')).toBe('exemplo.com');
  });
  it('IP e localhost devolvem o próprio hostname', () => {
    expect(rootDomain('localhost')).toBe('localhost');
    expect(rootDomain('127.0.0.1')).toBe('127.0.0.1');
  });
});
