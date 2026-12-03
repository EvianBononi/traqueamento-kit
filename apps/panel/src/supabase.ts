import { createClient } from '@supabase/supabase-js';
import {
  addSite,
  cancelSwap,
  checkPlatform,
  configIsValid,
  createPlatform,
  deleteClient,
  deleteEvent,
  finishSwap,
  MODES,
  readConfigEvents,
  readEventSwitches,
  readLeadSettings,
  readPlatforms,
  registerClient,
  removeConversion,
  removePlatform,
  removeSite,
  republishConfig,
  saveConversion,
  saveEvent,
  setEventEnabled,
  simulateGhlLead,
  simulatePurchase,
  startSwap,
  updatePlatform,
  type AdminDb,
  type Mode,
} from '@tk/admin';
import type { AdminPort, AuthPort, ClientDetail, ClientSummary, DataPort, Deps, Env, NavData, RecentEvent, Session } from './deps';
import { createAiPort } from './ia';
import { createTeamPort } from './equipe';
import { motorClient } from './motor';
import { deliveryStatus } from './status';

type Row = Record<string, unknown>;
const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

/** Erro de banco: nunca carrega a mensagem original (pode conter dados). */
function dbFailed(): never {
  throw new Error('db_failed');
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

function first(v: unknown): Row | undefined {
  return Array.isArray(v) ? (v[0] as Row | undefined) : v && typeof v === 'object' ? (v as Row) : undefined;
}

/** Sites do cliente com o principal (mais antigo) primeiro. Sem created_at (tk_panel_nav já ordena): ordem recebida. */
function hostRows(v: unknown): Row[] {
  const rows = Array.isArray(v) ? (v as Row[]) : v && typeof v === 'object' ? [v as Row] : [];
  const t = (r: Row) => (typeof r.created_at === 'string' ? Date.parse(r.created_at) : Number.NaN);
  return [...rows].sort((a, b) => {
    const d = t(a) - t(b);
    if (Number.isNaN(d)) return 0;
    const ha = String(a.hostname);
    const hb = String(b.hostname);
    return d || (ha < hb ? -1 : ha > hb ? 1 : 0);
  });
}

const modeOf = (v: unknown): Mode | null => {
  const m = str(v);
  return m && (MODES as readonly string[]).includes(m) ? (m as Mode) : null;
};

function summary(row: Row): ClientSummary {
  const host = hostRows(row.client_hostnames)[0];
  const meta = (Array.isArray(row.destinations) ? (row.destinations as Row[]) : []).find((d) => d.kind === 'meta');
  const pc = (meta?.public_config ?? {}) as Row;
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    hostname: str(host?.hostname),
    mode: modeOf(host?.mode),
    pixelId: str(pc.pixel_id),
    publishedVersion: typeof row.published_version === 'number' ? row.published_version : null,
  };
}

/** fetch sempre chamado como função global (evita "Illegal invocation" no Worker). */
const boundFetch: typeof fetch = (input, init) => fetch(input, init);

/**
 * tk_panel_nav ausente (migração ainda não aplicada) ou sem permissão: o painel usa as consultas antigas.
 * Guardado por isolate e testado de novo a cada minuto (a migração pode chegar sem novo deploy).
 */
const NAV_RPC_RETRY_MS = 60_000;
let navRpcMissingUntil = 0;
const NAV_RPC_MISSING = new Set(['PGRST202', '42883', '42501']);

/** Linhas da tk_panel_nav no mesmo formato das consultas antigas (mesmo resumo e mesmo status). */
function navFromRows(rows: Row[]): NavData {
  const clients: ClientSummary[] = [];
  const last = new Map<string, RecentEvent>();
  for (const row of rows) {
    const s = summary(row);
    clients.push(s);
    if (row.last_event_name !== null && row.last_event_name !== undefined) {
      last.set(s.id, {
        time: String(row.last_event_time),
        name: String(row.last_event_name),
        status: deliveryStatus(Array.isArray(row.last_statuses) ? (row.last_statuses as unknown[]).map(String) : []),
      });
    }
  }
  return { clients, last };
}

const CLIENT_COLUMNS = 'id, name, published_version, webhook_token, client_hostnames(hostname, mode, allowed_origins, created_at, replaces), destinations(id, kind, label, public_config, enabled)';

