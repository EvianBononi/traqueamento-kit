-- Kit de aula: webhooks de compra (Hotmart/Kiwify), sessão do GA4 e última página do visitante.

-- Token secreto da URL de webhook de cada cliente (/w/hotmart/<token>, /w/kiwify/<token>).
-- O default é volátil: o ADD COLUMN calcula um token diferente para cada linha existente.
alter table public.clients
  add column webhook_token text unique default encode(extensions.gen_random_bytes(18), 'hex');
update public.clients set webhook_token = encode(extensions.gen_random_bytes(18), 'hex') where webhook_token is null;
alter table public.clients alter column webhook_token set not null;

-- Sessão do GA4 (cookie _ga_<id>) e última página vista (event_source_url da compra via webhook).
alter table public.visitors add column ga_session_id text;
alter table public.visitors add column last_page_url text;

-- Busca do visitante pelo e-mail (hash) do comprador, sempre dentro do mesmo cliente.
create index if not exists identities_client_em_idx on public.identities (client_id, em) where em is not null;

-- Resolve o cliente pelo token do webhook numa única chamada (limite de subrequisições do Worker):
-- cliente + config da versão publicada + destinos habilitados. Token desconhecido: nenhuma linha.
create function public.tk_resolve_webhook(p_token text)
returns table (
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
  select c.id, c.default_ddi, v.config,
         coalesce(
           (select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'public_config', d.public_config) order by d.id)
              from public.destinations d
             where d.client_id = c.id and d.enabled),
           '[]'::jsonb)
  from public.clients c
  left join public.config_versions v on v.client_id = c.id and v.version = c.published_version
  where p_token is not null and length(p_token) >= 16 and c.webhook_token = p_token;
$$;

revoke all on function public.tk_resolve_webhook(text) from public, anon, authenticated;
grant execute on function public.tk_resolve_webhook(text) to service_role;
