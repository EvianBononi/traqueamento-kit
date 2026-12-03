/** Banco falso em memória para os testes de @tk/admin (não é exportado pelo pacote). */
import type { AdminDb, FilterQuery, SelectQuery, SelectResult } from './index';

export type Row = Record<string, unknown>;
export type Call = { op: string; table?: string; row?: unknown; filters?: unknown; fn?: string; args?: unknown };

/** Banco falso em memória: select com eq/gte/order/limit, insert, update/delete com eq e rpc. */
export function memDb(tables: Record<string, Row[]>, failAt?: string, rpcData: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const err = (key: string) => (failAt === key ? { message: `falha ${key} SEGREDO-NAO-VAZAR` } : null);
  const db: AdminDb = {
    from(table) {
      const rows = (tables[table] ??= []);
      /** update/delete com `.eq` encadeado; aplica ao ser aguardado. */
      const filtered = (op: 'update' | 'delete', apply: (match: (r: Row) => boolean) => void, row?: unknown) => {
        const filters: Array<[string, unknown]> = [];
        const q: FilterQuery = {
          eq(c, v) {
            filters.push([c, v]);
            return q;
          },
          then(ok, ko) {
            calls.push({ op, table, ...(row !== undefined ? { row } : {}), filters: [...filters] });
            const e = err(`${op}:${table}`);
            if (!e) apply((r) => filters.every(([c, v]) => r[c] === v));
            return Promise.resolve({ error: e }).then(ok, ko);
          },
        };
        return { eq: (c: string, v: unknown) => q.eq(c, v) };
      };
      return {
        select() {
          const filters: Array<[string, unknown]> = [];
          const atLeast: Array<[string, unknown]> = [];
          let order: { col: string; asc: boolean } | null = null;
          let max = Infinity;
          const run = (): Promise<SelectResult> => {
            calls.push({ op: 'select', table, filters: [...filters] });
            let out = rows.filter((r) => filters.every(([c, v]) => r[c] === v) && atLeast.every(([c, v]) => (r[c] as string) >= (v as string)));
            if (order) {
              const { col, asc } = order;
              const cmp = (x: unknown, y: unknown) => (typeof x === 'number' && typeof y === 'number' ? x - y : String(x) < String(y) ? -1 : String(x) > String(y) ? 1 : 0);
              out = [...out].sort((a, b) => cmp(a[col], b[col]) * (asc ? 1 : -1));
            }
            out = out.slice(0, max).map((r) => structuredClone(r));
            const e = err(`select:${table}`);
            return Promise.resolve(e ? { data: null, error: e } : { data: out, error: null });
          };
          const q: SelectQuery = {
            eq(c, v) {
              filters.push([c, v]);
              return q;
            },
            gte(c, v) {
              atLeast.push([c, v]);
              return q;
            },
            order(c, o) {
              order = { col: c, asc: o?.ascending ?? true };
              return q;
            },
            limit(n) {
              max = n;
              return q;
            },
            then(ok, ko) {
              return run().then(ok, ko);
            },
          };
          return q;
        },
        async insert(row) {
          calls.push({ op: 'insert', table, row });
          const e = err(`insert:${table}`);
          if (!e) rows.push(structuredClone(row));
          return { error: e };
        },
        update(row) {
          return filtered('update', (match) => {
            for (const r of rows) if (match(r)) Object.assign(r, structuredClone(row));
          }, row);
        },
        delete() {
          return filtered('delete', (match) => {
            tables[table] = (tables[table] ?? []).filter((r) => !match(r));
          });
        },
      };
    },
    async rpc(fn, args) {
      calls.push({ op: 'rpc', fn, args });
      const e = err(`rpc:${fn}`);
      return e ? { data: null, error: e } : { data: rpcData[fn] ?? null, error: null };
    },
  };
  return { db, calls, tables };
}

