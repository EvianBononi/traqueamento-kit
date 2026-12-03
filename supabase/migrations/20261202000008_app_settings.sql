-- Configurações gerais do painel (ex.: chave da IA). A parte pública fica em `public`;
-- o segredo fica no Vault com o nome 'tk_app_<name>' e só o service_role (Worker) lê ou grava.

create table public.app_settings (
  name text primary key check (name ~ '^[a-z0-9_]{1,40}$'),
  public jsonb not null default '{}',
  secret_id uuid,
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;
create policy tk_members_all on public.app_settings for all to authenticated
  using ((select public.tk_is_member())) with check ((select public.tk_is_member()));

-- Nunca confia em app_settings.secret_id: o segredo é sempre localizado pelo nome.
create function public.tk_set_app_secret(p_name text, p_secret text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_secret_id uuid;
begin
  if p_name is null or p_name !~ '^[a-z0-9_]{1,40}$' then
    raise exception 'nome de configuração inválido' using errcode = '22023';
  end if;
  if p_secret is null then
    raise exception 'segredo vazio' using errcode = '22023';
  end if;
  v_name := 'tk_app_' || p_name;

  insert into public.app_settings (name) values (p_name) on conflict (name) do nothing;
  perform 1 from public.app_settings where name = p_name for update;

  select id into v_secret_id from vault.secrets where name = v_name;
  if v_secret_id is null then
    v_secret_id := vault.create_secret(p_secret, v_name, 'Segredo de configuração do painel');
  else
    perform vault.update_secret(v_secret_id, p_secret);
  end if;

  update public.app_settings set secret_id = v_secret_id, updated_at = now() where name = p_name;
end;
$$;

create function public.tk_get_app_secret(p_name text)
returns text
language plpgsql
security definer
stable
set search_path = ''
as $$
begin
  if p_name is null or p_name !~ '^[a-z0-9_]{1,40}$' then
    raise exception 'nome de configuração inválido' using errcode = '22023';
  end if;
  return (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'tk_app_' || p_name);
end;
$$;

revoke all on function public.tk_set_app_secret(text, text) from public, anon, authenticated;
revoke all on function public.tk_get_app_secret(text) from public, anon, authenticated;
grant execute on function public.tk_set_app_secret(text, text) to service_role;
grant execute on function public.tk_get_app_secret(text) to service_role;
