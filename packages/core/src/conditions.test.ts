import { describe, expect, it } from 'vitest';
import type { Condition } from './config';
import { MAX_URL, locationOf, matchConditions, matchDefinition } from './conditions';
import * as core from './index';

const loc = { href: 'https://www.cliente.com.br/inscricao/turma-1?utm_source=fb', pathname: '/inscricao/turma-1' };
const c = (op: Condition['op'], value: string, field: Condition['field'] = 'page_path'): Condition => ({ field, op, value });

describe('matchConditions', () => {
  it('condition_ops', () => {
    expect(matchConditions([c('contains', '/inscricao')], loc)).toBe(true);
    expect(matchConditions([c('contains', '/obrigado')], loc)).toBe(false);
    expect(matchConditions([c('not_contains', '/obrigado')], loc)).toBe(true);
    expect(matchConditions([c('not_contains', 'turma')], loc)).toBe(false);
    expect(matchConditions([c('equals', '/inscricao/turma-1')], loc)).toBe(true);
    expect(matchConditions([c('equals', '/inscricao')], loc)).toBe(false);
    expect(matchConditions([c('starts_with', '/inscricao')], loc)).toBe(true);
    expect(matchConditions([c('starts_with', '/turma')], loc)).toBe(false);
    expect(matchConditions([c('regex', '^/inscricao/turma-\\d+$')], loc)).toBe(true);
    expect(matchConditions([c('regex', '^/obrigado')], loc)).toBe(false);
    expect(() => matchConditions([c('regex', '(')], loc)).not.toThrow();
    expect(matchConditions([c('regex', '(')], loc)).toBe(false);
  });

  it('uses_href_for_page_url', () => {
    expect(matchConditions([c('contains', 'utm_source=fb', 'page_url')], loc)).toBe(true);
    expect(matchConditions([c('contains', 'utm_source=fb', 'page_path')], loc)).toBe(false);
  });

  it('all_conditions_must_match_and_empty_matches', () => {
    expect(matchConditions([], loc)).toBe(true);
    expect(matchConditions([c('contains', '/inscricao'), c('contains', 'turma-1')], loc)).toBe(true);
    expect(matchConditions([c('contains', '/inscricao'), c('contains', 'turma-2')], loc)).toBe(false);
  });

  it('url_without_path_or_query_still_matches', () => {
    const root = { href: 'https://www.cliente.com.br/', pathname: '/' };
    expect(matchConditions([c('equals', '/')], root)).toBe(true);
    expect(matchConditions([c('contains', '/inscricao')], root)).toBe(false);
  });

  it('is_reexported_from_the_package_index', () => {
    expect(core.matchConditions).toBe(matchConditions);
  });
});

describe('matchDefinition', () => {
  it('exclusao_vence_se_qualquer_uma_casar', () => {
    expect(matchDefinition({ conditions: [] }, loc)).toBe(true);
    expect(matchDefinition({ conditions: [c('contains', '/inscricao')], exclude_conditions: [] }, loc)).toBe(true);
    expect(matchDefinition({ conditions: [], exclude_conditions: [c('contains', '/obrigado'), c('contains', 'turma-1')] }, loc)).toBe(false);
    expect(matchDefinition({ conditions: [], exclude_conditions: [c('contains', '/obrigado')] }, loc)).toBe(true);
    expect(matchDefinition({ conditions: [c('contains', '/x')], exclude_conditions: [] }, loc)).toBe(false);
    expect(matchDefinition({ conditions: [], exclude_conditions: [c('regex', '(')] }, loc)).toBe(true);
  });

  it('is_reexported_from_the_package_index', () => {
    expect(core.matchDefinition).toBe(matchDefinition);
  });
});

describe('config: gatilhos novos, exclusões e meta.custom', () => {
  const ev = (trigger: unknown, meta: unknown = { enabled: true, event_name: 'Agendar', custom: true }) => ({
    key: 'k',
    label: 'K',
    kind: 'standard',
    trigger,
    conditions: [],
    exclude_conditions: [c('contains', '/cadastro-obrigado', 'page_url')],
    destinations: { meta },
  });
  const cfg = (trigger: unknown, meta?: unknown) => ({ version: 1, client_id: 'x', default_ddi: '55', events: [ev(trigger, meta)] });
  const ok = (trigger: unknown, meta?: unknown) => core.publishedConfigSchema.safeParse(cfg(trigger, meta)).success;

  it('aceita datalayer_event, element_click, várias page_view e meta.custom', () => {
    expect(ok({ type: 'datalayer_event', event: 'lead_enviado' })).toBe(true);
    expect(ok({ type: 'datalayer_event', event: 'x', event_id_key: 'eid' })).toBe(true);
    expect(ok({ type: 'element_click', selector: '.btn-agendar' })).toBe(true);
    expect(ok({ type: 'page_view' }, { enabled: true, event_name: 'PageView' })).toBe(true);
    const two = { version: 1, client_id: 'x', default_ddi: '55', events: [ev({ type: 'page_view' }), { ...ev({ type: 'page_view' }), key: 'typ' }] };
    expect(core.publishedConfigSchema.safeParse(two).success).toBe(true);
  });

  it('recusa gatilho vazio ou exclusão inválida', () => {
    expect(ok({ type: 'datalayer_event', event: '' })).toBe(false);
    expect(ok({ type: 'element_click', selector: '' })).toBe(false);
    expect(ok({ type: 'element_click', selector: '.a' }, { enabled: true, event_name: 'X', custom: 'sim' })).toBe(false);
    const bad = { ...cfg({ type: 'page_view' }), events: [{ ...ev({ type: 'page_view' }), exclude_conditions: [c('regex', '(')] }] };
    expect(core.publishedConfigSchema.safeParse(bad).success).toBe(false);
  });
});

describe('locationOf', () => {
  it('corta em 2048 como o motor e lê o caminho; URL inválida fica sem caminho', () => {
    const long = 'https://www.cliente.com.br/lp?x=' + 'a'.repeat(3000) + '&fim=1';
    const l = locationOf(long);
    expect(l.href).toHaveLength(MAX_URL);
    expect(l.pathname).toBe('/lp');
    expect(matchDefinition({ conditions: [], exclude_conditions: [c('contains', 'fim=1', 'page_url')] }, l)).toBe(true);
    expect(locationOf('nao é url')).toEqual({ href: 'nao é url', pathname: '' });
  });
});
