import type { PublishedConfig } from '@tk/core';

const PREFIX = 'tk_cfg_';

/** Forma mínima para o script usar a configuração (sem zod no navegador). Inválida = ignorada. */
export function isConfig(x: unknown): x is PublishedConfig {
  const events = (x as PublishedConfig | null)?.events;
  return (
    typeof x === 'object' &&
    Array.isArray(events) &&
    events.every((e) => e && typeof e.key === 'string' && e.trigger && typeof e.trigger === 'object' && Array.isArray(e.conditions))
  );
}

export function saveConfig(host: string, cfg: PublishedConfig): void {
  try {
    localStorage.setItem(PREFIX + host, JSON.stringify(cfg));
  } catch {
    // armazenamento bloqueado ou cheio: segue sem cache
  }
}

export function loadConfig(host: string): PublishedConfig | null {
  try {
    const cfg: unknown = JSON.parse(localStorage.getItem(PREFIX + host) ?? 'null');
    return isConfig(cfg) ? cfg : null;
  } catch {
    return null;
  }
}
