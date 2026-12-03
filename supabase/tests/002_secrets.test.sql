begin;
select plan(12);

insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000a1');
insert into public.app_members (user_id) values ('00000000-0000-0000-0000-0000000000a1');
insert into public.clients (id, name, slug) values ('00000000-0000-0000-0000-0000000000c1', 'Cliente', 'c');
insert into public.destinations (id, client_id, kind, label)
values ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1', 'meta', 'Meta');
select vault.create_secret('segredo-alheio', 'outro_segredo') as other_id \gset

set local role anon;
select throws_ok(
  $$select public.tk_get_destination_secret('00000000-0000-0000-0000-0000000000d1')$$,
  '42501', null, 'anon não lê segredo');
select throws_ok(
  $$select public.tk_set_destination_secret('00000000-0000-0000-0000-0000000000d1', 'x')$$,
  '42501', null, 'anon não grava segredo');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select throws_ok(
  $$select public.tk_get_destination_secret('00000000-0000-0000-0000-0000000000d1')$$,
  '42501', null, 'authenticated não lê segredo');
select throws_ok(
  $$select public.tk_set_destination_secret('00000000-0000-0000-0000-0000000000d1', 'x')$$,
  '42501', null, 'authenticated não grava segredo');

set local role service_role;
select lives_ok(
  $$select public.tk_set_destination_secret('00000000-0000-0000-0000-0000000000d1', 'tok-123')$$,
  'service_role grava segredo');
select is(public.tk_get_destination_secret('00000000-0000-0000-0000-0000000000d1'),
  'tok-123', 'service_role lê o segredo gravado');

reset role;
select secret_id as first_id from public.destinations
  where id = '00000000-0000-0000-0000-0000000000d1' \gset

set local role service_role;
select public.tk_set_destination_secret('00000000-0000-0000-0000-0000000000d1', 'tok-456');
select is(public.tk_get_destination_secret('00000000-0000-0000-0000-0000000000d1'),
  'tok-456', 'regravar atualiza o segredo');

reset role;
select is(
  (select secret_id::text from public.destinations where id = '00000000-0000-0000-0000-0000000000d1'),
  :'first_id', 'secret_id não muda após a segunda gravação');
select is(
  (select count(*) from vault.secrets where name = 'tk_dest_00000000-0000-0000-0000-0000000000d1'),
  1::bigint, 'continua existindo um único segredo no Vault para o destino');

-- Membro aponta secret_id para o segredo de outro: o getter não o devolve e o setter não o sobrescreve
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
update public.destinations set secret_id = :'other_id'
  where id = '00000000-0000-0000-0000-0000000000d1';
set local role service_role;
select is(public.tk_get_destination_secret('00000000-0000-0000-0000-0000000000d1'),
  null, 'secret_id adulterado não faz o getter devolver outro segredo');
select public.tk_set_destination_secret('00000000-0000-0000-0000-0000000000d1', 'tok-789');
reset role;
select is(
  (select decrypted_secret from vault.decrypted_secrets where name = 'outro_segredo'),
  'segredo-alheio', 'o setter não sobrescreve o segredo alheio');

-- Ciclo de vida: apagar o cliente apaga o segredo do destino
delete from public.clients where id = '00000000-0000-0000-0000-0000000000c1';
select is(
  (select count(*) from vault.secrets where name = 'tk_dest_00000000-0000-0000-0000-0000000000d1'),
  0::bigint, 'apagar o cliente apaga o segredo do destino no Vault');

select * from finish();
rollback;
