begin;
select plan(14);

insert into public.clients (id, name, slug, published_version) values
  ('00000000-0000-0000-0000-0000000000c1', 'Um', 'ka-um', 1),
  ('00000000-0000-0000-0000-0000000000c2', 'Dois', 'ka-dois', null);
insert into public.config_versions (client_id, version, config) values
  ('00000000-0000-0000-0000-0000000000c1', 1, '{"version":1}');
insert into public.destinations (id, client_id, kind, label, public_config, enabled) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1', 'ga4', 'GA4', '{"measurement_id":"G-ABC123"}', true),
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000c1', 'meta', 'Meta', '{}', false);

select has_column('public', 'clients', 'webhook_token', 'clients.webhook_token existe');
select col_not_null('public', 'clients', 'webhook_token', 'webhook_token é obrigatório');
select has_column('public', 'visitors', 'ga_session_id', 'visitors.ga_session_id existe');
select has_column('public', 'visitors', 'last_page_url', 'visitors.last_page_url existe');

select ok(
  (select webhook_token ~ '^[0-9a-f]{36}$' from public.clients where id = '00000000-0000-0000-0000-0000000000c1'),
  'token gerado por padrão: 36 caracteres hex');
select isnt(
  (select webhook_token from public.clients where id = '00000000-0000-0000-0000-0000000000c1'),
  (select webhook_token from public.clients where id = '00000000-0000-0000-0000-0000000000c2'),
  'cada cliente tem um token diferente');
select throws_ok(
  $$update public.clients set webhook_token = (select webhook_token from public.clients where slug = 'ka-um') where slug = 'ka-dois'$$,
  '23505', null, 'token é único');

select webhook_token as tok from public.clients where id = '00000000-0000-0000-0000-0000000000c1' \gset

set local role anon;
select throws_ok($$select * from public.tk_resolve_webhook('x')$$, '42501', null, 'anon negado');
set local role authenticated;
select throws_ok($$select * from public.tk_resolve_webhook('x')$$, '42501', null, 'authenticated negado');

set local role service_role;
create temp table rw as select * from public.tk_resolve_webhook(:'tok');
create temp table rw_unknown as select * from public.tk_resolve_webhook('ffffffffffffffffffffffffffffffffffff');
create temp table rw_short as select * from public.tk_resolve_webhook('');
reset role;

select is((select client_id from rw), '00000000-0000-0000-0000-0000000000c1'::uuid, 'token resolve o cliente');
select is((select config from rw), '{"version":1}'::jsonb, 'config da versão publicada');
select is(
  (select destinations from rw),
  '[{"id":"00000000-0000-0000-0000-0000000000d1","kind":"ga4","public_config":{"measurement_id":"G-ABC123"}}]'::jsonb,
  'só destinos habilitados');
select is((select count(*) from rw_unknown), 0::bigint, 'token desconhecido: nenhuma linha');
select is((select count(*) from rw_short), 0::bigint, 'token vazio: nenhuma linha');

select * from finish();
rollback;
