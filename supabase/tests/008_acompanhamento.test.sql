begin;
select plan(29);

insert into public.clients (id, name, slug) values
  ('00000000-0000-0000-0000-0000000008a1', 'Acomp A', 'ac-alfa'),
  ('00000000-0000-0000-0000-0000000008b1', 'Acomp B', 'ac-bravo');
insert into public.destinations (id, client_id, kind, label) values
  ('00000000-0000-0000-0000-0000000008d1', '00000000-0000-0000-0000-0000000008a1', 'meta', 'Pixel principal'),
  ('00000000-0000-0000-0000-0000000008d2', '00000000-0000-0000-0000-0000000008a1', 'ga4', 'GA4'),
  ('00000000-0000-0000-0000-0000000008d9', '00000000-0000-0000-0000-0000000008b1', 'meta', 'Pixel B');

-- Cliente A. 02:30 UTC do dia 30 = 23:30 do dia 29 em São Paulo.
insert into public.events (client_id, event_id, event_name, event_time, source, is_navigation, created_at, payload) values
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008e1', 'page_view', now(), 'web', true,  '2026-11-30 02:30:00+00', '{}'),
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008e2', 'page_view', now(), 'web', true,  '2026-11-30 04:00:00+00', '{"browser_fired":[]}'),
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008e3', 'lead',      now(), 'web', false, '2026-11-30 12:00:00+00', '{"browser_fired":["meta","ga4"]}'),
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008e4', 'lead',      now(), 'web', false, '2026-11-30 13:00:00+00', '{"browser_fired":["meta"]}'),
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008e5', 'lead',      now(), 'web', false, '2026-12-10 12:00:00+00', '{"browser_fired":["meta"]}');
-- Cliente B, no mesmo período.
insert into public.events (client_id, event_id, event_name, event_time, source, is_navigation, created_at, payload) values
  ('00000000-0000-0000-0000-0000000008b1', '00000000-0000-0000-0000-0000000008f1', 'lead', now(), 'web', false, '2026-11-30 12:00:00+00', '{"browser_fired":["meta"]}');

insert into public.deliveries (client_id, event_id, destination_id, platform_event_name, status, attempts, last_status, error_body, updated_at) values
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008e1', '00000000-0000-0000-0000-0000000008d1', 'PageView', 'sent',    1, 200, null, '2026-11-30 02:31:00+00'),
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008e2', '00000000-0000-0000-0000-0000000008d1', 'PageView', 'failed',  7, 400, repeat('x', 400), '2026-11-30 04:01:00+00'),
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008e3', '00000000-0000-0000-0000-0000000008d1', 'Lead',     'failed',  7, 500, 'erro do servidor', '2026-11-30 12:01:00+00'),
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008e3', '00000000-0000-0000-0000-0000000008d2', 'generate_lead', 'skipped', 1, null, null, '2026-11-30 12:01:00+00'),
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008e4', '00000000-0000-0000-0000-0000000008d1', 'Lead',     'pending', 0, null, null, '2026-11-30 13:00:00+00'),
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008e5', '00000000-0000-0000-0000-0000000008d1', 'Lead',     'failed',  7, 500, 'velho', '2026-11-20 00:00:00+00'),
  ('00000000-0000-0000-0000-0000000008b1', '00000000-0000-0000-0000-0000000008f1', '00000000-0000-0000-0000-0000000008d9', 'Lead',     'failed',  7, 500, 'erro B', '2026-11-30 12:01:00+00');

-- Permissões
select ok((select bool_and(prosecdef) from pg_proc where proname in ('tk_panel_summary', 'tk_retry_deliveries')), 'security definer');
select ok((select bool_and(proconfig @> array['search_path=""']) from pg_proc where proname in ('tk_panel_summary', 'tk_retry_deliveries')), 'search_path vazio');
set local role anon;
select throws_ok($$select public.tk_panel_summary('00000000-0000-0000-0000-0000000008a1', now() - interval '1 day', now())$$, '42501', null, 'anon: resumo negado');
select throws_ok($$select public.tk_retry_deliveries('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008d1', now())$$, '42501', null, 'anon: retry negado');
set local role authenticated;
select throws_ok($$select public.tk_panel_summary('00000000-0000-0000-0000-0000000008a1', now() - interval '1 day', now())$$, '42501', null, 'authenticated: resumo negado');
select throws_ok($$select public.tk_retry_deliveries('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008d1', now())$$, '42501', null, 'authenticated: retry negado');

set local role service_role;
create temp table s as
  select public.tk_panel_summary('00000000-0000-0000-0000-0000000008a1', '2026-11-29 00:00:00-03', '2026-12-01 00:00:00-03') as j;
create temp table sb as
  select public.tk_panel_summary('00000000-0000-0000-0000-0000000008b1', '2026-11-29 00:00:00-03', '2026-12-01 00:00:00-03') as j;
select throws_ok($$select public.tk_panel_summary('00000000-0000-0000-0000-0000000008a1', '2026-01-01', '2026-04-03 00:00:01')$$, '22023', null, 'período acima de 92 dias é recusado');
select throws_ok($$select public.tk_panel_summary('00000000-0000-0000-0000-0000000008a1', '2026-02-01', '2026-01-01')$$, '22023', null, 'fim antes do início é recusado');
select lives_ok($$select public.tk_panel_summary('00000000-0000-0000-0000-0000000008a1', '2026-01-01', '2026-04-03')$$, '92 dias exatos é aceito');
reset role;

-- Recebidos e por dia (fuso de São Paulo); fora do período e de outro cliente não entram.
select is((select j -> 'events' -> 'page_view' from s),
  '{"received": 2, "by_day": [{"day": "2026-11-29", "count": 1}, {"day": "2026-11-30", "count": 1}]}'::jsonb, 'page_view: recebidos e por dia no fuso certo');
