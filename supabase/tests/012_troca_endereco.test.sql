begin;
select plan(17);

select has_column('public', 'client_hostnames', 'replaces', 'client_hostnames tem replaces');

insert into public.clients (id, name, slug) values
  ('00000000-0000-0000-0000-0000000000c1', 'Troca', 'st-troca'),
  ('00000000-0000-0000-0000-0000000000c2', 'Outro', 'st-troca-outro');
insert into public.client_hostnames (hostname, client_id, mode, allowed_origins, created_at) values
  ('t-cli.gestor.test', '00000000-0000-0000-0000-0000000000c1', 'sem_dns', '{https://cli.test}', now() - interval '2 days'),
  ('t.segundo.test', '00000000-0000-0000-0000-0000000000c1', 'completo', '{https://segundo.test}', now() - interval '1 day'),
  ('t.outro.test', '00000000-0000-0000-0000-0000000000c2', 'completo', '{https://outro.test}', now());

-- Endereço novo do principal: entra logo depois do antigo (antes do segundo site).
insert into public.client_hostnames (hostname, client_id, mode, allowed_origins, replaces) values
  ('t.cli.test', '00000000-0000-0000-0000-0000000000c1', 'completo', '{https://cli.test}', 't-cli.gestor.test');
select is(
  (select created_at from public.client_hostnames where hostname = 't.cli.test'),
  (select created_at + interval '1 millisecond' from public.client_hostnames where hostname = 't-cli.gestor.test'),
  'novo endereço herda a ordem do antigo (+1 ms)');

select throws_ok(
  $$insert into public.client_hostnames (hostname, client_id, mode, allowed_origins, replaces)
    values ('t2.cli.test', '00000000-0000-0000-0000-0000000000c1', 'completo', '{}', 't-cli.gestor.test')$$,
  '23505', null, 'só uma troca pendente por site');
select throws_ok(
  $$insert into public.client_hostnames (hostname, client_id, mode, allowed_origins, replaces)
    values ('t.x.test', '00000000-0000-0000-0000-0000000000c2', 'completo', '{}', 't.segundo.test')$$,
  '23503', null, 'não substitui endereço de outro cliente');
select throws_ok(
  $$update public.client_hostnames set replaces = 't.outro.test' where hostname = 't.outro.test'$$,
  '23514', null, 'não substitui a si mesmo');

set local role service_role;
select is(
  (select client_hostnames from public.tk_panel_nav() where id = '00000000-0000-0000-0000-0000000000c1'),
  '[{"hostname":"t-cli.gestor.test","mode":"sem_dns"},{"hostname":"t.cli.test","mode":"completo"},{"hostname":"t.segundo.test","mode":"completo"}]'::jsonb,
  'antigo continua principal; o novo vem logo depois');
reset role;

-- Remover o antigo: o novo vira um site comum e passa a ser o principal.
delete from public.client_hostnames where hostname = 't-cli.gestor.test';
select is((select replaces from public.client_hostnames where hostname = 't.cli.test'), null, 'replaces limpo ao remover o antigo');
set local role service_role;
select is(
  (select client_hostnames -> 0 ->> 'hostname' from public.tk_panel_nav() where id = '00000000-0000-0000-0000-0000000000c1'),
  't.cli.test',
  'o novo é o principal depois da troca');
reset role;

-- Funções atômicas: só service_role executa.
select ok(not has_function_privilege('anon', 'public.tk_finish_site_swap(uuid, text)', 'execute'), 'anon não conclui troca');
select ok(not has_function_privilege('authenticated', 'public.tk_remove_site(uuid, text)', 'execute'), 'authenticated não remove site');

-- Duas abas, cenário 1: "Cancelar troca" (apaga o novo) e depois "Remover endereço antigo": o antigo fica.
insert into public.client_hostnames (hostname, client_id, mode, allowed_origins, replaces) values
  ('t2.segundo.test', '00000000-0000-0000-0000-0000000000c1', 'completo', '{https://segundo.test}', 't.segundo.test');
delete from public.client_hostnames where hostname = 't2.segundo.test' and replaces = 't.segundo.test';
set local role service_role;
select is(public.tk_finish_site_swap('00000000-0000-0000-0000-0000000000c1', 't.segundo.test'), false, 'troca cancelada: concluir não apaga');
reset role;
select ok(exists (select 1 from public.client_hostnames where hostname = 't.segundo.test'), 'o endereço antigo continua');

-- Cenário 2: o principal (t.cli.test) tem troca para t3; concluir; depois "Remover" no novo (agora principal) é recusado.
insert into public.client_hostnames (hostname, client_id, mode, allowed_origins, replaces) values
  ('t3.cli.test', '00000000-0000-0000-0000-0000000000c1', 'completo', '{https://cli.test}', 't.cli.test');
set local role service_role;
select is(public.tk_finish_site_swap('00000000-0000-0000-0000-0000000000c1', 't.cli.test'), true, 'concluir com o novo presente apaga o antigo');
select is(public.tk_remove_site('00000000-0000-0000-0000-0000000000c1', 't3.cli.test'), 'principal', 'o novo virou principal: Remover recusa');
select is(public.tk_remove_site('00000000-0000-0000-0000-0000000000c2', 't.segundo.test'), 'nao_encontrado', 'site de outro cliente');
select is(public.tk_remove_site('00000000-0000-0000-0000-0000000000c1', 't.segundo.test'), 'ok', 'remove site que não é o principal');
reset role;

-- Excluir o cliente com troca pendente apaga tudo.
insert into public.client_hostnames (hostname, client_id, mode, allowed_origins, replaces) values
  ('t4.cli.test', '00000000-0000-0000-0000-0000000000c1', 'completo', '{https://cli.test}', 't3.cli.test');
delete from public.clients where id = '00000000-0000-0000-0000-0000000000c1';
select is((select count(*)::int from public.client_hostnames where client_id = '00000000-0000-0000-0000-0000000000c1'), 0, 'excluir cliente com troca pendente');

select * from finish();
rollback;
