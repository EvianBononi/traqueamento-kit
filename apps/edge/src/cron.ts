import { claimDeliveries, dispatchClaimed, SubrequestBudget } from './dispatch';
import type { DispatchDeps } from './dispatch';
import type { Db } from './db';
import type { Env } from './env';

export type CronOptions = { deps?: DispatchDeps; budget?: SubrequestBudget; now?: () => number };

/**
 * Reenvia entregas `pending` vencidas, mais antigas primeiro. Uma chamada reserva o lote que cabe no orçamento
 * de subrequisições (45 → 14 entregas); o resto fica para a próxima execução (a cada minuto).
 * `processed` = entregas que chegaram a um resultado gravado (enviada, agendada, falha, expirada ou ignorada).
 */
export async function runCron(db: Db, env: Env, nowMs: number, opts: CronOptions = {}): Promise<{ processed: number }> {
  try {
    const budget = opts.budget ?? new SubrequestBudget();
    const claimed = await claimDeliveries(db, null, Number.MAX_SAFE_INTEGER, nowMs, budget);
    const processed = await dispatchClaimed(db, claimed, env, opts.now ?? (() => nowMs), budget, opts.deps);
    return { processed };
  } catch {
    console.error('cron: failed');
    return { processed: 0 };
  }
}
