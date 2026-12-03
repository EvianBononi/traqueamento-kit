-- Painel: barra lateral e lista de clientes numa única chamada (antes: clientes + uma consulta de
-- eventos por cliente + entregas, em sequência). Por cliente: dados do resumo, o último evento e os
-- status das entregas desse evento (o painel resume os status como antes).
-- Só o service_role chama (o painel no servidor); devolve dados de todos os clientes.
create function public.tk_panel_nav()
returns table (
  id uuid,
  name text,
  published_version int,
  client_hostnames jsonb,
  destinations jsonb,
  last_event_name text,
  last_event_time timestamptz,
  last_statuses text[]
)
language sql
security definer
stable
set search_path = ''
as $$
  select c.id, c.name, c.published_version,
         coalesce(
           (select jsonb_agg(jsonb_build_object('hostname', h.hostname, 'mode', h.mode) order by h.hostname)
              from public.client_hostnames h
             where h.client_id = c.id),
           '[]'::jsonb),
         coalesce(
           (select jsonb_agg(jsonb_build_object('kind', d.kind, 'public_config', d.public_config) order by d.id)
              from public.destinations d
             where d.client_id = c.id and d.kind = 'meta'),
           '[]'::jsonb),
         le.event_name,
         le.created_at,
         case when le.event_id is null then null
              else array(select dl.status from public.deliveries dl where dl.event_id = le.event_id and dl.client_id = c.id)
         end
  from public.clients c
  left join lateral (
    select e.event_id, e.event_name, e.created_at
      from public.events e
     where e.client_id = c.id
     order by e.created_at desc
     limit 1
  ) le on true
  order by c.name;
$$;

revoke all on function public.tk_panel_nav() from public, anon, authenticated;
grant execute on function public.tk_panel_nav() to service_role;
