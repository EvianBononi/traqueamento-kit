-- "Configurar com IA": cada análise fica salva (para abrir de novo sem pagar outra chamada à IA).
-- `result` é o mesmo objeto validado que o painel mostra (plataformas encontradas, sugestões, avisos e os
-- fatos do resumo); nunca a chave de IA, o HTML da página ou o arquivo do GTM. Até 10 por cliente (o painel
-- apaga a mais antiga ao salvar a 11ª).
create table public.ai_analyses (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  page_url text not null,
  source text not null check (source in ('pagina', 'gtm_publico', 'gtm_arquivo')),
  result jsonb not null,
  created_at timestamptz not null default now()
);

create index ai_analyses_client_created_idx on public.ai_analyses (client_id, created_at desc);

alter table public.ai_analyses enable row level security;
create policy tk_members_all on public.ai_analyses for all to authenticated
  using ((select public.tk_is_member())) with check ((select public.tk_is_member()));
