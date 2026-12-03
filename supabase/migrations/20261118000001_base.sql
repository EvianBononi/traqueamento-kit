-- Tabelas base: membros do painel, clientes, hostnames, destinos e versões de configuração.

create table public.app_members (
  user_id uuid primary key references auth.users (id) on delete cascade
);

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text unique not null,
  default_ddi text not null default '55',
  published_version int,
  created_at timestamptz default now()
);

create table public.client_hostnames (
  hostname text primary key,
  client_id uuid not null references public.clients (id) on delete cascade,
  mode text not null check (mode in ('completo', 'cname', 'sem_dns')),
  allowed_origins text[] not null
);
create index client_hostnames_client_id_idx on public.client_hostnames (client_id);

create table public.destinations (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  kind text not null check (kind in ('meta', 'ga4', 'google_ads')),
  label text not null,
  public_config jsonb not null default '{}'::jsonb,
  secret_id uuid,
  enabled boolean not null default true
);
create index destinations_client_id_idx on public.destinations (client_id);

create table public.config_versions (
  client_id uuid not null references public.clients (id) on delete cascade,
  version int not null,
  config jsonb not null,
  published_at timestamptz default now(),
  primary key (client_id, version)
);
