export type EventStatus = 'sent' | 'failed' | 'pending' | 'skipped' | 'none';

/** Resume as entregas de um evento: falha > fila > enviado > ignorado; sem entregas = 'none'. */
export function deliveryStatus(statuses: string[]): EventStatus {
  if (statuses.length === 0) return 'none';
  if (statuses.some((s) => s === 'failed' || s === 'expired')) return 'failed';
  if (statuses.some((s) => s === 'pending')) return 'pending';
  if (statuses.some((s) => s === 'sent')) return 'sent';
  return 'skipped';
}