export function createDeps(env: Env): Deps {
  const service = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY, opts);
  const anon = () => createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, opts);
  const db = service as unknown as AdminDb;

  const toSession = (
    s: { access_token: string; refresh_token: string; user: { id: string; email?: string | undefined } } | null | undefined,
  ): Session | null =>
    s ? { userId: s.user.id, email: s.user.email ?? '', accessToken: s.access_token, refreshToken: s.refresh_token } : null;

  const auth: AuthPort = {
    async signIn(email, password) {
      const { data, error } = await anon().auth.signInWithPassword({ email, password });
      return error ? null : toSession(data.session);
    },
    async getUser(accessToken) {
      const { data, error } = await anon().auth.getUser(accessToken);
      return error || !data.user ? null : { id: data.user.id, email: data.user.email ?? '' };
    },
    async refresh(refreshToken) {
      const { data, error } = await anon().auth.refreshSession({ refresh_token: refreshToken });
      return error ? null : toSession(data.session);
    },
    async isMember(userId) {
      const { data, error } = await service.from('app_members').select('user_id').eq('user_id', userId).limit(1);
      if (error) dbFailed();
      return (data ?? []).length > 0;
    },
    async signOut(accessToken) {
      try {
        await service.auth.admin.signOut(accessToken, 'global');
      } catch {
        // melhor esforço: os cookies já são apagados de qualquer jeito
      }
    },
  };

  const data: DataPort = {
    async panelSummary(clientId, from, to) {
      const { data: out, error } = await service.rpc('tk_panel_summary', { p_client_id: clientId, p_from: from, p_to: to });
      if (error) dbFailed();
      return out;
    },
    async retryDeliveries(clientId, destinationId, since) {
      const { data: n, error } = await service.rpc('tk_retry_deliveries', { p_client_id: clientId, p_destination_id: destinationId, p_since: since });
      if (error) dbFailed();
      return typeof n === 'number' ? n : 0;
    },
    async listClients() {
      const { data: rows, error } = await service.from('clients').select(CLIENT_COLUMNS).order('name', { ascending: true });
      if (error) dbFailed();
      return ((rows ?? []) as Row[]).map(summary);
    },
    async getClient(id) {
      // A versão mais nova vem junto (é quase sempre a publicada); se não for, busca a publicada à parte.
      const { data: rows, error } = await service
        .from('clients')
        .select(`${CLIENT_COLUMNS}, config_versions(version, config)`)
        .eq('id', id)
        .order('version', { referencedTable: 'config_versions', ascending: false })
        .limit(1, { referencedTable: 'config_versions' })
        .limit(1);
      if (error) dbFailed();
      const row = (rows as Row[] | null)?.[0];
      if (!row) return null;
      const base = summary(row);
      let config: unknown = null;
      const newest = first(row.config_versions);
      if (base.publishedVersion !== null && newest && newest.version === base.publishedVersion) {
        config = newest.config ?? null;
      } else if (base.publishedVersion !== null) {
        const res = await service.from('config_versions').select('config').eq('client_id', id).eq('version', base.publishedVersion).limit(1);
        if (res.error) dbFailed();
        config = (res.data as Row[] | null)?.[0]?.config ?? null;
      }
      const origins = (h: Row | undefined) => (Array.isArray(h?.allowed_origins) ? (h.allowed_origins as unknown[]).map(String) : []);
      const sites = hostRows(row.client_hostnames).map((h) => ({ hostname: String(h.hostname), mode: modeOf(h.mode), allowedOrigins: origins(h), replaces: str(h.replaces) }));
      const platforms = readPlatforms((row.destinations as Row[] | null) ?? []);
      const metas = platforms.flatMap((p) => (p.kind === 'meta' ? [p] : []));
      const meta = metas[0];
      const ga4 = platforms.find((p) => p.kind === 'ga4');
      const ads = platforms.find((p) => p.kind === 'google_ads');
      const detail: ClientDetail = {
        ...base,
        pixelId: meta?.pixelId ?? base.pixelId,
        allowedOrigins: sites[0]?.allowedOrigins ?? [],
        sites,
        tokenHint: meta?.tokenHint ?? null,
        testEventCode: metas.length > 0 && metas.every((m) => m.testEventCode) ? (meta?.testEventCode ?? null) : null,
        testCodeActive: metas.some((m) => m.testEventCode),
        ...readLeadSettings(config),
        ga4: ga4?.kind === 'ga4' ? { measurementId: ga4.measurementId, secretHint: ga4.secretHint } : null,
        googleAds: ads?.kind === 'google_ads' ? { conversionId: ads.conversionId } : null,
        platforms,
        webhookToken: str(row.webhook_token),
        events: readEventSwitches(config),
        eventList: readConfigEvents(config, platforms),
        configInvalid: base.publishedVersion !== null && !configIsValid(config),
      };
      return detail;
    },
    async recentEvents(clientId, limit = 10) {
      const ev = await service
        .from('events')
        .select('event_id, event_name, source, created_at, page_url:payload->>page_url, browser_fired:payload->browser_fired')
        .eq('client_id', clientId)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (ev.error) dbFailed();
      const events = (ev.data ?? []) as Row[];
      if (events.length === 0) return [];
      const ids = events.map((e) => String(e.event_id));
      const del = await service.from('deliveries').select('event_id, status, destinations(kind)').eq('client_id', clientId).in('event_id', ids);
      if (del.error) dbFailed();
      // event_id -> [{ kind, status }]
      const byEvent = new Map<string, Array<{ kind: string; status: string }>>();
      for (const d of (del.data ?? []) as Row[]) {
        const k = String(d.event_id);
        byEvent.set(k, [...(byEvent.get(k) ?? []), { kind: String(first(d.destinations)?.kind ?? ''), status: String(d.status) }]);
      }
      return events.map((e): RecentEvent => {
        const all = byEvent.get(String(e.event_id)) ?? [];
        const of = (kind: string) => deliveryStatus(all.filter((d) => d.kind === kind).map((d) => d.status));
        const metas = all.filter((d) => d.kind === 'meta');
        return {
          time: String(e.created_at),
          name: String(e.event_name),
          source: String(e.source ?? 'web'),
          status: deliveryStatus(all.map((d) => d.status)),
          meta: of('meta'),
          ga4: of('ga4'),
          metaCount: { total: metas.length, failed: metas.filter((d) => d.status === 'failed' || d.status === 'expired').length },
          ...(typeof e.page_url === 'string' ? { page: e.page_url } : {}),
          fired: Array.isArray(e.browser_fired) ? (e.browser_fired as unknown[]).map(String) : [],
        };
      });
    },
    async lastEvents(clientIds) {
      // Um evento por cliente (consulta pequena com o índice client_id, created_at) e uma só consulta de entregas.
      const out = new Map<string, RecentEvent>();
      if (clientIds.length === 0) return out;
      const latest = await Promise.all(
        clientIds.map(async (id) => {
          const r = await service.from('events').select('client_id, event_id, event_name, created_at').eq('client_id', id).order('created_at', { ascending: false }).limit(1);
          if (r.error) dbFailed();
          return ((r.data ?? []) as Row[])[0];
        }),
      );
      const rows = latest.filter((r): r is Row => Boolean(r));
      if (rows.length === 0) return out;
      const del = await service.from('deliveries').select('client_id, event_id, status').in('event_id', rows.map((r) => String(r.event_id)));
      if (del.error) dbFailed();
      const byEvent = new Map<string, string[]>();
      for (const d of (del.data ?? []) as Row[]) {
        const k = `${String(d.client_id)}:${String(d.event_id)}`;
        byEvent.set(k, [...(byEvent.get(k) ?? []), String(d.status)]);
      }
      for (const r of rows) {
        out.set(String(r.client_id), {
          time: String(r.created_at),
          name: String(r.event_name),
          status: deliveryStatus(byEvent.get(`${String(r.client_id)}:${String(r.event_id)}`) ?? []),
        });
      }
      return out;
    },
    async panelNav() {
      const t = Date.now();
      if (t >= navRpcMissingUntil) {
        const { data: rows, error } = await service.rpc('tk_panel_nav').order('name', { ascending: true });
        if (!error) return navFromRows((rows ?? []) as Row[]);
        if (!NAV_RPC_MISSING.has(String(error.code ?? ''))) dbFailed();
        navRpcMissingUntil = t + NAV_RPC_RETRY_MS;
      }
      const clients = await data.listClients();
      return { clients, last: await data.lastEvents(clients.map((x) => x.id)) };
    },
    async hostnameTaken(hostname) {
      const { data: rows, error } = await service.from('client_hostnames').select('hostname').eq('hostname', hostname).limit(1);
      if (error) dbFailed();
      return (rows ?? []).length > 0;
    },
    async slugTaken(slug) {
      const { data: rows, error } = await service.from('clients').select('id').eq('slug', slug).limit(1);
      if (error) dbFailed();
      return (rows ?? []).length > 0;
    },
  };

  const admin: AdminPort = {
    registerClient: (input) => registerClient(db, input),
    republish: (input) => republishConfig(db, input),
    saveEvent: (input) => saveEvent(db, input),
    setEventEnabled: (input) => setEventEnabled(db, input),
    deleteEvent: (input) => deleteEvent(db, input),
    createPlatform: (input) => createPlatform(db, input),
    updatePlatform: (input) => updatePlatform(db, input),
    removePlatform: (clientId, id) => removePlatform(db, clientId, id),
    saveConversion: (input) => saveConversion(db, input),
    removeConversion: (input) => removeConversion(db, input),
    checkPlatform: (clientId, id) => checkPlatform(db, boundFetch, clientId, id),
    simulatePurchase: (input) =>
      simulatePurchase(motorClient(env).fetch, {
        ...input,
        motorHost: env.MOTOR_HOST,
        transaction: `TESTE-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
      }),
    simulateGhlLead: (input) =>
      simulateGhlLead(motorClient(env).fetch, {
        ...input,
        motorHost: env.MOTOR_HOST,
        contactId: `TESTE-ghl-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
      }),
    deleteClient: (id) => deleteClient(db, id),
    addSite: (input) => addSite(db, input),
    removeSite: (clientId, hostname) => removeSite(db, clientId, hostname),
    startSwap: (input) => startSwap(db, input),
    cancelSwap: (clientId, from) => cancelSwap(db, clientId, from),
    finishSwap: (clientId, from) => finishSwap(db, clientId, from),
  };

  return { auth, data, admin, motorHost: env.MOTOR_HOST, ai: createAiPort(db, boundFetch), team: createTeamPort(service, anon) };
}
