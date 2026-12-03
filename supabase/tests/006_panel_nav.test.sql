begin;
select plan(16);

insert into public.clients (id, name, slug, published_version) values
  ('00000000-0000-0000-0000-0000000000a2', 'Bravo', 'pn-bravo', 2),
  ('00000000-0000-0000-0000-0000000000a1', 'Alfa', 'pn-alfa', null);
insert into public.client_hostnames (hostname, client_id, mode, allowed_origins) values
  ('t.bravo.test', '00000000-0000-0000-0000-0000000000a2', 'cname', '{https://bravo.test}');
insert into public.destinations (id, client_id, kind, label, public_config, enabled) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000a2', 'meta', 'Meta', '{"pixel_id":"1234567890","token_hint":"EAA…1"}', true),
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000a2', 'ga4', 'GA4', '{"measurement_id":"G-X"}', true);
insert into public.events (client_id, event_id, event_name, event_time, source, is_navigation, created_at) values
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000e1', 'page_view', now(), 'web', true, now() - interval '2 minutes'),
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000e2', 'lead', now(), 'web', false, now() - interval '1 minute');
insert into public.deliveries (client_id, event_id, destination_id, platform_event_name, status) values
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000d1', 'PageView', 'failed'),
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000d1', 'Lead', 'sent'),
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000d2', 'generate_lead', 'pending');

select ok((select prosecdef from pg_proc where oid = 'public.tk_panel_nav()'::regprocedure), 'security definer');
select ok((select proconfig @> array['search_path=""'] from pg_proc where oid = 'public.tk_panel_nav()'::regprocedure), 'search_path vazio');

set local role anon;
select throws_ok($$select * from public.tk_panel_nav()$$, '42501', null, 'anon negado');
set local role authenticated;
select throws_ok($$select * from public.tk_panel_nav()$$, '42501', null, 'authenticated negado');

set local role service_role;
create temp table nav as select * from public.tk_panel_nav();
create temp table nav_order as select array_agg(name order by ord) as names
  from (select name, row_number() over () as ord from public.tk_panel_nav() where id in
        ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2')) s;
reset role;

select is((select names from nav_order), array['Alfa', 'Bravo'], 'ordenado pelo nome');

-- Cliente com eventos: o último (pelo created_at) e os status das entregas dele.
select is((select last_event_name from nav where id = '00000000-0000-0000-0000-0000000000a2'), 'lead', 'último evento do cliente');
select ok((select last_event_time from nav where id = '00000000-0000-0000-0000-0000000000a2') > now() - interval '90 seconds', 'hora do último evento');
select is(
  (select array(select unnest(last_statuses) order by 1) from nav where id = '00000000-0000-0000-0000-0000000000a2'),
  array['pending', 'sent'],
  'só as entregas do último evento');
select is((select published_version from nav where id = '00000000-0000-0000-0000-0000000000a2'), 2, 'versão publicada');
select is(
  (select client_hostnames from nav where id = '00000000-0000-0000-0000-0000000000a2'),
  '[{"hostname":"t.bravo.test","mode":"cname"}]'::jsonb,
  'hostname e modo');
select is(
  (select destinations from nav where id = '00000000-0000-0000-0000-0000000000a2'),
  '[{"kind":"meta","public_config":{"pixel_id":"1234567890","token_hint":"EAA…1"}}]'::jsonb,
  'só o destino da Meta');

-- Cliente sem eventos, hostname ou destinos.
select is((select last_event_name from nav where id = '00000000-0000-0000-0000-0000000000a1'), null, 'sem eventos: sem nome');
select is((select last_event_time from nav where id = '00000000-0000-0000-0000-0000000000a1'), null, 'sem eventos: sem hora');
select is((select last_statuses from nav where id = '00000000-0000-0000-0000-0000000000a1'), null, 'sem eventos: sem status');
select is((select client_hostnames from nav where id = '00000000-0000-0000-0000-0000000000a1'), '[]'::jsonb, 'sem hostname: lista vazia');

-- Evento sem entrega: lista vazia (o painel mostra "sem entrega").
insert into public.events (client_id, event_id, event_name, event_time, source, is_navigation, created_at) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e3', 'page_view', now(), 'web', true, now());
set local role service_role;
create temp table nav2 as select * from public.tk_panel_nav() where id = '00000000-0000-0000-0000-0000000000a1';
reset role;
select is((select last_statuses from nav2), '{}'::text[], 'evento sem entregas: lista vazia');

select * from finish();
rollback;
