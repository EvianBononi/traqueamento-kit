-- RLS em todas as tabelas: só membros do painel (app_members) acessam; anon nunca.
-- O service_role (Worker) ignora RLS por padrão no Supabase.

create function public.tk_is_member()
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (select 1 from public.app_members where user_id = (select auth.uid()));
$$;

revoke all on function public.tk_is_member() from public, anon;
grant execute on function public.tk_is_member() to authenticated, service_role;

do $$
declare
  t text;
begin
  foreach t in array array[
    'app_members', 'clients', 'client_hostnames', 'destinations', 'config_versions',
    'visitors', 'identities', 'events', 'deliveries'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy tk_members_all on public.%I for all to authenticated '
      'using ((select public.tk_is_member())) with check ((select public.tk_is_member()))', t);
  end loop;
end;
$$;
