-- Tela Plataformas: aceita os novos tipos de destino. 'openai' tem uso agora (pixel no navegador);
-- 'tiktok','linkedin','taboola','outbrain','pinterest','custom' ficam só reservados.
-- Várias linhas do mesmo tipo por cliente já eram permitidas (não há unique em client_id+kind).
alter table public.destinations drop constraint destinations_kind_check;
alter table public.destinations
  add constraint destinations_kind_check check (kind in (
    'meta', 'ga4', 'google_ads', 'webhook', 'openai',
    'tiktok', 'linkedin', 'taboola', 'outbrain', 'pinterest', 'custom'
  ));
