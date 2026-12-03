import { DEFAULT_CONSENT, hashUserData, sha256Hex } from '@tk/core';
import type { CanonicalEvent, ClickIds, HashedUserData, UserData, Utm } from '@tk/core';
import type { WebhookClient } from './clients';
import type { Db, Row } from './db';
import type { Env } from './env';
import { loadIdentity, upsertIdentity } from './identity';
import { attributionOf, deliveryRow, hasTestCode, matchVisitor } from './webhook';
import type { MetaStatus, WebhookResult } from './webhook';

/**
 * GoHighLevel (LeadConnector): ação "Webhook" de um workflow com gatilho "Form Submitted".
 * O formulário fica num iframe (o script não lê): o lead chega por aqui e é ligado à visita pelo `tk_vid`
 * (campo oculto do formulário, preenchido pelo parâmetro que o script põe no iframe) ou pelo e-mail.
 */
export type GhlLead = {
  contact_id?: string;
  /** id do envio do formulário, quando o GHL manda */
  submission?: string;
  tk_vid?: string;
  /** cru: o hash é feito depois */
  user: UserData & { full_name?: string };
  attribution: { url?: string; utm: Utm; click_ids: Pick<ClickIds, 'fbclid' | 'gclid'>; fbp?: string; fbc?: string };
};

