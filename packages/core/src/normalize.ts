/** Normalização pura (síncrona) dos dados da pessoa, no padrão Meta/Google. */

const stripAccents = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '');
const digitsOf = (s: string): string => s.replace(/\D/g, '');
const nonEmpty = (s: string): string | undefined => (s.length > 0 ? s : undefined);

export function normalizeEmail(v?: string): string | undefined {
  if (!v) return undefined;
  const e = v.trim().toLowerCase();
  return /^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/.test(e) ? e : undefined;
}

export function normalizePhone(v?: string, ddi = '55'): string | undefined {
  if (!v) return undefined;
  const code = /^\d{1,3}$/.test(ddi) ? ddi : '55';
  const raw = v.trim();
  let digits = digitsOf(raw);
  if (raw.startsWith('+') || raw.startsWith('00')) {
    // Já internacional: remove o prefixo 00 e mantém os dígitos (E.164 tem até 15).
    if (raw.startsWith('00')) digits = digits.slice(2);
    if (digits.startsWith('55')) return digits.length === 12 || digits.length === 13 ? digits : undefined;
    return digits.length >= 8 && digits.length <= 15 ? digits : undefined;
  }
  digits = digits.replace(/^0+/, '');
  if (digits.length === 10 || digits.length === 11) return code + digits;
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith(code)) return digits;
  return undefined;
}

export function normalizeNamePart(v?: string): string | undefined {
  if (!v) return undefined;
  return nonEmpty(stripAccents(v.toLowerCase()).replace(/[^\p{L}\p{N}]/gu, ''));
}

export const normalizeCity = normalizeNamePart;

export function splitFullName(v?: string): { fn?: string; ln?: string } {
  const parts = (v ?? '').trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  if (!first) return {};
  const last = parts.length > 1 ? parts[parts.length - 1] : undefined;
  return last ? { fn: first, ln: last } : { fn: first };
}

const key = (s: string): string => stripAccents(s.toLowerCase()).replace(/\s+/g, ' ').trim();

const STATES: Record<string, string> = {
  acre: 'ac', alagoas: 'al', amapa: 'ap', amazonas: 'am', bahia: 'ba', ceara: 'ce',
  'distrito federal': 'df', 'espirito santo': 'es', goias: 'go', maranhao: 'ma',
  'mato grosso': 'mt', 'mato grosso do sul': 'ms', 'minas gerais': 'mg', para: 'pa',
  paraiba: 'pb', parana: 'pr', pernambuco: 'pe', piaui: 'pi', 'rio de janeiro': 'rj',
  'rio grande do norte': 'rn', 'rio grande do sul': 'rs', rondonia: 'ro', roraima: 'rr',
  'santa catarina': 'sc', 'sao paulo': 'sp', sergipe: 'se', tocantins: 'to',
};

export function normalizeState(v?: string): string | undefined {
  if (!v) return undefined;
  const k = key(v);
  const named = STATES[k];
  if (named) return named;
  return /^[a-z]{2}$/.test(k) ? k : undefined;
}

export function normalizeZip(v?: string): string | undefined {
  if (!v) return undefined;
  const zip = digitsOf(v);
  return zip.length === 8 ? zip : undefined;
}

const COUNTRIES: Record<string, string> = {
  brasil: 'br', brazil: 'br',
  'estados unidos': 'us', 'estados unidos da america': 'us', 'united states': 'us', usa: 'us', eua: 'us',
  portugal: 'pt', argentina: 'ar', chile: 'cl', uruguai: 'uy', uruguay: 'uy', paraguai: 'py', paraguay: 'py',
  bolivia: 'bo', colombia: 'co', peru: 'pe', venezuela: 've', mexico: 'mx', canada: 'ca',
  espanha: 'es', spain: 'es', franca: 'fr', france: 'fr', alemanha: 'de', germany: 'de', italia: 'it', italy: 'it',
  'reino unido': 'gb', 'united kingdom': 'gb', japao: 'jp', japan: 'jp', china: 'cn', india: 'in',
  angola: 'ao', mocambique: 'mz', mozambique: 'mz',
};

export function normalizeCountry(v?: string): string | undefined {
  if (!v) return undefined;
  const k = key(v);
  const named = COUNTRIES[k];
  if (named) return named;
  return /^[a-z]{2}$/.test(k) ? k : undefined;
}
