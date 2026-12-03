-- Ajustes da tela Acompanhamento (a 20261202000007 já está em produção).
-- tk_panel_summary: mesma saída, mas lê só payload->'browser_fired' (não o payload inteiro).
-- tk_retry_deliveries: no máximo 7 dias para trás e 500 entregas por chamada.
create or replace function public.tk_panel_summary(p_client_id uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $$
begin
  if p_client_id is null or p_from is null or p_to is null or p_to <= p_from then
    raise exception 'tk_panel_summary: periodo invalido' using errcode = '22023';
  end if;
  if p_to - p_from > interval '92 days' then
    raise exception 'tk_panel_summary: periodo maior que 92 dias' using errcode = '22023';
  end if;

  return (
    with ev as (
      -- Só o browser_fired do payload (o payload inteiro ia para disco temporário com muitos eventos).
      select e.event_id, e.event_name, e.created_at, e.payload -> 'browser_fired' as fired
        from public.events e
       where e.client_id = p_client_id
         and e.created_at >= p_from
         and e.created_at < p_to
    ),
    dl as (
      select ev.event_name, d.destination_id, d.status, d.updated_at, d.last_status, d.error_body
        from ev
        join public.deliveries d on d.client_id = p_client_id and d.event_id = ev.event_id
    ),
    dest as (
      select ds.id, ds.kind, ds.label from public.destinations ds where ds.client_id = p_client_id
    ),
    per_day as (
      select ev.event_name, to_char(ev.created_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as day, count(*)::int as n
        from ev
       group by 1, 2
    ),
    events_j as (
      select coalesce(jsonb_object_agg(x.event_name, jsonb_build_object('received', x.received, 'by_day', x.by_day)), '{}'::jsonb) as j
        from (
          select p.event_name, sum(p.n)::int as received,
                 jsonb_agg(jsonb_build_object('day', p.day, 'count', p.n) order by p.day) as by_day
            from per_day p
           group by p.event_name
        ) x
    ),
    server_rows as (
      select dl.event_name, dl.destination_id, dest.kind, dest.label,
             count(*) filter (where dl.status = 'sent')::int as sent,
             count(*) filter (where dl.status = 'failed')::int as failed,
             count(*) filter (where dl.status = 'pending')::int as pending,
             count(*) filter (where dl.status = 'skipped')::int as skipped,
             count(*) filter (where dl.status = 'expired')::int as expired
        from dl
        join dest on dest.id = dl.destination_id
       group by 1, 2, 3, 4
    ),
    server_j as (
      select coalesce(jsonb_object_agg(x.event_name, x.items), '{}'::jsonb) as j
        from (
          select s.event_name,
                 jsonb_agg(jsonb_build_object(
                   'destination_id', s.destination_id, 'kind', s.kind, 'label', s.label,
                   'sent', s.sent, 'failed', s.failed, 'pending', s.pending, 'skipped', s.skipped, 'expired', s.expired
                 ) order by s.kind, s.label, s.destination_id) as items
            from server_rows s
           group by s.event_name
        ) x
    ),
    browser_rows as (
      select ev.event_name, f.kind, count(*)::int as fired
        from ev
       cross join lateral jsonb_array_elements_text(
               case when jsonb_typeof(ev.fired) = 'array' then ev.fired else '[]'::jsonb end
             ) as f(kind)
       group by 1, 2
    ),
    browser_j as (
      select coalesce(jsonb_object_agg(x.event_name, x.items), '{}'::jsonb) as j
        from (
          select b.event_name, jsonb_agg(jsonb_build_object('kind', b.kind, 'fired', b.fired) order by b.kind) as items
            from browser_rows b
           group by b.event_name
        ) x
    ),
    failure_groups as (
      select f.destination_id, dest.kind, dest.label, f.event_name as event_key, f.message,
             count(*)::int as n,
             max(f.updated_at) as last_at,
             (array_agg(f.last_status order by f.updated_at desc nulls last))[1] as last_status
        from (select dl.*, left(coalesce(dl.error_body, ''), 300) as message from dl where dl.status = 'failed') f
        join dest on dest.id = f.destination_id
       group by 1, 2, 3, 4, 5
       order by last_at desc nulls last
       limit 20
    ),
    failures_j as (
      select coalesce(jsonb_agg(jsonb_build_object(
               'destination_id', g.destination_id, 'kind', g.kind, 'label', g.label, 'event_key', g.event_key,
               'count', g.n, 'last_at', g.last_at, 'last_status', g.last_status, 'message', g.message
             ) order by g.last_at desc nulls last), '[]'::jsonb) as j
        from failure_groups g
    )
    select jsonb_build_object(
             'events', (select j from events_j),
             'server', (select j from server_j),
             'browser', (select j from browser_j),
             'failures', (select j from failures_j)
           )
  );
end;
$$;

revoke all on function public.tk_panel_summary(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.tk_panel_summary(uuid, timestamptz, timestamptz) to service_role;

-- Falhas desde greatest(p_since, agora − 7 dias), no máximo 500 por chamada (o painel chama de novo se precisar).
create or replace function public.tk_retry_deliveries(p_client_id uuid, p_destination_id uuid, p_since timestamptz)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
begin
  update public.deliveries d
     set status = 'pending', attempts = 0, next_attempt_at = now(), updated_at = now()
   where d.id in (
           select x.id
             from public.deliveries x
            where x.client_id = p_client_id
              and x.destination_id = p_destination_id
              and x.status = 'failed'
              and x.updated_at >= greatest(p_since, now() - interval '7 days')
            order by x.updated_at desc
            limit 500
         )
     and d.client_id = p_client_id;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.tk_retry_deliveries(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.tk_retry_deliveries(uuid, uuid, timestamptz) to service_role;
