/** Ignora o mesmo acionador repetido em menos de 2 s (duplo clique, reenvio do formulário). */
const WINDOW_MS = 2000;
const lastFired = new Map<string, number>();

export function shouldFire(key: string, nowMs: number): boolean {
  const last = lastFired.get(key);
  if (last !== undefined && nowMs - last < WINDOW_MS) return false;
  lastFired.set(key, nowMs);
  return true;
}
