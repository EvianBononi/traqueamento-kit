import type { Db, DbQuery, DbResult, DbWrite, Row, UpsertOptions } from '../../src/db';

export type FakeTables = Record<string, Row[]>;

export type FakeWrite = { table: string; op: 'upsert' | 'update'; rows: Row[] };
export type FakeDb = Db & { queries: string[]; secretCalls: string[]; writes: FakeWrite[]; rpcLog: { fn: string; limit: number }[]; tables: FakeTables };

type Filter = [string, unknown, 'eq' | 'lte'];

function matches(r: Row, filters: Filter[]): boolean {
  return filters.every(([c, v, op]) => (op === 'eq' ? r[c] === v : r[c] != null && (r[c] as string | number) <= (v as string | number)));
}

export function makeFakeDb(tables: FakeTables, secrets: Record<string, string> = {}): FakeDb {
  const queries: string[] = [];
  const secretCalls: string[] = [];
  const writes: FakeWrite[] = [];
  const rpcLog: { fn: string; limit: number }[] = [];
  function query(table: string): DbQuery {
    const filters: Filter[] = [];
    let orderBy: { col: string; asc: boolean } | null = null;
    let max = Infinity;
    const q: DbQuery = {
      eq(col, val) {
        filters.push([col, val, 'eq']);
        return q;
      },
      lte(col, val) {
        filters.push([col, val, 'lte']);
        return q;
      },
      order(col, o) {
        orderBy = { col, asc: o?.ascending ?? true };
        return q;
      },
      limit(n) {
        max = n;
        return q;
      },
      select: () => q,
      then(onfulfilled, onrejected) {
        queries.push(table);
        let data = (tables[table] ?? []).filter((r) => matches(r, filters));
        if (orderBy) {
          const { col, asc } = orderBy;
          data = [...data].sort((a, b) => ((a[col] as string | number) < (b[col] as string | number) ? -1 : (a[col] as string | number) > (b[col] as string | number) ? 1 : 0) * (asc ? 1 : -1));
        }
        data = data.slice(0, max).map((r) => ({ ...r }));
        const res: DbResult<Row[]> = { data, error: null };
        return Promise.resolve(res).then(onfulfilled, onrejected);
      },
    };
    return q;
  }
  /** Como o PostgREST: `ignoreDuplicates` = ON CONFLICT DO NOTHING (devolve só as inseridas); senão, mescla. */
  function upsert(table: string, values: Row | Row[], opts: UpsertOptions = {}): DbWrite {
    const list = Array.isArray(values) ? values : [values];
    const keys = (opts.onConflict ?? 'id').split(',').map((k) => k.trim());
    let done: Row[] | null = null;
    const run = (): Row[] => {
      if (done) return done;
      const rows = (tables[table] ??= []);
      const affected: Row[] = [];
      for (const v of list) {
        const existing = rows.find((r) => keys.every((k) => r[k] === v[k]));
        if (existing && opts.ignoreDuplicates) continue;
        if (existing) {
          Object.assign(existing, v);
          affected.push({ ...existing });
        } else {
          const stored = table === 'deliveries' && v.id === undefined ? { ...v, id: rows.length + 1 } : { ...v };
          rows.push(stored);
          affected.push({ ...stored });
        }
      }
      writes.push({ table, op: 'upsert', rows: list.map((r) => ({ ...r })) });
      done = affected;
      return affected;
    };
    return {
      select: () => Promise.resolve({ data: run(), error: null }),
      then(onfulfilled, onrejected) {
        run();
        return Promise.resolve({ data: null, error: null } as DbResult<Row[]>).then(onfulfilled, onrejected);
      },
    };
  }
  function update(table: string, values: Row): DbQuery {
    const filters: Filter[] = [];
    let returning = false;
    const q: DbQuery = {
      eq(col, val) {
        filters.push([col, val, 'eq']);
        return q;
      },
      lte(col, val) {
        filters.push([col, val, 'lte']);
        return q;
      },
      order: () => q,
      limit: () => q,
      select() {
        returning = true;
        return q;
      },
      then(onfulfilled, onrejected) {
        const changed: Row[] = [];
        for (const r of tables[table] ?? []) {
          if (!matches(r, filters)) continue;
          Object.assign(r, values);
          changed.push({ ...r });
        }
        writes.push({ table, op: 'update', rows: [{ ...values }] });
        return Promise.resolve({ data: returning ? changed : null, error: null } as DbResult<Row[]>).then(onfulfilled, onrejected);
      },
    };
    return q;
  }
  /** Espelha `tk_claim_deliveries`: reserva, conta a tentativa e junta evento e destino. */
  function claimDeliveries(args: Record<string, unknown>): Row[] {
    const ids = args.p_ids as number[] | null;
    const now = String(args.p_now);
    const until = new Date(Date.parse(now) + Number(args.p_lease_seconds) * 1000).toISOString();
    const due = (tables.deliveries ?? [])
      .filter((r) => r.status === 'pending' && Number(r.attempts ?? 0) < 7 && r.next_attempt_at != null && String(r.next_attempt_at) <= now && (ids === null || ids.includes(Number(r.id))))
      .sort((a, b) => (String(a.next_attempt_at) < String(b.next_attempt_at) ? -1 : String(a.next_attempt_at) > String(b.next_attempt_at) ? 1 : Number(a.id) - Number(b.id)))
      .slice(0, Number(args.p_limit));
    rpcLog.push({ fn: 'tk_claim_deliveries', limit: Number(args.p_limit) });
    return due.map((r) => {
      r.next_attempt_at = until;
      r.attempts = Number(r.attempts ?? 0) + 1;
      const ev = (tables.events ?? []).find((e) => e.client_id === r.client_id && e.event_id === r.event_id);
      const ds = (tables.destinations ?? []).find((x) => x.id === r.destination_id && x.client_id === r.client_id);
      return {
        id: r.id,
        client_id: r.client_id,
        event_id: r.event_id,
        destination_id: r.destination_id,
        platform_event_name: r.platform_event_name,
        attempts: r.attempts,
        payload: ev?.payload ?? null,
        kind: ds?.kind ?? null,
        public_config: ds?.public_config ?? null,
        enabled: ds?.enabled ?? null,
      };
    });
  }
  /** Espelha `tk_resolve_client`: hostname + cliente + config publicada + destinos habilitados. */
  function resolveClientRpc(args: Record<string, unknown>): Row[] {
    queries.push('rpc:tk_resolve_client');
    const h = (tables.client_hostnames ?? []).find((r) => r.hostname === args.p_hostname);
    const c = h && (tables.clients ?? []).find((r) => r.id === h.client_id);
    if (!h || !c) return [];
    const v = (tables.config_versions ?? []).find((r) => r.client_id === c.id && r.version === c.published_version);
    const destinations = (tables.destinations ?? [])
      .filter((d) => d.client_id === c.id && d.enabled === true)
      .map((d) => ({ id: d.id, kind: d.kind, public_config: d.public_config }));
    return [
      {
        hostname: h.hostname,
        mode: h.mode,
        allowed_origins: h.allowed_origins,
        client_id: c.id,
        default_ddi: c.default_ddi,
        config: v?.config ?? null,
        destinations: structuredClone(destinations),
      },
    ];
  }
  /** Espelha `tk_resolve_webhook`: cliente pelo token + config publicada + destinos habilitados. */
  function resolveWebhookRpc(args: Record<string, unknown>): Row[] {
    queries.push('rpc:tk_resolve_webhook');
    const c = (tables.clients ?? []).find((r) => typeof args.p_token === 'string' && r.webhook_token === args.p_token);
    if (!c) return [];
    const v = (tables.config_versions ?? []).find((r) => r.client_id === c.id && r.version === c.published_version);
    const destinations = (tables.destinations ?? [])
      .filter((d) => d.client_id === c.id && d.enabled === true)
      .map((d) => ({ id: d.id, kind: d.kind, public_config: d.public_config }));
    return [{ client_id: c.id, default_ddi: c.default_ddi, config: v?.config ?? null, destinations: structuredClone(destinations) }];
  }
  return {
    queries,
    secretCalls,
    writes,
    rpcLog,
    tables,
    from: (table) => ({
      select: () => query(table),
      upsert: (values, opts) => upsert(table, values, opts),
      update: (values) => update(table, values),
    }),
    rpc(fn, args) {
      const id = String(args.p_destination_id);
      if (fn === 'tk_claim_deliveries') return Promise.resolve({ data: claimDeliveries(args), error: null } as DbResult<unknown>);
      if (fn === 'tk_resolve_webhook') return Promise.resolve({ data: resolveWebhookRpc(args), error: null } as DbResult<unknown>);
      if (fn === 'tk_resolve_client') return Promise.resolve({ data: resolveClientRpc(args), error: null } as DbResult<unknown>);
      if (fn === 'tk_get_destination_secret') secretCalls.push(id);
      const data = secrets[id] ?? null;
      return Promise.resolve({ data, error: null } as DbResult<unknown>);
    },
  };
}

