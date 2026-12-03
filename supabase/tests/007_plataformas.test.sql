begin;
select plan(5);

insert into public.clients (id, name, slug) values
  ('00000000-0000-0000-0000-0000000007a1', 'Plataformas', 'pl-alfa');

select lives_ok($$
  insert into public.destinations (client_id, kind, label, public_config)
  select '00000000-0000-0000-0000-0000000007a1', k, k, '{}'::jsonb
  from unnest(array['meta','ga4','google_ads','webhook','openai','tiktok','linkedin','taboola','outbrain','pinterest','custom']) k
$$, 'aceita todos os tipos');

select throws_ok($$
  insert into public.destinations (client_id, kind, label) values ('00000000-0000-0000-0000-0000000007a1', 'snapchat', 'x')
$$, '23514', null, 'tipo desconhecido é recusado');

select lives_ok($$
  insert into public.destinations (client_id, kind, label, public_config) values
    ('00000000-0000-0000-0000-0000000007a1', 'meta', 'Pixel principal', '{"pixel_id":"111"}'),
    ('00000000-0000-0000-0000-0000000007a1', 'meta', 'Pixel de contingência', '{"pixel_id":"222"}'),
    ('00000000-0000-0000-0000-0000000007a1', 'openai', 'OpenAI 2', '{"pixel_id":"abcdef"}')
$$, 'vários destinos do mesmo tipo no mesmo cliente');

select is((select count(*)::int from public.destinations
  where client_id = '00000000-0000-0000-0000-0000000007a1' and kind = 'meta'), 3, 'três linhas meta');

select is((select count(*)::int from pg_indexes i
  where i.tablename = 'destinations' and i.indexdef ilike '%unique%' and i.indexname <> 'destinations_pkey'), 0,
  'nenhum índice único além da chave');

select * from finish();
rollback;
