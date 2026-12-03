import { CLICK_ID_KEYS } from './event';
import type { ClickIds, Utm } from './event';

export { CLICK_ID_KEYS };

const MAX_VALUE_LEN = 500;
const UTM_KEYS = ['source', 'medium', 'campaign', 'content', 'term'] as const;

export interface CapturedParams {
  utm: Utm;
  click_ids: ClickIds;
  sck?: string;
  src?: string;
  xcode?: string;
}

function clean(value: string | null): string | undefined {
  if (!value) return undefined;
  const v = value.trim().slice(0, MAX_VALUE_LEN);
  return v || undefined;
}

/** Extrai UTMs, IDs de clique e passthrough (sck/src/xcode) de uma URL. Nunca lança. */
export function captureParams(url: string): CapturedParams {
  let q: URLSearchParams;
  try {
    q = new URL(url).searchParams;
  } catch {
    return { utm: {}, click_ids: {} };
  }
  const utm: Utm = {};
  for (const key of UTM_KEYS) {
    const v = clean(q.get(`utm_${key}`));
    if (v) utm[key] = v;
  }
  const click_ids: ClickIds = {};
  for (const key of CLICK_ID_KEYS) {
    const v = clean(q.get(key));
    if (v) click_ids[key] = v;
  }
  const out: CapturedParams = { utm, click_ids };
  for (const key of ['sck', 'src', 'xcode'] as const) {
    const v = clean(q.get(key));
    if (v) out[key] = v;
  }
  return out;
}

export function hasAttribution(p: Pick<CapturedParams, 'utm' | 'click_ids'>): boolean {
  return Object.keys(p.utm).length > 0 || Object.keys(p.click_ids).length > 0;
}
