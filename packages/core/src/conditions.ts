/**
 * Condições de URL das definições de evento. Puro e sem zod (só tipos): usado no navegador (`s.js`, via
 * `@tk/core/conditions`) e no servidor, para Pixel e CAPI decidirem igual (senão a desduplicação quebra).
 */
import type { Condition } from './config';

export type ConditionLocation = { href: string; pathname: string };

/** Tamanho máximo da URL do evento (o motor recusa acima disso; o navegador corta antes de enviar). */
export const MAX_URL = 2048;

/**
 * `href`/`pathname` da URL do evento, cortada em `MAX_URL` como vai ao motor: navegador e servidor avaliam
 * condições e exclusões sobre a mesma URL. URL inválida: sem caminho.
 */
export function locationOf(url: string): ConditionLocation {
  const href = url.slice(0, MAX_URL);
  try {
    return { href, pathname: new URL(href).pathname };
  } catch {
    return { href, pathname: '' };
  }
}

function matchOne(c: Condition, loc: ConditionLocation): boolean {
  const subject = c.field === 'page_url' ? loc.href : loc.pathname;
  switch (c.op) {
    case 'contains':
      return subject.includes(c.value);
    case 'not_contains':
      return !subject.includes(c.value);
    case 'equals':
      return subject === c.value;
    case 'starts_with':
      return subject.startsWith(c.value);
    case 'regex':
      try {
        return new RegExp(c.value).test(subject);
      } catch {
        return false;
      }
    default:
      return false;
  }
}

/** Todas as condições precisam casar (E). Lista vazia casa sempre. */
export function matchConditions(conds: readonly Condition[], loc: ConditionLocation): boolean {
  return conds.every((c) => matchOne(c, loc));
}

/**
 * A definição vale nesta página: todas as `conditions` casam e nenhuma `exclude_conditions` casa.
 * Navegador e servidor usam esta mesma regra.
 */
export function matchDefinition(
  def: { conditions: readonly Condition[]; exclude_conditions?: readonly Condition[] | undefined },
  loc: ConditionLocation,
): boolean {
  return matchConditions(def.conditions, loc) && !(def.exclude_conditions ?? []).some((c) => matchOne(c, loc));
}
