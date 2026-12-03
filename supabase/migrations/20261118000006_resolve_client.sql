-- Resolve o cliente de um hostname numa única chamada (limite de subrequisições do Worker):
-- hostname + cliente + config da versão publicada + destinos habilitados.
-- Hostname desconhecido: nenhuma linha. Sem versão publicada (ou versão ausente): config nula.
-- O Worker valida a config e confere que config.client_id = client_id.
create function public.tk_resolve_client(p_hostname text)
returns table (
  hostname text,
  mode text,
  allowed_origins text[],
  client_id uuid,
  default_ddi text,
  config jsonb,
  destinations jsonb
)
language sql
security definer
stable
set search_path = ''
as $$
  select h.hostname, h.mode, h.allowed_origins, c.id, c.default_ddi, v.config,
         coalesce(
           (select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'public_config', d.public_config) order by d.id)
              from public.destinations d
             where d.client_id = c.id and d.enabled),
           '[]'::jsonb)
  from public.client_hostnames h
  join public.clients c on c.id = h.client_id
  left join public.config_versions v on v.client_id = c.id and v.version = c.published_version
  where h.hostname = p_hostname;
$$;

revoke all on function public.tk_resolve_client(text) from public, anon, authenticated;
grant execute on function public.tk_resolve_client(text) to service_role;