select is((select (j -> 'events' -> 'lead' ->> 'received')::int from s), 2, 'lead: só os do período');
select is((select (j -> 'events' -> 'lead' ->> 'received')::int from sb), 1, 'cliente B: só o próprio evento');

-- Servidor: por evento e destino.
select is((select j -> 'server' -> 'page_view' from s),
  '[{"destination_id": "00000000-0000-0000-0000-0000000008d1", "kind": "meta", "label": "Pixel principal", "sent": 1, "failed": 1, "pending": 0, "skipped": 0, "expired": 0}]'::jsonb,
  'servidor: page_view no Pixel');
select is((select j -> 'server' -> 'lead' from s),
  '[{"destination_id": "00000000-0000-0000-0000-0000000008d2", "kind": "ga4", "label": "GA4", "sent": 0, "failed": 0, "pending": 0, "skipped": 1, "expired": 0},
    {"destination_id": "00000000-0000-0000-0000-0000000008d1", "kind": "meta", "label": "Pixel principal", "sent": 0, "failed": 1, "pending": 1, "skipped": 0, "expired": 0}]'::jsonb,
  'servidor: lead por destino (o de fora do período não conta)');
select is((select j -> 'server' -> 'lead' -> 0 ->> 'destination_id' from sb), '00000000-0000-0000-0000-0000000008d9', 'cliente B: só o próprio destino');

-- Navegador: contagem de browser_fired.
select is((select j -> 'browser' from s), '{"lead": [{"kind": "ga4", "fired": 1}, {"kind": "meta", "fired": 2}]}'::jsonb, 'navegador: por evento e plataforma');

-- Falhas agrupadas, mais recentes primeiro, mensagem cortada em 300.
select is((select jsonb_array_length(j -> 'failures') from s), 2, 'duas falhas no período');
select is((select (j -> 'failures' -> 0) - 'last_at' from s),
  '{"destination_id": "00000000-0000-0000-0000-0000000008d1", "kind": "meta", "label": "Pixel principal", "event_key": "lead", "count": 1, "last_status": 500, "message": "erro do servidor"}'::jsonb,
  'falha mais recente primeiro');
select is((select length(j -> 'failures' -> 1 ->> 'message') from s), 300, 'mensagem com no máximo 300 caracteres');
select is((select (j -> 'failures' -> 0 ->> 'last_at')::timestamptz from s), '2026-11-30 12:01:00+00'::timestamptz, 'last_at');
select is((select j -> 'failures' -> 0 ->> 'label' from sb), 'Pixel B', 'cliente B: só as próprias falhas');

select ok((select prosrc like '%e.payload -> ''browser_fired'' as fired%' and prosrc not like '%e.payload,%'
  from pg_proc where proname = 'tk_panel_summary'), 'resumo lê só o browser_fired do payload');

-- Tentar de novo: só o cliente e destino pedidos, desde greatest(p_since, agora − 7 dias), até 500 por chamada.
update public.deliveries set updated_at = now() - interval '1 hour'
 where event_id in ('00000000-0000-0000-0000-0000000008e2', '00000000-0000-0000-0000-0000000008e3', '00000000-0000-0000-0000-0000000008f1');
update public.deliveries set updated_at = now() - interval '10 days' where event_id = '00000000-0000-0000-0000-0000000008e5';
set local role service_role;
create temp table r as select
  public.tk_retry_deliveries('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008d9', '2026-01-01') as other,
  public.tk_retry_deliveries('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008d1', '2026-01-01') as mine;
reset role;
select is((select other from r), 0, 'destino de outro cliente: nada');
select is((select mine from r), 2, 'duas entregas voltaram para a fila');
select is(
  (select array_agg(status || ':' || attempts order by event_id) from public.deliveries
    where client_id = '00000000-0000-0000-0000-0000000008a1' and destination_id = '00000000-0000-0000-0000-0000000008d1'),
  array['sent:1', 'pending:0', 'pending:0', 'pending:0', 'failed:7'], 'falhas recentes pendentes com attempts 0; a de 10 dias não (piso de 7 dias)');
select ok((select bool_and(next_attempt_at is not null and next_attempt_at <= now()) from public.deliveries
  where client_id = '00000000-0000-0000-0000-0000000008a1' and event_id in ('00000000-0000-0000-0000-0000000008e2', '00000000-0000-0000-0000-0000000008e3') and destination_id = '00000000-0000-0000-0000-0000000008d1'),
  'next_attempt_at = agora');
select is((select status from public.deliveries where client_id = '00000000-0000-0000-0000-0000000008b1'), 'failed', 'cliente B intocado');

-- Limite de 500 por chamada.
insert into public.deliveries (client_id, event_id, destination_id, platform_event_name, status, attempts, updated_at)
  select '00000000-0000-0000-0000-0000000008a1', gen_random_uuid(), '00000000-0000-0000-0000-0000000008d2', 'x', 'failed', 7, now() - interval '1 hour'
    from generate_series(1, 600);
set local role service_role;
create temp table r2 as select public.tk_retry_deliveries('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008d2', now() - interval '1 day') as n;
insert into r2 select public.tk_retry_deliveries('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-0000000008d2', now() - interval '1 day');
reset role;
select is((select array_agg(n) from r2), array[500, 100], 'no máximo 500 por chamada');
select is((select count(*)::int from public.deliveries where destination_id = '00000000-0000-0000-0000-0000000008d2' and status = 'failed'), 0, 'chamando de novo, sai o resto');

select * from finish();
rollback;