export function clientFixture(opts: {
  id: string;
  hostname: string;
  pixel: string;
  origins?: string[];
  published?: number | null;
  mode?: 'completo' | 'cname' | 'sem_dns';
  events?: Row[];
}): FakeTables {
  const v = opts.published === undefined ? 1 : opts.published;
  return {
    client_hostnames: [{ hostname: opts.hostname, client_id: opts.id, mode: opts.mode ?? 'completo', allowed_origins: opts.origins ?? [] }],
    clients: [{ id: opts.id, name: opts.id, slug: opts.id, default_ddi: '55', published_version: v }],
    config_versions:
      v === null ? [] : [{ client_id: opts.id, version: v, config: { version: v, client_id: opts.id, meta: { pixel_id: opts.pixel }, default_ddi: '55', events: opts.events ?? [] } }],
    destinations: [
      { id: `${opts.id}-meta`, client_id: opts.id, kind: 'meta', public_config: { pixel_id: opts.pixel }, enabled: true },
      { id: `${opts.id}-off`, client_id: opts.id, kind: 'ga4', public_config: {}, enabled: false },
    ],
  };
}

export function mergeTables(...all: FakeTables[]): FakeTables {
  const out: FakeTables = {};
  for (const t of all) for (const [k, rows] of Object.entries(t)) (out[k] ??= []).push(...rows);
  return out;
}
