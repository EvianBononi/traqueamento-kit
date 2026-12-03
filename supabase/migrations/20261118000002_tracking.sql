-- Tabelas de rastreio: visitantes, identidades, eventos e entregas.

create table public.visitors (
  id uuid primary key,
  client_id uuid not null references public.clients (id) on delete cascade,
  first_seen timestamptz,
  last_seen timestamptz,
  fbp text,
  fbc text,
  ga_client_id text,
  attribution jsonb,
  attribution_at timestamptz,
  ip text,
  user_agent text
);
create index visitors_client_id_idx on public.visitors (client_id);

-- Colunas de dado = hash SHA-256; pii_enc = JSON criptografado (AES-GCM).
create table public.identities (
  visitor_id uuid primary key references public.visitors (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  em text,
  ph text,
  fn text,
  ln text,
  ct text,
  st text,
  zp text,
  country text,
  pii_enc text,
  updated_at timestamptz
);
create index identities_client_id_idx on public.identities (client_id);

-- O Worker reserva o event_id (idempotência) inserindo com payload '{}' e o atualiza depois.
create table public.events (
  client_id uuid not null references public.clients (id) on delete cascade,
  event_id uuid not null,
  event_name text not null,
  event_time timestamptz not null,
  source text not null,
  visitor_id uuid,
  is_navigation boolean not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz default now(),
  ctwa_clid text,
  wa_ref text,
  primary key (client_id, event_id)
);

create table public.deliveries (
  id bigserial primary key,
  client_id uuid not null references public.clients (id) on delete cascade,
  event_id uuid not null,
  destination_id uuid not null references public.destinations (id) on delete cascade,
  -- Nome do evento configurado para o destino, congelado ao enfileirar.
  platform_event_name text not null,
  status text not null check (status in ('pending', 'sent', 'failed', 'expired', 'skipped')),
  attempts int not null default 0,
  next_attempt_at timestamptz,
  last_status int,
  error_body text,
  updated_at timestamptz default now(),
  unique (event_id, destination_id)
);
create index deliveries_pending_idx on public.deliveries (next_attempt_at) where status = 'pending';
create index deliveries_client_id_idx on public.deliveries (client_id);
