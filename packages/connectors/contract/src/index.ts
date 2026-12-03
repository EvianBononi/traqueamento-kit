import type { CanonicalEvent } from '@tk/core';

export type CredentialField = {
  key: string;
  label: string;
  secret: boolean;
  optional?: boolean;
  help?: string;
  pattern?: string;
};

export type ServerRequest = { url: string; init: RequestInit };

/** `sent` = aceito; `retry` = tentar de novo mais tarde; `failed` = erro definitivo. */
export type Outcome = 'sent' | 'retry' | 'failed';

/** Contrato que todo destino (Meta, GA4, Google Ads...) implementa; o motor não conhece plataformas. */
export interface Connector {
  kind: 'meta' | 'ga4' | 'google_ads';
  credentialFields: CredentialField[];
  /** idade máxima do evento aceita pela plataforma, em segundos */
  maxEventAgeSec: number;
  /** `null` = evento sem requisição para este destino (vira `skipped`). */
  buildServerRequest(
    ev: CanonicalEvent,
    mapping: { event_name: string },
    pub: Record<string, unknown>,
    secret: string,
  ): ServerRequest | null;
  classify(status: number, body: string): Outcome;
  browserConfig(pub: Record<string, unknown>): Record<string, unknown>;
}

/** Espera antes de cada reenvio: 1 min, 5 min, 30 min, 2 h, 6 h, 24 h. */
export const BACKOFF_SEC = [60, 300, 1800, 7200, 21600, 86400];

/** Instante (ms) do próximo reenvio depois de `attempts` reenvios já agendados; `null` depois da 6ª espera. */
export function nextAttemptAt(attempts: number, nowMs: number): number | null {
  const wait = BACKOFF_SEC[attempts];
  return wait === undefined ? null : nowMs + wait * 1000;
}
