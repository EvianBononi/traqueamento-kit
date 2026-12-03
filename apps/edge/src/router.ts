import { createDb } from './db';
import type { Db } from './db';
import { normalizeHostname, resolveClient } from './clients';
import { handleCollect } from './collect';
import { dispatchNow } from './dispatch';
import type { Env } from './env';
import { enrichAndQueue } from './identity';
import { handleWebhook } from './webhook';

export type RouteDeps = { db?: Db; now?: () => number };

function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

async function preflight(req: Request, env: Env, deps: RouteDeps, host: string): Promise<Response> {
  const origin = req.headers.get('origin');
  if (!origin) return text('forbidden', 403);
  const db = deps.db ?? createDb(env);
  const client = await resolveClient(host, db, (deps.now ?? Date.now)());
  if (!client || !client.allowed_origins.includes(origin)) return text('forbidden', 403);
  return new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
      'access-control-allow-credentials': 'true',
      'access-control-max-age': '86400',
      vary: 'Origin',
    },
  });
}

export async function route(req: Request, env: Env, ctx: ExecutionContext, deps: RouteDeps = {}): Promise<Response> {
  const url = new URL(req.url);
  const host = normalizeHostname(url.hostname);
  if (url.pathname === '/health' && req.method === 'GET') return text('ok', 200);
  if (url.pathname === '/c') {
    if (req.method === 'OPTIONS') return preflight(req, env, deps, host);
    if (req.method === 'POST') {
      return handleCollect(req, env, ctx, {
        db: deps.db ?? createDb(env),
        now: deps.now ?? Date.now,
        enrichAndQueue,
        dispatchNow: (db, ids, e, nowMs, budget) => dispatchNow(db, ids, e, nowMs, budget),
      });
    }
  }
  const wh = /^\/w\/(hotmart|kiwify|ghl)\/([^/]+)\/?$/.exec(url.pathname);
  if (wh) {
    return handleWebhook(req, env, ctx, wh[1] as 'hotmart' | 'kiwify' | 'ghl', wh[2] ?? '', {
      db: deps.db ?? createDb(env),
      now: deps.now ?? Date.now,
      dispatchNow: (db, ids, e, nowMs, budget) => dispatchNow(db, ids, e, nowMs, budget),
    });
  }
  return text('not found', 404);
}
