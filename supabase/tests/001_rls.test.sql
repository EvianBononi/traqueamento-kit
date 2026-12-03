begin;
select plan(8);

-- Dados semeados como superusuário (ignora RLS)
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000b2');
insert into public.app_members (user_id) values ('00000000-0000-0000-0000-0000000000a1');
insert into public.clients (name, slug) values ('Cliente Um', 'um'), ('Cliente Dois', 'dois');

-- anon: nada visível e escrita negada
set local role anon;
select is((select count(*) from public.clients), 0::bigint, 'anon não vê clientes');
select throws_ok(
  $$insert into public.clients (name, slug) values ('X', 'x')$$,
  '42501', null, 'anon não consegue inserir cliente');

-- authenticated sem linha em app_members
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select is((select count(*) from public.clients), 0::bigint, 'não-membro não vê clientes');
select throws_ok(
  $$insert into public.clients (name, slug) values ('Y', 'y')$$,
  '42501', null, 'não-membro não consegue inserir cliente');

-- membro
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
-- Conta só os slugs deste teste: o banco local pode ter outros clientes (smoke test).
select is((select count(*) from public.clients where slug in ('um', 'dois')), 2::bigint, 'membro vê os 2 clientes');
select lives_ok(
  $$insert into public.clients (name, slug) values ('Z', 'z')$$,
  'membro consegue inserir cliente');

-- RLS ligada em todas as tabelas de public
reset role;
select is(
  (select count(*) from pg_tables
    where schemaname = 'public' and rowsecurity
      and tablename in ('app_members','clients','client_hostnames','destinations',
        'config_versions','visitors','identities','events','deliveries')),
  9::bigint, 'as 9 tabelas existem em public e todas têm RLS ligada');
select is(
  (select count(*) from pg_tables where schemaname = 'public' and not rowsecurity),
  0::bigint, 'nenhuma tabela de public está sem RLS');

select * from finish();
rollback;
