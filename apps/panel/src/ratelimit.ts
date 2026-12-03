/**
 * Limite de tentativas por chave (ex.: IP e e-mail), em memória do isolate.
 * Janela deslizante; o mapa tem tamanho máximo (descarta as chaves mais antigas).
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly max = 5,
    private readonly windowMs = 10 * 60_000,
    private readonly maxKeys = 10_000,
  ) {}

  get size(): number {
    return this.hits.size;
  }

  private recent(key: string, now: number): number[] {
    return (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
  }

  /** Registra uma tentativa para todas as chaves. false = alguma chave já passou do limite (nada é registrado). */
  hit(keys: string[], now: number): boolean {
    const lists = keys.map((k) => this.recent(k, now));
    if (lists.some((l) => l.length >= this.max)) return false;
    keys.forEach((k, i) => {
      this.hits.delete(k); // reinsere no fim (mais recente)
      this.hits.set(k, [...(lists[i] ?? []), now]);
    });
    while (this.hits.size > this.maxKeys) {
      const oldest = this.hits.keys().next().value;
      if (oldest === undefined) break;
      this.hits.delete(oldest);
    }
    return true;
  }

  reset(key: string): void {
    this.hits.delete(key);
  }
}
