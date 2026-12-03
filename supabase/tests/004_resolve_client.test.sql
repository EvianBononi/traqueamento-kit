begin;
select plan(12);

insert into public.clients (id, name, slug, default_ddi, published_version) values
  ('00000000-0000-0000-0000-0000000000c1', 'Um', 'rc-um', '351', 2),
  ('00000000-0000-0000-0000-0000000000c2', 'Dois', 'rc-dois', '55', null);
insert into public.client_hostnames (hostname, client_id, mode, allowed_origins) values
  ('t.rc-um.test', '00000000-0000-0000-0000-0000000000c1', 'completo', array['https://www.rc-um.test']),
  ('t.rc-dois.test', '00000000-0000-0000-0000-0000000000c2', 'cname', array['https://www.rc-dois.test']);
insert into public.config_versions (client_id, version, config) values
  ('00000000-0000-0000-0000-0000000000c1', 1, '{"version":1}'),
  ('00000000-0000-0000-0000-0000000000c1', 2, '{"version":2}');
insert into public.destinations (id, client_id, kind, label, public_config, enabled) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1', 'meta', 'Meta', '{"pixel_id":"1"}', true),
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000c1', 'ga4', 'GA4', '{}', false),
  ('00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-0000000000c2', 'meta', 'Meta 2', '{"pixel_id":"2"}', true);

set local role anon;
select throws_ok($$select * from public.tk_resolve_client('t.rc-um.test')$$, '42501', null, 'anon negado');
set local role authenticated;
select throws_ok($$select * from public.tk_resolve_client('t.rc-um.test')$$, '42501', null, 'authenticated negado');

set local role service_role;
create temp table resolved as select * from public.tk_resolve_client('t.rc-um.test');
create temp table resolved_unpublished as select * from public.tk_resolve_client('t.rc-dois.test');
create temp table resolved_unknown as select * from public.tk_resolve_client('t.nada.test');
reset role;

select is((select count(*) from resolved), 1::bigint, 'uma linha para o hostname cadastrado');
select is(
  (select hostname || '|' || mode || '|' || client_id::text || '|' || default_ddi from resolved),
  't.rc-um.test|completo|00000000-0000-0000-0000-0000000000c1|351', 'hostname, modo, cliente e DDI');
select is((select allowed_origins from resolved), array['https://www.rc-um.test'], 'origens permitidas');
select is((select config from resolved), '{"version":2}'::jsonb, 'config da versão publicada (não a mais antiga)');
select is((select jsonb_array_length(destinations) from resolved), 1, 'só destinos habilitados do próprio cliente');
select is(
  (select destinations->0 from resolved),
  '{"id":"00000000-0000-0000-0000-0000000000d1","kind":"meta","public_config":{"pixel_id":"1"}}'::jsonb,
  'destino com id, kind e public_config');
select is((select count(*) from resolved_unpublished), 1::bigint, 'cliente sem versão publicada ainda volta');
select is((select config from resolved_unpublished), null, 'sem versão publicada: config nula');
select is(
  (select destinations->0->>'id' from resolved_unpublished),
  '00000000-0000-0000-0000-0000000000d3', 'destinos de um cliente nunca aparecem no outro');
select is((select count(*) from resolved_unknown), 0::bigint, 'hostname desconhecido não devolve nada');

select * from finish();
rollback;
