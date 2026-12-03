# Traqueamento

Um sistema de traqueamento seu, rodando nas suas contas gratuitas.
Uma linha de script no site anota as visitas, os cadastros (Lead) e os cliques no WhatsApp e manda tudo para um "motor" que fica no domínio do próprio site (`t.seusite.com.br`).
Os eventos ficam guardados no seu banco de dados e são entregues à Meta (Pixel e API de Conversões, sem contar em dobro), ao GA4, ao Google Ads e ao OpenAI Ads.
As compras da Hotmart e da Kiwify chegam por webhook (um aviso automático da plataforma).
Você cuida de tudo por um painel (`painel.seudominio.com.br`), com vários clientes, vários sites e vários Pixels.

```
site (uma linha de script) ──> motor (t.seusite.com.br) ──> banco (Supabase)
                                    │
                                    ├─ pelo servidor ───> Meta (API de Conversões)
                                    └─ pelo navegador ──> Meta (Pixel), GA4, Google Ads, OpenAI Ads

Hotmart / Kiwify / GoHighLevel ──> motor (webhook) ──> Meta e GA4

painel (painel.seudominio.com.br): clientes, plataformas, eventos, acompanhamento
```

## O que você precisa

- Uma conta grátis no **GitHub** (para baixar este projeto).
- Uma conta grátis no **Supabase** (o banco de dados): supabase.com.
- Uma conta grátis na **Cloudflare** (onde o motor e o painel rodam): cloudflare.com.
- Um **domínio seu já ativo na Cloudflare** (aparece como "Ativo" no painel da Cloudflare). O domínio é comprado à parte, em um site que vende domínios (Registro.br, por exemplo), e é pago por ano.
- Um **editor de código** no computador. O mais comum é o **VS Code**, que é grátis: baixe no site oficial (code.visualstudio.com) e instale.
- Um **assistente de código**: o **Claude Code** ou o **Codex**. Instale pelo site oficial de cada um (o Claude Code é da Anthropic; o Codex é da OpenAI), seguindo o passo a passo de lá. O assistente pode ter custo de assinatura ou de uso: confira no site dele antes de começar.
- O **Node.js 22** (ou mais novo) e o **pnpm** no computador. Você não precisa instalar antes: o assistente confere e instala os dois no começo, como está no [`COMECE-AQUI.md`](COMECE-AQUI.md).
- Opcional: uma **chave da Anthropic**, só se quiser usar o botão "Configurar com IA" do painel. Sem ela, tudo funciona.

## Como instalar

1. Baixe este projeto para o seu computador (botão verde "Code" > "Download ZIP", e descompacte; ou `git clone`).
2. Abra a pasta do projeto no seu editor (no VS Code: menu Arquivo > Abrir pasta).
3. Abra o Claude Code ou o Codex nessa pasta (é a conversa com a IA, dentro do editor ou no terminal).
4. Abra o arquivo [`COMECE-AQUI.md`](COMECE-AQUI.md), copie **todo** o conteúdo e cole na conversa.

A IA guia um passo de cada vez. Você só cria as contas e faz os logins; ela roda os comandos (`pnpm instalar`). No fim, ela leva você pelo painel: cadastrar o cliente, cadastrar as plataformas, instalar a linha do script no site e testar.

Depois de instalado: `pnpm conferir` diz se o motor, o painel e o banco de dados estão respondendo, `pnpm atualizar` publica uma versão nova e `pnpm dominio t.outrosite.com.br` liga ao motor o endereço de um site no modo Completo (opcional: o padrão é o endereço automático, que não precisa de DNS nem de comando). A IA roda os três para você.

Suas chaves ficam só no arquivo `.env.local`, no seu computador, e no cofre do banco. **Nunca cole chaves no chat.** Depois de instalar, guarde uma cópia dos arquivos `.env.local` e `.instalacao.json` em um lugar seguro. O `.env.local` é o que não pode se perder: sem a `PII_KEY` que está nele, os dados pessoais guardados não podem mais ser lidos. O `.instalacao.json` não tem segredo, mas é ele que diz ao instalador que a instalação já existe.

## Quanto custa

A **hospedagem** não custa nada: o motor, o painel e o banco rodam nos planos gratuitos da Cloudflare e do Supabase. Duas coisas ficam fora dessa conta:

