/**
 * Regras de cadastro e gestão de clientes do traqueamento, usadas pelo painel (apps/panel).
 * Sem E/S própria: o cliente do Supabase (service_role) é sempre injetado, o que permite
 * testar com um banco falso.
 */
export * from './validate';
export * from './register';
export * from './manage';
export * from './platforms';
export * from './connection';
export * from './webhooks';
export * from './event-editor';
export * from './ia';
export * from './sites';
