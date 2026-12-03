-- Webhook de saída (n8n/CRM): destino do tipo 'webhook'.
-- public_config = { url (https), events: [chaves dos eventos], label? }; o segredo compartilhado fica no Vault
-- (tk_set_destination_secret), como os demais destinos.
alter table public.destinations drop constraint destinations_kind_check;
alter table public.destinations
  add constraint destinations_kind_check check (kind in ('meta', 'ga4', 'google_ads', 'webhook'));
