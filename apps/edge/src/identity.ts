import { DEFAULT_CONSENT, gaClientIdFromCookie, hashUserData, locationOf, matchDefinition, sha256Hex, splitFullName } from '@tk/core';
import type { CanonicalEvent, HashedUserData, UserData, WireEvent } from '@tk/core';
import type { ReadonlyClientRuntime } from './clients';
import type { EnrichContext } from './collect';
import type { Db, Row } from './db';
import { decryptPii, encryptPii } from './pii-crypto';

const FIELDS = ['em', 'ph', 'fn', 'ln', 'ct', 'st', 'zp', 'country'] as const;
const MAX_EVENT_AGE_S = 7 * 86_400;

function pickHashes(row: Row): HashedUserData {
  const out: HashedUserData = {};
  for (const f of FIELDS) {
    const v = row[f];
    if (typeof v === 'string' && v) out[f] = v;
  }
  return out;
}

function hasData(u: (UserData & { full_name?: string }) | undefined): u is UserData & { full_name?: string } {
  return !!u && [...FIELDS, 'full_name' as const].some((f) => typeof u[f] === 'string' && u[f].trim() !== '');
}

/** Cru com `full_name` já separado em `fn`/`ln` e sem campos vazios. */
function cleanRaw(u: UserData & { full_name?: string }): UserData {
  const split = splitFullName(u.full_name);
  const out: UserData = {};
  for (const f of FIELDS) {
    const v = (f === 'fn' ? (u.fn?.trim() ? u.fn : split.fn) : f === 'ln' ? (u.ln?.trim() ? u.ln : split.ln) : u[f])?.trim();
    if (v) out[f] = v;
  }
  return out;
}

async function readIdentity(db: Db, clientId: string, visitorId: string): Promise<Row | null> {
  // Sempre filtra por client_id E visitor_id: a identidade de outro cliente nunca é lida.
  const { data, error } = await db
    .from('identities')
    .select('visitor_id,client_id,em,ph,fn,ln,ct,st,zp,country,pii_enc')
    .eq('client_id', clientId)
    .eq('visitor_id', visitorId);
  if (error) throw new Error('identity_read_failed');
  return data?.[0] ?? null;
}

export async function loadIdentity(db: Db, clientId: string, visitorId: string): Promise<HashedUserData | null> {
  const row = await readIdentity(db, clientId, visitorId);
  return row ? pickHashes(row) : null;
}

/**
 * Mescla o dado novo com a identidade existente (campo novo não apaga campo antigo preenchido) e grava
 * hashes + `pii_enc` (cru mesclado, AES-GCM). Sem `piiKey` válida grava só os hashes.
 */
export async function upsertIdentity(
  db: Db,
  clientId: string,
  visitorId: string,
  raw: UserData & { full_name?: string },
  ddi: string,
  piiKey: string | undefined,
): Promise<HashedUserData> {
  const existing = await readIdentity(db, clientId, visitorId);
  const hashes: HashedUserData = { ...(existing ? pickHashes(existing) : {}), ...(await hashUserData(raw, { ddi })) };

  let encrypted: string | null | undefined; // undefined = não mexer na coluna
  try {
    if (!piiKey) throw new Error('pii_key_missing');
    let previous: UserData = {};
    // Chave trocada ou dado ilegível: lança e cai no catch abaixo, que deixa a coluna como está
    // (sobrescrever apagaria o dado anterior só com o envio novo). Os hashes mesclam do mesmo jeito.
    if (typeof existing?.pii_enc === 'string' && existing.pii_enc) previous = await decryptPii(existing.pii_enc, piiKey);
    encrypted = await encryptPii({ ...previous, ...cleanRaw(raw) }, piiKey);
  } catch {
    encrypted = existing ? undefined : null;
  }

  const row: Row = { ...hashes, updated_at: new Date().toISOString() };
  delete row.external_id;
  if (encrypted !== undefined) row.pii_enc = encrypted;

  if (existing) {
    const upd = await db.from('identities').update(row).eq('client_id', clientId).eq('visitor_id', visitorId);
    if (upd.error) throw new Error('identity_update_failed');
  } else {
    // visitor_id é a chave primária: se a linha pertence a outro cliente, nada é inserido nem sobrescrito.
    const ins = await db
      .from('identities')
      .upsert({ visitor_id: visitorId, client_id: clientId, ...row }, { onConflict: 'visitor_id', ignoreDuplicates: true })
      .select('visitor_id');
    if (ins.error) throw new Error('identity_insert_failed');
  }
  return hashes;
}

