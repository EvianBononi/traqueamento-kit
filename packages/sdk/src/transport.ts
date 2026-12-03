import type { CollectRequest, CollectResponse, WireEvent } from '@tk/core';
import { isConfig } from './config-cache';
import { log } from './debug';
import { gaSessionId } from './google-browser';

export const MAX_EVENTS_PER_REQUEST = 8;
const VID_KEY = 'tk_vid';
/** Mesmo formato que o motor aceita (`z.uuid()`); um valor fora disso faria o lote inteiro ser recusado. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_COOKIE_LEN = 256;

export function uuid(): string {
  const c = typeof crypto !== 'undefined' ? crypto : undefined;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = (Math.random() * 256) | 0;
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => (x + 0x100).toString(16).slice(1)).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function readCookie(name: string): string | undefined {
  try {
    for (const part of document.cookie.split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
    }
  } catch {
    // cookie bloqueado ou malformado
  }
  return undefined;
}

/** `tk_vid` do cookie (modo com DNS) ou do `localStorage` (modo Sem DNS). */
export function storedVid(): string | undefined {
  let v = readCookie(VID_KEY);
  if (!v || !UUID_RE.test(v)) {
    try {
      v = localStorage.getItem(VID_KEY) ?? undefined;
    } catch {
      v = undefined;
    }
  }
  return v && UUID_RE.test(v) ? v : undefined;
}

function saveVid(vid: string): void {
  try {
    if (UUID_RE.test(vid)) localStorage.setItem(VID_KEY, vid);
  } catch {
    // armazenamento bloqueado
  }
}

function cookieField(name: string): string | undefined {
  const v = readCookie(name);
  return v && v.length <= MAX_COOKIE_LEN ? v : undefined;
}

let gaMeasurementId: string | undefined;
/** ID de métricas do GA4 (nome do cookie de sessão `_ga_<id>`). */
export function setGaMeasurementId(id: string | undefined): void {
  gaMeasurementId = id;
}

function body(events: WireEvent[], wantCfg: boolean): CollectRequest {
  const b: CollectRequest = { v: 1, events };
  if (wantCfg) b.want_cfg = true;
  const vid = storedVid();
  const fbp = cookieField('_fbp');
  const fbc = cookieField('_fbc');
  const ga = cookieField('_ga');
  if (vid) b.vid = vid;
  if (fbp) b.fbp = fbp;
  if (fbc) b.fbc = fbc;
  if (ga) b.ga = ga;
  try {
    const sid = gaSessionId(document.cookie, gaMeasurementId);
    if (sid) b.ga_sid = sid;
  } catch {
    // cookie bloqueado
  }
  return b;
}

/**
 * Endereço de coleta do motor: `<origem do src>/c`, com a chave do endereço automático (`?c=` do `src`)
 * quando houver. O motor usa a chave para achar o site (coleta e config vêm por aqui).
 */
export function collectUrl(src: URL): string {
  const key = src.searchParams.get('c');
  return src.origin + '/c' + (key ? '?c=' + encodeURIComponent(key) : '');
}

async function post(endpoint: string, events: WireEvent[], wantCfg: boolean): Promise<CollectResponse | null> {
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      body: JSON.stringify(body(events, wantCfg)),
      credentials: 'include',
      keepalive: true,
      headers: { 'Content-Type': 'text/plain' },
    });
    if (!res.ok) return null;
    const out = (await res.json()) as Partial<CollectResponse> | null;
    if (!out || typeof out.vid !== 'string') return null;
    saveVid(out.vid);
    return { vid: out.vid, ...(isConfig(out.cfg) ? { cfg: out.cfg } : {}) };
  } catch (e) {
    log('envio falhou', e);
    return null;
  }
}

/**
 * Envia ao motor em lotes de no máximo 8 eventos. Nunca lança.
 * Resolve com a resposta do primeiro lote (ou `null` se falhar).
 */
export function send(endpoint: string, events: WireEvent[], wantCfg = false): Promise<CollectResponse | null> {
  const sends: Promise<CollectResponse | null>[] = [];
  for (let i = 0; i < events.length; i += MAX_EVENTS_PER_REQUEST) {
    sends.push(post(endpoint, events.slice(i, i + MAX_EVENTS_PER_REQUEST), wantCfg && i === 0));
  }
  return sends[0] ?? Promise.resolve(null);
}
