begin;
select plan(12);

insert into public.clients (id, name, slug) values
  ('00000000-0000-0000-0000-0000000000c1', 'Um', 'um'),
  ('00000000-0000-0000-0000-0000000000c2', 'Dois', 'dois');
insert into public.destinations (id, client_id, kind, label, public_config, enabled)
values ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1', 'meta', 'Meta', '{"pixel_id":"1"}', true);
insert into public.events (client_id, event_id, event_name, event_time, source, is_navigation, payload)
values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1', 'lead', '2026-11-18T11:00:00Z', 'web', false, '{"event_time":1}');
-- ids 9001+ não colidem com a bigserial de linhas que já existam no banco local;
-- a 9005 é a mais antiga de todas para o teste sem p_ids não depender do resto do banco.
insert into public.deliveries (id, client_id, event_id, destination_id, platform_event_name, status, attempts, next_attempt_at)
values
  (9001, '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000d1', 'Lead', 'pending', 0, '2026-11-18T11:00:00Z'),
  (9002, '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000d1', 'Lead', 'pending', 2, '2026-11-18T11:30:00Z'),
  (9003, '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000d1', 'Lead', 'pending', 0, '2026-11-18T13:00:00Z'),
  (9004, '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-0000000000d1', 'Lead', 'sent', 1, '2026-11-18T11:00:00Z'),
  (9006, '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e6', '00000000-0000-0000-0000-0000000000d1', 'Lead', 'pending', 7, '2026-11-18T09:00:00Z'),
  (9005, '00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000e5', '00000000-0000-0000-0000-0000000000d1', 'Lead', 'pending', 0, '2000-01-01T10:00:00Z');

set local role anon;
select throws_ok($$select * from public.tk_claim_deliveries(null, 10, now(), 120)$$, '42501', null, 'anon negado');
set local role authenticated;
select throws_ok($$select * from public.tk_claim_deliveries(null, 10, now(), 120)$$, '42501', null, 'authenticated negado');

set local role service_role;
select is(
  (select array_agg(id order by id) from public.tk_claim_deliveries(array[9001, 9002, 9003, 9004]::bigint[], 10, '2026-11-18T12:00:00Z', 120)),
  array[9001, 9002]::bigint[], 'só pendentes vencidas e só dentre p_ids');

select is((select count(*) from public.tk_claim_deliveries(array[9001, 9002]::bigint[], 10, '2026-11-18T12:00:00Z', 120)),
  0::bigint, 'segunda chamada durante a reserva não devolve nada');

reset role;
select is((select attempts from public.deliveries where id = 9001), 1, 'tentativa incrementada (0 -> 1)');
select is((select attempts from public.deliveries where id = 9002), 3, 'tentativa incrementada (2 -> 3)');
select is((select next_attempt_at from public.deliveries where id = 9001), '2026-11-18T12:02:00Z'::timestamptz, 'reserva de 120 s');

set local role service_role;
select is(
  (select array_agg(id order by id) from public.tk_claim_deliveries(null, 1, '2026-11-18T12:00:00Z', 120)),
  array[9005]::bigint[], 'sem p_ids pega a mais antiga primeiro e respeita p_limit');

create temp table claimed_later as
  select * from public.tk_claim_deliveries(array[9001, 9005]::bigint[], 10, '2026-11-18T13:00:00Z', 60);
grant select on claimed_later to public;

select is(
  (select (payload->>'event_time') || kind || (public_config->>'pixel_id') || enabled::text || attempts::text
     from claimed_later where id = 9001),
  '1meta1true2', 'devolve evento e destino juntos, com attempts depois do incremento');

select is(
  (select (payload is null and kind is null and public_config is null and enabled is null) from claimed_later where id = 9005),
  true, 'evento ausente ou destino de outro cliente volta com nulos');

set local role service_role;
select is((select count(*) from public.tk_claim_deliveries(array[9006]::bigint[], 10, '2026-11-18T20:00:00Z', 60)),
  0::bigint, 'entrega com 7 tentativas nunca é reservada');
select is(
  (select array_agg(id order by ord) from (select id, row_number() over () as ord
     from public.tk_claim_deliveries(array[9002, 9003]::bigint[], 10, '2026-11-18T20:00:00Z', 60)) t),
  array[9002, 9003]::bigint[], 'devolve ordenado por next_attempt_at original, depois id');

select * from finish();
rollback;
