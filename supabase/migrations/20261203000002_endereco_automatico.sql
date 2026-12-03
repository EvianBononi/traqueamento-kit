-- Endereço automático: o script fica no endereço do próprio motor com a chave do site na URL
-- (https://<motor>/s.js?c=<chave>). Nada a configurar no DNS do cliente.
--
-- Modelo: cada site automático é uma linha comum de client_hostnames com o hostname sintético
-- '<chave>@auto' (12 caracteres [a-z0-9], aleatórios, gerados no cadastro). O '@' nunca aparece num
-- hostname de verdade: não colide com nenhum domínio e não resolve no DNS. Assim o site automático usa
-- tudo o que já existe para sites (origens permitidas por site, vários sites por cliente, ordem/principal,
-- Trocar endereço, Remover, tk_resolve_client, tk_panel_nav), sem função nova.
--
-- O motor só procura '<chave>@auto' quando a requisição chega no próprio endereço dele com ?c=<chave>;
-- sem a chave, resolve pelo hostname como sempre. Hostnames existentes não mudam.
--
-- Regra: hostname com '@' só no formato automático e sempre em modo Sem DNS (o motor não está no domínio
-- do site, então não grava cookies pelo servidor). NOT VALID: não revisita as linhas que já existem
-- (nenhuma tem '@': o painel só aceita domínio); vale para toda linha nova ou alterada.
alter table public.client_hostnames
  add constraint client_hostnames_auto_check
  check (position('@' in hostname) = 0 or (hostname ~ '^[a-z0-9]{12}@auto$' and mode = 'sem_dns'))
  not valid;
