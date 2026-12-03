begin;
select plan(8);

select has_table('public', 'ai_analyses', 'tabela ai_analyses existe');
select ok((select relrowsecurity from pg_class where oid = 'public.ai_analyses'::regclass), 'RLS ligada');

insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000c1');
insert into public.app_members (user_id) values ('00000000-0000-0000-0000-0000000000c1');
insert into public.clients (id, name, slug) values ('00000000-0000-0000-0000-0000000000c2', 'IA', 'ia-analises');
insert into public.ai_analyses (client_id, page_url, source, result)
  values ('00000000-0000-0000-0000-0000000000c2', 'https://x.test/lp', 'pagina', '{"url":"https://x.test/lp"}');

select throws_ok(
  $$insert into public.ai_analyses (client_id, page_url, source, result) values ('00000000-0000-0000-0000-0000000000c2', 'https://x.test/', 'outra', '{}')$$,
  '23514', null, 'origem fora da lista é recusada');

set local role anon;
select is((select count(*) from public.ai_analyses), 0::bigint, 'anon não vê análises');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000ff","role":"authenticated"}';
select is((select count(*) from public.ai_analyses), 0::bigint, 'quem não é membro não vê análises');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*) from public.ai_analyses), 1::bigint, 'membro vê as análises');

set local role service_role;
select is((select count(*) from public.ai_analyses), 1::bigint, 'service_role (painel) vê as análises');

reset role;
delete from public.clients where id = '00000000-0000-0000-0000-0000000000c2';
select is((select count(*) from public.ai_analyses where client_id = '00000000-0000-0000-0000-0000000000c2'), 0::bigint, 'excluir o cliente apaga as análises');

select * from finish();
rollback;