- o **domínio**, que é pago por ano a quem vende domínios;
- o **assistente de código** (Claude Code ou Codex), que pode ter assinatura ou cobrança por uso.

Os limites dos planos gratuitos que importam:

| Serviço | Limite do plano grátis | Na prática |
|---|---|---|
| Cloudflare Workers | 100 mil requisições por dia | Cada página aberta gasta 1 requisição; cada formulário ou clique medido, mais 1. Dá para milhares de visitas por dia, somando todos os seus clientes. |
| Supabase (banco) | 500 MB | Guarda bastante tempo de eventos para alguns clientes. |
| Supabase (pausa) | Pausa o projeto depois de 7 dias sem uso | O motor acessa o banco a cada minuto, o que mantém o projeto ativo. Se pausar, entre no Supabase e clique em "Restore project". |

Os limites podem mudar: confira nos sites da Cloudflare e do Supabase. A lista completa está em [`docs/limites-e-avisos.md`](docs/limites-e-avisos.md).

A chave da Anthropic (opcional) é paga à parte, por uso, na sua conta da Anthropic.

## Avisos importantes

- **A licença é a MIT.** Ela permite usar, alterar e compartilhar o projeto.
- **Sem suporte.** Ninguém vai instalar, consertar ou tirar dúvidas por você. A ajuda é a IA (Claude Code ou Codex) com os guias deste projeto.
- **Sem garantia.** O projeto é entregue como está, sem garantia de funcionamento nem de resultado.
- **Cada pessoa instala e cuida da própria cópia**, nas próprias contas, e responde por seguir os termos dos planos gratuitos (Cloudflare e Supabase) e das plataformas de anúncio (Meta, Google e OpenAI).
- **Um pedido do autor:** não venda este projeto como um produto usando o nome dele. É um pedido, não uma restrição da licença.
- Os dados dos visitantes ficam no **seu** banco. Cuidar deles, inclusive pela **LGPD** (aviso de privacidade no site, consentimento quando necessário, pedidos de exclusão), é responsabilidade de quem instala.

## Onde ler mais

Para entender:

- [`docs/como-funciona.md`](docs/como-funciona.md): o caminho de uma visita e o que cada tela do painel faz.
- [`docs/limites-e-avisos.md`](docs/limites-e-avisos.md): os limites dos planos gratuitos e o que o sistema não faz.
- [`docs/seguranca.md`](docs/seguranca.md): onde ficam as chaves e como não perder nada.
- [`docs/whatsapp-conversas.md`](docs/whatsapp-conversas.md): o que ainda não está incluso.

Para fazer (prompts prontos para colar no Claude Code ou no Codex):

1. [`prompts/01-instalar-do-zero.md`](prompts/01-instalar-do-zero.md)
2. [`prompts/02-cadastrar-um-cliente.md`](prompts/02-cadastrar-um-cliente.md)
3. [`prompts/03-instalar-o-script-no-site.md`](prompts/03-instalar-o-script-no-site.md)
4. [`prompts/04-segundo-site-no-mesmo-cliente.md`](prompts/04-segundo-site-no-mesmo-cliente.md)
5. [`prompts/05-criar-eventos.md`](prompts/05-criar-eventos.md)
6. [`prompts/06-configurar-com-ia.md`](prompts/06-configurar-com-ia.md)
7. [`prompts/07-migrar-do-gtm-ou-stape.md`](prompts/07-migrar-do-gtm-ou-stape.md)
8. [`prompts/08-webhooks-de-compra-e-crm.md`](prompts/08-webhooks-de-compra-e-crm.md)
9. [`prompts/09-conferir-se-esta-funcionando.md`](prompts/09-conferir-se-esta-funcionando.md)
10. [`prompts/10-atualizar-e-resolver-problemas.md`](prompts/10-atualizar-e-resolver-problemas.md)

Para quem quer mexer no código: [`AGENTS.md`](AGENTS.md) (mapa das pastas, comandos e regras).

## Licença e autoria

Código aberto sob a licença MIT (arquivo [`LICENSE`](LICENSE)): você pode usar, copiar, alterar e compartilhar. Sem garantia de funcionamento e sem suporte.

O painel traz alguns arquivos de terceiros (o Tailwind, uma fonte e os logos das plataformas). As licenças e os avisos deles estão em [`AVISOS-DE-TERCEIROS.md`](AVISOS-DE-TERCEIROS.md).

Criado por Evian Bononi.