export type ParsedGhl = { kind: 'lead'; lead: GhlLead } | { kind: 'invalid' };

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : undefined);
const str = (v: unknown, max = 256): string | undefined => {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t && t.length <= max ? t : undefined;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Chave sem caixa, espaço nem pontuação: `tk_vid`, `Tk Vid`, `tkVid` → `tkvid`. */
const norm = (k: string): string => k.toLowerCase().replace(/[^a-z0-9]/g, '');
const GHL_HOST = /(^|\.)(msgsndr\.com|leadconnectorhq\.com)$/i;

function findKey(sources: (Obj | undefined)[], names: readonly string[]): unknown {
  for (const o of sources) {
    if (!o) continue;
    for (const [k, v] of Object.entries(o)) if (names.includes(norm(k)) && v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

function httpUrl(v: unknown): URL | undefined {
  const s = str(v, 2048);
  if (!s) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : undefined;
  } catch {
    return undefined;
  }
}

const hasContent = (a: Obj): boolean => Object.values(a).some((v) => typeof v === 'string' && v.trim() !== '');

function parseAttribution(sources: Obj[]): GhlLead['attribution'] {
  // A mais recente com conteúdo (não mistura UTMs de origens diferentes).
  const a = sources.find(hasContent) ?? {};
  const pick = (...names: string[]) => str(findKey([a], names), 512);
  const utm: Utm = {};
  for (const k of ['source', 'medium', 'campaign', 'content', 'term'] as const) {
    const v = pick(`utm${k}`);
    if (v) utm[k] = v;
  }
  const click_ids: GhlLead['attribution']['click_ids'] = {};
  const fbclid = pick('fbclid');
  const gclid = pick('gclid');
  if (fbclid) click_ids.fbclid = fbclid;
  if (gclid) click_ids.gclid = gclid;
  const url = httpUrl(a.url ?? a.pageUrl ?? a.page_url)?.toString();
  const fbp = pick('fbp');
  const fbc = pick('fbc');
  return { ...(url ? { url } : {}), utm, click_ids, ...(fbp ? { fbp } : {}), ...(fbc ? { fbc } : {}) };
}

/** Lê o corpo do webhook do GHL sem confiar em nenhum formato fixo. */
export function parseGhl(body: unknown): ParsedGhl {
  const root = obj(body);
  if (!root) return { kind: 'invalid' };
  const contact = obj(root.contact);
  const custom = [obj(root.customData), obj(root.custom_data), obj(root.triggerData)];
  const attrSources = [obj(contact?.lastAttributionSource), obj(root.lastAttributionSource), obj(contact?.attributionSource), obj(root.attributionSource)].filter(
    (o): o is Obj => !!o,
  );

  const field = (key: string, max = 256) => str(root[key], max) ?? str(contact?.[key], max);
  const contactId = str(root.contact_id, 128) ?? str(contact?.id, 128) ?? str(root.contactId, 128);
  const user: GhlLead['user'] = {};
  const set = (k: keyof GhlLead['user'], v: string | undefined) => {
    if (v) user[k] = v;
  };
  set('em', field('email'));
  set('ph', field('phone', 32));
  set('fn', field('first_name') ?? str(contact?.firstName));
  set('ln', field('last_name') ?? str(contact?.lastName));
  set('full_name', field('full_name') ?? field('name'));
  set('ct', field('city'));
  set('st', field('state'));
  set('zp', field('postal_code', 16) ?? str(contact?.postalCode, 16));
  set('country', field('country', 64));
  if (!contactId && !user.em && !user.ph) return { kind: 'invalid' };

  // tk_vid: campo oculto (raiz ou dados personalizados); senão o parâmetro da URL de atribuição.
  let tkVid = str(findKey([root, ...custom], ['tkvid']), 64);
  if (!tkVid || !UUID.test(tkVid)) {
    tkVid = undefined;
    for (const a of attrSources) {
      const q = httpUrl(a.url)?.searchParams.get('tk_vid') ?? undefined;
      if (q && UUID.test(q)) {
        tkVid = q;
        break;
      }
    }
  }
  const submission = str(findKey([root, ...custom], ['submissionid', 'formsubmissionid']), 128);

  return {
    kind: 'lead',
    lead: {
      ...(contactId ? { contact_id: contactId } : {}),
      ...(submission ? { submission } : {}),
      ...(tkVid ? { tk_vid: tkVid.toLowerCase() } : {}),
      user,
      attribution: parseAttribution(attrSources),
    },
  };
}

async function uuidV5Like(key: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  const b = new Uint8Array(digest).slice(0, 16);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x50;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * `event_id` determinístico: `ghl:<contato>:<id do envio>`; sem id do envio, `ghl:<contato>:<dia UTC>` —
 * o reenvio do GHL não duplica, e o mesmo contato preenchendo de novo num outro dia vira outro Lead.
 */
export async function ghlLeadEventId(lead: GhlLead, nowMs: number): Promise<string> {
  const who = lead.contact_id ?? `em:${lead.user.em?.toLowerCase() ?? ''}:ph:${lead.user.ph ?? ''}`;
  const bucket = lead.submission ?? new Date(nowMs).toISOString().slice(0, 10);
  return uuidV5Like(`ghl:${who}:${bucket}`);
}

/** `fbc` a partir do `fbclid` (formato da Meta: fb.1.<ms>.<fbclid>). */
const fbcFrom = (fbclid: string | undefined, nowMs: number): string | undefined => (fbclid ? `fb.1.${nowMs}.${fbclid}` : undefined);

/** URL da página para o `event_source_url`: a da atribuição (se não for o próprio iframe do GHL) ou a última vista. */
function pageUrl(lead: GhlLead, visitor: Row): string | undefined {
  const a = lead.attribution.url ? httpUrl(lead.attribution.url) : undefined;
  if (a && !GHL_HOST.test(a.hostname)) return a.toString();
  return typeof visitor.last_page_url === 'string' && visitor.last_page_url ? visitor.last_page_url : undefined;
}

const s = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/**
 * Grava o Lead (evento idempotente + entregas): Meta `Lead` sempre; GA4 `generate_lead` só com visita e client_id do GA.
 * Mesma regra da compra: com visita, `website` com os dados dela; sem visita, `system_generated` só com hashes.
 */
export async function processGhlLead(
  db: Db,
  client: WebhookClient,
  lead: GhlLead,
  opts: { test: boolean; simulated?: boolean; nowMs: number; env: Env },
): Promise<{ result: Extract<WebhookResult, { result: 'processed' | 'duplicate' }>; deliveryIds: number[] }> {
  const ddi = client.default_ddi;
  const eventId = await ghlLeadEventId(lead, opts.nowMs);
  const hashes = await hashUserData(lead.user, { ddi });
  const match = await matchVisitor(db, client.client_id, lead.tk_vid, hashes.em);
  const visitor = match.visitor;
  const by = match.by === 'sck' ? 'tk_vid' : match.by;
  const vid = visitor ? String(visitor.id) : undefined;

  let user: HashedUserData = hashes;
  if (vid && opts.simulated) {
    user = { ...((await loadIdentity(db, client.client_id, vid).catch(() => null)) ?? {}), ...hashes, external_id: await sha256Hex(vid) };
  } else if (vid) {
    try {
      user = await upsertIdentity(db, client.client_id, vid, lead.user, ddi, opts.env.PII_KEY);
    } catch {
      console.error('webhook: identity_failed');
    }
    user = { ...user, external_id: await sha256Hex(vid) };
  }

  const att = lead.attribution;
  const fbc = (visitor ? s(visitor.fbc) : undefined) ?? att.fbc ?? fbcFrom(att.click_ids.fbclid, opts.nowMs);
  const fbp = (visitor ? s(visitor.fbp) : undefined) ?? att.fbp;
  const page = visitor ? pageUrl(lead, visitor) : undefined;
  const fromVisit = visitor
    ? {
        visitor_id: vid,
        ...attributionOf(visitor),
        ...(page ? { page_url: page } : {}),
        ...(s(visitor.ga_client_id) ? { ga_client_id: s(visitor.ga_client_id) } : {}),
        ...(s(visitor.ga_session_id) ? { ga_session_id: s(visitor.ga_session_id) } : {}),
        // IP e navegador da visita de quem preencheu, nunca os do servidor do GHL
        ...(s(visitor.ip) ? { ip: s(visitor.ip) } : {}),
        ...(s(visitor.user_agent) ? { user_agent: s(visitor.user_agent) } : {}),
      }
    : { utm: att.utm, click_ids: att.click_ids };

  const nowS = Math.floor(opts.nowMs / 1000);
  const event: CanonicalEvent = {
    client_id: client.client_id,
    event_id: eventId,
    event_name: 'lead',
    event_time: nowS,
    source: 'webhook:ghl',
    ...fromVisit,
    ...(fbp ? { fbp } : {}),
    ...(fbc ? { fbc } : {}),
    user,
    consent: DEFAULT_CONSENT,
    ...(opts.test ? { test: true } : {}),
  };

  const claim = await db
    .from('events')
    .upsert(
      {
        client_id: client.client_id,
        event_id: eventId,
        event_name: 'lead',
        event_time: new Date(nowS * 1000).toISOString(),
        source: event.source,
        visitor_id: vid ?? null,
        is_navigation: false,
        payload: event,
      },
      { onConflict: 'client_id,event_id', ignoreDuplicates: true },
    )
    .select('event_id');
  if (claim.error) throw new Error('claim_failed');
  const duplicate = (claim.data ?? []).length === 0;

  const at = new Date(opts.nowMs).toISOString();
  const rows: Row[] = [];
  let meta: MetaStatus = 'none';
  let ga4 = false;
  for (const d of client.destinations) {
    if (d.kind === 'meta') {
      rows.push(deliveryRow(client.client_id, eventId, d.id, 'Lead', at));
      if (meta !== 'queued') meta = opts.test && !hasTestCode(d.public_config) ? 'skipped_no_test_code' : 'queued';
    } else if (d.kind === 'ga4' && event.ga_client_id) {
      rows.push(deliveryRow(client.client_id, eventId, d.id, 'generate_lead', at));
      ga4 = true;
    }
  }
  let deliveryIds: number[] = [];
  if (rows.length > 0) {
    const ins = await db.from('deliveries').upsert(rows, { onConflict: 'event_id,destination_id', ignoreDuplicates: true }).select('id');
    if (ins.error) throw new Error('deliveries_insert_failed');
    deliveryIds = (ins.data ?? []).map((r) => Number(r.id));
  }
  return {
    result: { ok: true, result: duplicate ? 'duplicate' : 'processed', event_id: eventId, matched: by, test: opts.test, meta, ga4 },
    deliveryIds,
  };
}
