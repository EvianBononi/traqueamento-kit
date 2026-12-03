begin;
select plan(11);

insert into public.clients (id, name, slug, published_version) values
  ('00000000-0000-0000-0000-0000000000d1', 'Auto', 'st-auto', 1),
  ('00000000-0000-0000-0000-0000000000d2', 'Comum', 'st-auto-comum', 1);
insert into public.config_versions (client_id, version, config) values
  ('00000000-0000-0000-0000-0000000000d1', 1, '{"v":1}'),
  ('00000000-0000-0000-0000-0000000000d2', 1, '{"v":2}');

-- Dois sites do mesmo cliente no automático, cada um com as suas origens; outro cliente com hostname comum.
select lives_ok(
  $$insert into public.client_hostnames (hostname, client_id, mode, allowed_origins) values
    ('abc123def456@auto', '00000000-0000-0000-0000-0000000000d1', 'sem_dns', '{https://a.test}'),
    ('zzz999yyy888@auto', '00000000-0000-0000-0000-0000000000d1', 'sem_dns', '{https://b.test}'),
    ('t.comum.test', '00000000-0000-0000-0000-0000000000d2', 'completo', '{https://comum.test}')$$,
  'sites automáticos e hostname comum convivem');

select throws_ok(
  $$insert into public.client_hostnames (hostname, client_id, mode, allowed_origins)
    values ('aaa111bbb222@auto', '00000000-0000-0000-0000-0000000000d1', 'completo', '{}')$$,
  '23514', null, 'automático só em modo Sem DNS');
select throws_ok(
  $$insert into public.client_hostnames (hostname, client_id, mode, allowed_origins)
    values ('ABC@auto', '00000000-0000-0000-0000-0000000000d1', 'sem_dns', '{}')$$,
  '23514', null, 'chave fora do formato recusada');
select throws_ok(
  $$insert into public.client_hostnames (hostname, client_id, mode, allowed_origins)
    values ('x@t.cliente.test', '00000000-0000-0000-0000-0000000000d1', 'sem_dns', '{}')$$,
  '23514', null, '@ fora do formato automático recusado');
select throws_ok(
  $$update public.client_hostnames set mode = 'completo' where hostname = 'abc123def456@auto'$$,
  '23514', null, 'automático não vira Completo por update');
select throws_ok(
  $$insert into public.client_hostnames (hostname, client_id, mode, allowed_origins)
    values ('abc123def456@auto', '00000000-0000-0000-0000-0000000000d2', 'sem_dns', '{}')$$,
  '23505', null, 'chave única entre todos os clientes');

set local role service_role;
select results_eq(
  $$select client_id, mode, allowed_origins from public.tk_resolve_client('abc123def456@auto')$$,
  $$values ('00000000-0000-0000-0000-0000000000d1'::uuid, 'sem_dns'::text, '{https://a.test}'::text[])$$,
  'resolve o site automático pela chave');
select results_eq(
  $$select client_id, allowed_origins from public.tk_resolve_client('zzz999yyy888@auto')$$,
  $$values ('00000000-0000-0000-0000-0000000000d1'::uuid, '{https://b.test}'::text[])$$,
  'segundo site do mesmo cliente: as origens dele');
select results_eq(
  $$select client_id, mode from public.tk_resolve_client('t.comum.test')$$,
  $$values ('00000000-0000-0000-0000-0000000000d2'::uuid, 'completo'::text)$$,
  'hostname comum resolve como antes');
select is_empty($$select 1 from public.tk_resolve_client('naoexiste000@auto')$$, 'chave inexistente: nenhuma linha');
reset role;

-- Trocar endereço: automático -> Completo (linha nova com replaces) funciona como para qualquer site.
select lives_ok(
  $$insert into public.client_hostnames (hostname, client_id, mode, allowed_origins, replaces)
    values ('t.a.test', '00000000-0000-0000-0000-0000000000d1', 'completo', '{https://a.test}', 'abc123def456@auto')$$,
  'troca de automático para Completo');

select * from finish();
rollback;