/** Geo do visitante (`request.cf`), normalizada e com hash, só para o que falta na identidade. */
async function geoFill(user: HashedUserData, geo: EnrichContext['geo'], ddi: string): Promise<HashedUserData> {
  if (user.ct && user.st && user.country) return user;
  const raw: UserData = {};
  if (!user.ct && geo.city) raw.ct = geo.city;
  if (!user.st && geo.region) raw.st = geo.region;
  if (!user.country && geo.country) raw.country = geo.country;
  const hashed = await hashUserData(raw, { ddi });
  return { ...hashed, ...user };
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));


export async function enrichAndQueue(
  db: Db,
  client: ReadonlyClientRuntime,
  wire: WireEvent,
  ctx: EnrichContext,
): Promise<{ event: CanonicalEvent; deliveryIds: number[] }> {
  const ddi = client.config.default_ddi;

  // 1. identidade: dado novo grava e mescla; senão carrega a existente
  let identity: HashedUserData = {};
  try {
    if (hasData(wire.user)) identity = await upsertIdentity(db, client.client_id, ctx.vid, wire.user, ddi, ctx.env.PII_KEY);
    else identity = (await loadIdentity(db, client.client_id, ctx.vid)) ?? {};
  } catch {
    console.error('identity_failed'); // o evento segue sem a identidade armazenada
    if (hasData(wire.user)) identity = await hashUserData(wire.user, { ddi });
  }

  // 2. usuário final: identidade + external_id + geo do visitante (só web)
  const user = await geoFill(identity, ctx.geo, ddi); // source é sempre 'web' no /c
  user.external_id = await sha256Hex(ctx.vid);

  // 3. evento canônico
  const nowS = Math.floor(ctx.nowMs / 1000);
  const fbp = ctx.state.fbp;
  const fbc = ctx.state.fbc;
  const gaClientId = gaClientIdFromCookie(ctx.state.ga);
  const event: CanonicalEvent = {
    client_id: client.client_id,
    event_id: wire.event_id,
    event_name: wire.key,
    event_time: clamp(Math.floor(wire.time / 1000), nowS - MAX_EVENT_AGE_S, nowS),
    source: 'web',
    visitor_id: ctx.vid,
    page_url: wire.url,
    ...(wire.ref ? { referrer: wire.ref } : {}),
    utm: ctx.attribution.utm,
    click_ids: ctx.attribution.click_ids,
    ...(fbp ? { fbp } : {}),
    ...(fbc ? { fbc } : {}),
    ...(gaClientId ? { ga_client_id: gaClientId } : {}),
    ...(ctx.gaSessionId ? { ga_session_id: ctx.gaSessionId } : {}),
    ...(ctx.ip ? { ip: ctx.ip } : {}),
    ...(ctx.ua ? { user_agent: ctx.ua } : {}),
    user,
    ...(wire.commerce ? { commerce: wire.commerce } : {}),
    consent: { ...DEFAULT_CONSENT, ...wire.consent },
    // O que o navegador disparou (tela Acompanhamento). Ausente = o navegador não informou.
    ...(wire.fired ? { browser_fired: [...new Set(wire.fired)] } : {}),
  };

  // 4. payload (só hashes) no claim já feito pelo collect
  const upd = await db.from('events').update({ payload: event }).eq('client_id', client.client_id).eq('event_id', wire.event_id);
  if (upd.error) throw new Error('payload_update_failed');

  // 5. uma entrega por destino do cliente cujo tipo está habilitado na definição do evento, só se as
  // condições de URL da definição casam e nenhuma exclusão casa (a mesma regra do Pixel no navegador:
  // senão a desduplicação quebra).
  // Definição desligada no painel (`enabled: false`): o navegador não dispara o Pixel, então nada sai daqui.
  const definition = client.config.events.find((d) => d.key === wire.key);
  if (definition?.enabled === false) return { event, deliveryIds: [] };
  if (definition && !matchDefinition(definition, locationOf(wire.url))) return { event, deliveryIds: [] };
  const mapping = (definition?.destinations ?? {}) as Record<string, { enabled: boolean; event_name: string } | undefined>;
  const nextAttemptAt = new Date(ctx.nowMs).toISOString();
  const rows: Row[] = [];
  for (const d of client.destinations) {
    // Do site, só a Meta vai pelo servidor: GA4 e Google Ads saem do gtag no navegador (senão contariam em dobro).
    if (d.kind !== 'meta') continue;
    const m = mapping[d.kind];
    if (!m?.enabled) continue;
    rows.push({
      client_id: client.client_id,
      event_id: wire.event_id,
      destination_id: d.id,
      platform_event_name: m.event_name,
      status: 'pending',
      next_attempt_at: nextAttemptAt,
    });
  }
  if (rows.length === 0) return { event, deliveryIds: [] };
  const ins = await db.from('deliveries').upsert(rows, { onConflict: 'event_id,destination_id', ignoreDuplicates: true }).select('id');
  if (ins.error) throw new Error('deliveries_insert_failed');
  return { event, deliveryIds: (ins.data ?? []).map((r) => Number(r.id)) };
}
