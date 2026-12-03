import { createClient } from '@supabase/supabase-js';
import type { Env } from './env';

export type DbError = { message: string };
export type DbResult<T> = { data: T | null; error: DbError | null };
export type Row = Record<string, unknown>;

/** Consulta filtrável; resolve sempre para uma lista de linhas. */
export interface DbQuery extends PromiseLike<DbResult<Row[]>> {
  eq(column: string, value: string | number | boolean): DbQuery;
  /** `column <= value` */
  lte(column: string, value: string | number): DbQuery;
  order(column: string, options?: { ascending?: boolean }): DbQuery;
  limit(count: number): DbQuery;
  /** Depois de `update`, devolve as linhas alteradas (vazio = nenhuma linha casou com os filtros). */
  select(columns: string): DbQuery;
}

export type UpsertOptions = { onConflict?: string; ignoreDuplicates?: boolean };

/** Escrita (upsert); `.select()` devolve as linhas gravadas (com `ignoreDuplicates`, só as inseridas). */
export interface DbWrite extends PromiseLike<DbResult<Row[]>> {
  select(columns: string): PromiseLike<DbResult<Row[]>>;
}

export interface DbTable {
  select(columns: string): DbQuery;
  /** `ignoreDuplicates: true` = `insert ... on conflict (onConflict) do nothing`. */
  upsert(values: Row | Row[], options?: UpsertOptions): DbWrite;
  /** Filtrar com `.eq()` antes de aguardar. */
  update(values: Row): DbQuery;
}

/** Subconjunto mínimo do Supabase usado pelo motor (injetável nos testes). */
export interface Db {
  from(table: string): DbTable;
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<DbResult<unknown>>;
}

export function createDb(env: Env): Db {
  const client = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY, {
    auth: { persistSession: false },
  });
  return client as unknown as Db;
}
