-- Reserva entregas pendentes em lote, numa única chamada (limite de subrequisições do Worker).
-- Uma instrução só: escolhe as vencidas, empurra next_attempt_at (reserva), conta a tentativa
-- e devolve já o evento e o destino, para o Worker não precisar de leituras extras.
create function public.tk_claim_deliveries(p_ids bigint[], p_limit int, p_now timestamptz, p_lease_seconds int)
returns table (
  id bigint,
  client_id uuid,
  event_id uuid,
  destination_id uuid,
  platform_event_name text,
  attempts int,
  payload jsonb,
  kind text,
  public_config jsonb,
  enabled boolean
)
language sql
security definer
set search_path = ''
as $$
  with due as (
    select d.id, d.next_attempt_at
    from public.deliveries d
    where d.status = 'pending'
      and d.next_attempt_at <= p_now
      and d.attempts < 7 -- 1 envio + 6 reenvios; além disso nunca é reservada
      and (p_ids is null or d.id = any (p_ids))
    order by d.next_attempt_at, d.id
    limit p_limit
    for update skip locked
  ),
  claimed as (
    update public.deliveries d
    set next_attempt_at = p_now + make_interval(secs => p_lease_seconds),
        attempts = d.attempts + 1,
        updated_at = p_now
    from due
    where d.id = due.id
    returning d.id, d.client_id, d.event_id, d.destination_id, d.platform_event_name, d.attempts,
              due.next_attempt_at as due_at
  )
  select c.id, c.client_id, c.event_id, c.destination_id, c.platform_event_name, c.attempts,
         e.payload, ds.kind, ds.public_config, ds.enabled
  from claimed c
  left join public.events e on e.client_id = c.client_id and e.event_id = c.event_id
  left join public.destinations ds on ds.id = c.destination_id and ds.client_id = c.client_id
  order by c.due_at, c.id;
$$;

revoke all on function public.tk_claim_deliveries(bigint[], int, timestamptz, int) from public, anon, authenticated;
grant execute on function public.tk_claim_deliveries(bigint[], int, timestamptz, int) to service_role;
