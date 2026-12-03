begin;
select plan(4);

select has_column('public', 'client_hostnames', 'created_at', 'client_hostnames tem created_at');
select col_not_null('public', 'client_hostnames', 'created_at', 'created_at obrigatório');

insert into public.clients (id, name, slug) values ('00000000-0000-0000-0000-0000000000b1', 'Sites', 'st-sites');
-- O principal é o mais antigo, mesmo com nome que viria depois na ordem alfabética.
insert into public.client_hostnames (hostname, client_id, mode, allowed_origins, created_at) values
  ('t.zeta.test', '00000000-0000-0000-0000-0000000000b1', 'completo', '{https://zeta.test}', now() - interval '1 day'),
  ('t.alfa.test', '00000000-0000-0000-0000-0000000000b1', 'sem_dns', '{https://alfa.test}', now());

set local role service_role;
create temp table nav as select * from public.tk_panel_nav() where id = '00000000-0000-0000-0000-0000000000b1';
reset role;
select is(
  (select client_hostnames from nav),
  '[{"hostname":"t.zeta.test","mode":"completo"},{"hostname":"t.alfa.test","mode":"sem_dns"}]'::jsonb,
  'hostnames do cliente com o principal (mais antigo) primeiro');

-- Sem created_at informado: a linha nova recebe a hora atual.
insert into public.client_hostnames (hostname, client_id, mode, allowed_origins) values
  ('t.beta.test', '00000000-0000-0000-0000-0000000000b1', 'completo', '{https://beta.test}');
select ok((select created_at from public.client_hostnames where hostname = 't.beta.test') is not null, 'created_at padrão');

select * from finish();
rollback;
