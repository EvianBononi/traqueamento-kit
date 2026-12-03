import type { Env } from './env';
import { runCron } from './cron';
import { createDb } from './db';
import { route } from './router';

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return await route(req, env, ctx);
    } catch {
      console.error('route_failed'); // código fixo: sem detalhes nem dados nos logs/resposta
      return new Response('error', { status: 500 });
    }
  },
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runCron(createDb(env), env, Date.now(), { now: Date.now }));
  },
};
