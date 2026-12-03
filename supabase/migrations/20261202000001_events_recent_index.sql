-- Painel: "Últimos eventos recebidos" (client_id, created_at desc, limit 10).
create index if not exists events_client_created_idx on public.events (client_id, created_at desc);
