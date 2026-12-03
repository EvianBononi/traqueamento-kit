-- Segredos dos destinos no Vault; só o service_role (Worker) pode ler ou gravar.

-- Nunca confia em destinations.secret_id: o segredo é sempre localizado pelo nome
-- 'tk_dest_<id do destino>', então editar secret_id não expõe nem sobrescreve outro segredo.
create function public.tk_set_destination_secret(p_destination_id uuid, p_secret text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := 'tk_dest_' || p_destination_id;
  v_secret_id uuid;
begin
  perform 1 from public.destinations where id = p_destination_id for update;
  if not found then
    raise exception 'destino % não existe', p_destination_id;
  end if;

  select id into v_secret_id from vault.secrets where name = v_name;

  if v_secret_id is null then
    v_secret_id := vault.create_secret(p_secret, v_name, 'Segredo do destino de traqueamento');
  else
    perform vault.update_secret(v_secret_id, p_secret);
  end if;

  update public.destinations set secret_id = v_secret_id where id = p_destination_id;
end;
$$;

create function public.tk_get_destination_secret(p_destination_id uuid)
returns text
language sql
security definer
stable
set search_path = ''
as $$
  select s.decrypted_secret
  from public.destinations d
  join vault.decrypted_secrets s
    on s.id = d.secret_id and s.name = 'tk_dest_' || d.id
  where d.id = p_destination_id;
$$;

-- Ao apagar o destino (inclusive em cascata pelo cliente), apaga o segredo do Vault.
create function public.tk_delete_destination_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where name = 'tk_dest_' || old.id;
  return old;
end;
$$;

create trigger tk_destinations_delete_secret
after delete on public.destinations
for each row execute function public.tk_delete_destination_secret();

revoke all on function public.tk_delete_destination_secret() from public, anon, authenticated;
revoke all on function public.tk_set_destination_secret(uuid, text) from public, anon, authenticated;
revoke all on function public.tk_get_destination_secret(uuid) from public, anon, authenticated;
grant execute on function public.tk_set_destination_secret(uuid, text) to service_role;
grant execute on function public.tk_get_destination_secret(uuid) to service_role;
