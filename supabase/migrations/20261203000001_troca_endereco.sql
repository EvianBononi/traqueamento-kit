-- Trocar o endereço de traqueamento de um site sem perder visita: o endereço novo é uma linha nova de
-- client_hostnames que aponta para a antiga em `replaces`. As duas funcionam ao mesmo tempo até o dono
-- remover a antiga (aí `replaces` vira null e a nova é um site comum).

-- (hostname, client_id) já é único (hostname é a chave); a restrição existe para a chave estrangeira composta.
alter table public.client_hostnames
  add constraint client_hostnames_hostname_client_key unique (hostname, client_id);

alter table public.client_hostnames add column replaces text;

-- A linha substituída é do MESMO cliente (chave composta). Apagar a antiga só limpa `replaces` (não o client_id).
alter table public.client_hostnames
  add constraint client_hostnames_replaces_fkey
  foreign key (replaces, client_id) references public.client_hostnames (hostname, client_id)
  on delete set null (replaces);

-- No máximo uma troca pendente por site; uma linha não substitui a si mesma.
create unique index client_hostnames_replaces_key on public.client_hostnames (replaces);
alter table public.client_hostnames
  add constraint client_hostnames_replaces_not_self check (replaces is null or replaces <> hostname);

-- Ordem dos sites (o principal é o mais antigo): o endereço novo entra logo depois do antigo
-- (created_at da antiga + 1 ms). Assim, ao remover a antiga, a nova fica no lugar dela, inclusive como
-- principal. tk_panel_nav e o painel continuam ordenando por created_at: nada mais muda.
create or replace function public.tk_client_hostnames_replaces_order()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.replaces is not null then
    select h.created_at + interval '1 millisecond' into new.created_at
      from public.client_hostnames h
     where h.hostname = new.replaces;
    if new.created_at is null then
      new.created_at := now();
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.tk_client_hostnames_replaces_order() from public, anon, authenticated;

create trigger client_hostnames_replaces_order
  before insert on public.client_hostnames
  for each row execute function public.tk_client_hostnames_replaces_order();

-- Concluir a troca e remover site são atômicos: duas abas (ex.: "Cancelar troca" numa e "Remover endereço
-- antigo" na outra, ou "Remover" no endereço novo junto com concluir) nunca deixam o cliente sem endereço.
-- As duas funções travam todas as linhas do cliente antes de conferir e apagar, então uma espera a outra
-- e confere de novo o que sobrou.

-- Apaga o endereço antigo só se o novo ainda existe apontando para ele. true = apagou.
create or replace function public.tk_finish_site_swap(p_client_id uuid, p_hostname text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
begin
  perform 1 from public.client_hostnames h where h.client_id = p_client_id order by h.hostname for update;
  delete from public.client_hostnames h
   where h.hostname = p_hostname
     and h.client_id = p_client_id
     and exists (select 1 from public.client_hostnames r where r.replaces = p_hostname and r.client_id = p_client_id);
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

-- Remove um site do cliente, nunca o principal (o mais antigo; empate pelo nome) nem o último.
-- 'ok' | 'principal' | 'nao_encontrado'.
create or replace function public.tk_remove_site(p_client_id uuid, p_hostname text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  principal text;
begin
  perform 1 from public.client_hostnames h where h.client_id = p_client_id order by h.hostname for update;
  if not exists (select 1 from public.client_hostnames h where h.hostname = p_hostname and h.client_id = p_client_id) then
    return 'nao_encontrado';
  end if;
  select h.hostname into principal from public.client_hostnames h
   where h.client_id = p_client_id order by h.created_at, h.hostname limit 1;
  if principal = p_hostname then
    return 'principal';
  end if;
  delete from public.client_hostnames h where h.hostname = p_hostname and h.client_id = p_client_id;
  return 'ok';
end;
$$;

revoke all on function public.tk_finish_site_swap(uuid, text) from public, anon, authenticated;
revoke all on function public.tk_remove_site(uuid, text) from public, anon, authenticated;
grant execute on function public.tk_finish_site_swap(uuid, text) to service_role;
grant execute on function public.tk_remove_site(uuid, text) to service_role;
